'use strict';

/**
 * A small HTTP shim that lets a flow written for Evolution API, Z-API or WAHA
 * keep its calls while it moves to the WhatsApp Cloud API through ZapClaw.
 *
 *   flow --(old send call)--> shim --(ZapClaw call)--> api.zapclaw.app
 *   ZapClaw --(signed webhook)--> shim --(old webhook shape)--> flow
 *
 * Point the flow's base URL at the shim and ZapClaw's webhook URL at
 * <shim>/zapclaw/webhook. Review it before production: it is a starting point,
 * not a hosted service, and it holds your ZapClaw API key.
 */

const { timingSafeEqual } = require('node:crypto');
const evolution = require('./evolution');
const zapi = require('./zapi');
const waha = require('./waha');
const { verifyZapClawSignature } = require('./signature');
const { MigrationError, ZAPCLAW_API_BASE } = require('./common');

const ADAPTERS = { evolution, zapi, waha };
const FORWARD_TIMEOUT_MS = 10000;
const PASSED_HEADERS = ['x-zapclaw-event', 'x-zapclaw-delivery', 'x-zapclaw-redelivery'];

const sameSecret = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a === '' || b === '') return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Where each product carries its credential, so the flow keeps sending it there. */
const presentedToken = (product, req, pathname) => {
  if (product === 'evolution') return req.headers.apikey;
  if (product === 'waha') return req.headers['x-api-key'];
  const inPath = /\/instances\/[^/]+\/token\/([^/]+)\//.exec(pathname);
  return req.headers['client-token'] || (inPath ? decodeURIComponent(inPath[1]) : undefined);
};

const readBody = (req, limit) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new MigrationError('BODY_TOO_LARGE', `Request body is over ${limit} bytes.`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

const reply = (res, status, payload) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
};

/**
 * @param {object} config
 * @param {'evolution'|'zapi'|'waha'} config.product the API the flow was written for
 * @param {string} config.apiKey ZapClaw API key
 * @param {string} config.from connected number that sends, E.164 digits
 * @param {string} config.shimToken credential the flow must present, where its old API expected one
 * @param {string} config.webhookSecret ZapClaw webhook signing secret
 * @param {string} [config.forwardTo] the flow's webhook URL
 * @param {object} [config.adapterOptions] instance, instanceId or session the flow expects
 * @param {string} [config.apiBase] defaults to https://api.zapclaw.app
 * @param {string} [config.webhookPath] defaults to /zapclaw/webhook
 * @param {number} [config.maxBodyBytes] defaults to 1 MB
 * @param {Function} [config.fetch] defaults to the global fetch
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
const createShim = (config) => {
  const adapter = ADAPTERS[config && config.product];
  if (!adapter) throw new MigrationError('UNKNOWN_PRODUCT', 'config.product must be evolution, zapi or waha.');
  for (const key of ['apiKey', 'from', 'shimToken', 'webhookSecret']) {
    if (!config[key]) throw new MigrationError('MISSING_CONFIG', `config.${key} is required.`);
  }
  const apiBase = (config.apiBase || ZAPCLAW_API_BASE).replace(/\/+$/, '');
  const webhookPath = config.webhookPath || '/zapclaw/webhook';
  const maxBody = config.maxBodyBytes || 1024 * 1024;
  const doFetch = config.fetch || globalThis.fetch;
  const adapterOptions = config.adapterOptions || {};

  const handleWebhook = async (req, res, raw) => {
    if (!verifyZapClawSignature(raw, req.headers['x-zapclaw-signature'], config.webhookSecret)) {
      return reply(res, 401, { error: 'Invalid X-ZapClaw-Signature' });
    }
    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      return reply(res, 400, { error: 'Body is not JSON' });
    }
    const converted = adapter.fromZapClawWebhook(body, adapterOptions);
    if (!converted || !config.forwardTo) return reply(res, 200, { forwarded: false });
    const headers = { 'Content-Type': 'application/json' };
    for (const h of PASSED_HEADERS) if (req.headers[h]) headers[h] = req.headers[h];
    try {
      const answer = await doFetch(config.forwardTo, {
        method: 'POST',
        headers,
        body: JSON.stringify(converted),
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
      // A failed forward answers 502, so ZapClaw retries the delivery.
      return reply(res, answer.ok ? 200 : 502, { forwarded: answer.ok, status: answer.status });
    } catch (e) {
      return reply(res, 502, { forwarded: false, error: e.message });
    }
  };

  const handleSend = async (req, res, raw, pathname) => {
    if (!sameSecret(presentedToken(config.product, req, pathname), config.shimToken)) {
      return reply(res, 401, { error: 'Unauthorized' });
    }
    let body;
    try {
      body = JSON.parse(raw.length ? raw.toString('utf8') : '{}');
    } catch {
      return reply(res, 400, { error: 'Body is not JSON' });
    }
    let call;
    try {
      call = adapter.toZapClawSend({ path: pathname, body }, { from: config.from });
    } catch (e) {
      if (e instanceof MigrationError) return reply(res, 400, { error: e.message, code: e.code });
      throw e;
    }
    const headers = { 'Content-Type': 'application/json', 'X-API-Key': config.apiKey };
    if (req.headers['idempotency-key']) headers['Idempotency-Key'] = req.headers['idempotency-key'];
    let answer;
    try {
      answer = await doFetch(apiBase + call.path, { method: 'POST', headers, body: JSON.stringify(call.body) });
    } catch (e) {
      return reply(res, 502, { error: `ZapClaw could not be reached: ${e.message}` });
    }
    const json = await answer.json().catch(() => ({}));
    // Only a 201 is a message sent. A 202 (code DELIVERY_INDETERMINATE) means
    // ZapClaw cannot tell whether Meta took it: it passes through unchanged, with
    // its code and warning, because sending it again can deliver it twice.
    if (answer.status === 201 && adapter.fromZapClawSendResponse) {
      return reply(res, answer.status, adapter.fromZapClawSendResponse(json));
    }
    return reply(res, answer.status, json);
  };

  return async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://shim.local').pathname;
      if (req.method !== 'POST') return reply(res, 405, { error: 'Only POST is handled' });
      const raw = await readBody(req, maxBody);
      if (pathname === webhookPath) return await handleWebhook(req, res, raw);
      return await handleSend(req, res, raw, pathname);
    } catch (e) {
      if (e instanceof MigrationError && e.code === 'BODY_TOO_LARGE') return reply(res, 413, { error: e.message });
      return reply(res, 500, { error: 'Shim error' });
    }
  };
};

module.exports = { createShim };
