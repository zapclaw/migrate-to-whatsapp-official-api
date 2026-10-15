'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { verifyZapClawSignature, signZapClawBody, fetchMedia, MigrationError } = require('../src');

const SECRET = 'whsec_test_secret';
const RAW = '{"event":"message.received","data":{"text":{"body":"Hello"}}}';

test('a signature computed as ZapClaw does is accepted', () => {
  // Same formula as ZapClaw's webhook forwarder: sha256= + hex HMAC-SHA256 of the raw body.
  const header = 'sha256=' + createHmac('sha256', SECRET).update(RAW).digest('hex');
  assert.equal(signZapClawBody(RAW, SECRET), header);
  assert.equal(verifyZapClawSignature(RAW, header, SECRET), true);
  assert.equal(verifyZapClawSignature(Buffer.from(RAW), header, SECRET), true);
});

test('a changed body, a wrong secret or a missing header is refused', () => {
  const header = signZapClawBody(RAW, SECRET);
  assert.equal(verifyZapClawSignature(RAW.replace('Hello', 'Hellp'), header, SECRET), false);
  assert.equal(verifyZapClawSignature(RAW, header, 'another'), false);
  assert.equal(verifyZapClawSignature(RAW, undefined, SECRET), false);
  assert.equal(verifyZapClawSignature(RAW, 'sha256=short', SECRET), false);
  assert.equal(verifyZapClawSignature(RAW, header, ''), false);
});

test('fetchMedia sends the API key to ZapClaw and returns the bytes', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(Buffer.from('JPEGDATA'), { status: 200, headers: { 'content-type': 'image/jpeg' } });
  };
  const media = await fetchMedia('https://api.zapclaw.app/api/v1/media/1029384756102938', { apiKey: 'zc_live_x', fetch: fakeFetch });
  assert.equal(calls[0].url, 'https://api.zapclaw.app/api/v1/media/1029384756102938');
  assert.equal(calls[0].init.headers['X-API-Key'], 'zc_live_x');
  assert.equal(media.contentType, 'image/jpeg');
  assert.equal(media.buffer.toString(), 'JPEGDATA');
  assert.equal(media.base64, Buffer.from('JPEGDATA').toString('base64'));
});

test('fetchMedia never sends the key to another host', async () => {
  const fakeFetch = async () => {
    throw new Error('must not be called');
  };
  await assert.rejects(
    fetchMedia('https://evil.example/api/v1/media/1', { apiKey: 'zc_live_x', fetch: fakeFetch }),
    (e) => e instanceof MigrationError && e.code === 'FOREIGN_MEDIA_URL'
  );
  await assert.rejects(fetchMedia('https://api.zapclaw.app/api/v1/media/1', { fetch: fakeFetch }), (e) => e.code === 'MISSING_API_KEY');
});

test('fetchMedia reports a failed download', async () => {
  const fakeFetch = async () => new Response('{"error":"Media not found"}', { status: 404 });
  await assert.rejects(
    fetchMedia('https://api.zapclaw.app/api/v1/media/1', { apiKey: 'zc_live_x', fetch: fakeFetch }),
    (e) => e.code === 'MEDIA_DOWNLOAD_FAILED'
  );
});
