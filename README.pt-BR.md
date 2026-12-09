# Migre da Evolution API, Z-API ou WAHA para a API oficial do WhatsApp

Leve um bot, CRM ou automação de WhatsApp escrito para a **Evolution API v2**, a **Z-API** ou
o **WAHA** para a **WhatsApp Cloud API da Meta** com o [ZapClaw][home], e mantenha o número
no app WhatsApp Business do celular com a Coexistência. Este repositório traz:

- **[MAPPING.md](MAPPING.md)** (em inglês): os campos de envio de texto, mídia e template e os
  principais campos de webhook dos três produtos ao lado do campo equivalente no ZapClaw, lidos na documentação e no código de cada um em
  15/10/2026, e uma lista direta do que não tem equivalente na API oficial.
- **Uma biblioteca Node.js pequena** (versão 18 ou mais nova, sem dependências) que converte
  uma requisição de envio escrita para cada produto numa chamada ao ZapClaw, e um webhook do
  ZapClaw nos campos que um fluxo escrito para aquele produto lê.
- **Um shim** que fica entre o seu fluxo e o ZapClaw, para o fluxo manter as chamadas
  enquanto você reescreve no seu ritmo.
- **[keep-evolution-api](keep-evolution-api/README.pt-BR.md)**: ou mantenha a própria Evolution
  API e troque só o canal WhatsApp Business dela para a API oficial, com as linhas de ambiente,
  o corpo da instância e um proxy reverso que protege o webhook.

