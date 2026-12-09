# Migrate from Evolution API, Z-API or WAHA to the WhatsApp official API

Move a WhatsApp bot, CRM or automation written for **Evolution API v2**, **Z-API** or
**WAHA** to **Meta's WhatsApp Cloud API** through [ZapClaw][home], and keep the number in
the WhatsApp Business app on the phone with Coexistence. This repository gives you:

- **[MAPPING.md](MAPPING.md)**: the text, media and template send fields and the main webhook
  fields of the three products next to ZapClaw's, read from their own docs and source on
  2026-10-15, plus a plain list of what has no equivalent on the official API.
- **A small Node.js library** (18 or later, no dependencies) that converts a send request
  written for each product into a ZapClaw call, and a ZapClaw webhook into the fields a flow
  written for that product reads.
- **A shim** that sits between your flow and ZapClaw, so the flow can keep its calls while
  you rewrite it at your own pace.
- **[keep-evolution-api](keep-evolution-api/)**: or keep Evolution API itself and switch only
  its WhatsApp Business channel to the official API, with the environment lines, the instance
  body and a reverse proxy that protects its webhook.

**[Start free][register]** · [Migration guides](#migration-guides) · [Pricing][pricing] ·
[Português](README.pt-BR.md) · [Español](README.es.md)

## In short

Sending a message:

| | Evolution API v2 | Z-API | WAHA | ZapClaw |
| --- | --- | --- | --- | --- |
| Text | `POST /message/sendText/{instance}` with `number`, `text` | `POST /instances/{id}/token/{token}/send-text` with `phone`, `message` | `POST /api/sendText` with `session`, `chatId`, `text` | `POST /api/v1/send/text` with `from`, `to`, `text` |
| Image by URL | `/message/sendMedia/{instance}` with `mediatype: "image"`, `media`, `caption` | `/send-image` with `image`, `caption` | `/api/sendImage` with `file.url`, `caption` | `/api/v1/send/media` with `type: "image"`, `link`, `caption` |
| Document by URL | `mediatype: "document"`, `media`, `fileName` | `/send-document/{extension}` with `document`, `fileName` | `/api/sendFile` with `file.url`, `file.filename` | `type: "document"`, `link`, `filename` |
| Reply to a message | `quoted.key.id` | `messageId` | `reply_to` | `replyTo` |
| Auth | `apikey` header | id and token in the path, `Client-Token` header | `X-Api-Key` header | `X-API-Key` header |

Reading an incoming message from the webhook:

| | Evolution API v2 (`messages.upsert`) | Z-API (`ReceivedCallback`) | WAHA (`message`) | ZapClaw (`message.received`) |
| --- | --- | --- | --- | --- |
| Sender | `data.key.remoteJid` | `phone` | `payload.from` | `data.from` |
| Text | `data.message.conversation` | `text.message` | `payload.body` | `data.text.body` |
| Message id | `data.key.id` | `messageId` | `payload.id` | `data.message_id` |
| Contact name | `data.pushName` | `senderName` | engine specific | `data.contact_name` |
| Image link | `data.message.mediaUrl` | `image.imageUrl` | `payload.media.url` | `data.image.media_url` |
| Signature | none by default | none documented | `X-Webhook-Hmac` (SHA-512, optional) | `X-ZapClaw-Signature` (HMAC-SHA256) |

The full tables, with statuses, captions, file names, voice notes, buttons and sources, are in
[MAPPING.md](MAPPING.md).

## The library

```sh
npm install github:zapclaw/migrate-to-whatsapp-official-api
```

Or copy the `src/` folder: it has no dependencies.

### Convert a send call

```js
const { evolution } = require('migrate-to-whatsapp-official-api');

const sendHello = async () => {
  const call = evolution.toZapClawSend(
    { path: '/message/sendText/my-instance', body: { number: '15550100002', text: 'Hello' } },
    { from: '15550100001' } // your number connected to ZapClaw
  );
  // { method: 'POST', path: '/api/v1/send/text',
  //   body: { from: '15550100001', to: '15550100002', text: 'Hello' }, dropped: [] }

  const res = await fetch('https://api.zapclaw.app' + call.path, {
    method: call.method,
    headers: { 'Content-Type': 'application/json', 'X-API-Key': process.env.ZAPCLAW_API_KEY },
    body: JSON.stringify(call.body),
  });
  return res.json(); // { message: { id, wamid, status, ... } }
};
```

`zapi.toZapClawSend` and `waha.toZapClawSend` work the same way. Pass the body alone or
`{ path, body }`; the path settles cases a body cannot, such as WAHA's `sendFile` (always a
document) or Z-API's document extension. Fields with no ZapClaw equivalent (delays,
mentions, view once) are listed in `dropped`. What cannot be sent at all throws a
`MigrationError` with a `code`, for example `GROUP_NOT_SUPPORTED` or `BASE64_MEDIA`.

