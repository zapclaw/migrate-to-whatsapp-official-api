# Keep Evolution API, switch only the channel

Your flows stay on **Evolution API v2**, alone or with n8n, Typebot or Chatwoot. Only the channel
changes: Evolution's WhatsApp Business channel, built for Meta's Cloud API, talks to
[ZapClaw][home] instead of Meta. The number then runs on Meta's official Cloud API with
Coexistence, stays in the WhatsApp Business app on the phone, and you need no Meta app of your
own.

[Português](README.pt-BR.md) · [Español](README.es.md) · [Step by step guide on the site][guide]

| File | What it is |
| --- | --- |
| [evolution.env](evolution.env) | The two environment lines that point Evolution at ZapClaw |
| [create-instance.json](create-instance.json) | The body of `POST /instance/create` for the `WHATSAPP-BUSINESS` integration |
| [Caddyfile](Caddyfile) | A Caddy site that protects Evolution's webhook address |
| [nginx.conf](nginx.conf) | The same protection for nginx |

## What you need

- Evolution API v2 (tested with 2.3.8 on a real number), reachable over HTTPS behind a reverse
  proxy.
- A [ZapClaw account][register] with the number connected ([requirements][coex]) and an API
  key created in the dashboard.

## 1. Point Evolution at ZapClaw

Add the lines of [evolution.env](evolution.env) to Evolution's environment and restart it:

```sh
WA_BUSINESS_URL=https://api.zapclaw.app
WA_BUSINESS_VERSION=v25.0
```

Evolution builds every Cloud API call on these two values, so its sends, media uploads and
media downloads now go to ZapClaw, which passes them to Meta for the number.

## 2. Create the instance

Connecting the number to ZapClaw unlinks the devices of the account, so an old Evolution instance
in Baileys mode loses its session. Delete it, then create the new one with the same name, so
your flows keep calling the same paths:

```sh
curl -X POST https://your-evolution-host/instance/create \
  -H "apikey: $EVOLUTION_API_KEY" \
  -H "Content-Type: application/json" \
  -d @create-instance.json
```

In [create-instance.json](create-instance.json), `number` is the number's **Phone Number ID**
and `businessId` its **WABA ID**, both on the number's card in the ZapClaw dashboard, with a
copy button. `token` is your **ZapClaw API key**.

## 3. Send the webhook to Evolution

In the ZapClaw dashboard, open **Webhook**, choose **Meta format** and type the address of
Evolution's webhook, protected as in step 4:
`https://your-evolution-host/<random>/webhook/meta`.

ZapClaw posts there Meta's own webhook body, one change per request: received messages and
status updates, signed with `X-Hub-Signature-256` and the secret the dashboard shows. Messages
your team types in the WhatsApp Business app are not posted, because Evolution cannot read them.
Every delivery is listed in the dashboard's logs.

## 4. Protect the webhook address

Evolution API does not check the `X-Hub-Signature-256` header, so anyone who learns its webhook
address can post fake messages to it. Publish the webhook only under a long random segment and
close the bare path:

```sh
openssl rand -hex 24
```

Put the result in place of `CHANGE_ME_LONG_RANDOM` in the [Caddyfile](Caddyfile) or in
[nginx.conf](nginx.conf), and give ZapClaw the address with it. Keep it secret like a password;
if it leaks, generate a new one and update both places.

## 5. Test

Write to the number from another phone and check that the message reaches Evolution and your
flow, then answer from it.

## What goes through

| | Through ZapClaw |
| --- | --- |
| Sending text, replies, reactions, locations, contacts, images, video, documents, audio, buttons, lists and approved templates | Yes |
| Receiving messages and status updates (sent, delivered, read), including taps on buttons and list items | Yes, with the Meta format destination |
| Uploading media and downloading the media of received messages | Yes, for every number of the account |
| Creating, editing or deleting templates, changing the business profile | No: use the [dashboard or the API][docs] |
| Messages typed in the WhatsApp Business app | Not posted to Evolution |
| Groups | No: Meta's Cloud API does not support groups on Coexistence numbers; they stay in the app |

**Audio you send.** Evolution's WhatsApp Business channel sends audio as an audio file, never as
a voice message: it arrives with an orange headphones icon instead of your profile photo, like a
forwarded voice note.

**Files you receive.** Evolution's WhatsApp Business channel leaves them out of its own webhook,
even with `base64` on. A flow gets a file with `POST /chat/getBase64FromMediaMessage/{instance}`,
passing the message it got in `messages.upsert`, and Evolution downloads it through ZapClaw. With
S3 or MinIO turned on in Evolution, it stores each file as it arrives instead.

**Refused sends.** A send refused for the plan's allowance or a client's limit comes back in Meta's
error shape (code `131042` or `80007`), with ZapClaw's own code in `error_data.details`. Evolution
answers your send call with status 201 and that error object as the body, as it does for any Meta
error, so a flow checks the body for `code`.

Outside the 24 hour window after the contact's last message, and to write first, Meta accepts
only an approved template.

[home]: https://zapclaw.app/?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[register]: https://app.zapclaw.app/register?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[coex]: https://zapclaw.app/coexistence-requirements.html?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[docs]: https://zapclaw.app/docs.html?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel
[guide]: https://zapclaw.app/migrate-evolution-api-to-official-api.html?utm_source=github&utm_medium=referral&utm_campaign=evolution-channel#keep-evolution
