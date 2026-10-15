'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { evolution, MigrationError } = require('../src');

const load = (rel) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', rel), 'utf8'));
const FROM = { from: '+1 555 010-0001' };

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

test('sendText body (Evolution API 2.3.7 schema) becomes /api/v1/send/text', () => {
  const call = evolution.toZapClawSend(load('evolution/send-text.json'), FROM);
  assert.equal(call.method, 'POST');
  assert.equal(call.path, '/api/v1/send/text');
  assert.deepEqual(call.body, { from: '15550100001', to: '5511999999999', text: 'Hello', previewUrl: false });
  assert.deepEqual(call.dropped, ['delay']);
});

test('sendText body in the docs site shape (textMessage.text) is read too', () => {
  const call = evolution.toZapClawSend(
    { path: '/message/sendText/my-instance', body: load('evolution/send-text-docs-site.json') },
    FROM
  );
  assert.equal(call.path, '/api/v1/send/text');
  assert.equal(call.body.text, 'Hello');
});

test('a quoted Cloud API id becomes replyTo and a JID becomes digits', () => {
  const call = evolution.toZapClawSend(load('evolution/send-text-quoted.json'), FROM);
  assert.equal(call.body.to, '5511999999999');
  assert.equal(call.body.replyTo, 'wamid.HBgNNTUxMTk5OTk5OTk5ORUCABIYFjNFQjBDMDVGRjJEM0EwMDY4QjJBMkQA');
  assert.deepEqual(call.dropped, []);
});

test('a quoted Baileys id cannot be quoted on the Cloud API and is reported', () => {
  const call = evolution.toZapClawSend(load('evolution/send-text-quoted-baileys.json'), FROM);
  assert.equal(call.body.replyTo, undefined);
  assert.deepEqual(call.dropped, ['quoted.key.id (not a Cloud API message id)']);
});

test('sendMedia image becomes /api/v1/send/media with link and caption', () => {
  const call = evolution.toZapClawSend({ path: '/message/sendMedia/my-instance', body: load('evolution/send-media-image.json') }, FROM);
  assert.equal(call.path, '/api/v1/send/media');
  assert.deepEqual(call.body, {
    from: '15550100001',
    to: '5511999999999',
    type: 'image',
    link: 'https://example.com/logo.png',
    caption: 'Logo',
  });
  assert.deepEqual(call.dropped, ['mimetype']);
});

test('sendMedia document keeps the file name as filename', () => {
  const call = evolution.toZapClawSend(load('evolution/send-media-document.json'), FROM);
  assert.equal(call.body.type, 'document');
  assert.equal(call.body.filename, 'invoice-1234.pdf');
  assert.equal(call.body.caption, 'Your invoice');
});

test('base64 media is refused with the upload advice', () => {
  throwsCode(() => evolution.toZapClawSend(load('evolution/send-media-base64.json'), FROM), 'BASE64_MEDIA');
});

test('an http media link is refused: ZapClaw fetches https only', () => {
  const body = { ...load('evolution/send-media-image.json'), media: 'http://example.com/logo.png' };
  throwsCode(() => evolution.toZapClawSend(body, FROM), 'MEDIA_NOT_HTTPS');
});

test('sendWhatsAppAudio becomes an audio media send', () => {
  const call = evolution.toZapClawSend(load('evolution/send-audio.json'), FROM);
  assert.equal(call.body.type, 'audio');
  assert.equal(call.body.link, 'https://example.com/voice.ogg');
  assert.deepEqual(call.dropped, ['delay']);
});

test('sendTemplate becomes /api/v1/send/template', () => {
  const call = evolution.toZapClawSend({ path: '/message/sendTemplate/my-instance', body: load('evolution/send-template.json') }, FROM);
  assert.equal(call.path, '/api/v1/send/template');
  assert.deepEqual(call.body, {
    from: '15550100001',
    to: '5511999999999',
    templateName: 'order_update',
    language: 'en_US',
    components: [{ type: 'body', parameters: [{ type: 'text', text: '1234' }] }],
  });
});

test('groups, a missing sender and unknown endpoints are refused with a code', () => {
  throwsCode(() => evolution.toZapClawSend(load('evolution/send-group.json'), FROM), 'GROUP_NOT_SUPPORTED');
  throwsCode(() => evolution.toZapClawSend(load('evolution/send-text.json'), {}), 'MISSING_FROM');
  throwsCode(() => evolution.toZapClawSend({ path: '/message/sendPoll/x', body: { number: '5511999999999' } }, FROM), 'UNSUPPORTED_ENDPOINT');
  throwsCode(() => evolution.toZapClawSend({ path: '/chat/whatsappNumbers/x', body: {} }, FROM), 'UNKNOWN_ENDPOINT');
});

test('a BSUID passes through, and a JID with letters or a device suffix is refused', () => {
  const send = (number) => evolution.toZapClawSend({ number, text: 'x' }, FROM);
  assert.equal(send('BR.1A2B3C4D5E6F7G8H9I0J').body.to, 'BR.1A2B3C4D5E6F7G8H9I0J');
  assert.equal(send('5511999999999@s.whatsapp.net').body.to, '5511999999999');
  throwsCode(() => send('US.1A2B3C4D5E6F7G8H9I0Jx@s.whatsapp.net'), 'INVALID_NUMBER');
  throwsCode(() => send('5511999999999:12@s.whatsapp.net'), 'INVALID_NUMBER');
});