### Receive a ZapClaw webhook in your old format

```js
const http = require('node:http');
const { zapi, verifyZapClawSignature } = require('migrate-to-whatsapp-official-api');

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);

  // Verify the raw bytes, before parsing.
  if (!verifyZapClawSignature(raw, req.headers['x-zapclaw-signature'], process.env.ZAPCLAW_WEBHOOK_SECRET)) {
    res.writeHead(401).end();
    return;
  }

  const callback = zapi.fromZapClawWebhook(JSON.parse(raw));
  if (callback) await handleReceivedCallback(callback); // the code you already have
  res.writeHead(200).end();
}).listen(3000);
```

`fromZapClawWebhook` returns `null` for events the old product has no counterpart for. It
keeps the original ZapClaw body under `zapclaw` (turn that off with
`{ includeOriginal: false }`), for the fields the old shape has no place for, for example
`zapclaw.data.user_id`. A failed send reaches a Z-API flow as a `DeliveryCallback` with
`error`, the way Z-API reports one.

Media links in ZapClaw webhooks need your API key. `fetchMedia` downloads them, and only
ever sends the key to `api.zapclaw.app`:

```js
const { fetchMedia } = require('migrate-to-whatsapp-official-api');
// inside an async function, for a Z-API callback with an image:
const { buffer, contentType, base64 } = await fetchMedia(callback.image.imageUrl, {
  apiKey: process.env.ZAPCLAW_API_KEY,
});
```

### Reference

| Function | What it does |
| --- | --- |
| `evolution`, `zapi`, `waha` `.toZapClawSend(request, { from })` | Returns `{ method, path, body, dropped }` for ZapClaw's REST API. Throws `MigrationError` |
| `evolution`, `zapi`, `waha` `.fromZapClawWebhook(body, options)` | Returns the old product's webhook body, or `null`. Options: `instance` (Evolution), `instanceId` (Z-API), `session` (WAHA), `includeOriginal` |
| `evolution`, `zapi` `.fromZapClawSendResponse(json)` | Shapes ZapClaw's send answer like the old one (`key.id`, `messageId`), with the Cloud API id |
| `verifyZapClawSignature(raw, header, secret)` | Checks `X-ZapClaw-Signature` in constant time |
| `fetchMedia(url, { apiKey })` | Downloads a `media_url`; returns `{ buffer, contentType, base64 }` |
| `createShim(config)` | An HTTP handler for the shim below |

Error codes: `MISSING_FROM`, `MISSING_RECIPIENT`, `INVALID_NUMBER`, `GROUP_NOT_SUPPORTED`,
`CHANNEL_NOT_SUPPORTED`, `STATUS_NOT_SUPPORTED`, `LID_NOT_SUPPORTED`, `MISSING_TEXT`,
`TEXT_TOO_LONG`, `MISSING_MEDIA`, `BASE64_MEDIA`, `MEDIA_NOT_HTTPS`,
`UNSUPPORTED_MEDIA_TYPE`, `MISSING_TEMPLATE`, `UNKNOWN_ENDPOINT`, `UNSUPPORTED_ENDPOINT`,
`UNKNOWN_REQUEST`, `INVALID_REQUEST`.

## The shim: keep the flow, change the base URL

[`examples/shim-server.js`](examples/shim-server.js) runs a small server that accepts the old
product's send calls and answers in its shape, and turns ZapClaw's signed webhooks into the
old webhook body for your flow.

```sh
PRODUCT=evolution \
ZAPCLAW_API_KEY=zc_live_... \
ZAPCLAW_FROM=15550100001 \
SHIM_TOKEN=a-long-random-string \
ZAPCLAW_WEBHOOK_SECRET=... \
FORWARD_TO=https://your-flow.example.com/webhook \
node examples/shim-server.js
```

1. Point the flow's base URL at the shim. It keeps sending its credential where the old API
   expected it (`apikey` for Evolution, the token in the path or `Client-Token` for Z-API,
   `X-Api-Key` for WAHA), with `SHIM_TOKEN` as the value.
2. In the ZapClaw dashboard, set the webhook URL to `https://<shim>/zapclaw/webhook`.
3. A refusal from ZapClaw (for example `422` outside the 24 hour window) reaches the flow
   unchanged, and a flow that answers with an error makes the shim answer `502`, so ZapClaw
   tries the delivery again.
