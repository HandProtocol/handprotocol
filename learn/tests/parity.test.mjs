// Key parity: the server, the browser and the pages all get their lesson
// list from learn/courses.json. No literal lesson-key list is left behind.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO, setup } from './helpers/fake-backend.mjs';
import { passingCheckpoint } from './helpers/final-quiz.mjs';
import { LEGACY_RETIRED, preSwitchRegistry } from './helpers/pre-switch.mjs';
import { buildOutputs } from '../build.mjs';

// After the switch, the first course as it was (helpers/pre-switch.mjs).
const PRE_SWITCH = LEGACY_RETIRED ? preSwitchRegistry() : null;
const reg = preSwitchRegistry();
const KEYS = reg.courses[0].modules.map((m) => m.key);
// The API is learn-api.js and the module it shares with learn-mcp.js.
const API_SRC = ['learn-api.js', '_learn-shared.js']
  .map((f) => fs.readFileSync(path.join(REPO, 'netlify/functions', f), 'utf8')).join('\n');
const CLIENT_SRC = fs.readFileSync(path.join(REPO, 'web/academy/learn.js'), 'utf8');
const KEY_LITERAL = /['"`]\d\d-[a-z][a-z-]*['"`/]/;

describe('no second lesson list', () => {
  test('learn-api.js (with _learn-shared.js) reads the registry and names no lesson or course', () => {
    assert.match(API_SRC, /require\('\.\.\/\.\.\/learn\/courses\.json'\)/);
    assert.doesNotMatch(API_SRC, KEY_LITERAL);
    assert.doesNotMatch(API_SRC, /Build your first app with Claude Code/);
    assert.doesNotMatch(API_SRC, /claude-code-101/);
  });
  test('learn.js reads window.HAND_LEARN and names no lesson', () => {
    assert.match(CLIENT_SRC, /window\.HAND_LEARN/);
    assert.doesNotMatch(CLIENT_SRC, KEY_LITERAL);
    assert.doesNotMatch(CLIENT_SRC, /lesson_key\.slice\(/);
    assert.doesNotMatch(CLIENT_SRC, /var LESSONS\b/);
  });
  test('registry.js carries the same keys, in order, with numbers and URLs', () => {
    const js = buildOutputs(REPO, PRE_SWITCH).get('web/academy/registry.js');
    const win = {};
    new Function('window', js)(win);
    const mods = win.HAND_LEARN.courses[0].modules;
    assert.deepEqual(mods.map((m) => m.key), KEYS);
    // The key's 00 to 08 stays in the URL; the welcome (00) has no number,
    // and the rest are Module 1 to 8, no leading zero.
    assert.deepEqual(mods.map((m) => m.num), KEYS.map((k) => (k.startsWith('00') ? null : Number(k.slice(0, 2)))));
    assert.deepEqual(mods.map((m) => m.label), KEYS.map((k) => (k.startsWith('00') ? 'Welcome' : `Module ${Number(k.slice(0, 2))}`)));
    assert.deepEqual(mods.map((m) => m.url), KEYS.map((k) => `/academy/${k}/`));
    assert.equal(win.HAND_LEARN.courses[0].final, reg.courses[0].final);
  });
});

describe('the API accepts exactly the registry lessons', () => {
  test('every registry key saves; anything else is refused', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const { token } = await h.signup();
    for (const lesson of KEYS) {
      const r = await h.call({ action: 'progress', lesson, status: 'in_progress', token });
      assert.equal(r.status, 200, lesson);
    }
    for (const lesson of ['09-extra', 'setup', '']) {
      const r = await h.call({ action: 'progress', lesson, status: 'in_progress', token });
      assert.equal(r.status, 400, `"${lesson}"`);
    }
  });
  test('the final module in the registry graduates, and alerts name the registry course', async (t) => {
    const h = setup();
    t.after(() => h.restore());
    const { token } = await h.signup();
    const r = await h.call({ action: 'progress', lesson: reg.courses[0].final, status: 'complete', checkpoint: passingCheckpoint(reg.courses[0].key, reg.courses[0].final), token });
    assert.equal(r.status, 200);
    const sent = JSON.stringify(h.backend);
    assert.match(sent, /graduated/);
    assert.match(sent, new RegExp(`Finished: ${reg.courses[0].title}`));
  });
});
