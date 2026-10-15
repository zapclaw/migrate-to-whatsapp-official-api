'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { zapi, MigrationError } = require('../src');

const load = (rel) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', rel), 'utf8'));
const FROM = { from: '15550100001' };
const BASE = '/instances/A20DA9C0183A2D35A260F53F5D2B9244/token/F3B0000000000000/';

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

test('send-text becomes /api/v1/send/text', () => {
  const call = zapi.toZapClawSend({ path: `${BASE}send-text`, body: load('zapi/send-text.json') }, FROM);
  assert.equal(call.path, '/api/v1/send/text');
  assert.deepEqual(call.body, { from: '15550100001', to: '5511999999999', text: 'Welcome to *Z-API*' });
  assert.deepEqual(call.dropped, []);
});

test('send-image by link becomes an image media send; viewOnce is reported', () => {
  const call = zapi.toZapClawSend({ path: `${BASE}send-image`, body: load('zapi/send-image.json') }, FROM);
  assert.equal(call.path, '/api/v1/send/media');
  assert.deepEqual(call.body, {
    from: '15550100001',
    to: '5511999999999',
    type: 'image',
    link: 'https://www.z-api.io/wp-content/themes/z-api/dist/images/logo.svg',
    caption: 'Logo',
  });
  assert.deepEqual(call.dropped, ['viewOnce']);
});

test('send-image by base64 is refused with the upload advice', () => {
  throwsCode(() => zapi.toZapClawSend(load('zapi/send-image-base64.json'), FROM), 'BASE64_MEDIA');
});

test('send-document/{extension} carries the extension into filename', () => {
  const call = zapi.toZapClawSend({ path: `${BASE}send-document/pdf`, body: load('zapi/send-document.json') }, FROM);
  assert.equal(call.body.type, 'document');
  assert.equal(call.body.link, 'https://expoforest.com.br/wp-content/uploads/2017/05/example.pdf');
  assert.equal(call.body.filename, 'My PDF.pdf');
});

test('a body sent without its path is recognized by its field', () => {
  assert.equal(zapi.toZapClawSend(load('zapi/send-text.json'), FROM).path, '/api/v1/send/text');
  assert.equal(zapi.toZapClawSend(load('zapi/send-document.json'), FROM).body.filename, 'My PDF');
});

test('a reply by messageId keeps only Cloud API ids', () => {
  const quoted = zapi.toZapClawSend({ ...load('zapi/send-image.json'), messageId: 'wamid.ABC' }, FROM);
  assert.equal(quoted.body.replyTo, 'wamid.ABC');
  const old = zapi.toZapClawSend({ ...load('zapi/send-image.json'), messageId: 'D241XXXX732339502B68' }, FROM);
  assert.equal(old.body.replyTo, undefined);
  assert.ok(old.dropped.includes('messageId (not a Cloud API message id)'));
});

test('groups and unknown endpoints are refused with a code', () => {
  throwsCode(() => zapi.toZapClawSend(load('zapi/send-group.json'), FROM), 'GROUP_NOT_SUPPORTED');
  throwsCode(() => zapi.toZapClawSend({ path: `${BASE}send-poll`, body: { phone: '5511999999999' } }, FROM), 'UNKNOWN_ENDPOINT');
});

test('a BSUID passes through, and a value with letters is never read as a number', () => {
  const send = (phone) => zapi.toZapClawSend({ phone, message: 'x' }, FROM);
  assert.equal(send('BR.1A2B3C4D5E6F7G8H9I0J').body.to, 'BR.1A2B3C4D5E6F7G8H9I0J');
  assert.equal(send('US.13491208655302741918').body.to, 'US.13491208655302741918');
  assert.equal(send('+55 (11) 99999-9999').body.to, '5511999999999');
  throwsCode(() => send('abc12345678'), 'INVALID_NUMBER');
  throwsCode(() => send('US.ENT.11815799212886844830'), 'INVALID_NUMBER');
  throwsCode(() => send('br.1a2b3c4d5e6f7g8h9i0j'), 'INVALID_NUMBER');
});

test('message.received text becomes a ReceivedCallback', () => {
  const out = zapi.fromZapClawWebhook(load('zapclaw/received-text.json'));
  assert.equal(out.type, 'ReceivedCallback');
  assert.equal(out.instanceId, '964283400112599');
  assert.equal(out.messageId, 'wamid.HBg...');
  assert.equal(out.phone, '5511888888888');
  assert.equal(out.fromMe, false);
  assert.equal(out.momment, 1747836000000);
  assert.equal(out.senderName, 'Maria Silva');
  assert.equal(out.connectedPhone, '15551617409');
  assert.deepEqual(out.text, { message: 'Hello' });
  assertKeysWithin(out, load('zapi/received-text.json'));
});

