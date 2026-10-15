'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createShim, signZapClawBody } = require('../src');

const load = (rel) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', rel), 'utf8'));
const SECRET = 'whsec_test';
const TOKEN = 'shim-token-1234567890';

/** Starts a server on a free port; resolves to { url, close, requests }. */
const serve = (handler) =>
  new Promise((resolve) => {
    const requests = [];
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString('utf8');
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null });
      handler(req, res, raw);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}`, requests, close: () => new Promise((r) => server.close(r)) });
    });
  });

const json = (res, status, payload) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(payload));
};

const setup = async (product, zapclawAnswer = { status: 201, body: { message: { id: 'b1f0', to: '5511999999999', wamid: 'wamid.SENT', status: 'sent' } } }, flowStatus = 200) => {
  const zapclaw = await serve((req, res) => json(res, zapclawAnswer.status, zapclawAnswer.body));
  const flow = await serve((req, res) => json(res, flowStatus, { ok: true }));
  const shim = await new Promise((resolve) => {
    const handler = createShim({
      product,
      apiKey: 'zc_live_test',
      from: '15550100001',
      shimToken: TOKEN,
      webhookSecret: SECRET,
      forwardTo: `${flow.url}/hook`,
      apiBase: zapclaw.url,
    });
    const server = http.createServer(handler).listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
  const close = () => Promise.all([zapclaw.close(), flow.close(), shim.close()]);
  return { zapclaw, flow, shim, close };
};

test('an Evolution sendText call reaches ZapClaw converted, and the answer reads like Evolution', async () => {
  const s = await setup('evolution');
  try {
    const res = await fetch(`${s.shim.url}/message/sendText/my-instance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: TOKEN, 'Idempotency-Key': 'k-1' },
      body: JSON.stringify({ number: '5511999999999', text: 'Hello' }),
    });
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), {
      key: { remoteJid: '5511999999999@s.whatsapp.net', fromMe: true, id: 'wamid.SENT' },
      status: 'SERVER_ACK',
    });
    const sent = s.zapclaw.requests[0];
    assert.equal(sent.url, '/api/v1/send/text');
    assert.equal(sent.headers['x-api-key'], 'zc_live_test');
    assert.equal(sent.headers['idempotency-key'], 'k-1');
    assert.deepEqual(sent.body, { from: '15550100001', to: '5511999999999', text: 'Hello' });
  } finally {
    await s.close();
  }
});

test('a Z-API call is authorized by the token in its path', async () => {
  const s = await setup('zapi');
  try {
    const res = await fetch(`${s.shim.url}/instances/ABC/token/${TOKEN}/send-document/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '5511999999999', document: 'https://example.com/a.pdf', fileName: 'Invoice' }),
    });
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { zaapId: 'b1f0', messageId: 'wamid.SENT', id: 'wamid.SENT' });
    assert.equal(s.zapclaw.requests[0].body.filename, 'Invoice.pdf');
  } finally {
    await s.close();
  }
});

test('a call without the shim token is refused and never reaches ZapClaw', async () => {
  const s = await setup('waha');
  try {
    const res = await fetch(`${s.shim.url}/api/sendText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': 'wrong' },
      body: JSON.stringify(load('waha/send-text.json')),
    });
    assert.equal(res.status, 401);
    assert.equal(s.zapclaw.requests.length, 0);
  } finally {
    await s.close();
  }
});

test('a request that cannot be converted answers 400 with its code', async () => {
  const s = await setup('waha');
  try {
    const res = await fetch(`${s.shim.url}/api/sendText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': TOKEN },
      body: JSON.stringify({ ...load('waha/send-text.json'), chatId: '120363@g.us' }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, 'GROUP_NOT_SUPPORTED');
    assert.equal(s.zapclaw.requests.length, 0);
  } finally {
    await s.close();
  }
});

test('a ZapClaw refusal passes through unchanged (window closed)', async () => {
  const refusal = { status: 422, body: { error: 'The 24-hour customer service window with this contact is closed.', meta_code: 131047 } };
  const s = await setup('waha', refusal);
  try {
    const res = await fetch(`${s.shim.url}/api/sendText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': TOKEN },
      body: JSON.stringify(load('waha/send-text.json')),
    });
    assert.equal(res.status, 422);
    assert.equal((await res.json()).meta_code, 131047);
  } finally {
    await s.close();
  }
});

