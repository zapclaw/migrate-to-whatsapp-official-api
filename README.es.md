# Migra de Evolution API, Z-API o WAHA a la API oficial de WhatsApp

Lleva un bot, CRM o automatización de WhatsApp escrito para **Evolution API v2**, **Z-API** o
**WAHA** a la **WhatsApp Cloud API de Meta** con [ZapClaw][home], y conserva el número en la
app WhatsApp Business del teléfono gracias a la Coexistencia. Este repositorio incluye:

- **[MAPPING.md](MAPPING.md)** (en inglés): los campos de envío de texto, multimedia y
  plantilla y los principales campos de webhook de los tres productos junto a su equivalente
  en ZapClaw, leídos en la documentación y el código de cada
  uno el 15/10/2026, y una lista clara de lo que no tiene equivalente en la API oficial.
- **Una pequeña biblioteca de Node.js** (versión 18 o posterior, sin dependencias) que
  convierte una solicitud de envío escrita para cada producto en una llamada a ZapClaw, y un
  webhook de ZapClaw en los campos que lee un flujo escrito para ese producto.
- **Un shim** que se sitúa entre tu flujo y ZapClaw, para que el flujo conserve sus llamadas
  mientras lo reescribes a tu ritmo.
- **[keep-evolution-api](keep-evolution-api/README.es.md)**: o conserva la propia Evolution API
  y cambia solo su canal WhatsApp Business a la API oficial, con las líneas de entorno, el
  cuerpo de la instancia y un proxy inverso que protege su webhook.

