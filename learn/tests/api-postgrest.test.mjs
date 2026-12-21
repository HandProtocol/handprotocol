// What a real PostgREST does that the first fake did not, found by the
// end-to-end run against a local Supabase stack (learn/dev/): every read is
// capped at max-rows (1000 on Supabase) without a word, and the unique index
// on a learner's email answers a racing second sign-up with a 409.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { setup } from './helpers/fake-backend.mjs';

function withApi(t, opts) {
  const h = setup(opts);
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}

const MODULES = ['start-here', 'setup', 'prompting', 'context', 'connectors', 'skills', 'build-the-app', 'subagents', 'loop-engineering'];

test('coach view: every progress, achievement and enrollment row past the 1000-row cap', async (t) => {
  const h = withApi(t);
  h.backend.maxRows = 1000;
  const T = h.backend.tables;
  const now = new Date().toISOString();
  // 150 learners x 9 modules = 1350 progress rows, x 8 achievements = 1200.
  for (let i = 0; i < 150; i++) {
    const id = crypto.randomUUID();
    T.course_learners.push({ id, name: `Bulk ${i}`, email: `bulk-${i}@example.com`, mode: 'solo', passcode_hash: 'x', created_at: now, last_seen_at: now, graduated_at: null });
    T.course_enrollments.push({ learner_id: id, course_key: 'claude-code', door: null, baseline: null, baseline_at: null, started_at: now, graduated_at: null });
    for (const m of MODULES) T.course_progress.push({ learner_id: id, course_key: 'claude-code', lesson_key: m, status: 'complete', checkpoint: null, updated_at: now });
    for (let a = 0; a < 8; a++) T.course_achievements.push({ learner_id: id, course_key: 'claude-code', achievement_key: `a${a}`, source: 'agent', note: null, created_at: now });
  }
  // The coach view comes in pages of 100 learners; within a page every list
  // still reads past the cap (a page here is 900 progress rows, so play a
  // smaller cap too).
  h.backend.maxRows = 250;
  const first = await h.call({ action: 'coach', v: 2, course: 'claude-code', password: 'fake-coach-password' });
  assert.equal(first.status, 200);
  assert.equal(first.json.more, true);
  const second = await h.call({ action: 'coach', v: 2, course: 'claude-code', coach_token: first.json.coach_token, page: 1 });
  assert.equal(second.json.more, false);
  assert.equal(second.json.events.length, 0, 'events come with the first page only');
  const res = { json: {} };
  for (const k of ['progress', 'achievements', 'enrollments', 'learners']) res.json[k] = [...first.json[k], ...second.json[k]];
  assert.equal(res.json.learners.length, 150);
  assert.equal(res.json.progress.length, 1350, 'no progress row is lost to the cap');
  assert.equal(res.json.achievements.length, 1200, 'no achievement is lost to the cap');
  assert.equal(res.json.enrollments.length, 150);
  const key = (r) => `${r.learner_id}/${r.lesson_key}`;
  assert.equal(new Set(res.json.progress.map(key)).size, 1350, 'no row twice');
  const per = {};
  for (const p of res.json.progress) per[p.learner_id] = (per[p.learner_id] || 0) + 1;
  assert.ok(Object.values(per).every((n) => n === 9), 'every learner has all nine modules');
});

test('coach view: a short list costs one read past its end, and a cap below the page size still reads it all', async (t) => {
  const h = withApi(t);
  h.backend.maxRows = 7;
  const s = await h.signup({ v: 2, course: 'claude-code' });
  for (const m of MODULES) {
    await h.call({ action: 'progress', v: 2, course: 'claude-code', lesson: m, status: 'complete', token: s.token });
  }
  const res = await h.call({ action: 'coach', v: 2, course: 'claude-code', password: 'fake-coach-password' });
  assert.equal(res.status, 200);
  assert.equal(res.json.progress.length, 9);
});

test('sign-up: two at once for one email give one account and a 409, not a 500', async (t) => {
  const h = withApi(t);
  const body = { action: 'signup', v: 2, course: 'claude-code', name: 'Twice', email: 'twice@example.com', passcode: 'river-otter-42' };
  const [a, b] = await Promise.all([h.call(body, { ip: '198.51.100.31' }), h.call(body, { ip: '198.51.100.32' })]);
  const reads = h.backend.restCalls.filter((c) => c.table === 'course_learners' && c.method === 'GET');
  const inserts = h.backend.restCalls.filter((c) => c.table === 'course_learners' && c.method === 'POST');
  assert.equal(reads.length >= 2 && inserts.length, 2, 'both passed the email check before either insert (the race)');
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const refused = a.status === 409 ? a : b;
  assert.equal(refused.json.error, 'That email already has an account. Sign in instead.');
  assert.equal(h.backend.tables.course_learners.length, 1);
});
