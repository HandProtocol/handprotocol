// Handler tests for netlify/functions/learn-api.js against a faked fetch
// (Supabase REST, rate_take, Telegram, Resend). No network.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, FAKE_ENV, progressRow, pingsMatching } from './helpers/fake-backend.mjs';
import { passingCheckpoint } from './helpers/final-quiz.mjs';

function withApi(t, opts) {
  const h = setup(opts);
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}

describe('transport', () => {
  test('GET is refused', async (t) => {
    const h = withApi(t);
    assert.equal((await h.call(null, { method: 'GET' })).status, 405);
  });
  test('OPTIONS answers 204', async (t) => {
    const h = withApi(t);
    assert.equal((await h.call(null, { method: 'OPTIONS' })).status, 204);
  });
  test('bad JSON is a 400', async (t) => {
    const h = withApi(t);
    assert.equal((await h.call(null, { raw: '{nope' })).status, 400);
  });
  test('missing Supabase config is a 503', async (t) => {
    const h = withApi(t, { env: { SUPABASE_URL: undefined } });
    assert.equal((await h.call({ action: 'me' })).status, 503);
  });
  test('unknown action with a valid token is a 400', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    assert.equal((await h.call({ action: 'nope', token })).status, 400);
  });
  test('no action (empty body, {}, or a token alone) is a 400, not "sign in again"', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    for (const [name, req] of [['empty body', [null, { raw: '' }]], ['{}', [{}]], ['token only', [{ token }]], ['blank action', [{ action: '', token }]]]) {
      const res = await h.call(...req);
      assert.equal(res.status, 400, name);
      assert.equal(res.json.error, 'Unknown action.', name);
    }
  });
  test('Supabase failure becomes a generic 500', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    h.backend.failRest = (method, table) => (table === 'course_pins' && method === 'POST' ? 500 : null);
    const res = await h.call({ action: 'pin', lesson: '00-welcome', anchor: 'intro', token });
    assert.equal(res.status, 500);
    assert.match(res.json.error, /Something went wrong/);
  });
});

describe('signup', () => {
  test('creates a learner, hashes the passcode, pings and emails', async (t) => {
    const h = withApi(t);
    const res = await h.call({
      action: 'signup', name: 'Ada', email: 'Ada@Example.com', passcode: 'fake-pass-1',
      mode: 'guided', website: '',
    });
    assert.equal(res.status, 200);
    assert.ok(res.json.token);
    assert.equal(res.json.learner.email, 'ada@example.com');
    assert.equal(res.json.learner.mode, 'guided');
    assert.deepEqual(res.json.progress, []);
    const row = h.backend.tables.course_learners[0];
    assert.match(row.passcode_hash, /^s2\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    assert.ok(!JSON.stringify(res.json).includes('passcode_hash'));
    assert.equal(pingsMatching(h.backend, /New course learner/).length, 1);
    // The welcome email only; the ops copy is off unless LEARN_SIGNUP_OPS_EMAIL is set.
    assert.equal(h.backend.emails.length, 1);
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'signup'));
  });
  test('honeypot gets a quiet ok and no account', async (t) => {
    const h = withApi(t);
    const res = await h.call({
      action: 'signup', name: 'Bot', email: 'bot@example.com', passcode: 'fake-pass-1', website: 'spam.example',
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { ok: true });
    assert.equal(h.backend.tables.course_learners.length, 0);
  });
  test('validation errors', async (t) => {
    const h = withApi(t);
    const base = { action: 'signup', name: 'A', email: 'a@example.com', passcode: 'fake-pass-1' };
    assert.equal((await h.call({ ...base, name: '' })).status, 400);
    assert.equal((await h.call({ ...base, email: 'nope' })).status, 400);
    assert.equal((await h.call({ ...base, passcode: '123' })).status, 400);
  });
  test('duplicate email is a 409', async (t) => {
    const h = withApi(t);
    await h.signup({ email: 'dup@example.com' });
    const res = await h.call({ action: 'signup', name: 'B', email: 'DUP@example.com', passcode: 'fake-pass-1' });
    assert.equal(res.status, 409);
  });
});

describe('login', () => {
  test('right passcode returns a token and saved state', async (t) => {
    const h = withApi(t);
    const first = await h.signup({ email: 'lin@example.com', passcode: 'fake-pass-9' });
    await h.call({ action: 'progress', lesson: '00-welcome', status: 'complete', token: first.token });
    const res = await h.call({ action: 'login', email: 'LIN@example.com', passcode: 'fake-pass-9' });
    assert.equal(res.status, 200);
    assert.ok(res.json.token);
    assert.equal(res.json.progress.length, 1);
    assert.equal(res.json.progress[0].status, 'complete');
  });
  test('wrong passcode and unknown email are the same 401', async (t) => {
    const h = withApi(t);
    await h.signup({ email: 'lin@example.com', passcode: 'fake-pass-9' });
    const a = await h.call({ action: 'login', email: 'lin@example.com', passcode: 'wrong-pass' });
    const b = await h.call({ action: 'login', email: 'ghost@example.com', passcode: 'fake-pass-9' });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.json.error, b.json.error);
  });
});

