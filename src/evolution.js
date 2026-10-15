'use strict';

/**
 * Evolution API v2 <-> ZapClaw.
 *
 * Send side: the bodies of POST /message/sendText, /sendMedia,
 * /sendWhatsAppAudio, /sendSticker and /sendTemplate (all followed by
 * /{instanceName}), as validated by Evolution API 2.3.7.
 * Webhook side: the `messages.upsert` and `messages.update` events.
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

const PRODUCT = 'evolution';

// Options Evolution accepts on every send that have no ZapClaw equivalent.
const DROPPED_OPTIONS = ['delay', 'mentioned', 'mentionsEveryOne', 'everyOne', 'encoding', 'presence', 'notConvertSticker', 'webhookUrl'];

const ENDPOINT_RE = /\/message\/(send[A-Za-z]+)(?:\/|\?|$)/;

const detectEndpoint = (path, body) => {
  if (path) {
    const m = ENDPOINT_RE.exec(path) || /^(send[A-Za-z]+)$/.exec(path);
    if (m) return m[1];
    throw new MigrationError('UNKNOWN_ENDPOINT', `"${path}" is not an Evolution API send endpoint this library converts.`);
  }
  if (body.mediatype !== undefined) return 'sendMedia';
  if (body.audio !== undefined) return 'sendWhatsAppAudio';
  if (body.sticker !== undefined) return 'sendSticker';
  if (body.name !== undefined && body.language !== undefined) return 'sendTemplate';
  if (body.text !== undefined || body.textMessage !== undefined) return 'sendText';
  throw new MigrationError('UNKNOWN_REQUEST', 'Cannot tell which Evolution API endpoint this body was written for.');
};

/**
 * Converts an Evolution API v2 send request into a ZapClaw call.
 *
 * @param {object} request the JSON body, or { path, body } where path is the
 *   endpoint it was posted to, e.g. "/message/sendMedia/my-instance"
 * @param {{ from: string }} options from: the connected number that sends
 * @returns {{ method: 'POST', path: string, body: object, dropped: string[] }}
 */
const toZapClawSend = (request, options = {}) => {
  const { path, body } = splitRequest(request);
  const endpoint = detectEndpoint(path, body);
  const from = requireFrom(options);
  const to = toRecipient(body.number);
  const dropped = [];
  collectDropped(body, DROPPED_OPTIONS, dropped);
  const quotedId = isObject(body.quoted) && isObject(body.quoted.key) ? body.quoted.key.id : undefined;

  if (endpoint === 'sendText') {
    const text = body.text !== undefined ? body.text : body.textMessage && body.textMessage.text;
    const out = { from, to, text: checkText(text, body.text !== undefined ? 'text' : 'textMessage.text') };
    if (typeof body.linkPreview === 'boolean') out.previewUrl = body.linkPreview;
    applyReply(out, quotedId, 'quoted.key.id', dropped);
    return { method: 'POST', path: ZAPCLAW_PATHS.text, body: out, dropped };
  }

  if (endpoint === 'sendMedia' || endpoint === 'sendPtv') {
    let type = endpoint === 'sendPtv' ? 'ptv' : body.mediatype;
    if (type === 'ptv') {
      type = 'video';
      dropped.push('mediatype ptv (sent as a regular video)');
    }
    if (!['image', 'video', 'audio', 'document'].includes(type)) {
      throw new MigrationError('UNSUPPORTED_MEDIA_TYPE', `mediatype "${body.mediatype}" has no ZapClaw equivalent.`);
    }
    const out = { from, to, type, link: mediaLink(endpoint === 'sendPtv' ? body.video : body.media, endpoint === 'sendPtv' ? 'video' : 'media') };
    if (body.caption !== undefined && type !== 'audio') out.caption = body.caption;
    else if (body.caption !== undefined) dropped.push('caption (audio has no caption)');
    if (body.fileName !== undefined && type === 'document') out.filename = body.fileName;
    else if (body.fileName !== undefined) dropped.push('fileName (documents only)');
    if (body.mimetype !== undefined) dropped.push('mimetype');
    applyReply(out, quotedId, 'quoted.key.id', dropped);
    return { method: 'POST', path: ZAPCLAW_PATHS.media, body: out, dropped };
  }

  if (endpoint === 'sendWhatsAppAudio' || endpoint === 'sendSticker') {
    const type = endpoint === 'sendSticker' ? 'sticker' : 'audio';
    const out = { from, to, type, link: mediaLink(body[type], type) };
    applyReply(out, quotedId, 'quoted.key.id', dropped);
    return { method: 'POST', path: ZAPCLAW_PATHS.media, body: out, dropped };
  }

  if (endpoint === 'sendTemplate') {
    if (typeof body.name !== 'string' || body.name === '') {
      throw new MigrationError('MISSING_TEMPLATE', 'The request has no template name in "name".');
    }
    const out = { from, to, templateName: body.name };
    if (body.language !== undefined) out.language = body.language;
    if (body.components !== undefined) out.components = body.components;
    applyReply(out, quotedId, 'quoted.key.id', dropped);
    return { method: 'POST', path: ZAPCLAW_PATHS.template, body: out, dropped };
  }

  throw new MigrationError(
    'UNSUPPORTED_ENDPOINT',
    `${endpoint} has no converter here. Build the call from ZapClaw's API reference (docs.html).`
  );
};

