'use strict';

/**
 * Runs the shim from environment variables:
 *
 *   PRODUCT=evolution ZAPCLAW_API_KEY=zc_live_... ZAPCLAW_FROM=15550100001 \
 *   SHIM_TOKEN=a-long-random-string ZAPCLAW_WEBHOOK_SECRET=... \
 *   FORWARD_TO=https://your-flow.example.com/webhook PORT=8080 \
 *   node examples/shim-server.js
 *
 * Then point the flow's base URL at this server, keep sending the credential
 * your old API expected (SHIM_TOKEN in its place), and set ZapClaw's webhook URL
 * to https://<this server>/zapclaw/webhook. Serve it over https in production.
 */

const http = require('node:http');
const { createShim } = require('../src');

const env = process.env;
const handler = createShim({
  product: env.PRODUCT,
  apiKey: env.ZAPCLAW_API_KEY,
  from: env.ZAPCLAW_FROM,
  shimToken: env.SHIM_TOKEN,
  webhookSecret: env.ZAPCLAW_WEBHOOK_SECRET,
  forwardTo: env.FORWARD_TO,
  adapterOptions: {
    instance: env.EVOLUTION_INSTANCE,
    instanceId: env.ZAPI_INSTANCE_ID,
    session: env.WAHA_SESSION,
  },
});

const port = Number(env.PORT || 8080);
http.createServer(handler).listen(port, () => {
  process.stdout.write(`Shim for ${env.PRODUCT} listening on port ${port}\n`);
});
