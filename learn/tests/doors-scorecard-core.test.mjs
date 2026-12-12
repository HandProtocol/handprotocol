// Doors and the audit scorecard, in learn/lib/core.js: grading leaves out
// items for the other door; the door a device shows; scoreScorecard and the
// compact saved shape; a signed-out scorecard syncs after sign-in.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadCjs } from './helpers/load-cjs.mjs';
import { REPO } from './helpers/fake-backend.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));

describe('grading with doors', () => {
  const questions = [
    { name: 'q1', correct: 'a', chosen: 'a' },
    { name: 'q4', correct: 'b', chosen: 'b', door: 'rep' },
    { name: 'q4o', correct: 'b', chosen: null, door: 'owner' },
  ];
  test('the other door\'s question is not graded and not saved', () => {
    const g = core.gradeCheckpoint({ questions, checks: [true], door: 'rep' });
    assert.equal(g.outcome, 'pass');
    assert.deepEqual(g.checkpoint, { quiz: { q1: 'a', q4: 'b' }, tasks_done: 1 });
    assert.equal(g.questions[2].hidden, true);
    assert.equal(g.questions[1].hidden, undefined);
  });
  test('with no door chosen every question counts', () => {
    const g = core.gradeCheckpoint({ questions, checks: [] });
    assert.equal(g.outcome, 'retry_answers');
    assert.ok(g.questions.every((q) => !q.hidden));
  });
  test('the owner door needs its own question answered', () => {
    const g = core.gradeCheckpoint({ questions, checks: [], door: 'owner' });
    assert.equal(g.outcome, 'retry_answers');
    assert.equal(g.questions[1].hidden, true);
    assert.equal(g.questions[2].right, false);
  });
  test('checklist boxes for the other door are not counted', () => {
    const checks = [{ checked: true, door: null }, { checked: false, door: 'owner' }, { checked: true, door: 'rep' }];
    const rep = core.gradeCheckpoint({ questions: [], checks, door: 'rep' });
    assert.equal(rep.outcome, 'pass');
    assert.equal(rep.checkpoint.tasks_done, 2);
    assert.equal(core.gradeCheckpoint({ questions: [], checks, door: 'owner' }).outcome, 'retry_tasks');
    assert.equal(core.gradeCheckpoint({ questions: [], checks }).outcome, 'retry_tasks');
    assert.equal(core.gradeCheckpoint({ questions: [], checks }).checkpoint.tasks_done, 3);
  });
  test('plain boolean checks still work (no doors)', () => {
    assert.deepEqual(core.gradeCheckpoint({ questions: [], checks: [true, true] }).checkpoint, { quiz: {}, tasks_done: 2 });
  });
  test('doorVisible', () => {
    assert.equal(core.doorVisible(null, 'rep'), true);
    assert.equal(core.doorVisible('rep', null), true);
    assert.equal(core.doorVisible('rep', 'rep'), true);
    assert.equal(core.doorVisible('owner', 'rep'), false);
  });
});

describe('doorOf: the door a device shows', () => {
  const KEYS = ['rep', 'owner'];
  const signedIn = (extra) => ({ token: 't', learner: { id: 'l1' }, enrollments: {}, outbox: [], local: {}, ...extra });
  test('signed out: the door kept on this device', () => {
    assert.equal(core.doorOf({ local: { 'local-audit': { door: 'owner' } } }, 'local-audit', KEYS), 'owner');
    assert.equal(core.doorOf({ local: {} }, 'local-audit', KEYS), null);
  });
  test('signed in: a queued enroll, then the enrollment, then the device', () => {
    const enr = { enrollments: { 'local-audit': { door: 'rep' } } };
    assert.equal(core.doorOf(signedIn(enr), 'local-audit', KEYS), 'rep');
    const queued = { action: 'enroll', learner_id: 'l1', data: { course: 'local-audit', door: 'owner' } };
    assert.equal(core.doorOf(signedIn({ ...enr, outbox: [queued] }), 'local-audit', KEYS), 'owner');
    const other = { ...queued, learner_id: 'someone-else' };
    assert.equal(core.doorOf(signedIn({ ...enr, outbox: [other] }), 'local-audit', KEYS), 'rep');
    assert.equal(core.doorOf(signedIn({ local: { 'local-audit': { door: 'owner' } } }), 'local-audit', KEYS), 'owner');
  });
  test('a door the course does not have is ignored', () => {
    assert.equal(core.doorOf({ local: { 'local-audit': { door: 'helper' } } }, 'local-audit', KEYS), null);
    assert.equal(core.doorOf(null, 'local-audit', KEYS), null);
    assert.equal(core.doorOf({ local: { 'local-audit': { door: 'rep' } } }, 'local-audit', null), null);
  });
});

