'use strict';

const { MigrationError, ZAPCLAW_API_BASE } = require('./common');

/**
 * Downloads the media of a ZapClaw webhook (the `media_url` of an image,
 * audio, video, document or sticker). The link needs the X-API-Key header,
 * which is what a flow written for a public storage link misses.
 *
 * The key is only ever sent to the ZapClaw API origin, so a forged link in a
 * payload cannot make this function hand your key to another host.
 *
 * @param {string} mediaUrl e.g. data.image.media_url
 * @param {{ apiKey: string, apiBase?: string, fetch?: Function }} options
 * @returns {Promise<{ buffer: Buffer, contentType: string|null, base64: string }>}
 */
const fetchMedia = async (mediaUrl, options = {}) => {
  const { apiKey, apiBase = ZAPCLAW_API_BASE } = options;
  const doFetch = options.fetch || globalThis.fetch;
  if (!apiKey) throw new MigrationError('MISSING_API_KEY', 'Pass options.apiKey: your ZapClaw API key.');
  let url;
  try {
    url = new URL(mediaUrl);
  } catch {
    throw new MigrationError('INVALID_MEDIA_URL', `"${mediaUrl}" is not a URL.`);
  }
  if (url.origin !== new URL(apiBase).origin) {
    throw new MigrationError('FOREIGN_MEDIA_URL', `Refusing to send the API key to ${url.origin}.`);
  }
  const response = await doFetch(url.toString(), { headers: { 'X-API-Key': apiKey } });
  if (!response.ok) {
    throw new MigrationError('MEDIA_DOWNLOAD_FAILED', `ZapClaw answered ${response.status} for ${url.pathname}.`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return { buffer, contentType: response.headers.get('content-type'), base64: buffer.toString('base64') };
};

module.exports = { fetchMedia };
