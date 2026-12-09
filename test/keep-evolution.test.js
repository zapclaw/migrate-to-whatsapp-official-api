'use strict';

// The keep-evolution-api folder: what a reader copies has to stay consistent.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'keep-evolution-api');
const read = (name) => fs.readFileSync(path.join(DIR, name), 'utf8');

test('the environment lines point Evolution at ZapClaw', () => {
  const env = read('evolution.env');
  assert.match(env, /^WA_BUSINESS_URL=https:\/\/api\.zapclaw\.app$/m);
  assert.match(env, /^WA_BUSINESS_VERSION=v\d+\.\d+$/m);
});

test('the instance body uses the WhatsApp Business integration with placeholders only', () => {
  const body = JSON.parse(read('create-instance.json'));
  assert.equal(body.integration, 'WHATSAPP-BUSINESS');
  assert.equal(body.qrcode, false);
  assert.deepEqual(Object.keys(body).sort(), ['businessId', 'instanceName', 'integration', 'number', 'qrcode', 'token']);
  for (const field of ['number', 'businessId', 'token']) {
    assert.match(body[field], /^[A-Z_]+$/, `${field} must stay a placeholder`);
  }
});

test('both proxies publish the webhook only under the random segment and close the bare path', () => {
  const caddy = read('Caddyfile');
  assert.match(caddy, /handle \/CHANGE_ME_LONG_RANDOM\/webhook\/meta \{\s*uri strip_prefix \/CHANGE_ME_LONG_RANDOM/);
  assert.match(caddy, /handle \/webhook\/meta\* \{\s*respond 404/);
  const nginx = read('nginx.conf');
  assert.match(nginx, /location = \/CHANGE_ME_LONG_RANDOM\/webhook\/meta \{\s*proxy_pass http:\/\/[^;]+\/webhook\/meta;/);
  assert.match(nginx, /location \^~ \/webhook\/meta \{\s*return 404;/);
});

test('the three guides name the same files and the same webhook path', () => {
  for (const name of ['README.md', 'README.pt-BR.md', 'README.es.md']) {
    const text = read(name);
    for (const file of ['evolution.env', 'create-instance.json', 'Caddyfile', 'nginx.conf']) {
      assert.ok(text.includes(`(${file})`), `${name} does not link ${file}`);
    }
    assert.ok(text.includes('/webhook/meta'), `${name} does not name /webhook/meta`);
    assert.ok(text.includes('#keep-evolution'), `${name} does not link the site section`);
  }
});

// What the production test with Evolution API 2.3.8 showed (2026-12-08): every
// guide has to say it, so no language promises more than the others.
test('the three guides state what the production test showed', () => {
  for (const name of ['README.md', 'README.pt-BR.md', 'README.es.md']) {
    const text = read(name);
    assert.ok(text.includes('2.3.8'), `${name} does not name the tested version`);
    // Received files are fetched through Evolution, not carried in its webhook.
    assert.ok(text.includes('`POST /chat/getBase64FromMediaMessage/{instance}`'), `${name} does not say how a flow gets a received file`);
    // Statuses reach Evolution since the Meta format sends them without contacts
    // (retest after the backend fix); the gap the first test found is gone.
    assert.ok(/sent, delivered, read|enviada, entregue, lida|enviado, entregado, leído/.test(text), `${name} does not say status updates arrive`);
    assert.ok(!text.includes("reading 'name'"), `${name} still describes the status gap`);
    // Audio goes as an audio file, never as a voice message (status retest).
    assert.ok(/as an audio file, never as\s+a voice message|como arquivo de\s+áudio, nunca como mensagem de voz|como archivo de\s+audio, nunca como mensaje de voz/.test(text), `${name} does not say audio goes as a file`);
    // A refusal is answered 201 with Meta's error object as the body.
    assert.ok(/\b201\b/.test(text) && text.includes('`code`'), `${name} does not say how a refusal comes back`);
  }
});
