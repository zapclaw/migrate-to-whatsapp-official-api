# Conserva Evolution API y cambia solo el canal

Tus flujos siguen en **Evolution API v2**, sola o con n8n, Typebot o Chatwoot. Solo cambia el
canal: el canal WhatsApp Business de Evolution, hecho para la Cloud API de Meta, habla con
[ZapClaw][home] en lugar de Meta. El número pasa a funcionar en la Cloud API oficial de Meta con
Coexistencia, sigue en la app WhatsApp Business del teléfono, y no necesitas una app propia en
Meta.

[English](README.md) · [Português](README.pt-BR.md) · [Guía paso a paso en el sitio][guide]

| Archivo | Qué es |
| --- | --- |
| [evolution.env](evolution.env) | Las dos líneas de entorno que apuntan Evolution a ZapClaw |
| [create-instance.json](create-instance.json) | El cuerpo de `POST /instance/create` para la integración `WHATSAPP-BUSINESS` |
| [Caddyfile](Caddyfile) | Un sitio de Caddy que protege la dirección del webhook de Evolution |
| [nginx.conf](nginx.conf) | La misma protección para nginx |

## Lo que necesitas

- Evolution API v2 (probada con la 2.3.8 en un número real), accesible por HTTPS detrás de un
  proxy inverso.
- Una [cuenta en ZapClaw][register] con el número conectado ([requisitos][coex]) y una clave de
  API creada en el panel.

## 1. Apunta Evolution a ZapClaw

Agrega las líneas de [evolution.env](evolution.env) al entorno de Evolution y reinícialo:

```sh
WA_BUSINESS_URL=https://api.zapclaw.app
WA_BUSINESS_VERSION=v25.0
```

Evolution arma cada llamada a la Cloud API con esos dos valores, así que los envíos, las subidas
y las descargas de multimedia pasan a ir a ZapClaw, que los entrega a Meta para el número.

## 2. Crea la instancia

Conectar el número a ZapClaw desvincula los dispositivos de la cuenta, así que una instancia
antigua de Evolution en modo Baileys pierde su sesión. Bórrala y crea la nueva con el mismo
nombre, para que tus flujos sigan llamando a las mismas rutas:

```sh
curl -X POST https://tu-host-evolution/instance/create \
  -H "apikey: $EVOLUTION_API_KEY" \
  -H "Content-Type: application/json" \
  -d @create-instance.json
```

En [create-instance.json](create-instance.json), `number` es el **Phone Number ID** del número y
`businessId` su **WABA ID**, los dos en la tarjeta del número en el panel de ZapClaw, con botón
de copiar. `token` es tu **clave de API de ZapClaw**.

## 3. Envía el webhook a Evolution

En el panel de ZapClaw, abre **Webhook**, elige **Formato Meta** y escribe la dirección del
webhook de Evolution, protegida como en el paso 4:
`https://tu-host-evolution/<aleatorio>/webhook/meta`.

ZapClaw envía ahí el cuerpo del webhook de la propia Meta, un cambio por solicitud: los mensajes
recibidos y las actualizaciones de estado, firmados con `X-Hub-Signature-256` y la clave que
muestra el panel. Los mensajes que tu equipo escribe en la app WhatsApp Business no se envían,
porque Evolution no sabe leerlos. Cada entrega aparece en los registros del panel.

## 4. Protege la dirección del webhook

Evolution API no comprueba el encabezado `X-Hub-Signature-256`, así que quien conozca la
dirección de su webhook puede publicar mensajes falsos. Publica el webhook solo con un tramo
aleatorio largo y cierra la ruta sin él:

```sh
openssl rand -hex 24
```

Pon el resultado en lugar de `CHANGE_ME_LONG_RANDOM` en el [Caddyfile](Caddyfile) o en
[nginx.conf](nginx.conf), y da a ZapClaw la dirección con él. Guárdalo como una contraseña; si
se filtra, genera otro y actualiza los dos lugares.

## 5. Prueba

Escribe al número desde otro teléfono, comprueba que el mensaje llega a Evolution y a tu flujo,
y responde desde él.

## Lo que pasa

| | A través de ZapClaw |
| --- | --- |
| Envío de texto, respuestas, reacciones, ubicaciones, contactos, imágenes, video, documentos, audio, botones, listas y plantillas aprobadas | Sí |
| Recepción de mensajes y de actualizaciones de estado (enviado, entregado, leído), incluidos los toques en botones e ítems de lista | Sí, con el destino Formato Meta |
| Subida de multimedia y descarga de la multimedia de los mensajes recibidos | Sí, para todos los números de la cuenta |
| Crear, editar o borrar plantillas, cambiar el perfil de la empresa | No: usa el [panel o la API][docs] |
| Mensajes escritos en la app WhatsApp Business | No se envían a Evolution |
| Grupos | No: la Cloud API de Meta no admite grupos en números con Coexistencia; siguen en la app |

**Audio que envías.** El canal WhatsApp Business de Evolution envía el audio como archivo de
audio, nunca como mensaje de voz: llega con un ícono naranja de auriculares en lugar de tu foto de
perfil, como una nota de voz reenviada.

**Archivos que recibes.** El canal WhatsApp Business de Evolution los deja fuera de su propio
webhook, incluso con `base64` activado. Un flujo obtiene el archivo con
`POST /chat/getBase64FromMediaMessage/{instance}`, pasando el mensaje que recibió en
`messages.upsert`, y Evolution lo descarga a través de ZapClaw. Con S3 o MinIO activado en
Evolution, guarda cada archivo en cuanto llega.

**Envíos rechazados.** Un envío rechazado por el límite del plan o por el límite de un cliente
vuelve en el formato de error de Meta (código `131042` o `80007`), con el código propio de ZapClaw
en `error_data.details`. Evolution responde a tu llamada de envío con estado 201 y ese objeto de
error en el cuerpo, como hace con cualquier error de Meta, así que el flujo revisa el `code` del
cuerpo.

Fuera de la ventana de 24 horas desde el último mensaje del contacto, y para escribir primero,
Meta solo acepta una plantilla aprobada.

[home]: https://zapclaw.app/es/?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[register]: https://app.zapclaw.app/register?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[coex]: https://zapclaw.app/es/coexistence-requirements.html?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[docs]: https://zapclaw.app/docs.html?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[guide]: https://zapclaw.app/es/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel#keep-evolution
