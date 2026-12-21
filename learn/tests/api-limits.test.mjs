// Rate limits on signup, login and coach, and the coach password rules.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, FAKE_ENV, REPO } from './helpers/fake-backend.mjs';

function withApi(t, opts) {
  const h = setup(opts);
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}

// A counting limiter like command.rate_take: allowed while hits <= limit.
function countingLimiter() {
  const hits = new Map();
  return (bucket, key, windowSeconds, limit) => {
    const k = `${bucket}|${key}`;
    const n = (hits.get(k) || 0) + 1;
    hits.set(k, n);
    return n <= limit;
  };
}

const IP = '198.51.100.20';
const learnerReads = (h) =>
  h.backend.restCalls.filter((c) => c.method === 'GET' && c.table === 'course_learners').length;

describe('signup limit (per network, 60 an hour, fail closed)', () => {
  test('uses the right bucket, window and limit, with a hashed key', async (t) => {
    const h = withApi(t);
    await h.call({ action: 'signup', name: 'A', email: 'a@example.com', passcode: 'fake-pass-1' }, { ip: IP });
    const call = h.backend.rateCalls.find((c) => c.bucket === 'learn:signup:ip');
    assert.ok(call, 'signup takes from learn:signup:ip');
    assert.equal(call.window, 3600);
    assert.equal(call.limit, 60);
    assert.ok(!call.key.includes(IP), 'raw IP never stored');
  });
  test('the 61st signup from one IP in an hour is a 429; another IP is fine', async (t) => {
    const h = withApi(t);
    h.backend.rate = countingLimiter();
    for (let i = 0; i < 60; i++) {
      const r = await h.call({ action: 'signup', name: 'A', email: `cohort-${i}@example.com`, passcode: 'fake-pass-1' }, { ip: IP });
      assert.equal(r.status, 200, `signup ${i + 1}`);
    }
    const over = await h.call({ action: 'signup', name: 'A', email: 'cohort-x@example.com', passcode: 'fake-pass-1' }, { ip: IP });
    assert.equal(over.status, 429);
    assert.ok(over.json.error);
    assert.equal(h.backend.tables.course_learners.length, 60);
    const other = await h.call({ action: 'signup', name: 'B', email: 'other@example.com', passcode: 'fake-pass-1' }, { ip: '198.51.100.99' });
    assert.equal(other.status, 200);
  });
  for (const failure of ['error', 'throw']) {
    test(`limiter ${failure} refuses the signup (each one can send email)`, async (t) => {
      const h = withApi(t);
      h.backend.rate = (bucket) => (bucket.startsWith('learn:') ? failure : true);
      const r = await h.call({ action: 'signup', name: 'A', email: 'open@example.com', passcode: 'fake-pass-1' }, { ip: IP });
      assert.equal(r.status, 503);
      assert.equal(h.backend.tables.course_learners.length, 0);
    });
  }
});

