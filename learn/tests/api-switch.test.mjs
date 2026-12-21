// After the switch (claude-code-101 retired, claude-code live): a tab still
// running the client from before keeps working. The Phase 0 golden bodies
// are replayed against the API loaded with the switched registry; their old
// lesson keys land on the modules they fold into.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, FAKE_ENV } from './helpers/fake-backend.mjs';
import { preSwitchRegistry } from './helpers/pre-switch.mjs';
import { switchedRegistry } from '../lib/switch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures/golden-requests.json'), 'utf8'));
const SWITCHED = switchedRegistry(preSwitchRegistry());
const OLD = 'claude-code-101';
const NEW = 'claude-code';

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

function fill(body, vars) {
  const out = {};
  for (const [k, v] of Object.entries(body)) out[k] = typeof v === 'string' && vars[v] !== undefined ? vars[v] : v;
  return out;
}

const rows = (h, course) => h.backend.tables.course_progress.filter((r) => r.course_key === course);
const row = (h, course, lesson) => rows(h, course).find((r) => r.lesson_key === lesson);

async function replay(h, email) {
  const vars = { '<EMAIL>': email, '<PASSCODE>': 'fake-golden-pass', '<COACH_PASSWORD>': FAKE_ENV.LEARN_COACH_PASSWORD };
  const out = [];
  for (const req of golden.requests) {
    const res = await h.call(fill(req.body, vars));
    out.push({ req, res });
    if (res.json && res.json.token) vars['<TOKEN>'] = res.json.token;
  }
  return { out, token: vars['<TOKEN>'] };
}

