'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { waha, MigrationError } = require('../src');

const load = (rel) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', rel), 'utf8'));
const FROM = { from: '15550100001' };

/** Every key `actual` has must exist in `reference`: the adapter invents no field names. */
const assertKeysWithin = (actual, reference, where = '') => {
  for (const [key, value] of Object.entries(actual)) {
    if (where === '' && key === 'zapclaw') continue;
    assert.ok(reference && Object.prototype.hasOwnProperty.call(reference, key), `unexpected key ${where}${key}`);
    if (value && typeof value === 'object' && !Array.isArray(value) && reference[key] && typeof reference[key] === 'object') {
      assertKeysWithin(value, reference[key], `${where}${key}.`);
    }
  }
};

const throwsCode = (fn, code) =>
  assert.throws(fn, (e) => e instanceof MigrationError && e.code === code, `expected ${code}`);

// The documented envelope, with the documented message payload fields merged in.
const messageReference = () => {
  const envelope = load('waha/event-structure.json');
  envelope.payload = {
    ...load('waha/message.json').payload,
    ...load('waha/message-media.json').payload,
    replyTo: load('waha/message-reply.json').payload.replyTo,
  };
  return envelope;
};

test('sendText becomes /api/v1/send/text; session gives way to from', () => {
  const call = waha.toZapClawSend({ path: '/api/sendText', body: load('waha/send-text.json') }, FROM);
  assert.equal(call.path, '/api/v1/send/text');
  assert.deepEqual(call.body, { from: '15550100001', to: '12132132130', text: 'Hi there!' });
  assert.deepEqual(call.dropped, []);
});

test('linkPreview maps to previewUrl, the high quality flag is reported', () => {
  const call = waha.toZapClawSend(load('waha/send-text-link-preview.json'), FROM);
  assert.equal(call.body.previewUrl, true);
  assert.deepEqual(call.dropped, ['linkPreviewHighQuality']);
});

test('a WAHA serialized id cannot be quoted; mentions are reported', () => {
  const reply = waha.toZapClawSend(load('waha/send-text-reply.json'), FROM);
  assert.equal(reply.body.replyTo, undefined);
  assert.deepEqual(reply.dropped, ['reply_to (not a Cloud API message id)']);
  const mention = waha.toZapClawSend(load('waha/send-text-mention.json'), FROM);
  assert.deepEqual(mention.dropped, ['mentions']);
});

test('sendImage by URL becomes an image media send', () => {
  const call = waha.toZapClawSend({ path: '/api/sendImage', body: load('waha/send-image.json') }, FROM);
  assert.equal(call.path, '/api/v1/send/media');
  assert.deepEqual(call.body, {
    from: '15550100001',
    to: '11111111111',
    type: 'image',
    link: 'https://github.com/devlikeapro/waha/raw/core/examples/dev.likeapro.jpg',
    caption: 'string',
  });
});

test('sendImage with file.data is refused with the upload advice', () => {
  throwsCode(() => waha.toZapClawSend({ path: '/api/sendImage', body: load('waha/send-image-base64.json') }, FROM), 'BASE64_MEDIA');
});

test('sendFile is a document whatever its mimetype, and keeps the file name', () => {
  const call = waha.toZapClawSend({ path: '/api/sendFile', body: load('waha/send-file.json') }, FROM);
  assert.equal(call.body.type, 'document');
  assert.equal(call.body.filename, 'filename.jpeg');
  assert.equal(call.body.caption, 'Check this out!');
});

test('sendVoice, sendVideo and sendSticker map to audio, video and sticker', () => {
  const voice = waha.toZapClawSend({ path: '/api/sendVoice', body: load('waha/send-voice.json') }, FROM);
  assert.equal(voice.body.type, 'audio');
  assert.deepEqual(voice.dropped, ['convert']);
  const video = waha.toZapClawSend({ path: '/api/sendVideo', body: load('waha/send-video.json') }, FROM);
  assert.equal(video.body.type, 'video');
  assert.equal(video.body.caption, 'Watch this video!');
  assert.deepEqual(video.dropped, ['convert', 'asNote']);
  const sticker = waha.toZapClawSend({ path: '/api/sendSticker', body: load('waha/send-sticker.json') }, FROM);
  assert.equal(sticker.body.type, 'sticker');
});

test('a body sent without its path is typed by its mimetype', () => {
  assert.equal(waha.toZapClawSend(load('waha/send-image.json'), FROM).body.type, 'image');
  assert.equal(waha.toZapClawSend(load('waha/send-voice.json'), FROM).body.type, 'audio');
  assert.equal(waha.toZapClawSend(load('waha/send-sticker.json'), FROM).body.type, 'sticker');
});