describe('login limits (8 wrong per email per network per 15 min, 40 wrong per email an hour, 60 per network per 10 min, fail closed)', () => {
  test('buckets, windows and limits', async (t) => {
    const h = withApi(t);
    await h.call({ action: 'login', email: 'a@example.com', passcode: 'fake-pass-1' }, { ip: IP });
    const peekNet = h.backend.countCalls.find((c) => c.bucket === 'learn:login:wrong-net');
    const peekEmail = h.backend.countCalls.find((c) => c.bucket === 'learn:login:wrong');
    // The network's wrong tries (spraying) are read first, and a wrong try is
    // recorded after the check (security3, item 4).
    const peekIp = h.backend.countCalls.find((c) => c.bucket === 'learn:login:ip');
    const byIp = h.backend.rateCalls.find((c) => c.bucket === 'learn:login:ip');
    assert.equal(peekNet.window, 900);
    assert.equal(peekEmail.window, 3600);
    assert.equal(peekIp.window, 600);
    assert.deepEqual([byIp.window, byIp.limit], [600, 240]);
    // A wrong passcode (no such account here) is then recorded against both.
    const wrongNet = h.backend.rateCalls.find((c) => c.bucket === 'learn:login:wrong-net');
    const wrongEmail = h.backend.rateCalls.find((c) => c.bucket === 'learn:login:wrong');
    assert.deepEqual([wrongEmail.window, wrongEmail.limit], [3600, 40]);
    assert.ok(wrongNet, 'the wrong try is recorded per network');
    for (const c of [peekNet, peekEmail, wrongNet, wrongEmail]) assert.ok(!c.key.includes('a@example.com'), 'hashed key');
  });
  test('the 9th try for one email from one network is a 429 before any lookup or passcode check', async (t) => {
    const h = withApi(t);
    await h.signup({ email: 'target@example.com', passcode: 'fake-pass-1' });
    h.backend.rate = countingLimiter();
    for (let i = 0; i < 8; i++) {
      const r = await h.call({ action: 'login', email: 'target@example.com', passcode: 'wrong-pass' }, { ip: '198.51.100.50' });
      assert.equal(r.status, 401);
    }
    const before = learnerReads(h);
    const over = await h.call({ action: 'login', email: 'TARGET@example.com', passcode: 'fake-pass-1' }, { ip: '198.51.100.50' });
    assert.equal(over.status, 429);
    assert.equal(learnerReads(h), before, 'no learner lookup (and so no scrypt) once limited');
    const other = await h.call({ action: 'login', email: 'someone-else@example.com', passcode: 'x' }, { ip: '198.51.100.50' });
    assert.equal(other.status, 401, 'other emails are unaffected');
  });
  test('the 61st try from one IP in 10 minutes is a 429', async (t) => {
    const h = withApi(t);
    h.backend.rate = countingLimiter();
    for (let i = 0; i < 60; i++) {
      const r = await h.call({ action: 'login', email: `p${i}@example.com`, passcode: 'x' }, { ip: IP });
      assert.equal(r.status, 401);
    }
    assert.equal((await h.call({ action: 'login', email: 'p61@example.com', passcode: 'x' }, { ip: IP })).status, 429);
  });
  test('limiter down refuses sign-in, right passcode or not (unbounded guessing otherwise)', async (t) => {
    const h = withApi(t);
    await h.signup({ email: 'open@example.com', passcode: 'fake-pass-1' });
    h.backend.rate = (bucket) => (bucket.startsWith('learn:') ? 'throw' : true);
    h.backend.rateCount = () => 'throw'; // the store is down: rate_count with rate_take
    const r = await h.call({ action: 'login', email: 'open@example.com', passcode: 'fake-pass-1' });
    assert.equal(r.status, 503);
  });
  test('a malformed email is refused without spending the limiter', async (t) => {
    const h = withApi(t);
    const r = await h.call({ action: 'login', email: 'nope', passcode: 'x' });
    assert.equal(r.status, 401);
    assert.equal(h.backend.rateCalls.filter((c) => c.bucket.startsWith('learn:login')).length, 0);
  });
});

describe('coach (per IP, fail closed; own password only)', () => {
  test('limited coach tries are a 429, even with the right password', async (t) => {
    const h = withApi(t);
    h.backend.rate = (bucket) => (bucket === 'learn:coach:ip' ? false : true);
    const r = await h.call({ action: 'coach', password: FAKE_ENV.LEARN_COACH_PASSWORD });
    assert.equal(r.status, 429);
    const call = h.backend.rateCalls.find((c) => c.bucket === 'learn:coach:ip');
    assert.ok(call.limit >= 20, 'room for a coach reloading the page');
  });
  for (const failure of ['error', 'throw']) {
    test(`limiter ${failure} closes the coach view`, async (t) => {
      const h = withApi(t);
      h.backend.rate = (bucket) => (bucket === 'learn:coach:ip' ? failure : true);
      const r = await h.call({ action: 'coach', password: FAKE_ENV.LEARN_COACH_PASSWORD });
      assert.equal(r.status, 503);
      assert.ok(r.json.error);
    });
  }
  test('without LEARN_COACH_PASSWORD the coach view says it is not configured', async (t) => {
    const h = withApi(t, { env: { LEARN_COACH_PASSWORD: undefined, DEMOS_PITCH_PASSWORD: 'fake-demos-password' } });
    const withDemos = await h.call({ action: 'coach', password: 'fake-demos-password' });
    assert.equal(withDemos.status, 503);
    assert.match(withDemos.json.error, /not configured/i);
    assert.equal(withDemos.json.code, 'coach_not_configured');
    const blank = await h.call({ action: 'coach', password: '' });
    assert.equal(blank.status, 503);
  });
  test('the public coach page carries no password hint', () => {
    const html = fs.readFileSync(path.join(REPO, 'web/academy/coach/index.html'), 'utf8');
    assert.doesNotMatch(html, /DEMOS_PITCH_PASSWORD|LEARN_COACH_PASSWORD|demos portfolio|operator credentials/i);
  });
});
