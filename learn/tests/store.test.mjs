// The v2 store helpers in learn/lib/core.js: migrateStoreV1 against
// fixtures/store-v1.json, normalizeStore, stampCourse and the v2 outbox fold.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadCjs } from './helpers/load-cjs.mjs';
import { REPO } from './helpers/fake-backend.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const fixture = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/tests/fixtures/store-v1.json'), 'utf8'));
const LEGACY = 'claude-code-101';

describe('migrateStoreV1', () => {
  for (const c of fixture.cases) {
    test(c.name, () => {
      const before = JSON.stringify(c.v1);
      const out = core.migrateStoreV1(c.v1, LEGACY);
      assert.deepEqual(out, c.v2);
      assert.equal(JSON.stringify(c.v1), before, 'pure: the v1 object is not changed');
      assert.deepEqual(core.normalizeStore(JSON.parse(JSON.stringify(out))), out, 'round-trips through storage');
    });
  }
  test('covers the four kinds of device the brief names', () => {
    const names = fixture.cases.map((c) => c.name).join('\n');
    for (const re of [/signed out/, /signed in/, /outbox/, /empty/]) assert.match(names, re);
  });
  test('rows that already carry a course keep it', () => {
    const out = core.migrateStoreV1({ progress: [{ course_key: 'other', lesson_key: 'x', status: 'complete' }] }, LEGACY);
    assert.equal(out.progress[0].course_key, 'other');
  });
});

describe('normalizeStore', () => {
  test('fixes wrong types field by field', () => {
    const out = core.normalizeStore({ v: 2, token: 5, learner: [], progress: {}, pins: null, local: 'x', outbox: 'y', lastCourse: '' });
    assert.deepEqual(out, core.emptyStore());
  });
});

describe('queueAction', () => {
  const p = (lesson, status, checkpoint, at, course = LEGACY) =>
    ({ action: 'progress', learner_id: 'l1', data: { course, lesson, status, ...(checkpoint ? { checkpoint } : {}) }, at });
  test('a newer progress write for the same course and lesson folds by the server rules', () => {
    let box = core.queueAction([], p('a', 'complete', { quiz: { q1: 'a' } }, 't1'));
    box = core.queueAction(box, p('a', 'in_progress', { via: 'agent' }, 't2'));
    assert.equal(box.length, 1);
    assert.deepEqual(box[0].data, { course: LEGACY, lesson: 'a', status: 'complete', checkpoint: { quiz: { q1: 'a' }, via: 'agent' } });
    assert.equal(box[0].at, 't2');
  });
  test('the same lesson key in another course is its own entry', () => {
    let box = core.queueAction([], p('a', 'complete', null, 't1'));
    box = core.queueAction(box, p('a', 'skipped', null, 't2', 'other'));
    assert.equal(box.length, 2);
  });
  test('enroll and baseline replace the queued one; an enroll without a door keeps the door', () => {
    const e = (door, at) => ({ action: 'enroll', learner_id: 'l1', data: { course: 'c', ...(door ? { door } : {}) }, at });
    let box = core.queueAction([], e('owner', 't1'));
    box = core.queueAction(box, e(undefined, 't2'));
    assert.deepEqual(box, [{ action: 'enroll', learner_id: 'l1', data: { course: 'c', door: 'owner' }, at: 't2' }]);
    box = core.queueAction(box, { action: 'baseline', learner_id: 'l1', data: { course: 'c', answers: { a: 1 } }, at: 't3' });
    box = core.queueAction(box, { action: 'baseline', learner_id: 'l1', data: { course: 'c', answers: { b: 2 } }, at: 't4' });
    assert.equal(box.length, 2);
    assert.deepEqual(box[1].data.answers, { b: 2 });
  });
  test('another learner\'s entry is never folded into', () => {
    let box = core.queueAction([], p('a', 'complete', null, 't1'));
    box = core.queueAction(box, { ...p('a', 'complete', null, 't2'), learner_id: 'l2' });
    assert.equal(box.length, 2);
  });
});