test('groups, channels, status and LIDs are refused with a code', () => {
  const text = load('waha/send-text.json');
  throwsCode(() => waha.toZapClawSend({ ...text, chatId: '12312312123133@g.us' }, FROM), 'GROUP_NOT_SUPPORTED');
  throwsCode(() => waha.toZapClawSend({ ...text, chatId: '12312312123133@newsletter' }, FROM), 'CHANNEL_NOT_SUPPORTED');
  throwsCode(() => waha.toZapClawSend({ ...text, chatId: 'status@broadcast' }, FROM), 'STATUS_NOT_SUPPORTED');
  throwsCode(() => waha.toZapClawSend({ ...text, chatId: '123123123@lid' }, FROM), 'LID_NOT_SUPPORTED');
});

test('a BSUID passes through, and a chat id with letters is never read as a number', () => {
  const text = load('waha/send-text.json');
  const send = (chatId) => waha.toZapClawSend({ ...text, chatId }, FROM);
  assert.equal(send('BR.1A2B3C4D5E6F7G8H9I0J').body.to, 'BR.1A2B3C4D5E6F7G8H9I0J');
  throwsCode(() => send('abc12345678@c.us'), 'INVALID_NUMBER');
});

test('message.received text becomes a WAHA message event', () => {
  const out = waha.fromZapClawWebhook(load('zapclaw/received-text.json'));
  assert.equal(out.event, 'message');
  assert.equal(out.session, 'default');
  assert.equal(out.timestamp, Date.parse('2026-05-21T14:00:00.000Z'));
  assert.deepEqual(out.me, { id: '15551617409@c.us', pushName: 'My Business' });
  assert.equal(out.payload.id, 'wamid.HBg...');
  assert.equal(out.payload.from, '5511888888888@c.us');
  assert.equal(out.payload.to, '15551617409@c.us');
  assert.equal(out.payload.fromMe, false);
  assert.equal(out.payload.body, 'Hello');
  assert.equal(out.payload.hasMedia, false);
  assert.equal(out.payload.media, null);
  assert.equal(out.payload.timestamp, 1747836000);
  assertKeysWithin(out, messageReference());
});

test('media messages carry media.url, mimetype and filename', () => {
  const image = waha.fromZapClawWebhook(load('zapclaw/received-image.json'), { session: 'sales' });
  assert.equal(image.session, 'sales');
  assert.equal(image.payload.hasMedia, true);
  assert.equal(image.payload.body, 'Here is the photo');
  assert.deepEqual(image.payload.media, {
    url: 'https://api.zapclaw.app/api/v1/media/1029384756102938',
    mimetype: 'image/jpeg',
    filename: null,
    error: null,
  });
  assertKeysWithin(image, messageReference());

  const doc = waha.fromZapClawWebhook(load('zapclaw/received-document.json'));
  assert.equal(doc.payload.media.filename, 'invoice-1234.pdf');
});

test('a reply carries replyTo.id', () => {
  const out = waha.fromZapClawWebhook(load('zapclaw/received-reply.json'));
  assert.deepEqual(out.payload.replyTo, { id: 'wamid.HBgQUVO_THE_QUOTED_MESSAGE', participant: '5511999999999@c.us' });
  assertKeysWithin(out, messageReference());
});

test('message.echo becomes message.any with fromMe true', () => {
  const out = waha.fromZapClawWebhook(load('zapclaw/echo-text.json'));
  assert.equal(out.event, 'message.any');
  assert.equal(out.payload.fromMe, true);
  assert.equal(out.payload.from, '15551617409@c.us');
  assert.equal(out.payload.to, '5511888888888@c.us');
});

test('message.status becomes message.ack with WAHA ack levels', () => {
  const reference = { ...load('waha/event-structure.json'), payload: load('waha/message-ack.json').payload };
  const delivered = waha.fromZapClawWebhook(load('zapclaw/status-delivered.json'));
  assert.equal(delivered.event, 'message.ack');
  assert.deepEqual(delivered.payload, {
    id: 'wamid.HBg...',
    from: '5511888888888@c.us',
    participant: null,
    fromMe: true,
    ack: 2,
    ackName: 'DEVICE',
  });
  assertKeysWithin(delivered, reference);
  const failed = waha.fromZapClawWebhook(load('zapclaw/status-failed.json'));
  assert.equal(failed.payload.ackName, 'ERROR');
  assert.equal(failed.payload.ack, -1);
  assert.equal(waha.fromZapClawWebhook(load('zapclaw/account-update.json')), null);
});

test('an id from a converted webhook can be quoted in the next send', () => {
  const inbound = waha.fromZapClawWebhook(load('zapclaw/received-text.json'));
  const call = waha.toZapClawSend({ chatId: inbound.payload.from, text: 'Thanks!', reply_to: inbound.payload.id }, FROM);
  assert.equal(call.body.to, '5511888888888');
  assert.equal(call.body.replyTo, 'wamid.HBg...');
});