test('a signed ZapClaw webhook is forwarded to the flow in the old shape', async () => {
  const s = await setup('waha');
  try {
    const raw = JSON.stringify(load('zapclaw/received-text.json'));
    const res = await fetch(`${s.shim.url}/zapclaw/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ZapClaw-Signature': signZapClawBody(raw, SECRET),
        'X-ZapClaw-Event': 'message.received',
        'X-ZapClaw-Delivery': 'd-1',
      },
      body: raw,
    });
    assert.equal(res.status, 200);
    const forwarded = s.flow.requests[0];
    assert.equal(forwarded.url, '/hook');
    assert.equal(forwarded.headers['x-zapclaw-delivery'], 'd-1');
    assert.equal(forwarded.body.event, 'message');
    assert.equal(forwarded.body.payload.body, 'Hello');
  } finally {
    await s.close();
  }
});

test('an unsigned webhook is refused, a failing flow makes ZapClaw retry', async () => {
  const s = await setup('evolution', undefined, 500);
  try {
    const raw = JSON.stringify(load('zapclaw/received-text.json'));
    const unsigned = await fetch(`${s.shim.url}/zapclaw/webhook`, { method: 'POST', body: raw });
    assert.equal(unsigned.status, 401);
    assert.equal(s.flow.requests.length, 0);
    const signed = await fetch(`${s.shim.url}/zapclaw/webhook`, {
      method: 'POST',
      headers: { 'X-ZapClaw-Signature': signZapClawBody(raw, SECRET) },
      body: raw,
    });
    assert.equal(signed.status, 502);
    assert.equal(s.flow.requests.length, 1);
  } finally {
    await s.close();
  }
});

test('an uncertain delivery (202) reaches the flow unchanged, with its code and warning', async () => {
  const uncertain = {
    status: 202,
    body: {
      message: { id: 'b1f0', to: '5511999999999', status: 'indeterminate' },
      delivery: 'unknown',
      code: 'DELIVERY_INDETERMINATE',
      warning: 'Repeating this send can deliver it twice: repeat it with the same Idempotency-Key.',
    },
  };
  for (const product of ['evolution', 'zapi']) {
    const s = await setup(product, uncertain);
    try {
      const call =
        product === 'evolution'
          ? { url: '/message/sendText/my-instance', headers: { apikey: TOKEN }, body: { number: '5511999999999', text: 'Hello' } }
          : { url: `/instances/ABC/token/${TOKEN}/send-text`, headers: {}, body: { phone: '5511999999999', message: 'Hello' } };
      const res = await fetch(`${s.shim.url}${call.url}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...call.headers },
        body: JSON.stringify(call.body),
      });
      assert.equal(res.status, 202);
      assert.deepEqual(await res.json(), uncertain.body);
    } finally {
      await s.close();
    }
  }
});

test('a failed send reaches a Z-API flow as a DeliveryCallback with error', async () => {
  const s = await setup('zapi');
  try {
    const raw = JSON.stringify(load('zapclaw/status-failed.json'));
    const res = await fetch(`${s.shim.url}/zapclaw/webhook`, {
      method: 'POST',
      headers: { 'X-ZapClaw-Signature': signZapClawBody(raw, SECRET) },
      body: raw,
    });
    assert.equal(res.status, 200);
    const forwarded = s.flow.requests[0].body;
    assert.equal(forwarded.type, 'DeliveryCallback');
    assert.equal(forwarded.error, 'Re-engagement message');
    assert.equal(forwarded.messageId, 'wamid.HBg...');
  } finally {
    await s.close();
  }
});

test('an event with no counterpart is acknowledged and not forwarded', async () => {
  const s = await setup('zapi');
  try {
    const raw = JSON.stringify(load('zapclaw/account-update.json'));
    const res = await fetch(`${s.shim.url}/zapclaw/webhook`, {
      method: 'POST',
      headers: { 'X-ZapClaw-Signature': signZapClawBody(raw, SECRET) },
      body: raw,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { forwarded: false });
    assert.equal(s.flow.requests.length, 0);
  } finally {
    await s.close();
  }
});

test('ZapClaw out of reach answers 502', async () => {
  const handler = createShim({
    product: 'waha',
    apiKey: 'zc_live_test',
    from: '15550100001',
    shimToken: TOKEN,
    webhookSecret: SECRET,
    fetch: async () => {
      throw new Error('connect ECONNREFUSED');
    },
  });
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/sendText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': TOKEN },
      body: JSON.stringify(load('waha/send-text.json')),
    });
    assert.equal(res.status, 502);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('createShim refuses an incomplete configuration', () => {
  assert.throws(() => createShim({ product: 'other' }), (e) => e.code === 'UNKNOWN_PRODUCT');
  assert.throws(() => createShim({ product: 'waha', apiKey: 'k', from: '1' }), (e) => e.code === 'MISSING_CONFIG');
});