test('media messages map to the Z-API media objects', () => {
  const image = zapi.fromZapClawWebhook(load('zapclaw/received-image.json'));
  assert.deepEqual(image.image, {
    imageUrl: 'https://api.zapclaw.app/api/v1/media/1029384756102938',
    mimeType: 'image/jpeg',
    caption: 'Here is the photo',
  });
  assertKeysWithin(image, load('zapi/received-image.json'));

  const audio = zapi.fromZapClawWebhook(load('zapclaw/received-audio.json'));
  assert.equal(audio.audio.ptt, true);
  assert.equal(audio.audio.audioUrl, 'https://api.zapclaw.app/api/v1/media/2938475610293847');
  assertKeysWithin(audio, load('zapi/received-audio.json'));

  const video = zapi.fromZapClawWebhook(load('zapclaw/received-video.json'));
  assert.equal(video.video.videoUrl, 'https://api.zapclaw.app/api/v1/media/3847561029384756');
  assertKeysWithin(video, load('zapi/received-video.json'));

  const doc = zapi.fromZapClawWebhook(load('zapclaw/received-document.json'));
  assert.equal(doc.document.fileName, 'invoice-1234.pdf');
  assert.equal(doc.document.documentUrl, 'https://api.zapclaw.app/api/v1/media/4756102938475610');
  assertKeysWithin(doc, load('zapi/received-document.json'));

  // ZapClaw adds media_url to stickers the same way it does to images.
  const stickerBody = load('zapclaw/received-image.json');
  stickerBody.data.type = 'sticker';
  stickerBody.data.sticker = { id: '1', mime_type: 'image/webp', media_url: 'https://api.zapclaw.app/api/v1/media/1' };
  delete stickerBody.data.image;
  const sticker = zapi.fromZapClawWebhook(stickerBody);
  assert.deepEqual(sticker.sticker, { stickerUrl: 'https://api.zapclaw.app/api/v1/media/1', mimeType: 'image/webp' });
  assertKeysWithin(sticker, load('zapi/received-sticker.json'));
});

test('button, list and location replies use the Z-API fields', () => {
  const button = zapi.fromZapClawWebhook(load('zapclaw/received-button-reply.json'));
  assert.deepEqual(button.buttonsResponseMessage, { buttonId: 'confirm', message: 'Confirm' });
  assert.equal(button.referenceMessageId, 'wamid.HBgQUVO_THE_BUTTONS_MESSAGE');
  assertKeysWithin(button, load('zapi/received-button-response.json'));

  const list = zapi.fromZapClawWebhook(load('zapclaw/received-list-reply.json'));
  assert.equal(list.listResponseMessage.selectedRowId, 'row_2');
  assertKeysWithin(list, load('zapi/received-list-response.json'));

  const location = zapi.fromZapClawWebhook(load('zapclaw/received-location.json'));
  assert.equal(location.location.latitude, -23.5617);
  assert.equal(location.location.address, 'Av. Paulista, 1000');
  assertKeysWithin(location, load('zapi/received-location.json'));
});

test('message.echo becomes a ReceivedCallback with fromMe true', () => {
  const out = zapi.fromZapClawWebhook(load('zapclaw/echo-text.json'), { instanceId: 'MY-INSTANCE' });
  assert.equal(out.fromMe, true);
  assert.equal(out.phone, '5511888888888');
  assert.equal(out.instanceId, 'MY-INSTANCE');
  assert.equal(out.text.message, 'Hi! Here is your quote.');
});

test('message.status becomes a MessageStatusCallback; failed becomes a DeliveryCallback with error', () => {
  const out = zapi.fromZapClawWebhook(load('zapclaw/status-delivered.json'));
  assert.deepEqual(
    { ...out, zapclaw: undefined },
    {
      instanceId: '964283400112599',
      status: 'RECEIVED',
      ids: ['wamid.HBg...'],
      momment: 1747836005000,
      phone: '5511888888888',
      type: 'MessageStatusCallback',
      isGroup: false,
      zapclaw: undefined,
    }
  );
  assertKeysWithin(out, load('zapi/message-status.json'));

  const failed = zapi.fromZapClawWebhook(load('zapclaw/status-failed.json'));
  assert.deepEqual(
    { ...failed, zapclaw: undefined },
    {
      phone: '5511888888888',
      zaapId: null,
      messageId: 'wamid.HBg...',
      instanceId: '964283400112599',
      momment: 1747836005000,
      type: 'DeliveryCallback',
      error: 'Re-engagement message',
      zapclaw: undefined,
    }
  );
  assertKeysWithin(failed, load('zapi/delivery-callback-error.json'));

  // A failure with no title still carries a reason, never an empty error.
  const bare = load('zapclaw/status-failed.json');
  bare.data.errors = [{ code: 131026 }];
  assert.equal(zapi.fromZapClawWebhook(bare).error, 'Meta error 131026');
  delete bare.data.errors;
  assert.equal(zapi.fromZapClawWebhook(bare).error, 'Send failed');

  assert.equal(zapi.fromZapClawWebhook(load('zapclaw/account-update.json')), null);
});

test('the send answer reads like Z-API', () => {
  const out = zapi.fromZapClawSendResponse({ message: { id: 'b1f0', wamid: 'wamid.X', status: 'sent' } });
  assert.deepEqual(out, { zaapId: 'b1f0', messageId: 'wamid.X', id: 'wamid.X' });
});

test('an id from a converted webhook can be quoted in the next send', () => {
  const inbound = zapi.fromZapClawWebhook(load('zapclaw/received-text.json'));
  const call = zapi.toZapClawSend(
    { phone: inbound.phone, image: 'https://example.com/a.jpg', messageId: inbound.messageId },
    FROM
  );
  assert.equal(call.body.replyTo, 'wamid.HBg...');
});
