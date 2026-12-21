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
import { passingCheckpoint } from './helpers/final-quiz.mjs';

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
    // Put the env back before the second setup. Without this the second setup saves
    // LEARN_EMAIL_DAILY_CAP=100 as "the value before", restores it last, and leaves it
    // set for every later test in this file.
    h.restore();
    const h2 = withApi(t, { env: { EMAIL_DAILY_CAP: '10', LEARN_EMAIL_DAILY_CAP: undefined } });
    await signupAt(h2, '198.51.100.32');
    assert.equal(h2.backend.rateCalls.find((c) => c.bucket === 'email:learn').limit, 6, 'a smaller site cap shrinks Learn\'s share');
  });

  test('a lower LEARN_EMAIL_DAILY_CAP is kept as set', async (t) => {
    const h = withApi(t, { env: { EMAIL_DAILY_CAP: undefined, LEARN_EMAIL_DAILY_CAP: '5' } });
    await signupAt(h, '198.51.100.33');
    assert.equal(h.backend.rateCalls.find((c) => c.bucket === 'email:learn').limit, 5);
  });

  test('a welcome email held by the site cap: the one cap alert names Learn as the sender', async (t) => {
    const h = withApi(t, { env: SITE_DEFAULT });
    useStore(h);
    const emailLib = loadCjs(path.join(REPO, 'netlify/functions/_email.js'));
    for (let i = 0; i < 50; i++) {
      assert.deepEqual(await emailLib.sendEmail({ to: 'ops-test@handprotocol.org', subject: `another form ${i}`, text: 'x', tag: 'other:form' }), { ok: true });
    }
    const r = await signupAt(h, '2001:db8:77::1');
    assert.equal(r.status, 200);
    assert.equal(r.json.welcome_email, 'none');
    const alerts = h.backend.telegram.filter((m) => /mail capped/i.test(m.text));
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].text, /The first send it held: learn\./);
    assert.doesNotMatch(alerts[0].text, /untagged|example\.com|Workshop Learner/);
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
    // One new-learner ping each and nothing else: Learn stops at its own 30 welcome
    // emails, well under the site cap and the shared ceiling, so no cap alert goes out.
    assert.equal(h.backend.telegram.filter((m) => /New course learner/.test(m.text)).length, 150);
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

