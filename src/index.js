'use strict';

const evolution = require('./evolution');
const zapi = require('./zapi');
const waha = require('./waha');
const { signZapClawBody, verifyZapClawSignature } = require('./signature');
const { fetchMedia } = require('./media');
const { createShim } = require('./shim');
const { MigrationError, ZAPCLAW_PATHS, ZAPCLAW_API_BASE } = require('./common');

module.exports = {
  evolution,
  zapi,
  waha,
  adapters: { evolution, zapi, waha },
  verifyZapClawSignature,
  signZapClawBody,
  fetchMedia,
  createShim,
  MigrationError,
  ZAPCLAW_PATHS,
  ZAPCLAW_API_BASE,
};
