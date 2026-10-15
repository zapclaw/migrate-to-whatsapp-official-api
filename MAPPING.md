# Field mapping: Evolution API v2, Z-API and WAHA to the WhatsApp Cloud API through ZapClaw

Every row below was read from the product's own documentation or source code on
**2026-10-15**. The sources are listed under each product. When a product changes, its
table is the one to check again.

How to read the tables: the left column is what your flow sends or reads today, the right
column is where the same thing lives in ZapClaw. ZapClaw paths in the webhook tables are
paths in the JSON body ZapClaw posts to your URL. Unless a row says otherwise, the
converters in [`src/`](src/) do exactly what the row says.

Contents: [ZapClaw](#zapclaw-the-target) · [Evolution API v2](#evolution-api-v2) ·
[Z-API](#z-api) · [WAHA](#waha) · [No equivalent](#what-has-no-equivalent-on-the-official-api) ·
[Sources](#sources)

## ZapClaw, the target

| What | ZapClaw |
| --- | --- |
| Base URL | `https://api.zapclaw.app` |
| Auth | `X-API-Key: zc_live_...` header, a key created in the dashboard; it sends from any number of the account |
| Sender | `from` in the body: the connected number, E.164 digits. One key can send from several numbers |
| Recipient | `to`: E.164 digits, no `+`, no `@...` suffix; or a BSUID (`data.user_id`, such as `BR.1A2B3C...`), passed as it is |
| Text | `POST /api/v1/send/text` with `from`, `to`, `text` (up to 4096 characters), optional `previewUrl`, `replyTo` |
| Media | `POST /api/v1/send/media` with `from`, `to`, `type` (`image`, `video`, `audio`, `document`, `sticker`), `link` (public https URL) or `mediaId` (from `POST /api/v1/media`), optional `caption` (image, video, document), `filename` (document), `replyTo` |
| Template | `POST /api/v1/send/template` with `from`, `to`, `templateName`, `language` (default `pt_BR`, so pass yours), `components` (Meta's format), optional `replyTo` |
| Reply (quote) | `replyTo`: the Cloud API id (`wamid....`) of the quoted message |
| Answer | `201` with `{ "message": { "id", "wamid", "status", ... } }`. `wamid` is the WhatsApp message id. A `202` with `code: "DELIVERY_INDETERMINATE"` means Meta left delivery unknown: do not send again, or send again with the same `Idempotency-Key` |
| Retry safety | optional `Idempotency-Key` header: a repeat inside 10 minutes returns the first answer instead of sending twice |
| Webhook | one URL for all your numbers, set in the dashboard. Events: `message.received`, `message.status`, `message.echo` (opt-in: messages you send from the WhatsApp Business app), `account.<field>` |
| Webhook auth | `X-ZapClaw-Signature: sha256=<hex HMAC-SHA256 of the raw body, keyed with your signing secret>`; also `X-ZapClaw-Event`, `X-ZapClaw-Delivery`, and `X-ZapClaw-Redelivery` on a manual replay |
| Webhook retries | 3 attempts (at 0 s, 30 s and 120 s); any 2xx counts as delivered |
| Inbound media | `data.<type>.media_url`, downloaded with the same `X-API-Key` header. No base64 in the payload. Meta keeps media for around 30 days, then the download answers `410` |

A `message.received` body, from ZapClaw's docs:

```json
{
  "event": "message.received",
  "sequence": 1042,
  "timestamp": "2026-05-21T14:00:00.000Z",
  "data": {
    "from": "5511888888888",
    "user_id": "BR.1A2B3C4D5E6F7G8H9I0J",
    "contact_name": "Maria Silva",
    "contact_username": "maria_lima",
    "message_id": "wamid.HBg...",
    "type": "text",
    "timestamp": "1747836000",
    "text": { "body": "Hello" }
  },
  "account": {
    "phone_number_id": "964283400112599",
    "display_name": "My Business",
    "display_phone_number": "+1 555 161-7409"
  }
}
```

`data.user_id` is Meta's business scoped user id (BSUID): the durable key for a contact,
since a contact who adopts a WhatsApp username may arrive with `data.from` set to `null`.

## Evolution API v2

### Send

| What | Evolution API v2 | ZapClaw |
| --- | --- | --- |
| Text endpoint | `POST {server}/message/sendText/{instanceName}` | `POST /api/v1/send/text` |
| Media endpoint | `POST {server}/message/sendMedia/{instanceName}` (also `/sendWhatsAppAudio`, `/sendSticker`, `/sendPtv`) | `POST /api/v1/send/media` |
| Template endpoint | `POST {server}/message/sendTemplate/{instanceName}` | `POST /api/v1/send/template` |
| Auth | `apikey` header, global or per instance | `X-API-Key` header |
| Sender | the instance in the path | `from` |
| Recipient | `number`: `5511999999999` | `to`: `5511999999999` (the converter also reads a `...@s.whatsapp.net` JID) |
| Text | `text` (the 2.3.7 validator); the docs site's schema shows `textMessage.text` | `text` |
| Link preview | `linkPreview` | `previewUrl` |
| Reply | `quoted.key.id` (plus `quoted.message`) | `replyTo` (a `wamid` only) |
| Media type | `mediatype`: `image`, `video`, `audio`, `document` (`ptv` on `/sendPtv`) | `type` (`ptv` becomes `video`) |
| Media source | `media`: URL or base64 (JSON body); the docs site also shows a multipart upload | `link` (https URL) or `mediaId` after `POST /api/v1/media` |
| Caption | `caption` | `caption` (image, video, document) |
| File name | `fileName` | `filename` (document) |
| Mime type | `mimetype` | no such field on ZapClaw's media send |
| Voice note | `/sendWhatsAppAudio` with `audio` | `type: "audio"` |
| Sticker | `/sendSticker` with `sticker` | `type: "sticker"` (WebP) |
| Template | `name`, `language`, `components` | `templateName`, `language`, `components` |
| Typing delay, mentions | `delay`, `mentioned`, `mentionsEveryOne`, `presence` | none (see `POST /api/v1/send/typing` for a typing indicator on a received message) |
| Send answer | `key.id`, `key.remoteJid`, `status` | `message.wamid`, `message.to`, `message.status` |

### Webhook

Evolution posts `{ event, instance, data, destination, date_time, sender, server_url, apikey }`;
the fields of `data` below are those of a `messages.upsert` event.

| What | Evolution `messages.upsert` | ZapClaw `message.received` |
| --- | --- | --- |
| Event name | `event: "messages.upsert"` | `event: "message.received"` (also the `X-ZapClaw-Event` header) |
| Which number got it | `instance` (name), `sender` (`<number>@s.whatsapp.net`) | `account.phone_number_id`, `account.display_phone_number` |
| Sender | `data.key.remoteJid`: `5511912345678@s.whatsapp.net` | `data.from`: `5511912345678` (and `data.user_id`) |
| Sent by you | `data.key.fromMe: true` | a separate event, `message.echo`, with `data.to` |
| Message id | `data.key.id` | `data.message_id` (a `wamid`) |
| Contact name | `data.pushName` | `data.contact_name` |
| Time | `data.messageTimestamp` (seconds, number) | `data.timestamp` (seconds, string) |
| Type | `data.messageType`: `conversation`, `imageMessage`, `audioMessage`, `videoMessage`, `documentMessage`, `stickerMessage` | `data.type`: `text`, `image`, `audio`, `video`, `document`, `sticker`, `interactive`, `button`, `location`, ... |
| Text | `data.message.conversation` | `data.text.body` |
| Media link | `data.message.mediaUrl` (with S3/MinIO storage on) or `data.message.base64` (with base64 on) | `data.<type>.media_url` (needs `X-API-Key`) |
| Mime type | `data.message.imageMessage.mimetype` | `data.image.mime_type` |
| Caption | `data.message.imageMessage.caption` | `data.image.caption` |
| File name | `data.message.documentMessage.fileName` | `data.document.filename` |
| Voice note | `data.message.audioMessage.ptt` | `data.audio.voice` |
| Quoted message | `data.contextInfo.stanzaId` | `data.context.id` |
| Delivery status | `messages.update`: `data.keyId`, `data.status` = `PENDING`, `SERVER_ACK`, `DELIVERY_ACK`, `READ`, `PLAYED`, `ERROR` | `message.status`: `data.message_id`, `data.status` = `sent`, `delivered`, `read`, `failed` |
| Request auth | none by default; optional custom `headers`, and a `jwt_key` header becomes a signed `Authorization: Bearer` JWT | `X-ZapClaw-Signature` (HMAC-SHA256) |

What `evolution.fromZapClawWebhook` builds: `messages.upsert` (from `message.received`, and from
`message.echo` with `fromMe: true`) and `messages.update` (from `message.status`). Button and
list replies arrive as `conversation` with the button or row title. `data.message.base64` is
never filled; download it with `fetchMedia`. `contextInfo.quotedMessage` is not available:
ZapClaw sends the quoted id, not the quoted content.

Evolution API can also run on Meta's Cloud API itself (an instance with the
`WHATSAPP-BUSINESS` integration and your own Meta app and token); this library is about moving
an instance on Baileys (integration `WHATSAPP-BAILEYS`), which Evolution's docs describe as
based on WhatsApp Web.

## Z-API

### Send

| What | Z-API | ZapClaw |
| --- | --- | --- |
| Text endpoint | `POST https://api.z-api.io/instances/{instanceId}/token/{token}/send-text` | `POST /api/v1/send/text` |
| Media endpoints | `.../send-image`, `.../send-video`, `.../send-audio`, `.../send-sticker`, `.../send-document/{extension}` | `POST /api/v1/send/media` |
| Auth | instance id and token in the path; optional `Client-Token` header (account security token) | `X-API-Key` header |
| Recipient | `phone`: `5511999999999` (or a group id) | `to` |
| Text | `message` | `text` |
| Image, video, audio, sticker | `image`, `video`, `audio`, `sticker`: link or base64 | `type` plus `link` (https) or `mediaId` |
| Document | `document`: link or base64; extension in the path; `fileName` (display name) | `type: "document"`, `link`, `filename` (the converter appends the path extension) |
| Caption | `caption` | `caption` (image, video, document) |
| Reply | `messageId` (on text and media sends) | `replyTo` (a `wamid` only) |
| Delays | `delayMessage`, `delayTyping` | none |
| View once | `viewOnce` | none |
| Edit a sent message | `editMessageId`, `editImageMessageId`, ... | none |
| Send answer | `zaapId`, `messageId`, `id` | `message.id`, `message.wamid` |

### Webhook

| What | Z-API `ReceivedCallback` | ZapClaw `message.received` |
| --- | --- | --- |
| Event | `type: "ReceivedCallback"` | `event: "message.received"` |
| Which number got it | `instanceId`, `connectedPhone` | `account.phone_number_id`, `account.display_phone_number` |
| Sender | `phone` | `data.from` (and `data.user_id`) |
| Sent by you | `fromMe: true` (with "notify sent by me" on) | `message.echo`, with `data.to` |
| Message id | `messageId` | `data.message_id` |
| Contact name | `senderName`, `chatName` | `data.contact_name` |
| Time | `momment` (milliseconds) | `data.timestamp` (seconds, string) |
| Text | `text.message` | `data.text.body` |
| Image | `image.imageUrl`, `image.mimeType`, `image.caption` | `data.image.media_url`, `data.image.mime_type`, `data.image.caption` |
| Audio | `audio.audioUrl`, `audio.ptt` | `data.audio.media_url`, `data.audio.voice` |
| Video | `video.videoUrl`, `video.caption` | `data.video.media_url`, `data.video.caption` |
| Document | `document.documentUrl`, `document.fileName`, `document.title` | `data.document.media_url`, `data.document.filename`, `data.document.caption` |
| Sticker | `sticker.stickerUrl` | `data.sticker.media_url` |
| Location | `location.latitude`, `location.longitude`, `location.address` | `data.location.latitude`, `data.location.longitude`, `data.location.address`, `data.location.name` |
| Button reply | `buttonsResponseMessage.buttonId`, `buttonsResponseMessage.message` | `data.interactive.button_reply.id`, `.title` (template buttons: `data.button.payload`, `.text`) |
| List reply | `listResponseMessage.selectedRowId`, `listResponseMessage.title` | `data.interactive.list_reply.id`, `.title`, `.description` |
| Quoted message | `referenceMessageId` | `data.context.id` |
| Group | `isGroup`, `participantPhone` | always a one to one chat |
| Media storage | Z-API keeps files 30 days | Meta keeps media for around 30 days; download with `X-API-Key` |
| Status | `MessageStatusCallback`: `ids`, `status` = `SENT`, `RECEIVED`, `READ`, `READ_BY_ME`, `PLAYED` | `message.status`: `data.message_id`, `data.status` = `sent`, `delivered`, `read`, `failed` |
| Send result | `DeliveryCallback` (the "On send" webhook): `phone`, `zaapId`, `messageId`, `momment`; `error` only when the send failed | `message.status` with `sent`, or `failed` with Meta's reason in `data.errors` |

What `zapi.fromZapClawWebhook` builds: `ReceivedCallback` (from `message.received`, and from
`message.echo` with `fromMe: true`), `MessageStatusCallback` (sent, delivered and read) and
`DeliveryCallback` with `error` (failed). Z-API reports a failed send in DeliveryCallback
`error`; its status callback has no failed value. The `error` text is Meta's title for the
failure, and the code stays at `zapclaw.data.errors[0].code`. `zaapId` is `null` there,
because ZapClaw's status carries the Cloud API id only: match it by `messageId`. A send that
succeeds arrives as `MessageStatusCallback` with `SENT`, not as a DeliveryCallback. The
document caption stays at `zapclaw.data.document.caption`, since Z-API's received document
has no caption field.

## WAHA

### Send

| What | WAHA | ZapClaw |
| --- | --- | --- |
| Text endpoint | `POST {server}/api/sendText` | `POST /api/v1/send/text` |
| Media endpoints | `/api/sendImage`, `/api/sendVideo`, `/api/sendVoice`, `/api/sendSticker`, `/api/sendFile` | `POST /api/v1/send/media` with `type` `image`, `video`, `audio`, `sticker`, `document` |
| Auth | `X-Api-Key` header (or `x-api-key` query parameter) | `X-API-Key` header |
| Sender | `session` | `from` |
| Recipient | `chatId`: `12132132130@c.us` (also `@g.us`, `@lid`, `@newsletter`, `status@broadcast`) | `to`: `12132132130` |
| Text | `text` | `text` |
| Link preview | `linkPreview` (`linkPreviewHighQuality`) | `previewUrl` |
| Reply | `reply_to`: `false_11111111111@c.us_AAAA...` | `replyTo` (a `wamid` only) |
| Media source | `file.url` or `file.data` (base64), `file.mimetype` | `link` (https) or `mediaId` |
| File name | `file.filename` | `filename` (document) |
| Caption | `caption` | `caption` (image, video, document) |
| Format conversion | `convert` (voice and video), `asNote` (round video) | none: send a format WhatsApp accepts |
| Mentions | `mentions` | none |

### Webhook

WAHA posts `{ id, timestamp, event, session, metadata, me, payload, environment, engine }`.

| What | WAHA `message` | ZapClaw `message.received` |
| --- | --- | --- |
| Event | `event: "message"` (`message.any` includes your own) | `event: "message.received"` (`message.echo` for your own, from the app) |
| Which number got it | `session`, `me.id` | `account.phone_number_id`, `account.display_phone_number` |
| Sender | `payload.from`: `11111111111@c.us` | `data.from`: `11111111111` |
| Sent by you | `payload.fromMe` | `message.echo` |
| Message id | `payload.id`: `true_11111111111@c.us_AAAA...` | `data.message_id` (a `wamid`) |
| Contact name | not in the documented payload (engine specific `_data`) | `data.contact_name` |
| Time | `payload.timestamp` (seconds) | `data.timestamp` (seconds, string) |
| Text | `payload.body` (the caption, on media) | `data.text.body`, or `data.<type>.caption` |
| Has media | `payload.hasMedia` | `data.type` is `image`, `audio`, `video`, `document` or `sticker` |
| Media link | `payload.media.url` (needs `X-Api-Key`) | `data.<type>.media_url` (needs `X-API-Key`) |
| Mime type | `payload.media.mimetype` | `data.<type>.mime_type` |
| File name | `payload.media.filename` | `data.document.filename` |
| Quoted message | `payload.replyTo.id` | `data.context.id` |
| Status | `message.ack`: `payload.ackName` = `ERROR`, `PENDING`, `SERVER`, `DEVICE`, `READ`, `PLAYED` | `message.status`: `data.status` = `failed`, `sent`, `delivered`, `read` |
| Request auth | optional HMAC: `X-Webhook-Hmac` (SHA-512) and `X-Webhook-Hmac-Algorithm` | `X-ZapClaw-Signature` (HMAC-SHA256) |

What `waha.fromZapClawWebhook` builds: `message` (from `message.received`), `message.any`
(from `message.echo`, `fromMe: true`) and `message.ack` (from `message.status`, `failed`
becomes `ERROR`). The envelope has no `id`, `engine` or `environment`: they describe a WAHA
server, and there is none.

## What has no equivalent on the official API

Said plainly, so nothing surprises you after the switch. Items marked *ZapClaw* are what
ZapClaw's API offers; the rest are rules of Meta's Cloud API that ZapClaw documents.

- **Groups.** Meta's Cloud API does not support groups on Coexistence numbers (they keep
  working in the WhatsApp Business app). Sending to a group and receiving group messages
  through the API both stop. The converters refuse `@g.us` and `-group` recipients with
  `GROUP_NOT_SUPPORTED`.
- **Free-form messages at any time.** A text or media message goes only within 24 hours of
  the contact's last message to you. Outside that window ZapClaw answers `422` with
  `meta_code: 131047`, and the way back in is an approved template.
- **Writing first without a template.** The first message to a contact who has not written
  in the last 24 hours must be an approved template, created in the dashboard or with
  `POST /api/v1/send/templates`. Meta bills you directly for the templates you send and,
  after the first 1,000 free each month per number, for the replies you send through the
  API. ZapClaw never marks that up.
- **Status (stories), channels and broadcast lists.** *ZapClaw* has no endpoint for them; the
  converters refuse `status@broadcast` and `@newsletter`.
- **View once, ephemeral messages and calls.** Meta turns view once and ephemeral messages
  off in one to one chats. Voice and video calls keep working in the WhatsApp Business app,
  but the Cloud API does not support them on Coexistence numbers.
- **Editing or deleting a sent message, polls, mentions, presence (online, recording),
  delays before sending, labels, archiving chats, checking whether a number has
  WhatsApp, reading contacts' profile pictures.** *ZapClaw* has no endpoint for them.
- **Location, contact cards and reactions through the converters.** *ZapClaw* sends them
  (`POST /api/v1/send/location`, `/send/contacts` and `/send/reaction`, in the
  [API reference](https://zapclaw.app/docs.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api)),
  but the converters and the shim do not convert those calls yet: they refuse them with
  `UNSUPPORTED_ENDPOINT` or `UNKNOWN_ENDPOINT`. Call ZapClaw directly for them.
- **Base64 in the send body.** *ZapClaw* fetches media from a public https link, or takes a
  `mediaId` from `POST /api/v1/media` (multipart upload, with `from` and `file`).
- **Old message ids.** Ids minted by Evolution API (Baileys), Z-API or WAHA are not Cloud API
  ids, so a reply cannot quote a message from before the move. New ids are `wamid....`.
- **LIDs.** A `...@lid` is a WhatsApp hidden id, not a phone number. On ZapClaw, address a
  contact by phone number and store `data.user_id` as the durable key.
- **Messages sent from WhatsApp for Windows or WearOS** produce no webhook on Coexistence
  numbers. Messages sent from the WhatsApp Business app on the phone and from WhatsApp Web
  do, as `message.echo`, once you tick that event.
- **Throughput** on a Coexistence number is fixed at 20 messages per second, a Meta limit
  that cannot be raised.

What you keep, or gain: the number stays in the WhatsApp Business app on the phone
(Coexistence), no WhatsApp Web session runs on a server of yours, delivery and read statuses
come from Meta, and a webhook delivery that fails is tried again (three attempts in all, then
kept for replay from the dashboard).
Keep using the app on the phone: Meta disconnects a Coexistence number whose WhatsApp
Business app goes about 14 days without use, and ZapClaw tells you with an
`account.account_update` event (`PARTNER_REMOVED`, reason `PRIMARY_INACTIVITY`).

## Sources

All checked on 2026-10-15.

**Evolution API v2.** `doc.evolution-api.com` now redirects to the Evolution Foundation
documentation. The docs site's OpenAPI and the 2.3.7 validator disagree on the text body
(`textMessage.text` against `text`) and on media (multipart against JSON with `media`); the
converter reads both.

- https://docs.evolutionfoundation.com.br/evolution-api
- https://docs.evolutionfoundation.com.br/evolution-api/send-text-message
- https://docs.evolutionfoundation.com.br/evolution-api/send-media-message
- https://docs.evolutionfoundation.com.br/evolution-api/send-template-message
- https://docs.evolutionfoundation.com.br/evolution-api/configuration/webhooks
- https://docs.evolutionfoundation.com.br/evolution-api/integrations/s3minio
- https://docs.evolutionfoundation.com.br/evolution-api/integrations/evolution-channel
- https://docs.evolutionfoundation.com.br/evolution-api/integrations/cloudapi
- https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/validate/message.schema.ts
- https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/dto/sendMessage.dto.ts
- https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/routes/sendMessage.router.ts
- https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/integrations/event/webhook/webhook.controller.ts
- https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts
- https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/integrations/chatbot/chatwoot/services/chatwoot.service.ts
- https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/utils/renderStatus.ts

**Z-API.**

- https://developer.z-api.io/en/security/introduction
- https://developer.z-api.io/en/security/client-token
- https://developer.z-api.io/en/message/send-text
- https://developer.z-api.io/en/message/send-message-image
- https://developer.z-api.io/en/message/send-message-document
- https://developer.z-api.io/en/message/send-message-audio
- https://developer.z-api.io/en/message/send-message-video
- https://developer.z-api.io/en/message/send-message-sticker
- https://developer.z-api.io/en/message/reply-message
- https://developer.z-api.io/en/webhooks/introduction
- https://developer.z-api.io/en/webhooks/on-message-received
- https://developer.z-api.io/en/webhooks/on-message-received-examples
- https://developer.z-api.io/en/webhooks/on-whatsapp-message-status-changes
- https://developer.z-api.io/en/webhooks/on-message-send
- https://developer.z-api.io/en/webhooks/on-message-send-examples

**WAHA.**

- https://waha.devlike.pro/docs/how-to/send-messages/
- https://waha.devlike.pro/docs/how-to/receive-messages/
- https://waha.devlike.pro/docs/how-to/events/
- https://waha.devlike.pro/docs/how-to/security/

**ZapClaw.**

- [API and webhook reference](https://zapclaw.app/docs.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api)
- [OpenAPI file](https://zapclaw.app/openapi.yaml?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api)
- [Coexistence requirements](https://zapclaw.app/coexistence-requirements.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api)