describe('session actions', () => {
  test('me returns the learner; a bad token is a 401', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const ok = await h.call({ action: 'me', token });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.learner.id, learner.id);
    assert.equal((await h.call({ action: 'me', token: token + 'x' })).status, 401);
    assert.equal((await h.call({ action: 'me' })).status, 401);
  });
  test('view starts a lesson once and never overwrites it', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    assert.equal((await h.call({ action: 'view', lesson: '00-welcome', token })).status, 200);
    assert.equal(progressRow(h.backend, learner.id, '00-welcome').status, 'in_progress');
    await h.call({ action: 'progress', lesson: '00-welcome', status: 'complete', token });
    await h.call({ action: 'view', lesson: '00-welcome', token });
    assert.equal(progressRow(h.backend, learner.id, '00-welcome').status, 'complete');
    assert.equal((await h.call({ action: 'view', lesson: '99-nope', token })).status, 400);
  });
  test('progress complete stores the checkpoint and pings once', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const body = {
      action: 'progress', lesson: '03-first-conversation', status: 'complete',
      checkpoint: { quiz: { q1: 'c' }, tasks_done: 4 }, token,
    };
    const res = await h.call(body);
    assert.equal(res.status, 200);
    const row = progressRow(h.backend, learner.id, '03-first-conversation');
    assert.equal(row.status, 'complete');
    assert.deepEqual(row.checkpoint, { quiz: { q1: 'c' }, tasks_done: 4 });
    await h.call(body);
    assert.equal(pingsMatching(h.backend, /Completed: /).length, 1);
    assert.equal((await h.call({ ...body, lesson: 'nope' })).status, 400);
  });
  test('final module graduates once with an alert', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', lesson: '08-level-up', status: 'complete', checkpoint: passingCheckpoint('claude-code-101', '08-level-up'), token });
    assert.ok(h.backend.tables.course_learners[0].graduated_at);
    assert.equal(pingsMatching(h.backend, /Course graduate/).length, 1);
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'graduated' && e.learner_id === learner.id));
  });
  test('stuck flags the lesson and alerts a human', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const res = await h.call({ action: 'stuck', lesson: '02-set-up', note: 'Terminal says no', token });
    assert.equal(res.status, 200);
    const row = progressRow(h.backend, learner.id, '02-set-up');
    assert.equal(row.status, 'stuck');
    assert.equal(row.checkpoint.stuck_note, 'Terminal says no');
    assert.ok(row.checkpoint.stuck_at);
    assert.equal(pingsMatching(h.backend, /learner is stuck/).length, 1);
    assert.equal((await h.call({ action: 'stuck', lesson: 'nope', token })).status, 400);
  });
  test('pin, pin note, unpin', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    const pin = { action: 'pin', lesson: '03-first-conversation', anchor: 'say-no', title: 'Saying no', token };
    let res = await h.call(pin);
    assert.equal(res.status, 200);
    assert.equal(res.json.pins.length, 1);
    res = await h.call({ ...pin, note: 'fuzzy' });
    assert.equal(res.json.pins.length, 1);
    assert.equal(res.json.pins[0].note, 'fuzzy');
    res = await h.call({ action: 'unpin', lesson: '03-first-conversation', anchor: 'say-no', token });
    assert.equal(res.status, 200);
    assert.ok(res.json.pins[0].resolved_at);
    assert.equal((await h.call({ ...pin, anchor: '../etc' })).status, 400);
    assert.equal((await h.call({ action: 'unpin', lesson: 'nope', anchor: 'x', token })).status, 400);
  });
});

describe('coach', () => {
  test('right password returns the dashboard data', async (t) => {
    const h = withApi(t);
    await h.signup();
    const res = await h.call({ action: 'coach', password: FAKE_ENV.LEARN_COACH_PASSWORD });
    assert.equal(res.status, 200);
    assert.equal(res.json.learners.length, 1);
    assert.ok(res.json.lessons['00-welcome']);
    assert.ok(Array.isArray(res.json.events));
  });
  test('wrong password is a 401', async (t) => {
    const h = withApi(t);
    assert.equal((await h.call({ action: 'coach', password: 'wrong' })).status, 401);
  });
});
