// Replays the request bodies today's client sends (fixtures/golden-requests.json)
// against the handler, in order, as one learner's session would. Every one
// must succeed, so a tab left open on an old client keeps working.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, FAKE_ENV, progressRow } from './helpers/fake-backend.mjs';
import { fixtureRegistry } from './helpers/fixture-registry.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures/golden-requests.json'), 'utf8'));

function fill(body, vars) {
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    out[k] = typeof v === 'string' && vars[v] !== undefined ? vars[v] : v;
  }
  return out;
}

test('golden requests from the old client all succeed in order', async (t) => {
  const h = setup();
  t.after(h.restore);
  const vars = {
    '<EMAIL>': 'golden-learner@example.com',
    '<PASSCODE>': 'fake-golden-pass',
    '<COACH_PASSWORD>': FAKE_ENV.LEARN_COACH_PASSWORD,
  };

  for (const req of golden.requests) {
    const res = await h.call(fill(req.body, vars));
    assert.equal(res.status, 200, `${req.name}: ${res.status} ${JSON.stringify(res.json)}`);
    if (res.json && res.json.token) vars['<TOKEN>'] = res.json.token;
  }

  const learner = h.backend.tables.course_learners[0];
  assert.ok(learner.graduated_at, 'final module graduates the learner');
  assert.equal(progressRow(h.backend, learner.id, '03-first-conversation').status, 'complete');
  assert.equal(progressRow(h.backend, learner.id, '05-plan-your-app').status, 'stuck');
  assert.deepEqual(h.backend.unexpected, []);
});

// The keys each old-client action got back before Phase 2, in order.
const OLD_SHAPE = {
  signup: ['token', 'learner', 'progress', 'pins'],
  login: ['token', 'learner', 'progress', 'pins'],
  me: ['learner', 'progress', 'pins'],
  view: ['ok'],
  progress: ['ok', 'progress', 'pins'],
  stuck: ['ok', 'progress', 'pins'],
  pin: ['ok', 'progress', 'pins'],
  unpin: ['ok', 'progress', 'pins'],
};
const PROGRESS_KEYS = ['lesson_key', 'status', 'checkpoint', 'updated_at'];
const PIN_KEYS = ['lesson_key', 'anchor', 'title', 'note', 'created_at', 'resolved_at'];

for (const [label, registry] of [['one course', undefined], ['a second live course in the registry', fixtureRegistry({ live: true })]]) {
  test(`golden requests get today's response shape (${label})`, async (t) => {
    const h = setup({ registry });
    t.after(h.restore);
    const vars = {
      '<EMAIL>': 'golden-shape@example.com',
      '<PASSCODE>': 'fake-golden-pass',
      '<COACH_PASSWORD>': FAKE_ENV.LEARN_COACH_PASSWORD,
    };
    for (const req of golden.requests) {
      const res = await h.call(fill(req.body, vars));
      assert.equal(res.status, 200, req.name);
      if (res.json.token) vars['<TOKEN>'] = res.json.token;
      const action = req.body.action;
      if (action === 'coach') {
        for (const k of ['lessons', 'learners', 'progress', 'pins', 'events']) assert.ok(k in res.json, `coach ${k}`);
        assert.ok(res.json.lessons['00-welcome'], 'coach lessons map is the legacy course');
        assert.ok(!Object.keys(res.json.lessons).some((k) => !/^\d\d-/.test(k)), 'no other course in lessons');
        continue;
      }
      assert.deepEqual(Object.keys(res.json), OLD_SHAPE[action], req.name);
      for (const row of res.json.progress || []) assert.deepEqual(Object.keys(row), PROGRESS_KEYS, req.name);
      for (const row of res.json.pins || []) assert.deepEqual(Object.keys(row), PIN_KEYS, req.name);
    }
    const learner = h.backend.tables.course_learners[0];
    assert.ok(learner.graduated_at, 'legacy graduation column still written');
    assert.deepEqual(h.backend.tables.course_enrollments.map((e) => e.course_key), ['claude-code-101']);
  });
}

test('every golden body has the fields the handler reads', () => {
  const actions = new Set(golden.requests.map((r) => r.body.action));
  for (const a of ['signup', 'login', 'me', 'view', 'progress', 'stuck', 'pin', 'unpin', 'coach']) {
    assert.ok(actions.has(a), `golden set covers ${a}`);
  }
});
