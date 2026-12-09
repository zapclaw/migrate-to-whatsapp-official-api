'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const UTM = 'utm_source=github&utm_medium=referral&utm_campaign=migrate-to-whatsapp-official-api';
// The keep-evolution-api folder is an asset of its own, counted apart.
const KEEP_EVOLUTION = 'keep-evolution-api';
const UTM_KEEP_EVOLUTION = 'utm_source=github&utm_medium=referral&utm_campaign=evolution-channel';

const files = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.git' || entry.name === 'node_modules') return [];
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : [full];
  });

const textFiles = files(ROOT).filter((f) => /\.(md|js|json|env|conf)$|LICENSE$|Caddyfile$|\.git(ignore|attributes)$/.test(f));
const rel = (f) => path.relative(ROOT, f);
// Configuration files whose comments start with #.
const hashComments = (f) => /\.(env|conf)$|Caddyfile$/.test(f);
const utmFor = (f) => (rel(f).split(path.sep)[0] === KEEP_EVOLUTION ? UTM_KEEP_EVOLUTION : UTM);
// Built from code points so this file itself holds neither character.
const DASHES = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');

test('no em dash or en dash anywhere', () => {
  for (const file of textFiles) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(DASHES.test(text) === false, `${rel(file)} has an em or en dash`);
  }
});

test('no spaced hyphen standing in for a dash in prose or comments', () => {
  for (const file of textFiles) {
    let inFence = false;
    fs.readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (file.endsWith('.md') && line.trim().startsWith('```')) inFence = !inFence;
        const isProse = file.endsWith('.md')
          ? !inFence
          : hashComments(file) ? /^\s*#/.test(line) : /^\s*(\/\/|\*|\/\*)/.test(line);
        if (!isProse) return;
        const body = line.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').replace(/`[^`]*`/g, '');
        assert.ok(!/\S - \S/.test(body), `${rel(file)}:${i + 1} has a spaced hyphen`);
      });
  }
});

test('every link to the ZapClaw site carries the GitHub UTM tags', () => {
  for (const file of textFiles) {
    const links = fs.readFileSync(file, 'utf8').match(/https:\/\/(?:app\.)?zapclaw\.app[^\s)\]"'<>`]*/g) || [];
    for (const link of links) {
      assert.ok(link.includes(utmFor(file)), `${rel(file)}: ${link} lacks the UTM tags`);
    }
  }
});

test('the docs never call ZapClaw itself official and never promise anything about bans', () => {
  for (const file of textFiles.filter((f) => f.endsWith('.md'))) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!/official\s+zapclaw|zapclaw(?:'s)?\s+official|zapclaw\s+oficial|oficial\s+(?:da|do)\s+zapclaw/i.test(text), `${rel(file)} calls ZapClaw official`);
    assert.ok(!/\b(ban|bans|banned|banning|banimento|banimentos|baneo|baneos|bloqueio|bloqueos)\b/i.test(text), `${rel(file)} talks about bans`);
  }
});
