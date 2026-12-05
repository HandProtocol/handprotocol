// learn/content/agent-setup.json (the connect card's per-agent setup), its
// place in registry.js, and the core helpers the site uses for it and for
// achievements.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';
import { fixtureRoot } from './helpers/fixture-registry.mjs';
import { buildOutputs } from '../build.mjs';
import { validateAgentSetup, AGENT_ENDPOINT_PATH } from '../lib/agent-setup.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const SETUP = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/content/agent-setup.json'), 'utf8'));
const ok = [{ key: 'claude-code', name: 'Claude Code', steps: [{ text: 'Add {endpoint}.', copy: '{endpoint}' }], fallback: [{ text: 'Or a code.', copy: 'Bearer {token}' }] }];

describe('agent-setup.json', () => {
  test('the committed file is valid and covers the apps, sign-in first', () => {
    assert.deepEqual(validateAgentSetup(SETUP), []);
    assert.deepEqual(SETUP.map((a) => a.key), ['claude', 'claude-code', 'chatgpt', 'codex', 'gemini-cli', 'gemini']);
    // A code only where the app can take one; never in a sign-in step.
    assert.deepEqual(SETUP.filter((a) => a.fallback).map((a) => a.key), ['claude-code', 'codex', 'gemini-cli']);
  });
  test('sign-in steps never hold the code; a link is a button to an app\'s own page', () => {
    assert.match(validateAgentSetup([{ ...ok[0], steps: [{ text: 'x', copy: '{token}' }] }]).join(), /belongs in a fallback step/);
    assert.match(validateAgentSetup([{ ...ok[0], steps: [{ text: 'x', link: 'https://evil.example/{endpoint}', label: 'Go' }] }]).join(), /link must be https on claude\.ai or chatgpt\.com/);
    assert.match(validateAgentSetup([{ ...ok[0], steps: [{ text: 'x', link: 'https://claude.ai/x' }] }]).join(), /needs a label/);
    assert.match(validateAgentSetup([{ ...ok[0], fallback: [{ text: 'x', link: 'https://claude.ai/x', label: 'Go' }] }]).join(), /fallback step has no link/);
    assert.deepEqual(validateAgentSetup([{ ...ok[0], steps: [{ text: 'x', link: 'https://claude.ai/c?u={endpoint}', label: 'Add' }] }]), []);
  });
  test('validation: shape, keys, lengths, unknown fields, placeholders', () => {
    assert.deepEqual(validateAgentSetup(ok), []);
    assert.match(validateAgentSetup([]).join(), /non-empty/);
    assert.match(validateAgentSetup([...ok, ...ok]).join(), /used twice/);
    assert.match(validateAgentSetup([{ ...ok[0], key: 'Bad Key' }]).join(), /lowercase/);
    assert.match(validateAgentSetup([{ ...ok[0], steps: [] }]).join(), /1 to 6/);
    assert.match(validateAgentSetup([{ ...ok[0], icon: 'x' }]).join(), /unknown field "icon"/);
    assert.match(validateAgentSetup([{ ...ok[0], steps: [{ text: 'x', copy: '{secret}' }] }]).join(), /\{secret\} is not a placeholder/);
    assert.match(validateAgentSetup([{ ...ok[0], steps: [{ text: 'x'.repeat(241) }] }]).join(), /240 characters/);
  });
  test('registry.js carries the endpoint path and the setup', () => {
    const win = {};
    new Function('window', buildOutputs(REPO).get('web/learn/registry.js'))(win);
    assert.deepEqual(win.HAND_LEARN.agent, { endpointPath: AGENT_ENDPOINT_PATH, setup: SETUP });
    assert.equal(AGENT_ENDPOINT_PATH, '/api/learn-mcp');
  });
  test('a missing or bad file fails the build', (t) => {
    const root = fixtureRoot(t);
    fs.writeFileSync(path.join(root, 'learn/content/agent-setup.json'), JSON.stringify([{ key: 'x', name: 'X', steps: [{ text: '{oops}' }] }]));
    assert.throws(() => buildOutputs(root), /agent-setup\.json: agent x step 1: \{oops\}/);
    fs.rmSync(path.join(root, 'learn/content/agent-setup.json'));
    assert.throws(() => buildOutputs(root), /agent-setup\.json: missing/);
  });
});

describe('core helpers for the site', () => {
  test('fillAgentStep fills {endpoint} and {token} and nothing else', () => {
    assert.equal(core.fillAgentStep('Go to {endpoint} with {token}; keep {other}', { endpoint: 'https://e', token: 'hl_x' }),
      'Go to https://e with hl_x; keep {other}');
    assert.equal(core.fillAgentStep('{token}', {}), '{token}');
  });
  test('achievementTally counts this course\'s rows, leaving out the other door', () => {
    const modules = [
      { key: 'a', achievements: [{ key: 'one' }, { key: 'rep-only', door: 'rep' }] },
      { key: 'b' },
      { key: 'c', achievements: [{ key: 'owner-only', door: 'owner' }] },
    ];
    const rows = [
      { course_key: 'k', achievement_key: 'one' },
      { course_key: 'k', achievement_key: 'owner-only' },
      { course_key: 'other', achievement_key: 'rep-only' },
    ];
    assert.deepEqual(core.achievementTally(modules, rows, 'k', null).total, 3);
    const rep = core.achievementTally(modules, rows, 'k', 'rep');
    assert.equal(rep.total, 2);
    assert.equal(rep.done, 1);
    const owner = core.achievementTally(modules, rows, 'k', 'owner');
    assert.deepEqual([owner.done, owner.total], [2, 2]);
    assert.deepEqual(core.achievementTally(null, null, 'k', null), { total: 0, done: 0, doneKeys: {} });
  });
  test('the stored session keeps achievements', () => {
    const rows = [{ course_key: 'k', achievement_key: 'one' }];
    assert.deepEqual(core.normalizeStore({ achievements: rows }).achievements, rows);
    assert.equal(core.normalizeStore({}).achievements, undefined);
  });
});
