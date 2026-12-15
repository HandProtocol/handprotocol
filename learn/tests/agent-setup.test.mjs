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
import { validateAgentSetup, validateAgentSignin, AGENT_ENDPOINT_PATH, AGENT_SIGNIN_PATH } from '../lib/agent-setup.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const SETUP = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/content/agent-setup.json'), 'utf8'));
const ok = [{ key: 'claude-code', name: 'Claude Code', steps: [{ text: 'Add {endpoint}.', copy: 'Bearer {token}' }] }];

const SIGNIN = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/content/agent-signin.json'), 'utf8'));

describe('agent-setup.json', () => {
  test('the committed file is valid and covers the three agents', () => {
    assert.deepEqual(validateAgentSetup(SETUP), []);
    assert.deepEqual(SETUP.map((a) => a.key), ['claude-code', 'codex', 'gemini-cli']);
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
    assert.deepEqual(validateAgentSetup([{ ...ok[0], steps: [{ os: 'unix', text: 'x' }, { os: 'windows', text: 'x' }] }]), []);
    assert.match(validateAgentSetup([{ ...ok[0], steps: [{ os: 'mac', text: 'x' }] }]).join(), /os must be unix or windows/);
    assert.match(validateAgentSetup([{ ...ok[0], steps: [{ os: 'unix', text: 'x' }] }]).join(), /steps for unix only; add the windows ones/);
  });
  test('agent-signin.json: one entry per app; a code only where the app takes one, and never in a sign-in step', () => {
    assert.deepEqual(validateAgentSignin(SIGNIN, SETUP), []);
    assert.deepEqual(SIGNIN.map((a) => a.key), ['claude', 'claude-code', 'chatgpt', 'codex', 'gemini-cli', 'gemini']);
    assert.deepEqual(SIGNIN.filter((a) => a.code).map((a) => a.code), SETUP.map((a) => a.key));
    const one = (extra) => [{ key: 'x', name: 'X', steps: [{ text: 'Go', ...extra }] }];
    assert.deepEqual(validateAgentSignin(one({ link: 'https://claude.ai/c?u={endpoint}', label: 'Add' })), []);
    assert.match(validateAgentSignin(one({ copy: '{token}' })).join(), /\{token\} is not a placeholder \(use \{endpoint\}\)/);
    for (const link of ['https://evil.example/{endpoint}', 'http://claude.ai/x', 'https://claude.ai.evil.example/', 'https://claude.ai:444/', 'javascript:alert(1)', undefined]) {
      assert.match(validateAgentSignin(one({ link, label: 'Go' })).join(), /link must be https on claude\.ai/, String(link));
    }
    assert.match(validateAgentSignin(one({ link: 'https://claude.ai/x' })).join(), /needs a label/);
    assert.match(validateAgentSignin([{ ...one({})[0], code: 'nope' }], SETUP).join(), /code "nope" is not in agent-setup\.json/);
    // Apps are named, because the tab is for that app; their makers are not.
    assert.doesNotMatch(JSON.stringify(SIGNIN), /Anthropic|OpenAI|Google\b/);
  });
  test('registry.js carries the endpoint path and the setup', () => {
    const win = {};
    new Function('window', buildOutputs(REPO).get('web/learn/registry.js'))(win);
    assert.deepEqual(win.HAND_LEARN.agent, { endpointPath: AGENT_ENDPOINT_PATH, setup: SETUP, signin: { endpointPath: AGENT_SIGNIN_PATH, apps: SIGNIN } });
    assert.equal(AGENT_ENDPOINT_PATH, '/.netlify/functions/learn-mcp');
    assert.equal(AGENT_SIGNIN_PATH, '/api/learn-mcp');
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