test('message.received text becomes messages.upsert with the fields flows read', () => {
  const out = evolution.fromZapClawWebhook(load('zapclaw/received-text.json'));
  assert.equal(out.event, 'messages.upsert');
  assert.equal(out.instance, '964283400112599');
  assert.equal(out.sender, '15551617409@s.whatsapp.net');
  assert.equal(out.date_time, '2026-05-21T14:00:00.000Z');
  assert.deepEqual(out.data.key, { remoteJid: '5511888888888@s.whatsapp.net', fromMe: false, id: 'wamid.HBg...' });
  assert.equal(out.data.pushName, 'Maria Silva');
  assert.equal(out.data.message.conversation, 'Hello');
  assert.equal(out.data.messageType, 'conversation');
  assert.equal(out.data.messageTimestamp, 1747836000);
  assert.equal(out.data.contextInfo, null);
  assert.equal(out.zapclaw.data.user_id, 'BR.1A2B3C4D5E6F7G8H9I0J');
  assertKeysWithin(out, load('evolution/messages-upsert-reference.json'));
});

test('the instance name a flow expects can be set', () => {
  const out = evolution.fromZapClawWebhook(load('zapclaw/received-text.json'), { instance: 'my-instance', includeOriginal: false });
  assert.equal(out.instance, 'my-instance');
  assert.equal(out.zapclaw, undefined);
});

test('media messages carry Baileys keys and mediaUrl', () => {
  const reference = load('evolution/messages-upsert-reference.json');
  const image = evolution.fromZapClawWebhook(load('zapclaw/received-image.json'));
  assert.equal(image.data.messageType, 'imageMessage');
  assert.deepEqual(image.data.message.imageMessage, { mimetype: 'image/jpeg', caption: 'Here is the photo' });
  assert.equal(image.data.message.mediaUrl, 'https://api.zapclaw.app/api/v1/media/1029384756102938');
  assertKeysWithin(image, reference);

  const doc = evolution.fromZapClawWebhook(load('zapclaw/received-document.json'));
  assert.equal(doc.data.messageType, 'documentMessage');
  assert.equal(doc.data.message.documentMessage.fileName, 'invoice-1234.pdf');
  assert.equal(doc.data.message.documentMessage.caption, 'Your invoice');
  assertKeysWithin(doc, reference);

  const audio = evolution.fromZapClawWebhook(load('zapclaw/received-audio.json'));
  assert.equal(audio.data.messageType, 'audioMessage');
  assert.equal(audio.data.message.audioMessage.ptt, true);
  assertKeysWithin(audio, reference);

  const video = evolution.fromZapClawWebhook(load('zapclaw/received-video.json'));
  assert.equal(video.data.messageType, 'videoMessage');
  assertKeysWithin(video, reference);
});

test('a reply carries contextInfo.stanzaId, a button reply reads as text', () => {
  const reply = evolution.fromZapClawWebhook(load('zapclaw/received-reply.json'));
  assert.deepEqual(reply.data.contextInfo, {
    stanzaId: 'wamid.HBgQUVO_THE_QUOTED_MESSAGE',
    participant: '5511999999999@s.whatsapp.net',
  });
  const button = evolution.fromZapClawWebhook(load('zapclaw/received-button-reply.json'));
  assert.equal(button.data.messageType, 'conversation');
  assert.equal(button.data.message.conversation, 'Confirm');
});

test('message.echo becomes messages.upsert with fromMe true', () => {
  const out = evolution.fromZapClawWebhook(load('zapclaw/echo-text.json'));
  assert.equal(out.event, 'messages.upsert');
  assert.equal(out.data.key.fromMe, true);
  assert.equal(out.data.key.remoteJid, '5511888888888@s.whatsapp.net');
  assert.equal(out.data.pushName, 'My Business');
  assert.equal(out.data.message.conversation, 'Hi! Here is your quote.');
});

test('message.status becomes messages.update with Evolution status names', () => {
  const reference = load('evolution/messages-update-reference.json');
  const delivered = evolution.fromZapClawWebhook(load('zapclaw/status-delivered.json'));
  assert.equal(delivered.event, 'messages.update');
  assert.deepEqual(delivered.data, {
    keyId: 'wamid.HBg...',
    remoteJid: '5511888888888@s.whatsapp.net',
    fromMe: true,
    status: 'DELIVERY_ACK',
  });
  assertKeysWithin(delivered, reference);
  assert.equal(evolution.fromZapClawWebhook(load('zapclaw/status-failed.json')).data.status, 'ERROR');
});

test('events with no Evolution counterpart return null', () => {
  assert.equal(evolution.fromZapClawWebhook(load('zapclaw/account-update.json')), null);
  assert.equal(evolution.fromZapClawWebhook(null), null);
});

test('the send answer reads like Evolution (key.id is the Cloud API id)', () => {
  const out = evolution.fromZapClawSendResponse({ message: { id: 'b1f0', to: '5511888888888', wamid: 'wamid.X', status: 'sent' } });
  assert.deepEqual(out, { key: { remoteJid: '5511888888888@s.whatsapp.net', fromMe: true, id: 'wamid.X' }, status: 'SERVER_ACK' });
});

test('an id from a converted webhook can be quoted in the next send', () => {
  const inbound = evolution.fromZapClawWebhook(load('zapclaw/received-text.json'));
  const call = evolution.toZapClawSend(
    { number: inbound.data.key.remoteJid, text: 'Thanks!', quoted: { key: { id: inbound.data.key.id } } },
    FROM
  );
  assert.equal(call.body.to, '5511888888888');
  assert.equal(call.body.replyTo, 'wamid.HBg...');
});
