'use strict';

/**
 * Z-API <-> ZapClaw.
 *
 * Send side: the bodies of POST /instances/{instanceId}/token/{token}/send-text,
 * /send-image, /send-video, /send-audio, /send-sticker and
 * /send-document/{extension}.
 * Webhook side: the ReceivedCallback, MessageStatusCallback and DeliveryCallback
 * (a failed send) bodies.
 * Field names and sources: MAPPING.md.
 */

const {
  ZAPCLAW_PATHS,
  MigrationError,
  isObject,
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

const PRODUCT = 'zapi';

// Z-API send options with no ZapClaw equivalent.
const DROPPED_OPTIONS = [
  'delayMessage',
  'delayTyping',
  'viewOnce',
  'editMessageId',
  'editImageMessageId',
  'editVideoMessageId',
  'editDocumentMessageId',
  'async',
  'waveform',
  'stickerAuthor',
];

const ENDPOINT_RE = /\/(send-(?:text|image|video|audio|sticker|document))(?:\/([A-Za-z0-9]+))?(?:\/|\?|$)/;

const MEDIA_ENDPOINTS = { 'send-image': 'image', 'send-video': 'video', 'send-audio': 'audio', 'send-sticker': 'sticker', 'send-document': 'document' };

const detectEndpoint = (path, body) => {
  if (path) {
    const m = ENDPOINT_RE.exec(path.startsWith('/') ? path : `/${path}`);
    if (m) return { endpoint: m[1], extension: m[2] || null };
    throw new MigrationError('UNKNOWN_ENDPOINT', `"${path}" is not a Z-API send endpoint this library converts.`);
  }
  for (const [endpoint, field] of Object.entries(MEDIA_ENDPOINTS)) {
    if (body[field] !== undefined) return { endpoint, extension: null };
  }
  if (body.message !== undefined) return { endpoint: 'send-text', extension: null };
  throw new MigrationError('UNKNOWN_REQUEST', 'Cannot tell which Z-API endpoint this body was written for.');
};

/** Z-API takes the extension in the path; the Cloud API shows the file name, so it carries it. */
const documentName = (fileName, extension) => {
  if (!fileName && !extension) return undefined;
  if (!fileName) return `document.${extension}`;
  if (!extension || fileName.toLowerCase().endsWith(`.${extension.toLowerCase()}`)) return fileName;
  return `${fileName}.${extension}`;
};

/**
 * Converts a Z-API send request into a ZapClaw call.
 *
 * @param {object} request the JSON body, or { path, body } where path is the
 *   endpoint it was posted to, e.g. "/instances/ID/token/TOKEN/send-document/pdf"
 * @param {{ from: string }} options from: the connected number that sends
 * @returns {{ method: 'POST', path: string, body: object, dropped: string[] }}
 */
const toZapClawSend = (request, options = {}) => {
  const { path, body } = splitRequest(request);
  const { endpoint, extension } = detectEndpoint(path, body);
  const from = requireFrom(options);
  const to = toRecipient(body.phone);
  const dropped = [];
  collectDropped(body, DROPPED_OPTIONS, dropped);

  if (endpoint === 'send-text') {
    const out = { from, to, text: checkText(body.message, 'message') };
    applyReply(out, body.messageId, 'messageId', dropped);
    return { method: 'POST', path: ZAPCLAW_PATHS.text, body: out, dropped };
  }

  const type = MEDIA_ENDPOINTS[endpoint];
  const out = { from, to, type, link: mediaLink(body[type], type) };
  if (body.caption !== undefined && ['image', 'video', 'document'].includes(type)) out.caption = body.caption;
  else if (body.caption !== undefined) dropped.push(`caption (${type} has no caption)`);
  if (type === 'document') {
    const filename = documentName(body.fileName, extension);
    if (filename) out.filename = filename;
  }
  applyReply(out, body.messageId, 'messageId', dropped);
  return { method: 'POST', path: ZAPCLAW_PATHS.media, body: out, dropped };
};

const content = (data) => {
  const media = mediaOf(data);
  if (media) {
    const url = media.media_url || null;
    const mimeType = media.mime_type || null;
    switch (data.type) {
      case 'image':
        return { image: { imageUrl: url, mimeType, caption: media.caption || '' } };
      case 'video':
        return { video: { videoUrl: url, mimeType, caption: media.caption || '' } };
      case 'audio':
        return { audio: { audioUrl: url, mimeType, ptt: media.voice === true } };
      case 'document':
        return { document: { documentUrl: url, mimeType, title: media.filename || null, fileName: media.filename || null } };
      default:
        return { sticker: { stickerUrl: url, mimeType } };
    }
  }
  if (data.type === 'text') return { text: { message: textOf(data) } };
  if (data.type === 'interactive' && isObject(data.interactive)) {
    const button = data.interactive.button_reply;
    if (button) return { buttonsResponseMessage: { buttonId: button.id || null, message: button.title || '' } };
    const row = data.interactive.list_reply;
    if (row) return { listResponseMessage: { message: row.title || '', title: row.title || '', selectedRowId: row.id || null } };
  }
  if (data.type === 'button' && isObject(data.button)) {
    return { buttonsResponseMessage: { buttonId: data.button.payload || null, message: data.button.text || '' } };
  }
  if (data.type === 'location' && isObject(data.location)) {
    const loc = data.location;
    return { location: { longitude: loc.longitude, latitude: loc.latitude, address: loc.address || loc.name || '', url: loc.url || '' } };
  }
  return {};
};

// Z-API's MessageStatusCallback documents SENT, RECEIVED, READ, READ_BY_ME and
// PLAYED, with no failed value. Z-API reports a failed send in its "On send"
// webhook instead: a DeliveryCallback whose `error` field describes the failure.
const STATUS = { sent: 'SENT', delivered: 'RECEIVED', read: 'READ' };

/** Meta's reason for a failed send, as the one line DeliveryCallback carries in `error`. */
const failureReason = (errors) => {
  const first = Array.isArray(errors) && isObject(errors[0]) ? errors[0] : {};
  if (first.title || first.message) return first.title || first.message;
  return first.code !== undefined ? `Meta error ${first.code}` : 'Send failed';
};

/**
 * Builds the callback body a flow written for Z-API reads, from a ZapClaw
 * webhook body. message.received and message.echo become ReceivedCallback
 * (fromMe false and true); message.status becomes MessageStatusCallback for
 * sent, delivered and read, and DeliveryCallback with `error` for failed.
 * DeliveryCallback's `zaapId` is null: ZapClaw's status carries the Cloud API
 * id only, which is in `messageId`. Every other event returns null.
 *
 * @param {object} zapclawBody the parsed JSON ZapClaw posted
 * @param {{ instanceId?: string, includeOriginal?: boolean }} options
 * @returns {object|null}
 */
const fromZapClawWebhook = (zapclawBody, options = {}) => {
  if (!isObject(zapclawBody)) return null;
  const { data, account, fromMe, contact, business } = sides(zapclawBody);
  const instanceId = options.instanceId !== undefined ? options.instanceId : account.phone_number_id || null;
  const seconds = toSeconds(data.timestamp);
  let out = null;

  if (zapclawBody.event === 'message.received' || zapclawBody.event === 'message.echo') {
    out = {
      isStatusReply: false,
      connectedPhone: business,
      waitingMessage: false,
      isEdit: false,
      isGroup: false,
      isNewsletter: false,
      instanceId,
      messageId: data.message_id || null,
      phone: contact,
      fromMe,
      momment: seconds === null ? null : seconds * 1000,
      status: fromMe ? 'SENT' : 'RECEIVED',
      chatName: fromMe ? null : data.contact_name || null,
      senderName: fromMe ? account.display_name || null : data.contact_name || null,
      broadcast: false,
      type: 'ReceivedCallback',
      ...content(data),
    };
    if (isObject(data.context) && data.context.id) out.referenceMessageId = data.context.id;
  } else if (zapclawBody.event === 'message.status' && STATUS[data.status]) {
    out = {
      instanceId,
      status: STATUS[data.status],
      ids: [data.message_id || null],
      momment: seconds === null ? null : seconds * 1000,
      phone: data.recipient_id || null,
      type: 'MessageStatusCallback',
      isGroup: false,
    };
  } else if (zapclawBody.event === 'message.status' && data.status === 'failed') {
    out = {
      phone: data.recipient_id || null,
      zaapId: null,
      messageId: data.message_id || null,
      instanceId,
      momment: seconds === null ? null : seconds * 1000,
      type: 'DeliveryCallback',
      error: failureReason(data.errors),
    };
  }

  if (out && options.includeOriginal !== false) out.zapclaw = zapclawBody;
  return out;
};

/**
 * Shapes ZapClaw's send answer like the Z-API send response
 * ({ zaapId, messageId, id }); messageId and id carry the Cloud API id.
 */
const fromZapClawSendResponse = (zapclawResponse) => {
  const message = (zapclawResponse && zapclawResponse.message) || {};
  return { zaapId: message.id || null, messageId: message.wamid || null, id: message.wamid || null };
};

module.exports = { PRODUCT, toZapClawSend, fromZapClawWebhook, fromZapClawSendResponse };
