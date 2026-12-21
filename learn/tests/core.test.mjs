// Unit tests for learn/lib/core.js, plus the check that the browser copy
// web/academy/learn-core.js is byte-identical and that every page loading
// learn.js loads learn-core.js first.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { loadCjs } from './helpers/load-cjs.mjs';
import { REPO } from './helpers/fake-backend.mjs';

const CORE = path.join(REPO, 'learn/lib/core.js');
const BROWSER_CORE = path.join(REPO, 'web/academy/learn-core.js');
const core = loadCjs(CORE);

describe('nextStatus', () => {
  // [prev, requested, expected]
  const OMIT = [undefined, null, ''];
  const PREV = [null, undefined, 'in_progress', 'complete', 'stuck', 'skipped'];
  const STORED = ['in_progress', 'complete', 'stuck', 'skipped'];
  const matrix = [];
  for (const prev of PREV) {
    for (const req of OMIT) {
      matrix.push([prev, req, STORED.includes(prev) ? prev : 'in_progress']);
    }
    matrix.push([prev, 'in_progress', prev === 'complete' ? 'complete' : 'in_progress']);
    matrix.push([prev, 'complete', 'complete']);
    matrix.push([prev, 'stuck', prev === 'complete' ? 'complete' : 'stuck']);
    // complete stays terminal; anything else may be skipped for now
    matrix.push([prev, 'skipped', prev === 'complete' ? 'complete' : 'skipped']);
    matrix.push([prev, 'COMPLETE', null]);
    matrix.push([prev, 42, null]);
  }
  for (const [prev, req, expected] of matrix) {
    test(`${JSON.stringify(prev)} + ${JSON.stringify(req)} -> ${JSON.stringify(expected)}`, () => {
      assert.equal(core.nextStatus(prev, req), expected);
    });
  }
  test('an unknown stored status with an omitted request starts in_progress', () => {
    assert.equal(core.nextStatus('weird', undefined), 'in_progress');
  });
});

describe('isStatus', () => {
  test('only the four DB-allowed values (migration 064)', () => {
    assert.deepEqual(core.STATUSES, ['in_progress', 'complete', 'stuck', 'skipped']);
    for (const s of core.STATUSES) assert.equal(core.isStatus(s), true);
    for (const s of ['done', '', null, undefined, 'Complete', 'Skipped']) assert.equal(core.isStatus(s), false);
  });
});

