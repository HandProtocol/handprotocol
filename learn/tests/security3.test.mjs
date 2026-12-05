// The third security round (fix/learn-sec, review r3): request size and the
// passcode check, Learn's share of the site email budget, the stuck reserve,
// IPv6 networks and classrooms, and the smaller items. Each describe names the
// item it closes; every test failed before its fix.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setup, REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';

const REAL = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'));
const CC = REAL.courses.find((c) => c.key === 'claude-code');
const MODS = CC.modules.map((m) => m.key);
const SHARED_FILE = path.join(REPO, 'netlify/functions/_learn-shared.js');

function withApi(t, opts = {}) {
  const h = setup({ registry: REAL, ...opts });
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}

function shared() {
  return loadCjs(SHARED_FILE);
}

// command.rate_take and command.rate_count on a clock the test moves: a
// sliding window that records only allowed hits.
function useStore(h) {
  let now = 0;
  const hits = new Map();
  const inWindow = (k, w) => (hits.get(k) || []).filter((at) => at > now - w * 1000);
  h.backend.rate = (bucket, key, w, max) => {
    const k = `${bucket}|${key}`;
    if (inWindow(k, w).length >= max) return false;
    hits.set(k, [...(hits.get(k) || []), now]);
    return true;
  };
  h.backend.rateCount = (bucket, key, w) => inWindow(`${bucket}|${key}`, w).length;
  return { advance(seconds) { now += seconds * 1000; } };
}

let seq = 0;
function freshEmail(tag = 'r3') {
  seq += 1;
  return `${tag}${seq}-${crypto.randomUUID().slice(0, 6)}@example.com`;
}
async function signupAt(h, ip, extra = {}) {
  return h.call({
    action: 'signup', v: 2, course: 'claude-code', name: 'Workshop Learner',
    email: freshEmail(), passcode: 'river-otter-42', website: '', ...extra,
  }, { ip });
}

function ms(fn) {
  const t = process.hrtime.bigint();
  const r = fn();
  return [Number(process.hrtime.bigint() - t) / 1e6, r];
}

describe('item 1: request size and a linear passcode check', () => {
  test('the weak-passcode check is linear: 20 000 characters of the reviewer\'s worst cases (1.1 s before) in under 50 ms', () => {
    const { weakPasscode } = shared();
    const n = 20000;
    for (const p of ['a' + '1'.repeat(n) + 'a', 'a' + '!'.repeat(n) + 'a', 'ab'.repeat(n / 2) + 'x', '!'.repeat(n), 'ab'.repeat(n / 2)]) {
      // The best of five, so a busy test machine does not decide it (the old
      // check took over a second on the first two, whatever the machine).
      const took = Math.min(...[0, 1, 2, 3, 4].map(() => ms(() => weakPasscode(p, { email: 'x@example.com', name: 'X' }))[0]));
      assert.ok(took < 50, `${p.slice(0, 3)}... took ${took} ms`);
    }
  });

  test('the rules it had are kept: weak ones refused, sensible ones pass', () => {
    const { weakPasscode } = shared();
    for (const p of ['aaaaaa', 'ababab', 'abcabcabc', '121212', 'password123!', '1234abcd', 'qwerty1', 'summer2024', 'letmein1']) {
      assert.equal(weakPasscode(p, {}), true, p);
    }
    for (const p of ['river-otter-42', 'blue tram 7', '482915', 'abcabd', 'xyzxy1']) {
      assert.equal(weakPasscode(p, {}), false, p);
    }
    assert.equal(weakPasscode('!!jordan!!', {}), true, 'a common name inside marks');
    assert.equal(weakPasscode('kestrel99', { name: 'Kestrel Smith' }), true, 'the learner\'s own name');
  });

  test('a passcode over 128 characters is refused at sign-up before any limiter or lookup', async (t) => {
    const h = withApi(t);
    const r = await h.call({ action: 'signup', v: 2, name: 'Long', email: 'long@example.com', passcode: 'x9-'.repeat(43) + 'z' });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /at most 128/);
    assert.equal(h.backend.rateCalls.length, 0);
    assert.equal(h.backend.restCalls.length, 0);
    const ok = await h.call({ action: 'signup', v: 2, name: 'Long', email: 'long@example.com', passcode: 'river-otter-' + 'k'.repeat(116) });
    assert.equal(ok.status, 200, 'exactly 128 is fine');
  });

  test('an over-long email or name is refused at sign-up before any limiter or lookup', async (t) => {
    const h = withApi(t);
    const longEmail = await h.call({ action: 'signup', v: 2, name: 'A', email: 'a'.repeat(200) + '@example.com', passcode: 'river-otter-42' });
    assert.equal(longEmail.status, 400);
    const longName = await h.call({ action: 'signup', v: 2, name: 'N'.repeat(201), email: 'n@example.com', passcode: 'river-otter-42' });
    assert.equal(longName.status, 400);
    assert.match(longName.json.error, /shorter name/);
    assert.equal(h.backend.rateCalls.length + h.backend.restCalls.length, 0);
  });

  test('sign-in refuses an over-long passcode or email with the plain 401, before any limiter or lookup', async (t) => {
    const h = withApi(t);
    for (const body of [
      { email: 'a@example.com', passcode: 'p'.repeat(1025) },
      { email: 'a'.repeat(250) + '@example.com', passcode: 'river-otter-42' },
    ]) {
      const r = await h.call({ action: 'login', ...body });
      assert.equal(r.status, 401);
      assert.match(r.json.error, /didn’t match/);
    }
    assert.equal(h.backend.rateCalls.length + h.backend.restCalls.length + h.backend.countCalls.length, 0);
  });

  test('learn-api refuses a body over 16 KB with a plain 413 before parsing; a full-size real request still fits', async (t) => {
    const h = withApi(t);
    const big = await h.call(null, { raw: JSON.stringify({ action: 'signup', name: 'R', email: 'r@example.com', passcode: 'a' + '!'.repeat(100000) + 'a' }) });
    assert.equal(big.status, 413);
    assert.match(big.json.error, /too large/);
    assert.equal(h.backend.rateCalls.length + h.backend.restCalls.length, 0);
    const notJson = await h.call(null, { raw: '{'.repeat(17 * 1024) });
    assert.equal(notJson.status, 413, 'checked on the raw body, before JSON.parse');
    // A checkpoint at its 8 KB cap and a 2000-character note are real requests.
    const s = await signupAt(h, '198.51.100.20');
    const cp = { answers: { q1: 'x'.repeat(7000) } };
    const r = await h.call({ action: 'progress', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[0], status: 'in_progress', checkpoint: cp });
    assert.equal(r.status, 200);
    const st = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[1], note: 'é'.repeat(2000) });
    assert.equal(st.status, 200);
  });

  test('a base64 body is measured and read decoded', async (t) => {
    const h = withApi(t);
    const res = await h.api.handler({
      httpMethod: 'POST', isBase64Encoded: true,
      headers: { 'x-nf-client-connection-ip': '198.51.100.21', 'content-type': 'application/json' },
      body: Buffer.from(JSON.stringify({ action: 'login', email: 'nobody@example.com', passcode: 'river-otter-42' })).toString('base64'),
    });
    assert.equal(res.statusCode, 401);
  });
});