**[Empieza gratis][register]** · [Guías de migración](#guías-de-migración) · [Precios][pricing] ·
[English](README.md) · [Português](README.pt-BR.md)

## En resumen

Enviar un mensaje:

| | Evolution API v2 | Z-API | WAHA | ZapClaw |
| --- | --- | --- | --- | --- |
| Texto | `POST /message/sendText/{instance}` con `number`, `text` | `POST /instances/{id}/token/{token}/send-text` con `phone`, `message` | `POST /api/sendText` con `session`, `chatId`, `text` | `POST /api/v1/send/text` con `from`, `to`, `text` |
| Imagen por URL | `/message/sendMedia/{instance}` con `mediatype: "image"`, `media`, `caption` | `/send-image` con `image`, `caption` | `/api/sendImage` con `file.url`, `caption` | `/api/v1/send/media` con `type: "image"`, `link`, `caption` |
| Documento por URL | `mediatype: "document"`, `media`, `fileName` | `/send-document/{extension}` con `document`, `fileName` | `/api/sendFile` con `file.url`, `file.filename` | `type: "document"`, `link`, `filename` |
| Responder a un mensaje | `quoted.key.id` | `messageId` | `reply_to` | `replyTo` |
| Autenticación | header `apikey` | id y token en la ruta, header `Client-Token` | header `X-Api-Key` | header `X-API-Key` |

Leer un mensaje entrante en el webhook:

| | Evolution API v2 (`messages.upsert`) | Z-API (`ReceivedCallback`) | WAHA (`message`) | ZapClaw (`message.received`) |
| --- | --- | --- | --- | --- |
| Remitente | `data.key.remoteJid` | `phone` | `payload.from` | `data.from` |
| Texto | `data.message.conversation` | `text.message` | `payload.body` | `data.text.body` |
| Id del mensaje | `data.key.id` | `messageId` | `payload.id` | `data.message_id` |
| Nombre del contacto | `data.pushName` | `senderName` | depende del motor | `data.contact_name` |
| Enlace de la imagen | `data.message.mediaUrl` | `image.imageUrl` | `payload.media.url` | `data.image.media_url` |
| Firma | ninguna por defecto | ninguna documentada | `X-Webhook-Hmac` (SHA-512, opcional) | `X-ZapClaw-Signature` (HMAC-SHA256) |

Las tablas completas, con estados, leyendas, nombres de archivo, notas de voz, botones y
fuentes, están en [MAPPING.md](MAPPING.md).

## La biblioteca

```sh
npm install github:zapclaw/migrate-to-whatsapp-official-api
```

O copia la carpeta `src/`: no tiene dependencias.

### Convertir una llamada de envío

```js
const { evolution } = require('migrate-to-whatsapp-official-api');

const enviarHola = async () => {
  const call = evolution.toZapClawSend(
    { path: '/message/sendText/mi-instancia', body: { number: '15550100002', text: 'Hola' } },
    { from: '15550100001' } // tu número conectado a ZapClaw
  );
  // { method: 'POST', path: '/api/v1/send/text',
  //   body: { from: '15550100001', to: '15550100002', text: 'Hola' }, dropped: [] }

  const res = await fetch('https://api.zapclaw.app' + call.path, {
    method: call.method,
    headers: { 'Content-Type': 'application/json', 'X-API-Key': process.env.ZAPCLAW_API_KEY },
    body: JSON.stringify(call.body),
  });
  return res.json(); // { message: { id, wamid, status, ... } }
};
```

`zapi.toZapClawSend` y `waha.toZapClawSend` funcionan igual. Pasa solo el cuerpo o
`{ path, body }`; la ruta resuelve lo que el cuerpo no dice, como el `sendFile` de WAHA
(siempre un documento) o la extensión del documento en Z-API. Los campos sin equivalente en
ZapClaw (retrasos, menciones, ver una vez) aparecen en `dropped`. Lo que no se puede enviar en
absoluto lanza un `MigrationError` con un `code`, por ejemplo `GROUP_NOT_SUPPORTED` o
`BASE64_MEDIA`.

### Recibir un webhook de ZapClaw en el formato anterior

```js
const http = require('node:http');
const { zapi, verifyZapClawSignature } = require('migrate-to-whatsapp-official-api');

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);

  // Verifica los bytes en crudo, antes de interpretar el JSON.
  if (!verifyZapClawSignature(raw, req.headers['x-zapclaw-signature'], process.env.ZAPCLAW_WEBHOOK_SECRET)) {
    res.writeHead(401).end();
    return;
  }

  const callback = zapi.fromZapClawWebhook(JSON.parse(raw));
  if (callback) await manejarReceivedCallback(callback); // el código que ya tienes
  res.writeHead(200).end();
}).listen(3000);
```

`fromZapClawWebhook` devuelve `null` para los eventos que el producto anterior no tiene.
Guarda el cuerpo original de ZapClaw en `zapclaw` (desactívalo con
`{ includeOriginal: false }`), para los campos que el formato anterior no tiene dónde poner,
por ejemplo `zapclaw.data.user_id`. Un envío que falló llega a un flujo de Z-API como
`DeliveryCallback` con `error`, como Z-API avisa de un fallo.

Los enlaces de medios de los webhooks de ZapClaw requieren tu clave de API. `fetchMedia`
descarga el archivo y solo envía la clave a `api.zapclaw.app`:

```js
const { fetchMedia } = require('migrate-to-whatsapp-official-api');
// dentro de una función async, para un callback de Z-API con imagen:
const { buffer, contentType, base64 } = await fetchMedia(callback.image.imageUrl, {
  apiKey: process.env.ZAPCLAW_API_KEY,
});
```

### Referencia

| Función | Qué hace |
| --- | --- |
| `evolution`, `zapi`, `waha` `.toZapClawSend(request, { from })` | Devuelve `{ method, path, body, dropped }` para la API REST de ZapClaw. Lanza `MigrationError` |
| `evolution`, `zapi`, `waha` `.fromZapClawWebhook(body, options)` | Devuelve el cuerpo del webhook del producto anterior, o `null`. Opciones: `instance` (Evolution), `instanceId` (Z-API), `session` (WAHA), `includeOriginal` |
| `evolution`, `zapi` `.fromZapClawSendResponse(json)` | Da a la respuesta de envío de ZapClaw el formato anterior (`key.id`, `messageId`), con el id de la Cloud API |
| `verifyZapClawSignature(raw, header, secret)` | Comprueba `X-ZapClaw-Signature` en tiempo constante |
| `fetchMedia(url, { apiKey })` | Descarga un `media_url`; devuelve `{ buffer, contentType, base64 }` |
| `createShim(config)` | Un handler HTTP para el shim de abajo |

Códigos de error: `MISSING_FROM`, `MISSING_RECIPIENT`, `INVALID_NUMBER`,
`GROUP_NOT_SUPPORTED`, `CHANNEL_NOT_SUPPORTED`, `STATUS_NOT_SUPPORTED`, `LID_NOT_SUPPORTED`,
`MISSING_TEXT`, `TEXT_TOO_LONG`, `MISSING_MEDIA`, `BASE64_MEDIA`, `MEDIA_NOT_HTTPS`,
`UNSUPPORTED_MEDIA_TYPE`, `MISSING_TEMPLATE`, `UNKNOWN_ENDPOINT`, `UNSUPPORTED_ENDPOINT`,
`UNKNOWN_REQUEST`, `INVALID_REQUEST`.

## El shim: conserva el flujo, cambia la URL base

[`examples/shim-server.js`](examples/shim-server.js) levanta un pequeño servidor que acepta
las llamadas de envío del producto anterior y responde en su formato, y convierte los webhooks
firmados de ZapClaw en el cuerpo de webhook anterior para tu flujo.

```sh
PRODUCT=evolution \
ZAPCLAW_API_KEY=zc_live_... \
ZAPCLAW_FROM=15550100001 \
SHIM_TOKEN=una-cadena-larga-y-aleatoria \
ZAPCLAW_WEBHOOK_SECRET=... \
FORWARD_TO=https://tu-flujo.example.com/webhook \
node examples/shim-server.js
```

1. Apunta la URL base del flujo al shim. El flujo sigue enviando su credencial donde la API
   anterior la esperaba (`apikey` en Evolution, el token en la ruta o `Client-Token` en Z-API,
   `X-Api-Key` en WAHA), con el valor de `SHIM_TOKEN`.
2. En el panel de ZapClaw, configura la URL del webhook como `https://<shim>/zapclaw/webhook`.
3. Un rechazo de ZapClaw (por ejemplo `422` fuera de la ventana de 24 horas) llega al flujo sin
   cambios, y un flujo que responde con error hace que el shim responda `502`, para que ZapClaw
   vuelva a intentar la entrega.
4. Un `202` con `code: "DELIVERY_INDETERMINATE"` también llega al flujo sin cambios, con su
   `warning`: Meta dejó la entrega en duda. No lo envíes de nuevo, o envíalo de nuevo con el
   mismo encabezado `Idempotency-Key`, que el shim pasa a ZapClaw.

El shim convierte las llamadas que convierte la biblioteca: texto y multimedia, y las
plantillas de Evolution. Cualquier otra llamada recibe `400` con un código, así que la
ubicación, las tarjetas de contacto y las reacciones van directo a la API de ZapClaw
(`/api/v1/send/location`, `/send/contacts`, `/send/reaction`).

Sírvelo por https y úsalo como puente para la migración, no como lugar para quedarte: guarda
tu clave de API de ZapClaw, y los flujos nuevos quedan más simples escritos directamente sobre
la API de ZapClaw.

## Qué cambia en la API oficial

- **Plantillas fuera de las 24 horas.** Un mensaje libre solo sale dentro de las 24 horas
  siguientes al último mensaje del contacto. Fuera de esa ventana, y para escribir primero,
  envías una plantilla aprobada (`POST /api/v1/send/template`). Meta te cobra directamente
  las plantillas que envías y, pasados los 1.000 gratuitos por número cada mes, las respuestas
  que envías por la API. ZapClaw no les suma margen ([precios][pricing]).
- **La Coexistencia mantiene la app en el teléfono.** Tu equipo sigue respondiendo en la app
  WhatsApp Business mientras tu sistema usa la API en el mismo número. Los mensajes enviados
  desde la app pueden llegar a tu webhook como `message.echo`. Sigue usando la app: Meta
  desconecta un número en Coexistencia tras unos 14 días sin uso.
- **Sin grupos, estados ni canales por la API.** La Cloud API de Meta no admite grupos en
  números con Coexistencia; siguen funcionando en la app WhatsApp Business.
  [MAPPING.md](MAPPING.md#what-has-no-equivalent-on-the-official-api) enumera el resto.
- **Ids de mensaje nuevos.** Los ids de la Cloud API tienen la forma `wamid....`; los ids de
  antes de la migración no se pueden citar en una respuesta. Guarda `data.user_id` como clave
  estable del contacto.
- **Planes.** El plan Free cubre 500 mensajes al mes en un número. Business y Agency son los
  planes de pago: consulta los [precios][pricing].

## Guías de migración

Guías paso a paso en el sitio de ZapClaw:

- **Evolution API**: [Español][mig-evo-es] · [English][mig-evo-en] · [Português][mig-evo-pt]
- **Z-API**: [Español][mig-zapi-es] · [English][mig-zapi-en] · [Português][mig-zapi-pt]
- **WAHA**: [Español][mig-waha-es] · [English][mig-waha-en] · [Português][mig-waha-pt]

Más en el sitio: [API oficial de WhatsApp con ZapClaw][api-lp] ·
[API no oficial u oficial][unofficial] · [ZapClaw o Evolution API][vs-evo] ·
[ZapClaw o Z-API][vs-zapi] · [n8n en la API oficial][n8n] ·
[Requisitos de la Coexistencia][coex] · [Referencia de la API][docs] (en inglés)

## Repositorios relacionados

- [zapclaw/n8n-whatsapp-official-api](https://github.com/zapclaw/n8n-whatsapp-official-api): un
  workflow de n8n listo en la Cloud API con ZapClaw.
- [zapclaw/whatsapp-api-examples](https://github.com/zapclaw/whatsapp-api-examples): ejemplos
  de envío y recepción en varios lenguajes.
- [zapclaw/chatwoot-zapclaw](https://github.com/zapclaw/chatwoot-zapclaw): Chatwoot en la Cloud
  API con el número todavía en el teléfono.

## Pruebas

```sh
npm test
```

El ejecutor de pruebas del propio Node, sin dependencias. Las fixtures son los ejemplos de la
documentación de cada producto; [test/fixtures/SOURCES.md](test/fixtures/SOURCES.md) indica
de dónde sale cada una. Una prueba comprueba que cada campo que escribe un conversor existe en
el payload documentado del producto, para que los conversores nunca inventen nombres de
campo.

## Licencia

[MIT](LICENSE). Evolution API, Z-API, WAHA y WhatsApp son nombres de sus titulares; este
proyecto no está afiliado a ellos ni cuenta con su respaldo.

[home]: https://zapclaw.app/es/?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[register]: https://app.zapclaw.app/register?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[pricing]: https://zapclaw.app/es/pricing.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[docs]: https://zapclaw.app/docs.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[coex]: https://zapclaw.app/es/coexistence-requirements.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[api-lp]: https://zapclaw.app/es/whatsapp-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[unofficial]: https://zapclaw.app/es/unofficial-vs-official-whatsapp-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[vs-evo]: https://zapclaw.app/es/zapclaw-vs-evolution-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[vs-zapi]: https://zapclaw.app/es/zapclaw-vs-z-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[n8n]: https://zapclaw.app/es/n8n-whatsapp-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-evo-en]: https://zapclaw.app/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-evo-pt]: https://zapclaw.app/pt/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-evo-es]: https://zapclaw.app/es/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-zapi-en]: https://zapclaw.app/migrate-z-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-zapi-pt]: https://zapclaw.app/pt/migrate-z-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-zapi-es]: https://zapclaw.app/es/migrate-z-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-waha-en]: https://zapclaw.app/migrate-waha-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-waha-pt]: https://zapclaw.app/pt/migrate-waha-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-waha-es]: https://zapclaw.app/es/migrate-waha-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