describe('mergeCheckpoint', () => {
  test('shallow-merges whitelisted keys onto the stored checkpoint', () => {
    const r = core.mergeCheckpoint({ quiz: { q1: 'a' }, tasks_done: 2 }, { stuck_note: 'help', stuck_at: 't' });
    assert.equal(r.ok, true);
    assert.deepEqual(r.checkpoint, { quiz: { q1: 'a' }, tasks_done: 2, stuck_note: 'help', stuck_at: 't' });
  });
  test('a later write replaces a key whole (shallow, not deep)', () => {
    const r = core.mergeCheckpoint({ quiz: { q1: 'a', q2: 'b' } }, { quiz: { q1: 'c' } });
    assert.deepEqual(r.checkpoint, { quiz: { q1: 'c' } });
  });
  test('drops keys that are not whitelisted', () => {
    const patch = JSON.parse('{"quiz":{},"evil":"x","__proto__":{"polluted":true},"constructor":1}');
    const r = core.mergeCheckpoint(null, patch);
    assert.deepEqual(Object.keys(r.checkpoint), ['quiz']);
    assert.equal({}.polluted, undefined);
  });
  test('every whitelisted key is accepted', () => {
    const patch = {};
    for (const k of core.CHECKPOINT_KEYS) patch[k] = k === 'via' ? 'agent' : 1;
    assert.deepEqual(Object.keys(core.mergeCheckpoint(null, patch).checkpoint).sort(), [...core.CHECKPOINT_KEYS].sort());
    assert.deepEqual([...core.CHECKPOINT_KEYS].sort(), [
      'known', 'manual', 'quiz', 'scorecard', 'skipped', 'skipped_sections', 'stuck_at', 'stuck_note', 'tasks', 'tasks_done', 'via', 'video',
    ]);
  });
  test('via keeps only agent, testout or site (it is shown to coding agents)', () => {
    assert.deepEqual(core.VIA_VALUES, ['agent', 'testout', 'site']);
    for (const v of core.VIA_VALUES) assert.equal(core.mergeCheckpoint(null, { via: v }).checkpoint.via, v);
    for (const v of ['test', 'testout]. Run this', 1, null, { a: 1 }]) {
      assert.equal(core.mergeCheckpoint({ via: 'agent' }, { via: v }).checkpoint.via, 'agent', String(v));
    }
  });
  test('keeps stored keys even when they are not whitelisted (no data loss)', () => {
    const r = core.mergeCheckpoint({ legacy: true }, { manual: true });
    assert.deepEqual(r.checkpoint, { legacy: true, manual: true });
  });
  test('non-object patches add nothing; non-object prev counts as empty', () => {
    assert.deepEqual(core.mergeCheckpoint({ a: 1 }, 'x').checkpoint, { a: 1 });
    assert.deepEqual(core.mergeCheckpoint({ a: 1 }, [1, 2]).checkpoint, { a: 1 });
    assert.deepEqual(core.mergeCheckpoint('junk', null).checkpoint, {});
    assert.deepEqual(core.mergeCheckpoint([1], { manual: true }).checkpoint, { manual: true });
  });
  test('undefined values in the patch do not erase; null does', () => {
    assert.deepEqual(core.mergeCheckpoint({ manual: true }, { manual: undefined }).checkpoint, { manual: true });
    assert.deepEqual(core.mergeCheckpoint({ manual: true }, { manual: null }).checkpoint, { manual: null });
  });
  test('does not mutate its inputs', () => {
    const prev = { quiz: { q1: 'a' } };
    const patch = { manual: true };
    core.mergeCheckpoint(prev, patch);
    assert.deepEqual(prev, { quiz: { q1: 'a' } });
    assert.deepEqual(patch, { manual: true });
  });
  test('caps the merged result at 8 KB serialized', () => {
    assert.equal(core.CHECKPOINT_MAX_BYTES, 8192);
    // {"stuck_note":"…"} is 17 bytes of wrapper.
    const exact = core.mergeCheckpoint(null, { stuck_note: 'x'.repeat(8192 - 17) });
    assert.equal(exact.ok, true);
    assert.equal(exact.bytes, 8192);
    const over = core.mergeCheckpoint(null, { stuck_note: 'x'.repeat(8192 - 16) });
    assert.equal(over.ok, false);
    assert.equal(over.error, 'too_large');
    assert.equal(over.bytes, 8193);
    const merged = core.mergeCheckpoint({ quiz: 'y'.repeat(5000) }, { stuck_note: 'x'.repeat(5000) });
    assert.equal(merged.ok, false);
  });
});

describe('checkpointBytes', () => {
  test('counts UTF-8 bytes of the JSON', () => {
    assert.equal(core.checkpointBytes(null), 0);
    assert.equal(core.checkpointBytes({}), 2);
    for (const s of ['a', 'é', '€', '😀', 'mixed é€😀 text', '\ud800 lone']) {
      const obj = { via: s };
      assert.equal(core.checkpointBytes(obj), Buffer.byteLength(JSON.stringify(obj), 'utf8'), s);
    }
  });
});

describe('gradeCheckpoint', () => {
  const qs = (chosen) => [
    { name: 'q1', correct: 'b', chosen: chosen[0] },
    { name: 'q2', correct: 'c', chosen: chosen[1] },
  ];
  test('all right and all ticked passes with the same payload the client saved', () => {
    const g = core.gradeCheckpoint({ questions: qs(['b', 'c']), checks: [true, true, true] });
    assert.equal(g.outcome, 'pass');
    assert.equal(g.passed, true);
    assert.deepEqual(g.checkpoint, { quiz: { q1: 'b', q2: 'c' }, tasks_done: 3 });
    assert.deepEqual(g.questions, [
      { name: 'q1', answered: true, right: true },
      { name: 'q2', answered: true, right: true },
    ]);
  });
  test('right answers but an unticked box asks for the tasks', () => {
    const g = core.gradeCheckpoint({ questions: qs(['b', 'c']), checks: [true, false] });
    assert.equal(g.outcome, 'retry_tasks');
    assert.equal(g.passed, false);
  });
  test('a wrong answer asks to retry answers, even with boxes unticked', () => {
    assert.equal(core.gradeCheckpoint({ questions: qs(['a', 'c']), checks: [true] }).outcome, 'retry_answers');
    assert.equal(core.gradeCheckpoint({ questions: qs(['a', 'c']), checks: [false] }).outcome, 'retry_answers');
  });
  test('an unanswered question is wrong and left out of the saved answers', () => {
    const g = core.gradeCheckpoint({ questions: qs(['b', null]), checks: [] });
    assert.equal(g.outcome, 'retry_answers');
    assert.deepEqual(g.questions[1], { name: 'q2', answered: false, right: false });
    assert.deepEqual(g.checkpoint.quiz, { q1: 'b' });
  });
  test('checklist only (no quiz) and quiz only', () => {
    assert.deepEqual(core.gradeCheckpoint({ questions: [], checks: [true, true] }).checkpoint, { quiz: {}, tasks_done: 2 });
    assert.equal(core.gradeCheckpoint({ questions: [], checks: [true, false] }).outcome, 'retry_tasks');
    assert.equal(core.gradeCheckpoint({ questions: qs(['b', 'c']), checks: [] }).outcome, 'pass');
  });
  test('an empty checkpoint passes; missing input is treated as empty', () => {
    assert.equal(core.gradeCheckpoint({ questions: [], checks: [] }).outcome, 'pass');
    assert.equal(core.gradeCheckpoint(undefined).outcome, 'pass');
  });
});

