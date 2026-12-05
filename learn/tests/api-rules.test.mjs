// Phase 0 rules enforced by learn-api.js: status rules, checkpoint merge and
// size cap, the stuck fix. Written before the fix and seen failing first.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, progressRow, pingsMatching } from './helpers/fake-backend.mjs';

function withApi(t, opts) {
  const h = setup(opts);
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}

const L = '03-first-conversation';

describe('status rules', () => {
  test('complete is terminal: in_progress after complete stays complete', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', lesson: L, status: 'complete', token });
    const res = await h.call({ action: 'progress', lesson: L, status: 'in_progress', token });
    assert.equal(res.status, 200);
    assert.equal(progressRow(h.backend, learner.id, L).status, 'complete');
  });
  test('an omitted status keeps the previous one (stuck stays stuck)', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'stuck', lesson: L, note: 'help', token });
    await h.call({ action: 'progress', lesson: L, checkpoint: { via: 'agent' }, token });
    const row = progressRow(h.backend, learner.id, L);
    assert.equal(row.status, 'stuck');
    assert.equal(row.checkpoint.via, 'agent');
    assert.ok(!h.backend.tables.course_events.some((e) => e.kind === 'unstuck'));
  });
  test('an omitted status on a new row starts in_progress', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', lesson: L, token });
    assert.equal(progressRow(h.backend, learner.id, L).status, 'in_progress');
  });
  test('an explicit in_progress clears stuck and logs unstuck', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'stuck', lesson: L, note: 'help', token });
    await h.call({ action: 'progress', lesson: L, status: 'in_progress', token });
    assert.equal(progressRow(h.backend, learner.id, L).status, 'in_progress');
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'unstuck'));
  });
  test('an unknown status is a 400 and writes nothing', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const res = await h.call({ action: 'progress', lesson: L, status: 'done', token });
    assert.equal(res.status, 400);
    assert.equal(progressRow(h.backend, learner.id, L), undefined);
  });
  test('stuck is not accepted through progress (it has its own action and alert)', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    assert.equal((await h.call({ action: 'progress', lesson: L, status: 'stuck', token })).status, 400);
  });
});

describe('checkpoint writes', () => {
  test('merge into the stored checkpoint instead of replacing it', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', lesson: L, status: 'complete', checkpoint: { quiz: { q1: 'c' }, tasks_done: 4 }, token });
    await h.call({ action: 'progress', lesson: L, status: 'complete', checkpoint: { manual: true }, token });
    assert.deepEqual(progressRow(h.backend, learner.id, L).checkpoint, { quiz: { q1: 'c' }, tasks_done: 4, manual: true });
  });
  test('only whitelisted keys are stored', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', lesson: L, status: 'complete', checkpoint: { quiz: {}, admin: true, html: '<x>' }, token });
    assert.deepEqual(progressRow(h.backend, learner.id, L).checkpoint, { quiz: {} });
  });
  test('over 8 KB serialized is a 400 and changes nothing', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', lesson: L, status: 'complete', checkpoint: { quiz: { q1: 'c' } }, token });
    const res = await h.call({ action: 'progress', lesson: L, checkpoint: { stuck_note: 'x'.repeat(9000) }, token });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /too large/i);
    assert.deepEqual(progressRow(h.backend, learner.id, L).checkpoint, { quiz: { q1: 'c' } });
  });
});

describe('stuck fix', () => {
  test('stuck on a complete module keeps it complete and keeps its answers, and still alerts', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', lesson: L, status: 'complete', checkpoint: { quiz: { q1: 'c' }, tasks_done: 4 }, token });
    const res = await h.call({ action: 'stuck', lesson: L, note: 'Still confused', token });
    assert.equal(res.status, 200);
    const row = progressRow(h.backend, learner.id, L);
    assert.equal(row.status, 'complete');
    assert.deepEqual(row.checkpoint.quiz, { q1: 'c' });
    assert.equal(row.checkpoint.tasks_done, 4);
    assert.equal(row.checkpoint.stuck_note, 'Still confused');
    assert.ok(row.checkpoint.stuck_at);
    assert.equal(pingsMatching(h.backend, /learner is stuck/).length, 1);
  });
  test('no duplicate Completed ping after stuck then complete again', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    const done = { action: 'progress', lesson: L, status: 'complete', checkpoint: { quiz: { q1: 'c' } }, token };
    await h.call(done);
    await h.call({ action: 'stuck', lesson: L, note: 'hmm', token });
    await h.call(done);
    assert.equal(pingsMatching(h.backend, /Completed: /).length, 1);
    const completes = h.backend.tables.course_events.filter((e) => e.kind === 'complete');
    assert.equal(completes.length, 1);
  });
  test('stuck on an in-progress module keeps its saved checkpoint keys', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', lesson: L, status: 'in_progress', checkpoint: { tasks: [true, false] }, token });
    await h.call({ action: 'stuck', lesson: L, note: '', token });
    const row = progressRow(h.backend, learner.id, L);
    assert.equal(row.status, 'stuck');
    assert.deepEqual(row.checkpoint.tasks, [true, false]);
    assert.equal(row.checkpoint.stuck_note, null);
  });
  test('stuck still flags and alerts when the merged checkpoint would be over the cap', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', lesson: L, status: 'in_progress', checkpoint: { manual: 'x'.repeat(7000) }, token });
    const res = await h.call({ action: 'stuck', lesson: L, note: 'n'.repeat(2000), token });
    assert.equal(res.status, 200);
    const row = progressRow(h.backend, learner.id, L);
    assert.equal(row.status, 'stuck');
    assert.equal(row.checkpoint.manual.length, 7000, 'stored checkpoint left as it was');
    assert.equal(pingsMatching(h.backend, /learner is stuck/).length, 1);
  });
});
