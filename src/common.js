'use strict';

/**
 * Helpers shared by the three adapters.
 *
 * Every adapter turns a send request written for another WhatsApp API into a
 * call to ZapClaw's REST API, and a ZapClaw webhook body into the fields a flow
 * written for that API reads. What cannot be carried over is never guessed: it
 * either raises a MigrationError with a code, or is listed in `dropped`.
 */

/** ZapClaw's send endpoints, relative to https://api.zapclaw.app */
const ZAPCLAW_PATHS = Object.freeze({
  text: '/api/v1/send/text',
  media: '/api/v1/send/media',
  template: '/api/v1/send/template',
});

const ZAPCLAW_API_BASE = 'https://api.zapclaw.app';

/** Longest text ZapClaw accepts on /api/v1/send/text. */
const MAX_TEXT = 4096;

/** Media types ZapClaw's /api/v1/send/media accepts. */
const MEDIA_TYPES = Object.freeze(['image', 'video', 'audio', 'document', 'sticker']);

class MigrationError extends Error {
  /**
   * @param {string} code stable machine readable reason, e.g. GROUP_NOT_SUPPORTED
   * @param {string} message what happened and what to do instead
   */
  constructor(code, message) {
    super(message);
    this.name = 'MigrationError';
    this.code = code;
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Keeps only the digits of a phone number or a JID ("5511...@s.whatsapp.net"). */
const digits = (value) => String(value ?? '').replace(/\D+/g, '');

/** True for a Cloud API message id, the only id a reply can quote there. */
const isWamid = (id) => typeof id === 'string' && id.startsWith('wamid.');

/** Meta's business scoped user id (`data.user_id`), the format ZapClaw accepts in `to`. */
const isBsuid = (value) => typeof value === 'string' && /^[A-Z]{2}\.[A-Za-z0-9]{1,160}$/.test(value);

/**
 * Turns a recipient written for another API into what ZapClaw expects in `to`:
 * E.164 digits, or a BSUID passed through as it is. Groups, channels, status
 * and hidden ids (LID) have no equivalent, and anything else that is not a
 * phone number is refused with a code instead of being sent somewhere else:
 * the digits are never picked out of a value that holds letters.
 *
 * @param {string} raw "5511999999999", "+55 11 99999-9999", "5511999999999@c.us",
 *   "BR.1A2B3C4D5E6F7G8H9I0J", ...
 * @returns {string} E.164 digits, or the BSUID unchanged
 */
const toRecipient = (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    throw new MigrationError('MISSING_RECIPIENT', 'The request has no recipient number.');
  }
  const trimmed = String(raw).trim();
  if (isBsuid(trimmed)) return trimmed;
  const value = trimmed.toLowerCase();
  if (value.endsWith('@g.us') || value.endsWith('-group')) {
    throw new MigrationError(
      'GROUP_NOT_SUPPORTED',
      'Groups are not available on Coexistence numbers. Send to a contact number instead.'
    );
  }
  if (value.endsWith('@newsletter')) {
    throw new MigrationError('CHANNEL_NOT_SUPPORTED', 'ZapClaw\'s API does not send to WhatsApp Channels.');
  }
  if (value.endsWith('@broadcast')) {
    throw new MigrationError(
      'STATUS_NOT_SUPPORTED',
      'ZapClaw\'s API does not post status updates or send to broadcast lists.'
    );
  }
  if (value.endsWith('@lid')) {
    throw new MigrationError(
      'LID_NOT_SUPPORTED',
      'A LID is a WhatsApp hidden id, not a phone number. Send to the contact\'s phone number.'
    );
  }
  // Punctuation people type in a phone number goes; anything else left over
  // (a letter, a device suffix such as ":12") means this is not a number.
  const local = value.split('@')[0].replace(/[\s+().-]/g, '');
  if (!/^\d+$/.test(local)) {
    throw new MigrationError('INVALID_NUMBER', `"${raw}" is not a phone number with country code, nor a BSUID.`);
  }
  const number = local;
  if (number.length < 8 || number.length > 15) {
    throw new MigrationError('INVALID_NUMBER', `"${raw}" is not a phone number with country code.`);
  }
  return number;
};

/** The sender number every ZapClaw send needs, taken from the options. */
const requireFrom = (options) => {
  const from = digits(options && options.from);
  if (!from) {
    throw new MigrationError(
      'MISSING_FROM',
      'Pass options.from: the connected WhatsApp number that sends, in E.164 digits.'
    );
  }
  return from;
};

/**
 * Checks a media reference. ZapClaw fetches a public https link; base64 and
 * data URIs must be uploaded first with POST /api/v1/media and sent by mediaId.
 */
const mediaLink = (value, field) => {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new MigrationError('MISSING_MEDIA', `The request has no media in "${field}".`);
  }
  const link = value.trim();
  if (/^http:\/\//i.test(link)) {
    throw new MigrationError('MEDIA_NOT_HTTPS', `"${field}" must be an https URL: ZapClaw fetches media links over https only.`);
  }
  if (!/^https:\/\//i.test(link)) {
    throw new MigrationError(
      'BASE64_MEDIA',
      `"${field}" holds base64 or a data URI. Upload the file with POST /api/v1/media and send the returned id as mediaId.`
    );
  }
  return link;
};