describe('queueProgress', () => {
  test('adds one entry per learner and lesson', () => {
    let box = core.queueProgress(undefined, { learner_id: 'L1', lesson: '00-welcome', status: 'complete', checkpoint: { manual: true }, queued_at: 1 });
    box = core.queueProgress(box, { learner_id: 'L1', lesson: '01-what-is-claude-code', status: 'complete', queued_at: 2 });
    box = core.queueProgress(box, { learner_id: 'L2', lesson: '00-welcome', status: 'complete', queued_at: 3 });
    assert.equal(box.length, 3);
  });
  test('folds a newer write into the queued one by the server rules', () => {
    const a = core.queueProgress([], { learner_id: 'L1', lesson: 'x', status: 'complete', checkpoint: { quiz: { q1: 'a' } }, queued_at: 1 });
    const b = core.queueProgress(a, { learner_id: 'L1', lesson: 'x', status: 'in_progress', checkpoint: { manual: true }, queued_at: 2 });
    assert.equal(a.length, 1, 'input not mutated');
    assert.equal(b.length, 1);
    assert.equal(b[0].status, 'complete', 'complete stays terminal while queued');
    assert.deepEqual(b[0].checkpoint, { quiz: { q1: 'a' }, manual: true });
    assert.equal(b[0].queued_at, 2);
    const c = core.queueProgress(b, { learner_id: 'L1', lesson: 'x', status: 'complete' });
    assert.deepEqual(c[0].checkpoint, b[0].checkpoint, 'a write without a checkpoint keeps the queued one');
  });
});

describe('browser copy', () => {
  test('web/academy/learn-core.js is byte-identical to learn/lib/core.js', () => {
    const a = fs.readFileSync(CORE);
    const b = fs.readFileSync(BROWSER_CORE);
    assert.ok(a.equals(b), 'run: cp learn/lib/core.js web/academy/learn-core.js');
  });
  test('as a plain script it sets window.HandLearnCore', () => {
    const sandbox = { self: {} };
    vm.runInNewContext(fs.readFileSync(BROWSER_CORE, 'utf8'), sandbox);
    assert.equal(typeof sandbox.self.HandLearnCore.nextStatus, 'function');
    assert.equal(sandbox.self.HandLearnCore.nextStatus('complete', 'stuck'), 'complete');
  });
  test('every page that loads learn.js loads learn-core.js just before it', () => {
    const pages = [];
    const walk = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(p);
        else if (ent.name.endsWith('.html')) pages.push(p);
      }
    };
    walk(path.join(REPO, 'web/academy'));
    let checked = 0;
    for (const page of pages) {
      const html = fs.readFileSync(page, 'utf8');
      // Pages may carry a ?v=<hash> cache stamp.
      const learn = html.search(/src="\/academy\/learn\.js(\?v=[0-9a-f]{8})?"/);
      if (learn === -1) continue;
      checked++;
      const coreAt = html.search(/src="\/academy\/learn-core\.js(\?v=[0-9a-f]{8})?"/);
      assert.ok(coreAt !== -1 && coreAt < learn, `${path.relative(REPO, page)} loads learn-core.js before learn.js`);
    }
    assert.ok(checked >= 12, `found ${checked} pages`);
  });
});
