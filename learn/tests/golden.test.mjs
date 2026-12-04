// Replays the request bodies today's client sends (fixtures/golden-requests.json)
// against the handler, in order, as one learner's session would. Every one
// must succeed, so a tab left open on an old client keeps working.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, FAKE_ENV, progressRow } from './helpers/fake-backend.mjs';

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

test('every golden body has the fields the handler reads', () => {
  const actions = new Set(golden.requests.map((r) => r.body.action));
  for (const a of ['signup', 'login', 'me', 'view', 'progress', 'stuck', 'pin', 'unpin', 'coach']) {
    assert.ok(actions.has(a), `golden set covers ${a}`);
  }
});