// Baileys message keys Evolution uses for each media type.
const MESSAGE_KEY = {
  image: 'imageMessage',
  video: 'videoMessage',
  audio: 'audioMessage',
  document: 'documentMessage',
  sticker: 'stickerMessage',
};

const jid = (number) => (number ? `${number}@s.whatsapp.net` : null);

const content = (data) => {
  const media = mediaOf(data);
  if (media) {
    const key = MESSAGE_KEY[data.type];
    const inner = { mimetype: media.mime_type || null };
    if (['image', 'video', 'document'].includes(data.type) && media.caption !== undefined) inner.caption = media.caption;
    if (data.type === 'document') inner.fileName = media.filename || null;
    if (data.type === 'audio') inner.ptt = media.voice === true;
    // mediaUrl is where Evolution puts a stored file's link; ZapClaw's link
    // needs the X-API-Key header to download.
    return { messageType: key, message: { [key]: inner, mediaUrl: media.media_url || null } };
  }
  if (['text', 'interactive', 'button'].includes(data.type)) {
    return { messageType: 'conversation', message: { conversation: textOf(data) } };
  }
  return { messageType: data.type || 'unknown', message: {} };
};

const STATUS = { sent: 'SERVER_ACK', delivered: 'DELIVERY_ACK', read: 'READ', failed: 'ERROR' };

/**
 * Builds the webhook body a flow written for Evolution API v2 reads, from a
 * ZapClaw webhook body. message.received and message.echo become
 * `messages.upsert` (fromMe false and true); message.status becomes
 * `messages.update`. Other events have no counterpart and return null.
 *
 * @param {object} zapclawBody the parsed JSON ZapClaw posted
 * @param {{ instance?: string, includeOriginal?: boolean }} options
 * @returns {object|null}
 */
const fromZapClawWebhook = (zapclawBody, options = {}) => {
  if (!isObject(zapclawBody)) return null;
  const { data, account, fromMe, contact, business } = sides(zapclawBody);
  const envelope = {
    instance: options.instance !== undefined ? options.instance : account.phone_number_id || null,
    date_time: zapclawBody.timestamp || null,
    sender: jid(business),
  };
  let out = null;

  if (zapclawBody.event === 'message.received' || zapclawBody.event === 'message.echo') {
    const { messageType, message } = content(data);
    const context = isObject(data.context) ? data.context : null;
    out = {
      event: 'messages.upsert',
      ...envelope,
      data: {
        key: { remoteJid: jid(contact), fromMe, id: data.message_id || null },
        pushName: fromMe ? account.display_name || null : data.contact_name || null,
        message,
        messageType,
        messageTimestamp: toSeconds(data.timestamp),
        contextInfo: context ? { stanzaId: context.id || null, participant: jid(digits(context.from)) } : null,
      },
    };
  } else if (zapclawBody.event === 'message.status') {
    out = {
      event: 'messages.update',
      ...envelope,
      data: {
        keyId: data.message_id || null,
        remoteJid: jid(digits(data.recipient_id)),
        fromMe: true,
        status: STATUS[data.status] || null,
      },
    };
  }

  if (out && options.includeOriginal !== false) out.zapclaw = zapclawBody;
  return out;
};

/**
 * Shapes ZapClaw's send answer ({ message: { wamid, status, to } }) like the
 * Evolution API send response a flow reads the id from (`key.id`).
 */
const fromZapClawSendResponse = (zapclawResponse) => {
  const message = (zapclawResponse && zapclawResponse.message) || {};
  return {
    key: { remoteJid: jid(digits(message.to)), fromMe: true, id: message.wamid || null },
    status: message.status === 'pending' ? 'PENDING' : STATUS[message.status] || null,
  };
};

module.exports = { PRODUCT, toZapClawSend, fromZapClawWebhook, fromZapClawSendResponse };