describe('item 4: IPv6 networks and classrooms', () => {
  const v6 = (i) => `2001:db8:1:${i.toString(16)}::1`; // /64 number i inside one /48

  test('coarse budgets key on a /56: the /64s of one /56 share them, the next /56 does not', () => {
    const { networkOf, coarseNetworkOf } = shared();
    assert.equal(coarseNetworkOf(networkOf('2001:db8:1:0::1')), '2001:db8:1:0::/56');
    assert.equal(coarseNetworkOf(networkOf('2001:db8:1:ff::1')), '2001:db8:1:0::/56');
    assert.equal(coarseNetworkOf(networkOf('2001:db8:1:1ab::1')), '2001:db8:1:100::/56');
    assert.equal(coarseNetworkOf(networkOf('203.0.113.7')), '203.0.113.7');
    assert.equal(coarseNetworkOf(networkOf('::ffff:198.51.100.4')), '198.51.100.4');
  });

  test('sign-up: 60 an hour from a whole /56, so stepping to the next /64 no longer helps', async (t) => {
    const h = withApi(t, { env: { RESEND_API_KEY: undefined } });
    useStore(h);
    for (let i = 0; i < 60; i++) assert.equal((await signupAt(h, v6(i))).status, 200, `sign-up ${i + 1}`);
    assert.equal((await signupAt(h, v6(60))).status, 429, 'another /64 of the same /56');
    assert.equal((await signupAt(h, v6(0x100))).status, 200, 'the next /56');
  });

  test('coach password tries: 30 per 10 minutes from a whole /56', async (t) => {
    const h = withApi(t);
    useStore(h);
    for (let i = 0; i < 30; i++) assert.equal((await h.call({ action: 'coach', password: `guess-${i}` }, { ip: v6(i) })).status, 401);
    assert.equal((await h.call({ action: 'coach', password: 'guess-x' }, { ip: v6(31) })).status, 429);
    assert.equal((await h.call({ action: 'coach', password: 'fake-coach-password' }, { ip: v6(0x200) })).status, 200);
  });

  test('sign-in spraying: 60 wrong over many emails from one /56, then that network may only try emails it knows', async (t) => {
    const h = withApi(t, { env: { RESEND_API_KEY: undefined } });
    const store = useStore(h);
    // Two real learners: one signed up in this room, one at home.
    const room = '2001:db8:1:7::5';
    const inRoom = (await signupAt(h, room)).json;
    const atHome = (await signupAt(h, '198.51.100.60')).json;
    store.advance(1);
    const codes = [];
    for (let i = 0; i < 61; i++) {
      codes.push((await h.call({ action: 'login', email: `spray${i}@example.com`, passcode: 'Austin2024' }, { ip: v6(i) })).status);
    }
    assert.deepEqual([...new Set(codes.slice(0, 60))], [401]);
    assert.equal(codes[60], 429, 'the 61st wrong try from the /56 is refused before any lookup');
    // A classmate signed up from this room still signs in with the right passcode.
    const ok = await h.call({ action: 'login', email: inRoom.learner.email, passcode: 'river-otter-42' }, { ip: v6(3) });
    assert.equal(ok.status, 200);
    // One never seen on this network waits out the window.
    const other = await h.call({ action: 'login', email: atHome.learner.email, passcode: 'river-otter-42' }, { ip: v6(4) });
    assert.equal(other.status, 429);
    store.advance(601);
    assert.equal((await h.call({ action: 'login', email: atHome.learner.email, passcode: 'river-otter-42' }, { ip: v6(4) })).status, 200);
  });

  test('a classmate\'s junk sign-ins never block a learner who signed in from the room before', async (t) => {
    const h = withApi(t, { env: { RESEND_API_KEY: undefined } });
    useStore(h);
    const ROUTER = '198.51.100.70';
    const me = (await signupAt(h, '198.51.100.71')).json;
    // Signs in once from the classroom.
    assert.equal((await h.call({ action: 'login', email: me.learner.email, passcode: 'river-otter-42' }, { ip: ROUTER })).status, 200);
    for (let i = 0; i < 200; i++) await h.call({ action: 'login', email: `junk${i}@example.com`, passcode: 'nope-nope-1' }, { ip: ROUTER });
    const r = await h.call({ action: 'login', email: me.learner.email, passcode: 'river-otter-42' }, { ip: ROUTER });
    assert.equal(r.status, 200);
  });

  test('right passcodes no longer spend the network budget; one email\'s right sign-ins are capped at 20 per 10 minutes', async (t) => {
    const h = withApi(t, { env: { RESEND_API_KEY: undefined } });
    useStore(h);
    const me = (await signupAt(h, '198.51.100.72')).json;
    for (let i = 0; i < 20; i++) {
      assert.equal((await h.call({ action: 'login', email: me.learner.email, passcode: 'river-otter-42' }, { ip: '198.51.100.72' })).status, 200);
    }
    assert.equal((await h.call({ action: 'login', email: me.learner.email, passcode: 'river-otter-42' }, { ip: '198.51.100.72' })).status, 429);
    assert.equal(h.backend.rateCalls.filter((c) => c.bucket === 'learn:login:ip').length, 0, 'no wrong try, nothing in the network bucket');
  });

  test('without migration 066 (no rate_count) sign-in keeps the old rules, keyed on the /56', async (t) => {
    const h = withApi(t, { env: { RESEND_API_KEY: undefined } });
    h.backend.rateCount = () => 'missing';
    const r = await h.call({ action: 'login', email: 'nobody@example.com', passcode: 'river-otter-42' }, { ip: '2001:db8:1:5::9' });
    assert.equal(r.status, 401);
    const byNet = h.backend.rateCalls.find((c) => c.bucket === 'learn:login:ip');
    assert.equal(byNet.key, crypto.createHash('sha256').update('ip:2001:db8:1:0::/56').digest('hex').slice(0, 40));
  });

  test('agent endpoint: 3000 bogus-token calls from the room never block a classmate with a valid token', async (t) => {
    const h = withApi(t, { env: { RESEND_API_KEY: undefined } });
    useStore(h);
    const mcp = loadCjs(path.join(REPO, 'netlify/functions/learn-mcp.js'));
    const s = await signupAt(h, '198.51.100.80');
    const good = (await h.call({ action: 'agent_link', v: 2, course: 'claude-code', token: s.json.token })).json.token;
    const post = (token, ip = '198.51.100.77') => mcp.handler({ httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': ip, 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    const codes = {};
    for (let i = 0; i < 3000; i++) {
      const r = await post('hl_' + 'A'.repeat(43));
      codes[r.statusCode] = (codes[r.statusCode] || 0) + 1;
    }
    assert.deepEqual(codes, { 401: 200, 429: 2800 }, 'the failure budget answers a looping client with 429');
    assert.equal((await post(good)).statusCode, 200, 'a classmate with a valid token, same IP');
    assert.equal(h.backend.rateCalls.filter((c) => c.bucket === 'learn:mcp:ip').length, 1, 'only the valid call took from the shared ceiling');
  });

  test('agent endpoint: a bad token with the limiter down is still a plain 401, never a 500', async (t) => {
    const h = withApi(t);
    const mcp = loadCjs(path.join(REPO, 'netlify/functions/learn-mcp.js'));
    h.backend.rate = () => 'throw';
    const r = await mcp.handler({ httpMethod: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer hl_x' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(r.statusCode, 401);
  });
});

describe('item 5: the smaller items', () => {
  test('Telegram titles carry the name once escaped, not twice', async (t) => {
    const h = withApi(t);
    const s = await signupAt(h, '198.51.100.90', { name: 'Tom & Jerry <b>x</b>' });
    await h.call({ action: 'progress', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[0], status: 'complete' });
    await h.call({ action: 'enroll', v: 2, course: 'local-audit', token: s.json.token });
    const titles = h.backend.telegram.map((m) => m.text.split('\n')[0]).filter((l) => /Course (progress|enrollment)/.test(l));
    assert.equal(titles.length, 2);
    for (const l of titles) {
      assert.ok(l.includes('Tom &amp; Jerry &lt;b&gt;x&lt;/b&gt;'), l);
      assert.ok(!l.includes('&amp;amp;') && !l.includes('&amp;lt;'), l);
    }
  });

  test('sign-up takes a plain address only; sign-in still finds an account made under the old check', async (t) => {
    const h = withApi(t, { env: { RESEND_API_KEY: undefined } });
    for (const email of ['a<victim@example.com>', '"x"@example.com', 'victim@example.com>', 'a b@example.com', 'x@localhost', 'x@exa_mple.com']) {
      const r = await signupAt(h, '198.51.100.91', { email });
      assert.equal(r.status, 400, email);
    }
    for (const email of ["o'brien@example.com", 'first.last+learn@sub.example.co.uk', 'UPPER@Example.COM']) {
      assert.equal((await signupAt(h, '198.51.100.91', { email })).status, 200, email);
    }
    h.backend.tables.course_learners.push({ ...h.backend.tables.course_learners[0], id: crypto.randomUUID(), email: 'odd!name@example.com' });
    const r = await h.call({ action: 'login', email: 'odd!name@example.com', passcode: 'river-otter-42' });
    assert.equal(r.status, 200, 'an account made before keeps signing in');
  });

  test('coach sign-out ends every token from that password sign-in, on any device; a new sign-in works', async (t) => {
    const h = withApi(t);
    useStore(h);
    const first = await h.call({ action: 'coach', v: 2, course: 'claude-code', password: 'fake-coach-password' });
    const renewed = await h.call({ action: 'coach', v: 2, course: 'claude-code', coach_token: first.json.coach_token });
    assert.equal(renewed.status, 200);
    const out = await h.call({ action: 'coach_signout', v: 2, coach_token: renewed.json.coach_token });
    assert.deepEqual(out.json, { ok: true, ended: true });
    for (const tok of [first.json.coach_token, renewed.json.coach_token]) {
      const r = await h.call({ action: 'coach', v: 2, course: 'claude-code', coach_token: tok });
      assert.equal(r.status, 401);
    }
    assert.equal((await h.call({ action: 'coach_signout', v: 2, coach_token: 'nonsense' })).json.ended, false);
    // A different second: a fresh password sign-in has its own sign-in time.
    await new Promise((r) => setTimeout(r, 1100));
    const again = await h.call({ action: 'coach', v: 2, course: 'claude-code', password: 'fake-coach-password' });
    assert.equal(again.status, 200);
    assert.equal((await h.call({ action: 'coach', v: 2, course: 'claude-code', coach_token: again.json.coach_token })).status, 200);
  });

  test('coach sign-out with the store down or migration 066 missing: no 500, the token still ends by itself', async (t) => {
    const h = withApi(t);
    const first = await h.call({ action: 'coach', v: 2, course: 'claude-code', password: 'fake-coach-password' });
    h.backend.rate = () => 'throw';
    h.backend.rateCount = () => 'missing';
    assert.deepEqual((await h.call({ action: 'coach_signout', v: 2, coach_token: first.json.coach_token })).json, { ok: true, ended: false });
    assert.equal((await h.call({ action: 'coach', v: 2, course: 'claude-code', coach_token: first.json.coach_token })).status, 200);
  });

  test('the coach page has a sign-out handler that tells the server and forgets the token', () => {
    const src = fs.readFileSync(path.join(REPO, 'web/academy/learn.js'), 'utf8');
    assert.match(src, /closest\('\[data-coach-signout\]'\)/);
    assert.match(src, /api\('coach_signout', \{ coach_token: token \}\)/);
    assert.match(src, /sessionStorage\.removeItem\(TOKEN_KEY\);\n\s+if \(token\) api\('coach_signout'/);
  });
});

describe('item 5: the Mac and Linux setup lines', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const SETUP = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/content/agent-setup.json'), 'utf8'));
  const lineFor = (tool) => SETUP.flatMap((a) => a.steps.map((s) => s.copy))
    .find((l) => /read -rs/.test(l) && l.includes(`${tool} mcp add`))
    .replace('{endpoint}', 'https://handprotocol.org/.netlify/functions/learn-mcp');

  for (const tool of ['codex', 'gemini']) {
    test(`${tool}: a re-run resets the file and folder to only-you, and only ${tool} gets the code`, { skip: !fs.existsSync('/bin/bash') }, () => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hand-learn-setup3-'));
      try {
        fs.mkdirSync(path.join(home, 'bin'));
        // The fake tool notes whether it saw the code, and the fake env
        // checker shows what every other program sees.
        fs.writeFileSync(path.join(home, `bin/${tool}`), `#!/bin/sh\necho "${tool} token=\${HAND_LEARN_TOKEN:+set}" >> "$HOME/tool.log"\n`, { mode: 0o755 });
        const env = { HOME: home, PATH: `${home}/bin:/usr/bin:/bin` };
        const run = (input) => execFileSync('/bin/bash', ['-c', lineFor(tool)], { input: `${input}\n`, env, encoding: 'utf8' });
        // An earlier run left the folder and file open to others.
        fs.mkdirSync(path.join(home, '.config/hand-learn'), { recursive: true, mode: 0o755 });
        fs.writeFileSync(path.join(home, '.config/hand-learn/env'), 'old', { mode: 0o644 });
        fs.chmodSync(path.join(home, '.config/hand-learn'), 0o755);
        fs.chmodSync(path.join(home, '.config/hand-learn/env'), 0o644);
        const good = `hl_${crypto.randomBytes(32).toString('base64url')}`;
        run(good);
        run(good);
        assert.equal(fs.statSync(path.join(home, '.config/hand-learn')).mode & 0o777, 0o700);
        assert.equal(fs.statSync(path.join(home, '.config/hand-learn/env')).mode & 0o777, 0o600);
        assert.equal(fs.readFileSync(path.join(home, '.config/hand-learn/env'), 'utf8'), `export HAND_LEARN_TOKEN='${good}'\n`);
        const rc = fs.readFileSync(path.join(home, '.bashrc'), 'utf8');
        assert.equal(rc.split('\n').filter((l) => l.includes(`# hand-learn ${tool}`)).length, 1, 'the line is added once');
        assert.ok(!/^\s*(\[ -f [^\n]*\] && )?\. ~\/\.config\/hand-learn\/env\s*$/m.test(rc), 'no line sources the code into every shell');
        // The setup's own run of the tool saw the code.
        assert.match(fs.readFileSync(path.join(home, 'tool.log'), 'utf8'), new RegExp(`${tool} token=set`));
        // A new interactive shell: the code is not in its environment, but the tool still gets it.
        const out = execFileSync('/bin/bash', ['-ic', `printf 'env=%s\\n' "\${HAND_LEARN_TOKEN:-none}"; env | grep -c HAND_LEARN_TOKEN || true; ${tool} mcp list`], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        assert.match(out, /env=none\n0\n/);
        const log = fs.readFileSync(path.join(home, 'tool.log'), 'utf8').trim().split('\n');
        assert.equal(log[log.length - 1], `${tool} token=set`);
      } finally {
        fs.rmSync(home, { recursive: true, force: true });
      }
    });
  }
});

describe('item 5: migration 064 re-run', () => {
  test('the status step reads the current check first and leaves one that already allows skipped alone', () => {
    const sql = fs.readFileSync(path.join(REPO, 'command/supabase/migrations/064_course_multi.sql'), 'utf8');
    const block = sql.slice(sql.indexOf("-- Status: 'skipped' joins"));
    const guard = block.indexOf("conname = 'course_progress_status_check'");
    const leave = block.indexOf("current_def like '%''skipped''%' then\n    return;");
    const drop = block.indexOf('drop constraint %I');
    assert.ok(guard > 0 && leave > guard && drop > leave, 'look up, leave alone, then (only otherwise) drop');
    assert.ok(block.indexOf('add constraint course_progress_status_check') > drop);
    assert.ok(block.indexOf('end $$;') > block.indexOf('add constraint course_progress_status_check'), 'the add is inside the same block');
  });
});

describe('item 6: graduation needs the final quiz passed', () => {
  const FINAL = CC.final;
  const graduated = (h, id) => !!(h.backend.tables.course_enrollments.find((e) => e.learner_id === id && e.course_key === 'claude-code') || {}).graduated_at;

  test('the reviewer\'s one request (final complete, nothing else) completes the module but does not graduate', async (t) => {
    const h = withApi(t);
    const s = await signupAt(h, '198.51.100.95');
    const r = await h.call({ action: 'progress', v: 2, course: 'claude-code', token: s.json.token, lesson: FINAL, status: 'complete' });
    assert.equal(r.status, 200);
    assert.equal(r.json.progress.find((p) => p.lesson_key === FINAL).status, 'complete', 'the course never locks');
    assert.equal(graduated(h, s.json.learner.id), false);
    assert.equal(h.backend.telegram.filter((m) => /graduate/i.test(m.text)).length, 0);
  });

  test('wrong answers do not graduate; sending the passed quiz later does, once', async (t) => {
    const h = withApi(t);
    const s = await signupAt(h, '198.51.100.96');
    const good = passingCheckpoint('claude-code', FINAL);
    const wrong = { quiz: Object.fromEntries(Object.keys(good.quiz).map((k) => [k, good.quiz[k] === 'a' ? 'b' : 'a'])), tasks_done: 0 };
    await h.call({ action: 'progress', v: 2, course: 'claude-code', token: s.json.token, lesson: FINAL, status: 'complete', checkpoint: wrong });
    assert.equal(graduated(h, s.json.learner.id), false);
    await h.call({ action: 'progress', v: 2, course: 'claude-code', token: s.json.token, lesson: FINAL, status: 'complete', checkpoint: good });
    assert.equal(graduated(h, s.json.learner.id), true);
    await h.call({ action: 'progress', v: 2, course: 'claude-code', token: s.json.token, lesson: FINAL, status: 'complete', checkpoint: good });
    assert.equal(h.backend.telegram.filter((m) => /Course graduate/.test(m.text)).length, 1);
  });

  test('a passed quiz from the page, a test-out or an agent graduates', async (t) => {
    const h = withApi(t);
    for (const via of [undefined, 'testout', 'agent']) {
      const s = await signupAt(h, '198.51.100.97');
      const checkpoint = { ...passingCheckpoint('claude-code', FINAL), ...(via ? { via } : {}) };
      await h.call({ action: 'progress', v: 2, course: 'claude-code', token: s.json.token, lesson: FINAL, status: 'complete', checkpoint });
      assert.equal(graduated(h, s.json.learner.id), true, String(via));
    }
  });

  test('a question for the other door may be left out; answers naming questions this content lacks (an older tab) still graduate', () => {
    const { finalQuizPassed } = shared();
    const la = { key: 'local-audit' };
    const full = passingCheckpoint('local-audit', 'audit-to-action');
    const repOnly = { quiz: { ...full.quiz } };
    delete repOnly.quiz.q4o;
    assert.equal(finalQuizPassed(la, 'audit-to-action', repOnly), true);
    const missing = { quiz: { ...full.quiz } };
    delete missing.quiz.q1;
    assert.equal(finalQuizPassed(la, 'audit-to-action', missing), false);
    assert.equal(finalQuizPassed(la, 'audit-to-action', { quiz: { q1: 'z', q99: 'a' } }), true, 'old content');
    assert.equal(finalQuizPassed(la, 'audit-to-action', { manual: true }), false);
    assert.equal(finalQuizPassed(la, 'audit-to-action', null), false);
    assert.equal(finalQuizPassed({ key: 'no-such-course' }, 'x', null), true, 'content not built: not graded');
  });
});

describe('item 4: the agent endpoint with the database down', () => {
  test('a token check that cannot reach the database is a 503 (try again), not a 500', async (t) => {
    const h = withApi(t);
    const mcp = loadCjs(path.join(REPO, 'netlify/functions/learn-mcp.js'));
    h.backend.failRest = (method, table) => (table === 'course_agent_tokens' ? 503 : null);
    const r = await mcp.handler({ httpMethod: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer hl_${'C'.repeat(43)}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(r.statusCode, 503);
    assert.match(r.body, /try again in a minute/);
  });
});