4. A `202` with `code: "DELIVERY_INDETERMINATE"` also reaches the flow unchanged, with its
   `warning`: Meta left delivery unknown. Do not send it again, or send it again with the same
   `Idempotency-Key` header, which the shim passes to ZapClaw.

The shim converts the calls the library converts: text and media, and Evolution's
templates. Every other call answers `400` with a code, so location, contact cards and
reactions go straight to ZapClaw's API (`/api/v1/send/location`, `/send/contacts`,
`/send/reaction`).

Serve it over https, and treat it as a bridge for the move rather than the place to stay:
it holds your ZapClaw API key, and new flows are simpler written straight against ZapClaw's API.

## What changes on the official API

- **Templates outside 24 hours.** A free-form message goes only within 24 hours of the
  contact's last message. Outside that window, and to write first, you send an approved
  template (`POST /api/v1/send/template`). Meta bills you directly for the templates you
  send and, after the first 1,000 free each month per number, for the replies you send
  through the API. ZapClaw never marks that up ([pricing][pricing]).
- **Coexistence keeps the app on the phone.** Your team keeps answering in the WhatsApp
  Business app while your system uses the API on the same number. Messages sent from the app
  can reach your webhook as `message.echo`. Keep using the app: Meta disconnects a
  Coexistence number after about 14 days without it.
- **No groups, status or channels through the API.** Meta's Cloud API does not support
  groups on Coexistence numbers; they keep working in the WhatsApp Business app.
  [MAPPING.md](MAPPING.md#what-has-no-equivalent-on-the-official-api) lists everything else.
- **New message ids.** Cloud API ids look like `wamid....`; ids from before the move cannot be
  quoted. Store `data.user_id` as the durable key of a contact.
- **Plans.** The Free plan covers 500 messages a month on one number. Business and Agency are
  the paid plans: see [pricing][pricing].

## Migration guides

Step by step guides on the ZapClaw site:

- **Evolution API**: [English][mig-evo-en] · [Português][mig-evo-pt] · [Español][mig-evo-es]
- **Z-API**: [English][mig-zapi-en] · [Português][mig-zapi-pt] · [Español][mig-zapi-es]
- **WAHA**: [English][mig-waha-en] · [Português][mig-waha-pt] · [Español][mig-waha-es]

More on the site: [WhatsApp official API through ZapClaw][api-lp] ·
[Unofficial vs official WhatsApp API][unofficial] · [ZapClaw vs Evolution API][vs-evo] ·
[ZapClaw vs Z-API][vs-zapi] · [n8n on the official API][n8n] ·
[Coexistence requirements][coex] · [API reference][docs]

## Related repositories

- [zapclaw/n8n-whatsapp-official-api](https://github.com/zapclaw/n8n-whatsapp-official-api): a
  ready n8n workflow on the Cloud API through ZapClaw.
- [zapclaw/whatsapp-api-examples](https://github.com/zapclaw/whatsapp-api-examples): send and
  receive examples in several languages.
- [zapclaw/chatwoot-zapclaw](https://github.com/zapclaw/chatwoot-zapclaw): Chatwoot on the
  Cloud API with the number still on the phone.

## Tests

```sh
npm test
```

Node's own test runner, no dependencies. The fixtures are the examples from each product's
docs; [test/fixtures/SOURCES.md](test/fixtures/SOURCES.md) says where each one comes from.
A test checks that every field a converter writes exists in the product's documented
payload, so the converters never invent field names.

## License

[MIT](LICENSE). Evolution API, Z-API, WAHA and WhatsApp are names of their owners; this
project is not affiliated with or endorsed by them.

[home]: https://zapclaw.app/?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[register]: https://app.zapclaw.app/register?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[pricing]: https://zapclaw.app/pricing.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[docs]: https://zapclaw.app/docs.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[coex]: https://zapclaw.app/coexistence-requirements.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[api-lp]: https://zapclaw.app/whatsapp-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[unofficial]: https://zapclaw.app/unofficial-vs-official-whatsapp-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[vs-evo]: https://zapclaw.app/zapclaw-vs-evolution-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[vs-zapi]: https://zapclaw.app/zapclaw-vs-z-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[n8n]: https://zapclaw.app/n8n-whatsapp-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-evo-en]: https://zapclaw.app/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-evo-pt]: https://zapclaw.app/pt/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-evo-es]: https://zapclaw.app/es/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-zapi-en]: https://zapclaw.app/migrate-z-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-zapi-pt]: https://zapclaw.app/pt/migrate-z-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-zapi-es]: https://zapclaw.app/es/migrate-z-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-waha-en]: https://zapclaw.app/migrate-waha-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-waha-pt]: https://zapclaw.app/pt/migrate-waha-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
[mig-waha-es]: https://zapclaw.app/es/migrate-waha-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api