/** Checks the text of a text message and returns it. */
const checkText = (text, field) => {
  if (typeof text !== 'string' || text.length === 0) {
    throw new MigrationError('MISSING_TEXT', `The request has no text in "${field}".`);
  }
  if (text.length > MAX_TEXT) {
    throw new MigrationError('TEXT_TOO_LONG', `Text is ${text.length} characters; the limit is ${MAX_TEXT}.`);
  }
  return text;
};

/**
 * Adds the id of a quoted message as `replyTo` when it is a Cloud API id.
 * Ids minted by another API (Baileys keys, Z-API ids, WAHA serialized ids)
 * cannot be quoted on the Cloud API, so they are dropped and reported.
 */
const applyReply = (body, id, field, dropped) => {
  if (id === undefined || id === null || id === '') return;
  if (isWamid(id)) body.replyTo = id;
  else dropped.push(`${field} (not a Cloud API message id)`);
};

/** Lists which of `fields` the request carried, for the `dropped` report. */
const collectDropped = (source, fields, dropped) => {
  for (const f of fields) {
    if (source && source[f] !== undefined) dropped.push(f);
  }
};

/**
 * Splits what a caller passed into `{ path, body }`: either the body alone, or
 * an object `{ path | endpoint, body }` that names the endpoint it was sent to.
 */
const splitRequest = (request) => {
  if (!isObject(request)) {
    throw new MigrationError('INVALID_REQUEST', 'The request must be an object.');
  }
  const named = (typeof request.path === 'string' || typeof request.endpoint === 'string') && isObject(request.body);
  if (named) return { path: request.path || request.endpoint, body: request.body };
  return { path: null, body: request };
};

/** Seconds since the epoch as a number, from ZapClaw's string `data.timestamp`. */
const toSeconds = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** The media object of a ZapClaw message, when its type carries one. */
const mediaOf = (data) => (data && MEDIA_TYPES.includes(data.type) && isObject(data[data.type]) ? data[data.type] : null);

/**
 * The text a flow reads from a ZapClaw message: the body of a text, the caption
 * of a media message, or the title of a button or list reply.
 */
const textOf = (data) => {
  if (!data) return '';
  if (data.type === 'text') return (data.text && data.text.body) || '';
  const media = mediaOf(data);
  if (media) return media.caption || '';
  if (data.type === 'interactive' && isObject(data.interactive)) {
    const reply = data.interactive.button_reply || data.interactive.list_reply;
    return (reply && reply.title) || '';
  }
  if (data.type === 'button' && isObject(data.button)) return data.button.text || '';
  return '';
};

/** Who the message is with, and whether the business sent it. */
const sides = (zapclawBody) => {
  const data = zapclawBody.data || {};
  const account = zapclawBody.account || {};
  const fromMe = zapclawBody.event === 'message.echo';
  return {
    data,
    account,
    fromMe,
    contact: digits(fromMe ? data.to : data.from) || null,
    business: digits(account.display_phone_number) || null,
  };
};

module.exports = {
  ZAPCLAW_PATHS,
  ZAPCLAW_API_BASE,
  MAX_TEXT,
  MEDIA_TYPES,
  MigrationError,
  isObject,
  digits,
  isWamid,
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
};