const DEF = {
  areas: [
    { key: 'small', title: 'Small', weight: 25, items: [
      { id: 's1', text: 'S1?', how: 'look', fix: 'fix s1', module: 'm1' },
    ] },
    { key: 'big', title: 'Big', weight: 75, items: [
      { id: 'b1', text: 'B1?', how: 'look', fix: 'fix b1', module: 'm2' },
      { id: 'b2', text: 'B2?', how: 'look', fix: 'fix b2', module: 'm2' },
      { id: 'b3', text: 'B3?', how: 'look', fix: 'fix b3', module: 'm3' },
      { id: 'b4', text: 'B4?', how: 'look', fix: 'fix b4', module: 'm3' },
    ] },
  ],
};

describe('scoreScorecard', () => {
  test('all yes is 100, nothing to fix', () => {
    const r = core.scoreScorecard(DEF, { s1: 'y', b1: 'y', b2: 'y', b3: 'y', b4: 'y' });
    assert.equal(r.total, 100);
    assert.deepEqual(r.areas, [
      { key: 'small', score: 100, yes: 1, no: 0, unsure: 0, of: 1, skipped: 0, applies: true },
      { key: 'big', score: 100, yes: 4, no: 0, unsure: 0, of: 4, skipped: 0, applies: true },
    ]);
    assert.deepEqual(r.fixes, []);
    assert.equal(r.complete, true);
  });
  test('all no is 0, every item a fix, heaviest area first', () => {
    const r = core.scoreScorecard(DEF, { s1: 'n', b1: 'n', b2: 'n', b3: 'n', b4: 'n' });
    assert.equal(r.total, 0);
    assert.deepEqual(r.fixes.map((f) => f.id), ['b1', 'b2', 'b3', 'b4', 's1']);
    assert.deepEqual(r.fixes[0], { id: 'b1', text: 'B1?', fix: 'fix b1', module: 'm2' });
  });
  test('mixed answers: weighted by area', () => {
    // small 1/1 * 25 + big 2/4 * 75 = 62.5 -> 63
    const r = core.scoreScorecard(DEF, { s1: 'y', b1: 'y', b2: 'y', b3: 'n', b4: 'n' });
    assert.equal(r.total, 63);
    assert.equal(r.areas[1].score, 50);
  });
  test('weights matter: the same yes count scores differently by area', () => {
    const smallOnly = core.scoreScorecard(DEF, { s1: 'y', b1: 'n', b2: 'n', b3: 'n', b4: 'n' });
    const oneBig = core.scoreScorecard(DEF, { s1: 'n', b1: 'y', b2: 'n', b3: 'n', b4: 'n' });
    assert.equal(smallOnly.total, 25);
    assert.equal(oneBig.total, 19); // 75 / 4 = 18.75
  });
  test('not sure scores zero, is counted apart and listed to find out', () => {
    const r = core.scoreScorecard(DEF, { s1: 'u', b1: 'y', b2: 'y', b3: 'y', b4: 'u' });
    assert.equal(r.total, 56); // 75 * 3/4 = 56.25
    assert.equal(r.unsure, 2);
    assert.deepEqual(r.areas[0], { key: 'small', score: 0, yes: 0, no: 0, unsure: 1, of: 1, skipped: 0, applies: true });
    assert.equal(r.best, 100, 'if both not-sure answers turn out yes');
    assert.deepEqual(r.toFindOut.map((f) => f.id), ['b4', 's1']);
    assert.deepEqual(r.fixes, []);
    assert.equal(r.complete, true);
  });
  test('unanswered scores zero and leaves the card incomplete', () => {
    const r = core.scoreScorecard(DEF, { b1: 'y', b2: 'maybe' });
    assert.equal(r.total, 19);
    assert.equal(r.answered, 1);
    assert.equal(r.of, 5);
    assert.equal(r.complete, false);
    assert.equal(r.unsure, 0);
    assert.equal(core.scoreScorecard(DEF, null).total, 0);
    assert.equal(core.scoreScorecard(null, {}).complete, false);
  });
  test('weights that do not sum to 100 still give a 0 to 100 mean', () => {
    const def = { areas: [{ key: 'a', weight: 1, items: [{ id: 'x' }] }, { key: 'b', weight: 3, items: [{ id: 'y' }] }] };
    assert.equal(core.scoreScorecard(def, { x: 'y' }).total, 25);
  });
});