describe('item 2: Learn may use only its share of the site email budget', () => {
  // The site cap at its default (50), counted like command.rate_take.
  const SITE_DEFAULT = { EMAIL_DAILY_CAP: undefined, LEARN_EMAIL_DAILY_CAP: undefined };

  test('both caps at their defaults: 30 welcome emails at most, and another HAND form can still send 20', async (t) => {
    const h = withApi(t, { env: SITE_DEFAULT });
    useStore(h);
    let sent = 0;
    for (let i = 0; i < 55; i++) {
      const r = await signupAt(h, `2001:db8:${(i + 1).toString(16)}::1`);
      assert.equal(r.status, 200, `sign-up ${i + 1} still works`);
      if (r.json.welcome_email === 'sent') sent++;
    }
    assert.equal(sent, 30);
    assert.equal(h.backend.emails.length, 30);
    const emailLib = loadCjs(path.join(REPO, 'netlify/functions/_email.js'));
    for (let i = 0; i < 20; i++) {
      const other = await emailLib.sendEmail({ to: 'ops-test@handprotocol.org', subject: `another form ${i}`, text: 'x' });
      assert.deepEqual(other, { ok: true }, `other send ${i + 1}`);
    }
    const over = await emailLib.sendEmail({ to: 'ops-test@handprotocol.org', subject: 'one too many', text: 'x' });
    assert.equal(over.reason, 'email-daily-cap', 'the site cap itself is unchanged (50)');
  });

  test('LEARN_EMAIL_DAILY_CAP above the share is held to 60% of the site cap, with one warning', async (t) => {
    const h = withApi(t, { env: { EMAIL_DAILY_CAP: undefined, LEARN_EMAIL_DAILY_CAP: '100' } });
    await signupAt(h, '198.51.100.30');
    await signupAt(h, '198.51.100.31');
    assert.equal(h.backend.rateCalls.find((c) => c.bucket === 'email:learn').limit, 30);
    assert.equal(h.logs.filter(([, m]) => /email budget is held at 30/.test(m)).length, 1);
    const h2 = withApi(t, { env: { EMAIL_DAILY_CAP: '10', LEARN_EMAIL_DAILY_CAP: undefined } });
    await signupAt(h2, '198.51.100.32');
    assert.equal(h2.backend.rateCalls.find((c) => c.bucket === 'email:learn').limit, 6, 'a smaller site cap shrinks Learn\'s share');
  });

  test('a lower LEARN_EMAIL_DAILY_CAP is kept as set', async (t) => {
    const h = withApi(t, { env: { EMAIL_DAILY_CAP: undefined, LEARN_EMAIL_DAILY_CAP: '5' } });
    await signupAt(h, '198.51.100.33');
    assert.equal(h.backend.rateCalls.find((c) => c.bucket === 'email:learn').limit, 5);
  });
});