describe('golden old-client bodies after the switch', () => {
  test('the switched registry is valid and old tabs mean the new course', () => {
    assert.equal(SWITCHED.courses.find((c) => c.key === OLD).status, 'retired');
    assert.equal(SWITCHED.legacyDefaultCourse, NEW);
    assert.equal(SWITCHED.defaultCourse, NEW);
  });

  test('every request succeeds and lands on the module its lesson folds into', async (t) => {
    const h = setup({ registry: SWITCHED });
    t.after(h.restore);
    const { out } = await replay(h, 'golden-switch@example.com');
    for (const { req, res } of out) assert.equal(res.status, 200, `${req.name}: ${res.status} ${JSON.stringify(res.json)}`);

    assert.deepEqual(rows(h, OLD), [], 'nothing is written under the retired course');
    // One old lesson per module: complete counts.
    assert.equal(row(h, NEW, 'setup').status, 'complete');
    assert.equal(row(h, NEW, 'loop-engineering').status, 'complete');
    // Two old lessons per module: a complete from one is held as in progress.
    const prompting = row(h, NEW, 'prompting');
    assert.equal(prompting.status, 'in_progress');
    assert.equal(prompting.checkpoint.legacy_tab, '04-core-skills');
    assert.equal(prompting.checkpoint.quiz, undefined, 'old quiz answers are not carried');
    assert.equal(row(h, NEW, 'start-here').status, 'in_progress');
    assert.equal(row(h, NEW, 'start-here').checkpoint.legacy_tab, '00-welcome');
    // Stuck is stuck whichever old lesson said it.
    assert.equal(row(h, NEW, 'build-the-app').status, 'stuck');
    assert.equal(row(h, NEW, 'build-the-app').checkpoint.stuck_note, null);

    const pins = h.backend.tables.course_pins;
    assert.deepEqual(pins.map((p) => [p.course_key, p.lesson_key, p.anchor, !!p.resolved_at]), [[NEW, 'prompting', 'say-no', true]]);

    const learner = h.backend.tables.course_learners[0];
    assert.ok(learner.graduated_at, 'course_learners.graduated_at still written for the old coach view');
    const enr = h.backend.tables.course_enrollments;
    assert.deepEqual(enr.map((e) => e.course_key), [NEW]);
    assert.ok(enr[0].graduated_at, 'graduates in the new course');
    assert.ok(h.backend.tables.course_events.every((e) => e.course_key === NEW));
    assert.deepEqual(h.backend.unexpected, []);
  });

  test('answers keep the old shape: no rows of the retired course, plus a field the old client ignores', async (t) => {
    const h = setup({ registry: SWITCHED });
    t.after(h.restore);
    const { out } = await replay(h, 'golden-switch-shape@example.com');
    for (const { req, res } of out) {
      const action = req.body.action;
      if (action === 'coach') {
        for (const k of ['lessons', 'learners', 'progress', 'pins', 'events']) assert.ok(k in res.json, `coach ${k}`);
        assert.ok(res.json.lessons['start-here'], 'an old coach tab gets the new course lessons');
        assert.ok(!res.json.courses.some((c) => c.key === OLD), 'the retired course is not offered to the coach');
        continue;
      }
      const keys = Object.keys(res.json);
      assert.deepEqual(keys.filter((k) => k !== 'course_moved'), OLD_SHAPE[action], req.name);
      if (keys.includes('course_moved')) assert.equal(res.json.course_moved, NEW, req.name);
      if (action !== 'signup' && action !== 'view') assert.equal(res.json.course_moved, NEW, `${req.name} says where progress went`);
      assert.deepEqual(res.json.progress || [], [], req.name);
      assert.deepEqual(res.json.pins || [], [], req.name);
    }
  });

  test('a pin on a section that moved goes to its new module; unpin finds it', async (t) => {
    const h = setup({ registry: SWITCHED });
    t.after(h.restore);
    const { token } = await replay(h, 'golden-switch-pin@example.com');
    assert.equal((await h.call({ action: 'pin', lesson: '04-core-skills', anchor: 'fresh-sessions', title: 'Fresh', token })).status, 200);
    assert.equal((await h.call({ action: 'pin', lesson: '04-core-skills', anchor: 'plan-mode', title: 'Plan', token })).status, 200);
    const pins = () => h.backend.tables.course_pins.filter((p) => p.anchor !== 'say-no').map((p) => [p.lesson_key, p.anchor, !!p.resolved_at]);
    assert.deepEqual(pins(), [['context', 'fresh-sessions', false], ['prompting', 'plan-mode', false]]);
    assert.equal((await h.call({ action: 'unpin', lesson: '04-core-skills', anchor: 'fresh-sessions', token })).status, 200);
    assert.deepEqual(pins(), [['context', 'fresh-sessions', true], ['prompting', 'plan-mode', false]]);
  });

  test('a queued v2 write naming the retired course is translated and answered in the v2 shape', async (t) => {
    const h = setup({ registry: SWITCHED });
    t.after(h.restore);
    const { token } = await replay(h, 'golden-switch-v2@example.com');
    const res = await h.call({ action: 'progress', v: 2, course: OLD, lesson: '07-put-it-online', status: 'complete', token });
    assert.equal(res.status, 200);
    assert.ok(res.json.enrollments, 'v2 shape');
    assert.ok(res.json.progress.every((r) => r.course_key === NEW));
    assert.equal(row(h, NEW, 'build-the-app').status, 'stuck', 'an old complete never clears stuck into complete');
    // New keys from the new client are untouched.
    assert.equal((await h.call({ action: 'progress', v: 2, course: NEW, lesson: 'context', status: 'complete', token })).status, 200);
    assert.equal(row(h, NEW, 'context').status, 'complete');
    // An unknown old key is still a 400.
    assert.equal((await h.call({ action: 'view', lesson: '09-nope', token })).status, 400);
  });

  test('before the switch nothing is translated', async (t) => {
    const h = setup({ registry: preSwitchRegistry() });
    t.after(h.restore);
    const { out } = await replay(h, 'golden-pre@example.com');
    for (const { res } of out) assert.ok(!('course_moved' in (res.json || {})));
    assert.equal(rows(h, NEW).length, 0);
    assert.ok(rows(h, OLD).length > 0);
  });
});