describe('the saved scorecard', () => {
  test('normalizeScorecard keeps only known ids with y, n or u, a short name and a real date', () => {
    const saved = { a: { s1: 'y', b1: 'n', b2: 'u', nope: 'y', b3: 'yes' }, biz: '  Taco Stand  ', date: '2026-12-05', at: '2026-12-05T10:00:00Z', extra: 1 };
    assert.deepEqual(core.normalizeScorecard(saved, DEF), {
      a: { s1: 'y', b1: 'n', b2: 'u' }, biz: 'Taco Stand', date: '2026-12-05', at: '2026-12-05T10:00:00Z',
    });
    assert.deepEqual(core.normalizeScorecard({ biz: 'x'.repeat(500), date: 'Dec 5' }, DEF),
      { a: {}, biz: 'x'.repeat(core.SCORECARD_BIZ_MAX), date: '', at: null });
    assert.deepEqual(core.normalizeScorecard(null, DEF), { a: {}, biz: '', date: '', at: null });
  });
  test('a full card stays far under the checkpoint cap', () => {
    const a = {};
    for (let i = 0; i < 40; i++) a[`item-with-a-long-name-${i}`] = 'u';
    const cp = { quiz: {}, tasks_done: 6, scorecard: { a, biz: 'x'.repeat(120), date: '2026-12-05', at: new Date().toISOString() } };
    assert.ok(core.checkpointBytes(cp) < core.CHECKPOINT_MAX_BYTES / 2);
  });
  test('a scorecard done signed out is sent after sign-in unless the account has a newer one', () => {
    const local = { status: 'in_progress', checkpoint: { scorecard: { a: { s1: 'y' }, at: '2026-12-05T10:00:00Z' } } };
    assert.deepEqual(core.localProgressWrite(local, null), { checkpoint: { scorecard: local.checkpoint.scorecard } });
    const older = { status: 'in_progress', checkpoint: { scorecard: { a: {}, at: '2026-12-01T10:00:00Z' } } };
    assert.deepEqual(core.localProgressWrite(local, older), { checkpoint: { scorecard: local.checkpoint.scorecard } });
    const newer = { status: 'in_progress', checkpoint: { scorecard: { a: {}, at: '2026-12-06T10:00:00Z' } } };
    assert.equal(core.localProgressWrite(local, newer), null);
    const done = { status: 'complete', checkpoint: { quiz: {}, scorecard: local.checkpoint.scorecard } };
    assert.deepEqual(core.localProgressWrite(done, newer), { status: 'complete', checkpoint: { quiz: {} } });
    assert.deepEqual(core.localProgressWrite(done, null).checkpoint.scorecard, local.checkpoint.scorecard);
  });
});