describe('item 3: the stuck reserve is for established learners', () => {
  const age = (h, id, minutes) => {
    h.backend.tables.course_learners.find((l) => l.id === id).created_at = new Date(Date.now() - minutes * 60e3).toISOString();
  };
  const stuckMsgs = (h) => h.backend.telegram.filter((m) => /is stuck/.test(m.text)).length;

  test('the reviewer\'s flood: 150 sign-ups and six fresh accounts stuck five times each leave the reserve whole for a real learner', async (t) => {
    const h = withApi(t);
    useStore(h);
    let hour = 0;
    // The attacker paces under the 15-a-minute bucket, as in the review.
    const rate = h.backend.rate;
    h.backend.rate = (bucket, ...rest) => (bucket === 'learn:alert:all-minute' ? true : rate(bucket, ...rest));
    for (let i = 0; i < 150; i++) assert.equal((await signupAt(h, `2001:db8:${(i + 1).toString(16)}::1`)).status, 200);
    assert.equal(h.backend.telegram.length, 150);
    const flood = [];
    for (let a = 0; a < 6; a++) flood.push((await signupAt(h, `2001:db9:${a + 1}::1`)).json.token);
    for (const token of flood) {
      for (const m of MODS.slice(0, 5)) {
        const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token, lesson: m, note: 'flood' });
        assert.equal(r.status, 200);
        assert.equal(r.json.alerted, false);
        assert.equal(r.json.held, 'busy');
        hour++;
      }
    }
    assert.equal(stuckMsgs(h), 0, 'no stuck alert from a brand-new account once the shared budget is spent');
    const saved = h.backend.tables.course_events.filter((e) => e.kind === 'stuck');
    assert.equal(saved.length, hour, 'every stuck note is still saved for the coach page');
    assert.ok(saved.every((e) => e.detail.note === 'flood' && e.detail.alert === 'held'));
    // A real learner, signed up an hour ago, asks for help.
    const real = await signupAt(h, '198.51.100.40', { name: 'Real Person' });
    age(h, real.json.learner.id, 60);
    const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: real.json.token, lesson: MODS[2], note: 'The terminal will not open' });
    assert.equal(r.json.alerted, true);
    assert.equal(stuckMsgs(h), 1);
  });

  test('aged accounts draw on the reserve once an hour each, so 30 of them are needed to spend it', async (t) => {
    const h = withApi(t);
    useStore(h);
    h.backend.rate = ((rate) => (bucket, ...rest) => (bucket === 'learn:alert:all' ? false : rate(bucket, ...rest)))(h.backend.rate);
    const s = await signupAt(h, '198.51.100.41');
    age(h, s.json.learner.id, 11);
    const first = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[0] });
    assert.equal(first.json.alerted, true);
    const second = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[1] });
    assert.equal(second.json.alerted, false);
    assert.equal(second.json.held, 'busy');
    assert.equal(h.backend.rateCalls.filter((c) => c.bucket === 'learn:alert:stuck-reserve' && c.allowed).length, 1);
  });

  test('with the shared budget free, a brand-new account\'s stuck alert goes out as before', async (t) => {
    const h = withApi(t);
    useStore(h);
    const s = await signupAt(h, '198.51.100.42');
    const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[0] });
    assert.equal(r.json.alerted, true);
  });

  test('the rule itself: ten minutes, and a row without a readable date counts as established', () => {
    const { stuckReserveKey, STUCK_RESERVE_MIN_AGE_MIN } = shared();
    assert.equal(STUCK_RESERVE_MIN_AGE_MIN, 10);
    const now = Date.parse('2026-12-05T12:00:00Z');
    assert.equal(stuckReserveKey({ id: 'a', created_at: '2026-12-05T11:55:00Z' }, now), null);
    assert.equal(stuckReserveKey({ id: 'a', created_at: '2026-12-05T11:49:00Z' }, now), 'learner:a');
    assert.equal(stuckReserveKey({ id: 'a' }, now), 'learner:a');
  });
});
