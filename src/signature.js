'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');

/**
 * Signs a raw webhook body the way ZapClaw does:
 * "sha256=" + hex HMAC-SHA256 of the raw body, keyed with the signing secret.
 *
 * @param {string|Buffer} rawBody
 * @param {string} secret
 * @returns {string}
 */
const signZapClawBody = (rawBody, secret) =>
  'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');

/**
 * Checks the X-ZapClaw-Signature header of a webhook request. Verify the RAW
 * body, byte for byte: a body parsed and serialized again no longer matches.
 *
 * @param {string|Buffer} rawBody the request body exactly as received
 * @param {string|undefined} signatureHeader value of X-ZapClaw-Signature
 * @param {string} secret the webhook signing secret from the ZapClaw dashboard
 * @returns {boolean}
 */
const verifyZapClawSignature = (rawBody, signatureHeader, secret) => {
  if (!secret || typeof signatureHeader !== 'string' || rawBody === undefined || rawBody === null) return false;
  const expected = Buffer.from(signZapClawBody(rawBody, secret));
  const received = Buffer.from(signatureHeader.trim());
  return expected.length === received.length && timingSafeEqual(expected, received);
};

module.exports = { signZapClawBody, verifyZapClawSignature };
