// The "Start here" check: scoring (core.scoreBaseline), the coach summary,
// and the door and baseline a signed-out device sends after sign-in.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadCjs } from './helpers/load-cjs.mjs';
import { REPO } from './helpers/fake-backend.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));

const DEF = {
  modules: ['start-here', 'prompting', 'setup', 'build', 'ship'],
  questions: [
    { id: 'b1', module: 'prompting', knows: 'a' },
    { id: 'b2', module: 'setup', knows: 'b' },
    { id: 'b3', module: 'setup', knows: 'c' },
    { id: 'b4', module: 'build', knows: 'a' },
  ],
};

describe('scoreBaseline', () => {
  test('a module is known when every question mapped to it has its knows answer', () => {
    const r = core.scoreBaseline(DEF, { b1: 'a', b2: 'b', b3: 'c', b4: 'a' });
    assert.deepEqual(r.known, ['prompting', 'setup', 'build']);
  });
  test('one wrong answer of two makes the module not known', () => {
    assert.deepEqual(core.scoreBaseline(DEF, { b1: 'a', b2: 'b', b3: 'x', b4: 'a' }).known, ['prompting', 'build']);
  });
  test('unanswered is not known', () => {
    assert.deepEqual(core.scoreBaseline(DEF, { b1: 'a' }).known, ['prompting']);
    assert.deepEqual(core.scoreBaseline(DEF, {}).known, []);
    assert.deepEqual(core.scoreBaseline(DEF, null).known, []);
  });
  test('start is the first module not known, never start-here', () => {
    assert.equal(core.scoreBaseline(DEF, {}).start, 'prompting');
    assert.equal(core.scoreBaseline(DEF, { b1: 'a' }).start, 'setup');
  });
  test('a module with no question is not known, so it can be the start', () => {
    assert.equal(core.scoreBaseline(DEF, { b1: 'a', b2: 'b', b3: 'c', b4: 'a' }).start, 'ship');
  });
  test('start-here is skipped over even when it has no question and comes first', () => {
    const def = { modules: ['start-here', 'x'], questions: [{ id: 'q', module: 'x', knows: 'a' }] };
    assert.deepEqual(core.scoreBaseline(def, { q: 'a' }), { known: ['x'], start: null });
    assert.deepEqual(core.scoreBaseline(def, { q: 'b' }), { known: [], start: 'x' });
  });
  test('everything known gives no start', () => {
    const def = { modules: ['x', 'y'], questions: [{ id: 'q1', module: 'x', knows: 'a' }, { id: 'q2', module: 'y', knows: 'a' }] };
    assert.deepEqual(core.scoreBaseline(def, { q1: 'a', q2: 'a' }), { known: ['x', 'y'], start: null });
  });
  test('modules may be given as registry objects; questions about other modules are ignored', () => {
    const def = { modules: [{ key: 'x' }, { key: 'y' }], questions: [{ id: 'q', module: 'gone', knows: 'a' }, { id: 'r', module: 'y', knows: 'b' }] };
    assert.deepEqual(core.scoreBaseline(def, { q: 'a', r: 'b' }), { known: ['y'], start: 'x' });
  });
  test('known keeps course order, not question order', () => {
    const def = { modules: ['x', 'y'], questions: [{ id: 'q2', module: 'y', knows: 'a' }, { id: 'q1', module: 'x', knows: 'a' }] };
    assert.deepEqual(core.scoreBaseline(def, { q1: 'a', q2: 'a' }).known, ['x', 'y']);
  });
});

describe('baselineSummary', () => {
  test('counts known modules of this course and names the start', () => {
    assert.deepEqual(core.baselineSummary({ known: ['a', 'b', 'gone'], start: 'c' }, ['a', 'b', 'c', 'd']),
      { known: 2, total: 4, start: 'c' });
    assert.deepEqual(core.baselineSummary(null, ['a']), { known: 0, total: 1, start: null });
  });
});

describe('pendingChoices', () => {
  const B = { answers: { b1: 'a' }, known: ['x'], start: 'y' };
  test('a door and baseline the server lacks are sent', () => {
    const out = core.pendingChoices({ fx: { door: 'owner', baseline: B, baseline_at: '2026-12-05T00:00:00Z', lessons: {} } }, {}, ['fx']);
    assert.deepEqual(out, [
      { action: 'enroll', data: { course: 'fx', door: 'owner' } },
      { action: 'baseline', data: { course: 'fx', answers: { b1: 'a' }, known: ['x'], start: 'y' } },
    ]);
  });
  test('nothing when the server already has the same door and a newer baseline', () => {
    const local = { fx: { door: 'owner', baseline: B, baseline_at: '2026-12-01T00:00:00Z' } };
    const server = { fx: { door: 'owner', baseline: { known: [] }, baseline_at: '2026-12-02T00:00:00Z' } };
    assert.deepEqual(core.pendingChoices(local, server, ['fx']), []);
  });
  test('a newer baseline on this device replaces the server\'s; a changed door is sent', () => {
    const local = { fx: { door: 'helper', baseline: B, baseline_at: '2026-12-03T00:00:00Z' } };
    const server = { fx: { door: 'owner', baseline: { known: [] }, baseline_at: '2026-12-02T00:00:00Z' } };
    assert.deepEqual(core.pendingChoices(local, server, ['fx']).map((w) => w.action), ['enroll', 'baseline']);
  });
  test('courses that no longer exist and empty entries are left alone', () => {
    assert.deepEqual(core.pendingChoices({ gone: { door: 'owner' }, fx: { door: null, baseline: null } }, {}, ['fx']), []);
    assert.deepEqual(core.pendingChoices(null, null, ['fx']), []);
  });
});
