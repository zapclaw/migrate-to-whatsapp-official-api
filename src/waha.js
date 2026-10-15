'use strict';

/**
 * WAHA <-> ZapClaw.
 *
 * Send side: the bodies of POST /api/sendText, /api/sendImage, /api/sendFile,
 * /api/sendVoice, /api/sendVideo and /api/sendSticker.
 * Webhook side: the `message`, `message.any` and `message.ack` events.
 * Field names and sources: MAPPING.md.
 */

const {
  ZAPCLAW_PATHS,
  MigrationError,
  isObject,
  digits,
  toRecipient,
  requireFrom,
  mediaLink,
  checkText,
  applyReply,
  collectDropped,
  splitRequest,
  toSeconds,
  mediaOf,
  textOf,
  sides,
} = require('./common');

const PRODUCT = 'waha';

// WAHA send options with no ZapClaw equivalent. `session` is not listed: the
// ZapClaw `from` number takes its place.
const DROPPED_OPTIONS = ['mentions', 'linkPreviewHighQuality', 'convert', 'asNote'];

const ENDPOINTS = {
  sendText: null,
  sendImage: 'image',
  sendFile: 'document',
  sendVoice: 'audio',
  sendVideo: 'video',
  sendSticker: 'sticker',
};

const ENDPOINT_RE = /\/api\/(send[A-Za-z]+)(?:\/|\?|$)/;

/** The type a body sent without its endpoint most likely had, from its mimetype. */
const typeFromMime = (mimetype) => {
  const mime = String(mimetype || '').toLowerCase();
  if (mime === 'image/webp') return 'sticker';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
};

const detectEndpoint = (path, body) => {
  if (path) {
    const m = ENDPOINT_RE.exec(path) || /^(send[A-Za-z]+)$/.exec(path);
    if (m && m[1] in ENDPOINTS) return m[1];
    throw new MigrationError('UNKNOWN_ENDPOINT', `"${path}" is not a WAHA send endpoint this library converts.`);
  }
  if (isObject(body.file)) {
    const type = typeFromMime(body.file.mimetype);
    return Object.keys(ENDPOINTS).find((k) => ENDPOINTS[k] === type);
  }
  if (body.text !== undefined) return 'sendText';
  throw new MigrationError('UNKNOWN_REQUEST', 'Cannot tell which WAHA endpoint this body was written for.');
};

/**
 * Converts a WAHA send request into a ZapClaw call.
 *
 * @param {object} request the JSON body, or { path, body } where path is the
 *   endpoint it was posted to, e.g. "/api/sendFile"
 * @param {{ from: string }} options from: the connected number that sends
 * @returns {{ method: 'POST', path: string, body: object, dropped: string[] }}
 */
const toZapClawSend = (request, options = {}) => {
  const { path, body } = splitRequest(request);
  const endpoint = detectEndpoint(path, body);
  const from = requireFrom(options);
  const to = toRecipient(body.chatId);
  const dropped = [];
  collectDropped(body, DROPPED_OPTIONS, dropped);

  if (endpoint === 'sendText') {
    const out = { from, to, text: checkText(body.text, 'text') };
    if (typeof body.linkPreview === 'boolean') out.previewUrl = body.linkPreview;
    applyReply(out, body.reply_to, 'reply_to', dropped);
    return { method: 'POST', path: ZAPCLAW_PATHS.text, body: out, dropped };
  }

  const type = ENDPOINTS[endpoint];
  const file = isObject(body.file) ? body.file : {};
  if (file.url === undefined && file.data !== undefined) {
    throw new MigrationError(
      'BASE64_MEDIA',
      '"file.data" holds base64. Upload the file with POST /api/v1/media and send the returned id as mediaId.'
    );
  }
  const out = { from, to, type, link: mediaLink(file.url, 'file.url') };
  if (body.caption !== undefined && ['image', 'video', 'document'].includes(type)) out.caption = body.caption;
  else if (body.caption !== undefined) dropped.push(`caption (${type} has no caption)`);
  if (type === 'document' && file.filename) out.filename = file.filename;
  applyReply(out, body.reply_to, 'reply_to', dropped);
  return { method: 'POST', path: ZAPCLAW_PATHS.media, body: out, dropped };
};

const chatId = (number) => (number ? `${number}@c.us` : null);

// WAHA ack levels, from its message.ack documentation.
const ACK = {
  sent: { ack: 1, ackName: 'SERVER' },
  delivered: { ack: 2, ackName: 'DEVICE' },
  read: { ack: 3, ackName: 'READ' },
  failed: { ack: -1, ackName: 'ERROR' },
};

/**
 * Builds the webhook body a flow written for WAHA reads, from a ZapClaw
 * webhook body. message.received becomes `message`, message.echo becomes
 * `message.any` with fromMe true, message.status becomes `message.ack`.
 * Other events have no counterpart and return null.
 *
 * @param {object} zapclawBody the parsed JSON ZapClaw posted
 * @param {{ session?: string, includeOriginal?: boolean }} options
 * @returns {object|null}
 */
const fromZapClawWebhook = (zapclawBody, options = {}) => {
  if (!isObject(zapclawBody)) return null;
  const { data, account, fromMe, contact, business } = sides(zapclawBody);
  const sentAt = Date.parse(zapclawBody.timestamp);
  const envelope = {
    timestamp: Number.isNaN(sentAt) ? null : sentAt,
    session: options.session || 'default',
    me: business ? { id: chatId(business), pushName: account.display_name || null } : null,
  };
  let out = null;

  if (zapclawBody.event === 'message.received' || zapclawBody.event === 'message.echo') {
    const media = mediaOf(data);
    const payload = {
      id: data.message_id || null,
      timestamp: toSeconds(data.timestamp),
      from: fromMe ? chatId(business) : chatId(contact),
      fromMe,
      source: 'app',
      to: fromMe ? chatId(contact) : chatId(business),
      body: textOf(data),
      hasMedia: Boolean(media),
      media: media
        ? {
            url: media.media_url || null,
            mimetype: media.mime_type || null,
            filename: data.type === 'document' ? media.filename || null : null,
            error: null,
          }
        : null,
    };
    if (isObject(data.context) && data.context.id) {
      payload.replyTo = { id: data.context.id, participant: chatId(digits(data.context.from)) };
    }
    out = { ...envelope, event: fromMe ? 'message.any' : 'message', payload };
  } else if (zapclawBody.event === 'message.status' && ACK[data.status]) {
    out = {
      ...envelope,
      event: 'message.ack',
      payload: {
        id: data.message_id || null,
        from: chatId(digits(data.recipient_id)),
        participant: null,
        fromMe: true,
        ...ACK[data.status],
      },
    };
  }

  if (out && options.includeOriginal !== false) out.zapclaw = zapclawBody;
  return out;
};

module.exports = { PRODUCT, toZapClawSend, fromZapClawWebhook };
