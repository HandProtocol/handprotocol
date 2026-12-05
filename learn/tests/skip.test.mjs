// Skip ahead, in learn/lib/core.js: skipped never counts as complete and is
// passed over by "up next"; tested out shows apart from complete; the
// "I know this" list; what a signed-out device sends after sign-in.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadCjs } from './helpers/load-cjs.mjs';
import { REPO } from './helpers/fake-backend.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const KEYS = ['a', 'b', 'c', 'd'];
const statusFrom = (map) => (k) => map[k] || null;

describe('nextUp and courseCounts', () => {
  test('up next is the first module neither complete nor skipped', () => {
    assert.equal(core.nextUp(KEYS, statusFrom({})), 'a');
    assert.equal(core.nextUp(KEYS, statusFrom({ a: 'complete', b: 'skipped' })), 'c');
    assert.equal(core.nextUp(KEYS, statusFrom({ a: 'complete', b: 'stuck' })), 'b');
    assert.equal(core.nextUp(KEYS, statusFrom({ a: 'in_progress' })), 'a');
  });
  test('with only skipped modules left, the first skipped one; all complete is null', () => {
    assert.equal(core.nextUp(KEYS, statusFrom({ a: 'complete', b: 'skipped', c: 'complete', d: 'skipped' })), 'b');
    assert.equal(core.nextUp(KEYS, statusFrom({ a: 'complete', b: 'complete', c: 'complete', d: 'complete' })), null);
  });
  test('skipped never counts as complete', () => {
    assert.deepEqual(core.courseCounts(KEYS, statusFrom({ a: 'complete', b: 'skipped', c: 'stuck' })),
      { total: 4, complete: 1, skipped: 1 });
    assert.deepEqual(core.courseCounts(KEYS, statusFrom({ a: 'skipped', b: 'skipped', c: 'skipped', d: 'skipped' })),
      { total: 4, complete: 0, skipped: 4 });
  });
});

describe('progressState', () => {
  const cases = [
    [null, 'none'],
    [{ status: 'complete', checkpoint: { quiz: {} } }, 'complete'],
    [{ status: 'complete', checkpoint: null }, 'complete'],
    [{ status: 'complete', checkpoint: { via: 'testout' } }, 'testout'],
    [{ status: 'stuck' }, 'stuck'],
    [{ status: 'skipped', checkpoint: { via: 'testout' } }, 'skipped'],
    [{ status: 'in_progress' }, 'active'],
  ];
  for (const [row, want] of cases) {
    test(`${JSON.stringify(row)} -> ${want}`, () => assert.equal(core.progressState(row), want));
  }
});

describe('known sections', () => {
  test('setKnown adds once, removes, keeps order and drops junk', () => {
    assert.deepEqual(core.setKnown(['x'], 'y', true), ['x', 'y']);
    assert.deepEqual(core.setKnown(['x', 'y'], 'y', true), ['x', 'y']);
    assert.deepEqual(core.setKnown(['x', 'y', 'z'], 'y', false), ['x', 'z']);
    assert.deepEqual(core.setKnown(null, 'x', true), ['x']);
    assert.deepEqual(core.setKnown(['x', 3, '', 'x'], 'q', false), ['x']);
  });
  test('setKnown does not change its input', () => {
    const list = ['x'];
    core.setKnown(list, 'y', true);
    assert.deepEqual(list, ['x']);
  });
  test('mergeKnown is a union, first list first', () => {
    assert.deepEqual(core.mergeKnown(['b', 'a'], ['a', 'c']), ['b', 'a', 'c']);
    assert.deepEqual(core.mergeKnown(undefined, ['a']), ['a']);
  });
});

describe('localProgressWrite (signed-out work sent after sign-in)', () => {
  test('a local complete goes up unless the server has it complete', () => {
    const entry = { status: 'complete', checkpoint: { quiz: { q1: 'a' }, tasks_done: 0 } };
    assert.deepEqual(core.localProgressWrite(entry, null), { status: 'complete', checkpoint: entry.checkpoint });
    assert.equal(core.localProgressWrite(entry, { status: 'complete', checkpoint: {} }), null);
  });
  test('a local skip goes up, but never over complete or a skip already there', () => {
    const entry = { status: 'skipped', checkpoint: null };
    assert.deepEqual(core.localProgressWrite(entry, null), { status: 'skipped' });
    assert.deepEqual(core.localProgressWrite(entry, { status: 'in_progress' }), { status: 'skipped' });
    assert.equal(core.localProgressWrite(entry, { status: 'complete' }), null);
    assert.equal(core.localProgressWrite(entry, { status: 'skipped' }), null);
  });
  test('known sections merge with the server\'s, and are sent only when they add something', () => {
    const entry = { status: 'in_progress', checkpoint: { known: ['s1', 's2'] } };
    assert.deepEqual(core.localProgressWrite(entry, null), { checkpoint: { known: ['s1', 's2'] } });
    assert.deepEqual(core.localProgressWrite(entry, { status: 'stuck', checkpoint: { known: ['s3'] } }),
      { checkpoint: { known: ['s3', 's1', 's2'] } }, 'status is left alone (stuck stays stuck)');
    assert.equal(core.localProgressWrite(entry, { status: 'in_progress', checkpoint: { known: ['s2', 's1'] } }), null);
  });
  test('a watched video is sent once', () => {
    const entry = { status: 'in_progress', checkpoint: { video: { watched_at: 't' } } };
    assert.deepEqual(core.localProgressWrite(entry, null), { checkpoint: { video: { watched_at: 't' } } });
    assert.equal(core.localProgressWrite(entry, { status: 'in_progress', checkpoint: { video: { watched_at: 's' } } }), null);
  });
  test('a complete carries its merged known list with it', () => {
    const entry = { status: 'complete', checkpoint: { via: 'testout', known: ['s1'] } };
    assert.deepEqual(core.localProgressWrite(entry, { status: 'in_progress', checkpoint: { known: ['s0'] } }),
      { status: 'complete', checkpoint: { via: 'testout', known: ['s0', 's1'] } });
  });
  test('nothing for a missing entry', () => assert.equal(core.localProgressWrite(null, null), null));
});