**[Comece grátis][register]** · [Guias de migração](#guias-de-migração) · [Preços][pricing] ·
[English](README.md) · [Español](README.es.md)

## Em resumo

Enviar uma mensagem:

| | Evolution API v2 | Z-API | WAHA | ZapClaw |
| --- | --- | --- | --- | --- |
| Texto | `POST /message/sendText/{instance}` com `number`, `text` | `POST /instances/{id}/token/{token}/send-text` com `phone`, `message` | `POST /api/sendText` com `session`, `chatId`, `text` | `POST /api/v1/send/text` com `from`, `to`, `text` |
| Imagem por URL | `/message/sendMedia/{instance}` com `mediatype: "image"`, `media`, `caption` | `/send-image` com `image`, `caption` | `/api/sendImage` com `file.url`, `caption` | `/api/v1/send/media` com `type: "image"`, `link`, `caption` |
| Documento por URL | `mediatype: "document"`, `media`, `fileName` | `/send-document/{extension}` com `document`, `fileName` | `/api/sendFile` com `file.url`, `file.filename` | `type: "document"`, `link`, `filename` |
| Responder a uma mensagem | `quoted.key.id` | `messageId` | `reply_to` | `replyTo` |
| Autenticação | header `apikey` | id e token no caminho, header `Client-Token` | header `X-Api-Key` | header `X-API-Key` |

Ler uma mensagem recebida no webhook:

| | Evolution API v2 (`messages.upsert`) | Z-API (`ReceivedCallback`) | WAHA (`message`) | ZapClaw (`message.received`) |
| --- | --- | --- | --- | --- |
| Remetente | `data.key.remoteJid` | `phone` | `payload.from` | `data.from` |
| Texto | `data.message.conversation` | `text.message` | `payload.body` | `data.text.body` |
| Id da mensagem | `data.key.id` | `messageId` | `payload.id` | `data.message_id` |
| Nome do contato | `data.pushName` | `senderName` | depende da engine | `data.contact_name` |
| Link da imagem | `data.message.mediaUrl` | `image.imageUrl` | `payload.media.url` | `data.image.media_url` |
| Assinatura | nenhuma por padrão | nenhuma documentada | `X-Webhook-Hmac` (SHA-512, opcional) | `X-ZapClaw-Signature` (HMAC-SHA256) |

As tabelas completas, com status, legendas, nomes de arquivo, áudios de voz, botões e fontes,
estão no [MAPPING.md](MAPPING.md).

## A biblioteca

```sh
npm install github:zapclaw/migrate-to-whatsapp-official-api
```

Ou copie a pasta `src/`: ela não tem dependências.

### Converter uma chamada de envio

```js
const { evolution } = require('migrate-to-whatsapp-official-api');

const enviarOla = async () => {
  const call = evolution.toZapClawSend(
    { path: '/message/sendText/minha-instancia', body: { number: '5511999990002', text: 'Olá' } },
    { from: '5511999990001' } // o seu número conectado ao ZapClaw
  );
  // { method: 'POST', path: '/api/v1/send/text',
  //   body: { from: '5511999990001', to: '5511999990002', text: 'Olá' }, dropped: [] }

  const res = await fetch('https://api.zapclaw.app' + call.path, {
    method: call.method,
    headers: { 'Content-Type': 'application/json', 'X-API-Key': process.env.ZAPCLAW_API_KEY },
    body: JSON.stringify(call.body),
  });
  return res.json(); // { message: { id, wamid, status, ... } }
};
```

`zapi.toZapClawSend` e `waha.toZapClawSend` funcionam do mesmo jeito. Passe só o corpo ou
`{ path, body }`; o caminho resolve o que o corpo sozinho não diz, como o `sendFile` do WAHA
(sempre documento) ou a extensão do documento na Z-API. Campos sem equivalente no ZapClaw
(atrasos, menções, visualização única) aparecem em `dropped`. O que não pode ser enviado de
jeito nenhum lança um `MigrationError` com um `code`, por exemplo `GROUP_NOT_SUPPORTED` ou
`BASE64_MEDIA`.

### Receber um webhook do ZapClaw no formato antigo

```js
const http = require('node:http');
const { zapi, verifyZapClawSignature } = require('migrate-to-whatsapp-official-api');

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);

  // Verifique os bytes crus, antes de interpretar o JSON.
  if (!verifyZapClawSignature(raw, req.headers['x-zapclaw-signature'], process.env.ZAPCLAW_WEBHOOK_SECRET)) {
    res.writeHead(401).end();
    return;
  }

  const callback = zapi.fromZapClawWebhook(JSON.parse(raw));
  if (callback) await tratarReceivedCallback(callback); // o código que você já tem
  res.writeHead(200).end();
}).listen(3000);
```

`fromZapClawWebhook` devolve `null` para eventos que o produto antigo não tem. Ele guarda o
corpo original do ZapClaw em `zapclaw` (desligue com `{ includeOriginal: false }`), para os
campos que o formato antigo não tem onde pôr, por exemplo `zapclaw.data.user_id`. Um envio que
falhou chega a um fluxo da Z-API como `DeliveryCallback` com `error`, do jeito que a Z-API
avisa uma falha.

Os links de mídia dos webhooks do ZapClaw pedem a sua chave de API. O `fetchMedia` baixa o
arquivo e só envia a chave para `api.zapclaw.app`:

```js
const { fetchMedia } = require('migrate-to-whatsapp-official-api');
// dentro de uma função async, para um callback da Z-API com imagem:
const { buffer, contentType, base64 } = await fetchMedia(callback.image.imageUrl, {
  apiKey: process.env.ZAPCLAW_API_KEY,
});
```

### Referência

| Função | O que faz |
| --- | --- |
| `evolution`, `zapi`, `waha` `.toZapClawSend(request, { from })` | Devolve `{ method, path, body, dropped }` para a API REST do ZapClaw. Lança `MigrationError` |
| `evolution`, `zapi`, `waha` `.fromZapClawWebhook(body, options)` | Devolve o corpo do webhook do produto antigo, ou `null`. Opções: `instance` (Evolution), `instanceId` (Z-API), `session` (WAHA), `includeOriginal` |
| `evolution`, `zapi` `.fromZapClawSendResponse(json)` | Dá à resposta de envio do ZapClaw o formato antigo (`key.id`, `messageId`), com o id da Cloud API |
| `verifyZapClawSignature(raw, header, secret)` | Confere o `X-ZapClaw-Signature` em tempo constante |
| `fetchMedia(url, { apiKey })` | Baixa um `media_url`; devolve `{ buffer, contentType, base64 }` |
| `createShim(config)` | Um handler HTTP para o shim abaixo |

Códigos de erro: `MISSING_FROM`, `MISSING_RECIPIENT`, `INVALID_NUMBER`,
`GROUP_NOT_SUPPORTED`, `CHANNEL_NOT_SUPPORTED`, `STATUS_NOT_SUPPORTED`, `LID_NOT_SUPPORTED`,
`MISSING_TEXT`, `TEXT_TOO_LONG`, `MISSING_MEDIA`, `BASE64_MEDIA`, `MEDIA_NOT_HTTPS`,
`UNSUPPORTED_MEDIA_TYPE`, `MISSING_TEMPLATE`, `UNKNOWN_ENDPOINT`, `UNSUPPORTED_ENDPOINT`,
`UNKNOWN_REQUEST`, `INVALID_REQUEST`.

## O shim: o fluxo continua igual, só muda a URL base

O [`examples/shim-server.js`](examples/shim-server.js) sobe um servidor pequeno que aceita as
chamadas de envio do produto antigo e responde no formato dele, e transforma os webhooks
assinados do ZapClaw no corpo de webhook antigo para o seu fluxo.

```sh
PRODUCT=evolution \
ZAPCLAW_API_KEY=zc_live_... \
ZAPCLAW_FROM=5511999990001 \
SHIM_TOKEN=uma-string-longa-e-aleatoria \
ZAPCLAW_WEBHOOK_SECRET=... \
FORWARD_TO=https://seu-fluxo.exemplo.com.br/webhook \
node examples/shim-server.js
```

1. Aponte a URL base do fluxo para o shim. Ele continua mandando a credencial onde a API
   antiga esperava (`apikey` na Evolution, o token no caminho ou `Client-Token` na Z-API,
   `X-Api-Key` no WAHA), com o valor de `SHIM_TOKEN`.
2. No painel do ZapClaw, configure a URL do webhook como `https://<shim>/zapclaw/webhook`.
3. Uma recusa do ZapClaw (por exemplo `422` fora da janela de 24 horas) chega ao fluxo sem
   mudança, e um fluxo que responde com erro faz o shim responder `502`, para o ZapClaw tentar
   a entrega de novo.
4. Um `202` com `code: "DELIVERY_INDETERMINATE"` também chega ao fluxo sem mudança, com o
   `warning`: a Meta deixou a entrega incerta. Não envie de novo, ou envie de novo com o mesmo
   cabeçalho `Idempotency-Key`, que o shim repassa ao ZapClaw.

O shim converte as chamadas que a biblioteca converte: texto e mídia, e os templates da
Evolution. Qualquer outra chamada recebe `400` com um código, então localização, cartões de
contato e reações vão direto para a API do ZapClaw (`/api/v1/send/location`,
`/send/contacts`, `/send/reaction`).

Sirva o shim por https e use como ponte para a migração, não como lugar para ficar: ele guarda
a sua chave de API do ZapClaw, e fluxos novos ficam mais simples escritos direto na API do
ZapClaw.

## O que muda na API oficial

- **Templates fora das 24 horas.** Uma mensagem livre só vai dentro de 24 horas da última
  mensagem do contato. Fora dessa janela, e para escrever primeiro, você envia um template
  aprovado (`POST /api/v1/send/template`). A Meta cobra direto de você os templates que você
  envia e, passadas as 1.000 gratuitas por número a cada mês, as respostas enviadas pela API.
  O ZapClaw não cobra margem sobre isso ([preços][pricing]).
- **A Coexistência mantém o app no celular.** A sua equipe continua respondendo no app
  WhatsApp Business enquanto o seu sistema usa a API no mesmo número. As mensagens enviadas
  pelo app podem chegar ao seu webhook como `message.echo`. Continue usando o app: a Meta
  desconecta um número em Coexistência depois de uns 14 dias sem uso.
- **Sem grupos, status nem canais pela API.** A Cloud API da Meta não suporta grupos em
  números com Coexistência; eles continuam funcionando no app WhatsApp Business. O
  [MAPPING.md](MAPPING.md#what-has-no-equivalent-on-the-official-api) lista o resto.
- **Ids de mensagem novos.** Os ids da Cloud API têm o formato `wamid....`; ids de antes da
  migração não podem ser citados numa resposta. Guarde `data.user_id` como a chave estável do
  contato.
- **Planos.** O plano Free cobre 500 mensagens por mês em um número. Business e Agency são os
  planos pagos: veja os [preços][pricing].

## Guias de migração

Guias passo a passo no site do ZapClaw:

- **Evolution API**: [Português][mig-evo-pt] · [English][mig-evo-en] · [Español][mig-evo-es]
- **Z-API**: [Português][mig-zapi-pt] · [English][mig-zapi-en] · [Español][mig-zapi-es]
- **WAHA**: [Português][mig-waha-pt] · [English][mig-waha-en] · [Español][mig-waha-es]

Mais no site: [API oficial do WhatsApp com o ZapClaw][api-lp] ·
[API não oficial ou oficial][unofficial] · [ZapClaw ou Evolution API][vs-evo] ·
[ZapClaw ou Z-API][vs-zapi] · [n8n na API oficial][n8n] ·
[Requisitos da Coexistência][coex] · [Referência da API][docs] (em inglês)

## Repositórios relacionados

- [zapclaw/n8n-whatsapp-official-api](https://github.com/zapclaw/n8n-whatsapp-official-api): um
  workflow pronto do n8n na Cloud API com o ZapClaw.
- [zapclaw/whatsapp-api-examples](https://github.com/zapclaw/whatsapp-api-examples): exemplos
  de envio e recebimento em várias linguagens.
- [zapclaw/chatwoot-zapclaw](https://github.com/zapclaw/chatwoot-zapclaw): Chatwoot na Cloud
  API com o número ainda no celular.

## Testes

```sh
npm test
```

O executor de testes do próprio Node, sem dependências. As fixtures são os exemplos da
documentação de cada produto; o [test/fixtures/SOURCES.md](test/fixtures/SOURCES.md) diz de
onde vem cada uma. Um teste confere que todo campo escrito por um conversor existe no payload
documentado do produto, para os conversores nunca inventarem nomes de campo.

## Licença

[MIT](LICENSE). Evolution API, Z-API, WAHA e WhatsApp são nomes dos seus donos; este projeto
não tem vínculo com eles nem o apoio deles.

[home]: https://zapclaw.app/pt/?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[register]: https://app.zapclaw.app/register?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[pricing]: https://zapclaw.app/pt/pricing.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[docs]: https://zapclaw.app/docs.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[coex]: https://zapclaw.app/pt/coexistence-requirements.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[api-lp]: https://zapclaw.app/pt/whatsapp-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[unofficial]: https://zapclaw.app/pt/unofficial-vs-official-whatsapp-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[vs-evo]: https://zapclaw.app/pt/zapclaw-vs-evolution-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[vs-zapi]: https://zapclaw.app/pt/zapclaw-vs-z-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[n8n]: https://zapclaw.app/pt/n8n-whatsapp-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-evo-en]: https://zapclaw.app/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-evo-pt]: https://zapclaw.app/pt/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-evo-es]: https://zapclaw.app/es/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-zapi-en]: https://zapclaw.app/migrate-z-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-zapi-pt]: https://zapclaw.app/pt/migrate-z-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-zapi-es]: https://zapclaw.app/es/migrate-z-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-waha-en]: https://zapclaw.app/migrate-waha-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-waha-pt]: https://zapclaw.app/pt/migrate-waha-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-waha-es]: https://zapclaw.app/es/migrate-waha-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
