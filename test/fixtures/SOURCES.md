# Where each fixture comes from

All checked on 2026-10-15. Values are copied from the examples on these pages; long base64
strings are shortened. Example media links that are placeholders in the source stay
placeholders, and so do placeholder numbers such as `5511999999999`. In the Evolution
reference payloads, the phone numbers and the contact name of the source examples are
replaced by fictitious ones (`15550100001`, `15550100002`, `Alex`).

## Evolution API v2

| Fixture | Source |
| --- | --- |
| `send-text.json`, `send-text-quoted*.json`, `send-media-*.json`, `send-audio.json`, `send-template.json` | Bodies built from the validators in [`message.schema.ts`](https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/validate/message.schema.ts) and [`sendMessage.dto.ts`](https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/dto/sendMessage.dto.ts) (2.3.7); number format from [Send Text Message](https://docs.evolutionfoundation.com.br/evolution-api/send-text-message) |
| `send-text-docs-site.json` | The `SendText` schema on [Send Text Message](https://docs.evolutionfoundation.com.br/evolution-api/send-text-message) |
| `send-group.json` | A group JID as Evolution writes it |
| `messages-upsert-reference.json` | Envelope from `emit` in [`webhook.controller.ts`](https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/integrations/event/webhook/webhook.controller.ts); `data` from `prepareMessage` in [`whatsapp.baileys.service.ts`](https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts); values from the [Evolution Channel](https://docs.evolutionfoundation.com.br/evolution-api/integrations/evolution-channel) and [S3/MinIO](https://docs.evolutionfoundation.com.br/evolution-api/integrations/s3minio) examples |
| `messages-update-reference.json` | The `messages.update` handler in the same service file, status names from [`renderStatus.ts`](https://github.com/evolution-foundation/evolution-api/blob/2.3.7/src/utils/renderStatus.ts) |

## Z-API

| Fixture | Source |
| --- | --- |
| `send-text.json` | [Send plain text](https://developer.z-api.io/en/message/send-text) |
| `send-image.json`, `send-image-base64.json` | [Send image](https://developer.z-api.io/en/message/send-message-image) |
| `send-document.json` | [Send document](https://developer.z-api.io/en/message/send-message-document) |
| `send-group.json` | Group id format from the same pages |
| `received-*.json` | [On receive callback examples](https://developer.z-api.io/en/webhooks/on-message-received-examples) (text, image, audio, video, document, sticker, location, action button response, list response) |
| `message-status.json` | [Message status](https://developer.z-api.io/en/webhooks/on-whatsapp-message-status-changes) |
| `delivery-callback-error.json` | The error example on [On send callback examples](https://developer.z-api.io/en/webhooks/on-message-send-examples); fields on [On send](https://developer.z-api.io/en/webhooks/on-message-send) |

## WAHA

| Fixture | Source |
| --- | --- |
| `send-*.json` | [Send messages](https://waha.devlike.pro/docs/how-to/send-messages/) |
| `event-structure.json`, `message.json`, `message-ack.json` | [Events](https://waha.devlike.pro/docs/how-to/events/) |
| `message-media.json`, `message-document.json`, `message-reply.json` | [Receive messages](https://waha.devlike.pro/docs/how-to/receive-messages/) |

## ZapClaw

| Fixture | Source |
| --- | --- |
| `received-text.json`, `received-image.json`, `received-audio.json`, `received-video.json`, `received-document.json`, `received-reply.json`, `echo-text.json`, `status-delivered.json`, `account-update.json` | [Webhook reference](https://zapclaw.app/docs.html?utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api#webhook) |
| `status-failed.json` | `message.status` with Meta's `errors` array, which ZapClaw passes through |
| `received-button-reply.json`, `received-list-reply.json`, `received-location.json` | ZapClaw passes Meta's message object through, so these keep Meta's field names (`interactive.button_reply`, `interactive.list_reply`, `location`) |
