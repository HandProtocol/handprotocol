// The second security round: the site-wide alert budget, workshop day,
// sign-in and coach lockouts, agent tokens, and the smaller items. Each
// describe names the item it closes; every test failed before its fix.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setup, REPO } from './helpers/fake-backend.mjs';

const REAL = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'));
const CC = REAL.courses.find((c) => c.key === 'claude-code');
const MODS = CC.modules.map((m) => m.key);

function withApi(t, opts = {}) {
  const h = setup({ registry: REAL, ...opts });
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}

// command.rate_take and command.rate_count on a clock the test moves: a
// sliding window that records only allowed hits.
function slidingStore() {
  let now = 0;
  const hits = new Map();
  const inWindow = (k, w) => (hits.get(k) || []).filter((at) => at > now - w * 1000);
  return {
    advance(seconds) { now += seconds * 1000; },
    rate: (bucket, key, w, max) => {
      const k = `${bucket}|${key}`;
      if (inWindow(k, w).length >= max) return false;
      hits.set(k, [...(hits.get(k) || []), now]);
      return true;
    },
    count: (bucket, key, w) => inWindow(`${bucket}|${key}`, w).length,
  };
}

function useStore(h) {
  const s = slidingStore();
  h.backend.rate = s.rate;
  h.backend.rateCount = s.count;
  return s;
}

let seq = 0;
async function signupAt(h, ip, extra = {}) {
  seq += 1;
  const r = await h.call({
    action: 'signup', v: 2, course: 'claude-code', name: 'Workshop Learner',
    email: `w${seq}-${crypto.randomUUID().slice(0, 6)}@example.com`, passcode: 'river-otter-42', website: '', ...extra,
  }, { ip });
  return r;
}

const summaries = (h) => h.backend.telegram.filter((m) => /alerts held/.test(m.text));

describe('item 1: one site-wide budget over every Learn alert', () => {
  test('a network that keeps making learners gets at most 150 + 30 stuck + 1 summary messages an hour', async (t) => {
    const h = withApi(t);
    const store = useStore(h);
    // Six networks, 20 learners each in the hour, each learner stuck on five
    // modules: 720 alerts asked for in one hour (one every five seconds).
    let stuckCalls = 0;
    for (let n = 0; n < 6; n++) {
      for (let i = 0; i < 20; i++) {
        const s = await signupAt(h, `198.51.100.${n + 1}`);
        assert.equal(s.status, 200);
        store.advance(5);
        for (const m of MODS.slice(0, 5)) {
          const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.json.token, lesson: m, note: 'x' });
          assert.equal(r.status, 200);
          stuckCalls++;
          store.advance(5);
        }
      }
    }
    assert.ok(h.backend.telegram.length <= 150 + 30 + 1, `messages: ${h.backend.telegram.length}`);
    assert.ok(h.backend.telegram.length >= 150, 'the budget itself is used');
    assert.equal(summaries(h).length, 1, 'one summary in the hour');
    assert.match(summaries(h)[0].text, /more held this hour/);
    const stuckEvents = h.backend.tables.course_events.filter((e) => e.kind === 'stuck');
    assert.equal(stuckEvents.length, stuckCalls, 'every stuck note is recorded');
    const held = h.backend.tables.course_events.filter((e) => e.detail && e.detail.alert === 'held');
    assert.ok(held.length >= 720 - 181, `held rows recorded: ${held.length}`);
  });

  test('a workshop of 30: sign-ups in three minutes and two modules each in the next hour all reach the team', async (t) => {
    const h = withApi(t);
    const store = useStore(h);
    const tokens = [];
    for (let i = 0; i < 30; i++) {
      const r = await signupAt(h, `203.0.113.${i + 1}`);
      assert.equal(r.status, 200);
      tokens.push(r.json.token);
      store.advance(6);
    }
    for (const lesson of MODS.slice(0, 2)) {
      for (const token of tokens) {
        const r = await h.call({ action: 'progress', v: 2, course: 'claude-code', token, lesson, status: 'complete' });
        assert.equal(r.status, 200);
        store.advance(55);
      }
    }
    assert.equal(h.backend.telegram.length, 90, 'every sign-up and every module complete');
    assert.equal(h.backend.tables.course_events.filter((e) => e.detail && e.detail.alert === 'held').length, 0);
  });

  test('once activity has spent the hour, a stuck alert still goes out from its reserve', async (t) => {
    const h = withApi(t);
    const store = useStore(h);
    const s = await signupAt(h, '198.51.100.9');
    // The reserve is for an account at least ten minutes old (security3, item 3).
    h.backend.tables.course_learners.find((l) => l.id === s.json.learner.id).created_at = new Date(Date.now() - 3600e3).toISOString();
    h.backend.rate = (bucket, ...rest) => (bucket === 'learn:alert:all' ? false : store.rate(bucket, ...rest));
    const before = h.backend.telegram.length;
    const done = await h.call({ action: 'progress', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[0], status: 'complete' });
    assert.equal(done.status, 200);
    const ev = h.backend.tables.course_events.find((e) => e.kind === 'complete');
    assert.equal(ev.detail.alert, 'held', 'the complete ping is held and recorded');
    assert.equal(summaries(h).length, 1);
    const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[1], note: 'help' });
    assert.equal(r.json.alerted, true);
    assert.equal(r.json.held, undefined);
    assert.equal(h.backend.telegram.filter((m) => /is stuck/.test(m.text)).length, 1);
    assert.equal(h.backend.telegram.length - before, 2, 'the summary and the stuck alert');
  });

  test('held by the site budget, the stuck answer says busy and the agent is told the note waits on the coach page', async (t) => {
    const h = withApi(t);
    const s = await signupAt(h, '198.51.100.10');
    h.backend.rate = (bucket) => !(bucket === 'learn:alert:all' || bucket === 'learn:alert:stuck-reserve');
    const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[1] });
    assert.equal(r.json.alerted, false);
    assert.equal(r.json.held, 'busy');
    const legacy = await h.call({ action: 'stuck', token: s.json.token, lesson: '00-welcome' });
    assert.equal(legacy.status, 200);
    assert.ok(!('held' in legacy.json) && !('alerted' in legacy.json), 'old tabs keep the old keys');
  });

  test('limiter store down: stuck alerts still go out, at most 10 an hour from one instance; activity pings are held', async (t) => {
    const h = withApi(t);
    const tokens = [];
    for (let i = 0; i < 12; i++) tokens.push((await signupAt(h, `192.0.2.${i + 1}`)).json.token);
    const before = h.backend.telegram.length;
    h.backend.rate = (bucket) => (bucket.startsWith('learn:alert') ? 'error' : true);
    for (const token of tokens) {
      const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token, lesson: MODS[2] });
      assert.equal(r.status, 200);
    }
    assert.equal(h.backend.telegram.length - before, 10);
    const done = await h.call({ action: 'progress', v: 2, course: 'claude-code', token: tokens[0], lesson: MODS[0], status: 'complete' });
    assert.equal(done.status, 200);
    assert.equal(h.backend.telegram.length - before, 10, 'no activity ping, no summary');
  });

  test('nothing 500s with the Telegram, Resend and email variables unset', async (t) => {
    const h = withApi(t, { env: {
      TELEGRAM_BOT_TOKEN: undefined, FORUM_GROUP_ID: undefined, ALERTS_TOPIC_ID: undefined, ACTIVITY_TOPIC_ID: undefined,
      RESEND_API_KEY: undefined, EMAIL_FROM: undefined, EMAIL_TO_OPS: undefined,
    } });
    h.backend.rate = (bucket) => bucket !== 'learn:alert:all';
    const s = await signupAt(h, '198.51.100.11');
    assert.equal(s.status, 200);
    for (const lesson of MODS) {
      const r = await h.call({ action: 'progress', v: 2, course: 'claude-code', token: s.json.token, lesson, status: 'complete' });
      assert.equal(r.status, 200);
    }
    const st = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.json.token, lesson: MODS[0] });
    assert.equal(st.status, 200);
    assert.equal(h.backend.telegram.length, 0);
  });
});

describe('item 2: workshop day', () => {
  test('20 people behind one router in ten minutes, three with a typo first: all 20 in, every one welcomed, no ops copy', async (t) => {
    const h = withApi(t, { env: { LEARN_EMAIL_DAILY_CAP: undefined } });
    const store = useStore(h);
    const ROUTER = '198.51.100.77';
    const typos = [{ passcode: '123456' }, { email: 'no-at-sign.example.com' }, { name: '' }];
    let ok = 0;
    for (let i = 0; i < 20; i++) {
      if (i >= 17) {
        const bad = await signupAt(h, ROUTER, typos[i - 17]);
        assert.equal(bad.status, 400, 'the typo is a 400');
        store.advance(10);
      }
      const r = await signupAt(h, ROUTER);
      assert.equal(r.status, 200, `person ${i + 1}`);
      assert.equal(r.json.welcome_email, 'sent');
      ok++;
      store.advance(20);
    }
    assert.equal(ok, 20);
    assert.equal(h.backend.emails.length, 20, 'one welcome each, no ops copies');
    assert.ok(h.backend.emails.every((e) => !/signup/i.test(e.subject)));
    assert.equal(h.backend.rateCalls.filter((c) => c.bucket === 'learn:signup:ip').length, 20, 'typos took nothing');
  });

  test('a form mistake never touches the limiter, even with the limiter down', async (t) => {
    const h = withApi(t);
    h.backend.rate = (bucket) => (bucket.startsWith('learn:signup') ? 'throw' : true);
    const r = await signupAt(h, '198.51.100.78', { passcode: 'abc' });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /at least/);
  });

  test('LEARN_SIGNUP_OPS_EMAIL turns the ops copy back on', async (t) => {
    const h = withApi(t, { env: { LEARN_SIGNUP_OPS_EMAIL: '1' } });
    await signupAt(h, '198.51.100.79');
    assert.equal(h.backend.emails.length, 2);
    assert.ok(h.backend.emails.some((e) => /New HAND Learn signup/.test(e.subject)));
  });

  test('email spent or not set up: the sign-up works and says no welcome email is coming; old tabs keep their keys', async (t) => {
    const h = withApi(t, { env: { RESEND_API_KEY: undefined } });
    const r = await signupAt(h, '198.51.100.80');
    assert.equal(r.status, 200);
    assert.ok(r.json.token);
    assert.equal(r.json.welcome_email, 'none');
    const old = await h.call({ action: 'signup', name: 'Old Tab', email: 'oldtab@example.com', passcode: 'river-otter-42', website: '' }, { ip: '198.51.100.81' });
    assert.deepEqual(Object.keys(old.json), ['token', 'learner', 'progress', 'pins']);
  });
});

describe('item 3: only wrong passcodes count against an email', () => {
  const login = (h, email, passcode, ip) => h.call({ action: 'login', v: 2, email, passcode }, { ip });

  test('a stranger on five networks cannot keep the learner out: the right passcode from her own network always signs in', async (t) => {
    const h = withApi(t);
    const store = useStore(h);
    await h.signup({ email: 'learner@example.com', passcode: 'river-otter-42' });
    let mine = 0;
    let tries = 0;
    for (let round = 0; round < 12; round++) {
      // Every 15 minutes, eight wrong tries from each of five networks.
      for (let n = 0; n < 5; n++) {
        for (let i = 0; i < 8; i++) await login(h, 'learner@example.com', `guess-${round}-${n}-${i}`, `192.0.2.${n + 1}`);
      }
      const r = await login(h, 'learner@example.com', 'river-otter-42', '203.0.113.200');
      tries++;
      if (r.status === 200) mine++;
      store.advance(15 * 60);
    }
    assert.equal(mine, tries, 'every sign-in of hers went through');
  });

  test('a right passcode takes nothing from the per-email counters', async (t) => {
    const h = withApi(t);
    await h.signup({ email: 'ok@example.com', passcode: 'river-otter-42' });
    const r = await login(h, 'ok@example.com', 'river-otter-42', '203.0.113.5');
    assert.equal(r.status, 200);
    assert.equal(h.backend.rateCalls.filter((c) => /^learn:login:wrong/.test(c.bucket)).length, 0);
  });

  test('guessing stays bounded: five IPv4 networks get at most 40 + 3 x 5 checks an hour, a whole IPv6 /48 counts as one network', async (t) => {
    const h = withApi(t);
    const store = useStore(h);
    await h.signup({ email: 'target@example.com', passcode: 'river-otter-42' });
    const checked = [];
    for (let hour = 0; hour < 3; hour++) {
      let n401 = 0;
      for (let minute = 0; minute < 60; minute += 5) {
        for (let n = 0; n < 5; n++) {
          for (let i = 0; i < 6; i++) {
            const r = await login(h, 'target@example.com', `g${hour}-${minute}-${n}-${i}`, `192.0.2.${n + 1}`);
            if (r.status === 401) n401++;
          }
        }
        store.advance(5 * 60);
      }
      checked.push(n401);
    }
    for (const n of checked) assert.ok(n <= 40 + 3 * 5, `checked passcodes in an hour: ${checked}`);
    // IPv6: a hundred /64s out of one /48.
    let v6 = 0;
    for (let i = 0; i < 100; i++) {
      const r = await login(h, 'target@example.com', `v6-${i}`, `2001:db8:77:${i.toString(16)}::1`);
      if (r.status === 401) v6++;
    }
    assert.ok(v6 <= 8, `one /48 checked ${v6} guesses`);
  });

  test('under attack, the learner\'s own two typos and then her passcode still sign her in', async (t) => {
    const h = withApi(t);
    useStore(h);
    await h.signup({ email: 'typo@example.com', passcode: 'river-otter-42' });
    for (let n = 0; n < 5; n++) for (let i = 0; i < 8; i++) await login(h, 'typo@example.com', `x${n}${i}`, `192.0.2.${n + 1}`);
    assert.equal((await login(h, 'typo@example.com', 'river-otter-41', '203.0.113.9')).status, 401);
    assert.equal((await login(h, 'typo@example.com', 'river-otter-24', '203.0.113.9')).status, 401);
    assert.equal((await login(h, 'typo@example.com', 'river-otter-42', '203.0.113.9')).status, 200);
  });

  test('without migration 066 (no rate_count) the old rules hold: every try counts, no 500', async (t) => {
    const h = withApi(t);
    await h.signup({ email: 'old@example.com', passcode: 'river-otter-42' });
    h.backend.rateCount = () => 'missing';
    const r = await login(h, 'old@example.com', 'river-otter-42', '203.0.113.6');
    assert.equal(r.status, 200);
    assert.ok(h.backend.rateCalls.some((c) => c.bucket === 'learn:login:email'));
    h.backend.rateCount = () => 'error';
    assert.equal((await login(h, 'old@example.com', 'river-otter-42', '203.0.113.6')).status, 503, 'counter unreadable: fail closed');
  });
});

describe('item 4: the coach is never locked out', () => {
  const PW = 'fake-coach-password';
  const forge = (payload, pw = PW) => {
    const key = `fake-session-secret::coach::${crypto.createHash('sha256').update(pw).digest('hex')}`;
    return `${Buffer.from(payload).toString('base64url')}.${crypto.createHmac('sha256', key).update(payload).digest('base64url')}`;
  };
  const payloadOf = (tok) => Buffer.from(tok.slice(0, tok.lastIndexOf('.')), 'base64url').toString('utf8');

  test('150 wrong tries in 40 minutes: the real coach from her own network gets in with the right password', async (t) => {
    const h = withApi(t);
    const store = useStore(h);
    const codes = {};
    for (let i = 0; i < 150; i++) {
      const r = await h.call({ action: 'coach', password: `guess-${i}` }, { ip: `192.0.2.${66 + (i % 3)}` });
      codes[r.status] = (codes[r.status] || 0) + 1;
      store.advance(16);
    }
    assert.deepEqual(codes, { 401: 150 });
    const burst = [];
    for (let i = 0; i < 31; i++) burst.push((await h.call({ action: 'coach', password: 'x' }, { ip: '192.0.2.99' })).status);
    assert.equal(burst[30], 429, 'one network still meets its own limit');
    const real = await h.call({ action: 'coach', v: 2, course: 'claude-code', password: PW }, { ip: '203.0.113.150' });
    assert.equal(real.status, 200);
    assert.equal(h.backend.telegram.filter((m) => /coach password guessing/.test(m.text)).length, 1, 'one alert');
  });

  test('a coach token renews for 12 hours at a time but never past 2 days (security3: as long as a coach sign-out is kept) from the password', async (t) => {
    const h = withApi(t);
    const first = await h.call({ action: 'coach', v: 2, course: 'claude-code', password: PW });
    const [, , since] = payloadOf(first.json.coach_token).split('.');
    const again = await h.call({ action: 'coach', v: 2, course: 'claude-code', coach_token: first.json.coach_token });
    assert.equal(again.status, 200);
    assert.equal(payloadOf(again.json.coach_token).split('.')[2], since, 'the sign-in time rides along');
    const now = Math.floor(Date.now() / 1000);
    const stale = forge(`coach.${now + 3600}.${now - 2 * 86400 - 5}`);
    const r = await h.call({ action: 'coach', v: 2, course: 'claude-code', coach_token: stale });
    assert.equal(r.status, 401);
    const nearly = forge(`coach.${now + 3600}.${now - 2 * 86400 + 600}`);
    const ok = await h.call({ action: 'coach', v: 2, course: 'claude-code', coach_token: nearly });
    assert.equal(ok.status, 200);
    const exp = Number(payloadOf(ok.json.coach_token).split('.')[1]);
    assert.ok(exp <= now - 2 * 86400 + 600 + 2 * 86400 + 1, 'the renewal stops at the 2-day mark');
    const old = await h.call({ action: 'coach', v: 2, course: 'claude-code', coach_token: forge(`coach.${now + 3600}`) });
    assert.equal(old.status, 200, 'a token from before keeps working');
  });

  test('a short LEARN_COACH_PASSWORD still opens the coach view, with one warning', async (t) => {
    const h = withApi(t, { env: { LEARN_COACH_PASSWORD: 'short-pw' } });
    for (let i = 0; i < 2; i++) assert.equal((await h.call({ action: 'coach', password: 'short-pw' })).status, 200);
    assert.equal(h.logs.filter(([, m]) => /LEARN_COACH_PASSWORD is shorter than 20/.test(m)).length, 1);
  });
});

describe('item 5: agent tokens end with sign out everywhere, and after 90 days unused', () => {
  const mcpCall = async (token) => {
    const { loadCjs } = await import('./helpers/load-cjs.mjs');
    const mcp = loadCjs(path.join(REPO, 'netlify/functions/learn-mcp.js'));
    const res = await mcp.handler({
      httpMethod: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-nf-client-connection-ip': '198.51.100.40', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'learn_status', arguments: {} } }),
    });
    return { status: res.statusCode, body: res.body };
  };

  test('sign out on every device disconnects every agent and says how many', async (t) => {
    const h = withApi(t);
    const s = await h.signup({ v: 2, course: 'claude-code' });
    const a = await h.call({ action: 'agent_link', v: 2, token: s.token, label: 'laptop' });
    await h.call({ action: 'agent_link', v: 2, token: s.token, label: 'desktop' });
    assert.equal((await mcpCall(a.json.token)).status, 200);
    const out = await h.call({ action: 'signout', v: 2, token: s.token, everywhere: true });
    assert.equal(out.status, 200);
    assert.equal(out.json.agents_disconnected, 2);
    assert.equal((await mcpCall(a.json.token)).status, 401);
    assert.ok(h.backend.tables.course_agent_tokens.every((r) => r.revoked_at));
    const plain = await h.call({ action: 'signout', v: 2, token: (await h.call({ action: 'login', v: 2, email: s.learner.email, passcode: 'fake-passcode-123' })).json.token });
    assert.deepEqual(plain.json, { ok: true }, 'a plain sign-out leaves agents alone');
  });

  test('without migration 066, sign out everywhere still works', async (t) => {
    const h = withApi(t);
    const s = await h.signup({ v: 2, course: 'claude-code' });
    delete h.backend.tables.course_agent_tokens;
    const out = await h.call({ action: 'signout', v: 2, token: s.token, everywhere: true });
    assert.equal(out.status, 200);
    assert.equal(out.json.agents_disconnected, 0);
  });

  test('a token unused for 90 days is refused with a message telling the agent to ask for a new code, and frees its slot', async (t) => {
    const h = withApi(t);
    const s = await h.signup({ v: 2, course: 'claude-code' });
    const a = await h.call({ action: 'agent_link', v: 2, token: s.token });
    const row = h.backend.tables.course_agent_tokens[0];
    row.last_used_at = new Date(Date.now() - 91 * 86400 * 1000).toISOString();
    const r = await mcpCall(a.json.token);
    assert.equal(r.status, 401);
    assert.match(JSON.parse(r.body).error, /not used for 90 days\. The learner connects again/);
    assert.ok(row.revoked_at, 'ended for good');
    // Never used, made 91 days ago: the same.
    const b = await h.call({ action: 'agent_link', v: 2, token: s.token });
    h.backend.tables.course_agent_tokens[1].created_at = new Date(Date.now() - 91 * 86400 * 1000).toISOString();
    assert.equal((await mcpCall(b.json.token)).status, 401);
    // 89 days: still fine.
    const c = await h.call({ action: 'agent_link', v: 2, token: s.token });
    h.backend.tables.course_agent_tokens[2].last_used_at = new Date(Date.now() - 89 * 86400 * 1000).toISOString();
    assert.equal((await mcpCall(c.json.token)).status, 200);
    const list = await h.call({ action: 'agent_tokens', v: 2, token: s.token });
    assert.equal(list.json.tokens.length, 1);
  });

  test('idle tokens in the list are ended, so five new ones fit under the database cap', async (t) => {
    const h = withApi(t);
    const s = await h.signup({ v: 2, course: 'claude-code' });
    for (let i = 0; i < 5; i++) await h.call({ action: 'agent_link', v: 2, token: s.token });
    for (const r of h.backend.tables.course_agent_tokens) r.created_at = new Date(Date.now() - 100 * 86400 * 1000).toISOString();
    const fresh = await h.call({ action: 'agent_link', v: 2, token: s.token });
    assert.equal(fresh.status, 200);
    assert.equal(fresh.json.tokens.length, 1);
  });
});

describe('item 6: the setup lines check the pasted code before writing anything', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const SETUP = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/content/agent-setup.json'), 'utf8'));
  const lines = SETUP.flatMap((a) => [...a.steps, ...(a.fallback || [])].map((s) => s.copy || '')).filter((c) => /HAND_LEARN_TOKEN/.test(c) && /read -rs|Read-Host/.test(c));

  test('every Mac, Linux and Windows line checks the real token shape, whose length is what the server mints', async () => {
    const { loadCjs } = await import('./helpers/load-cjs.mjs');
    const shared = loadCjs(path.join(REPO, 'netlify/functions/_learn-shared.js'));
    assert.equal(lines.length, 4);
    for (const l of lines) assert.ok(l.includes('hl_[A-Za-z0-9_-]{43}'), l.slice(0, 60));
    assert.equal(String(shared.AGENT_TOKEN_RE), '/^hl_[A-Za-z0-9_-]{43}$/');
    // newAgentToken: hl_ + 32 random bytes in base64url = 43 characters.
    assert.equal(Buffer.alloc(32).toString('base64url').length, 43);
    for (const l of lines.filter((x) => /Read-Host/.test(x))) assert.match(l, /if \(\$t -cmatch '\^hl_\[A-Za-z0-9_-\]\{43\}\$'\) \{ \[Environment\]::SetEnvironmentVariable/);
  });

  test('a hostile paste writes nothing and runs nothing; a real code is saved quoted, mode 600', { skip: !fs.existsSync('/bin/bash') }, () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hand-learn-setup-'));
    try {
      fs.mkdirSync(path.join(home, 'bin'));
      fs.writeFileSync(path.join(home, 'bin/codex'), '#!/bin/sh\necho "codex $*" >> "$HOME/codex.log"\n', { mode: 0o755 });
      const line = lines.find((l) => /read -rs/.test(l) && /codex mcp add/.test(l)).replace('{endpoint}', 'https://handprotocol.org/.netlify/functions/learn-mcp');
      const run = (input) => execFileSync('/bin/bash', ['-c', line], { input: `${input}\n`, env: { HOME: home, PATH: `${home}/bin:/usr/bin:/bin` }, encoding: 'utf8' });
      const out = run("hl_x'; touch $HOME/PWNED; '");
      assert.match(out, /That is not a HAND Learn code, so nothing was saved/);
      assert.ok(!fs.existsSync(path.join(home, '.config/hand-learn/env')));
      assert.ok(!fs.existsSync(path.join(home, '.bashrc')));
      assert.ok(!fs.existsSync(path.join(home, 'codex.log')));
      assert.match(run('hl_' + 'A'.repeat(44)), /nothing was saved/, 'one character too many');
      const good = `hl_${crypto.randomBytes(32).toString('base64url')}`;
      run(good);
      const env = path.join(home, '.config/hand-learn/env');
      assert.equal(fs.readFileSync(env, 'utf8'), `export HAND_LEARN_TOKEN='${good}'\n`);
      assert.equal(fs.statSync(env).mode & 0o777, 0o600);
      execFileSync('/bin/bash', ['-c', '. "$HOME/.bashrc"'], { env: { HOME: home, PATH: '/usr/bin:/bin' } });
      assert.ok(!fs.existsSync(path.join(home, 'PWNED')));
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('item 8: passcodes, the pin cap race, a classroom of agents', () => {
  test('common words with numbers, keyboard and counting runs, and the learner\'s own name are refused with the rule', async (t) => {
    const h = withApi(t);
    const weak = ['password123', 'abcd1234', 'football', 'baseball', 'welcome', 'sunshine', 'princess', '1234567a',
      'qwerty1', 'iloveyou1', '123456a', '654321a', 'asdf1234', 'Qwerty!!', 'zxcvbnm9', 'abcabc', 'Dragon99', 'maria2024', 'lopez123'];
    for (const passcode of weak) {
      const r = await signupAt(h, '198.51.100.90', { passcode, name: 'Maria Lopez', email: `maria-${crypto.randomUUID().slice(0, 4)}@example.com` });
      assert.equal(r.status, 400, passcode);
      assert.match(r.json.error, /easy to guess\. Avoid a common word or name with numbers added, keyboard or counting runs like qwerty or 1234, and your own name or email\. A few words together work well/);
    }
    for (const passcode of ['river-otter-42', 'blue tram 7', 'Kp9x!vR2', 'mango-lantern', '482915', 'Sunflower-Bike', 'fake-pass-1']) {
      const r = await signupAt(h, '198.51.100.91', { passcode });
      assert.equal(r.status, 200, passcode);
    }
  });

  test('ten pins at once with one free slot: exactly the ones answered "saved" are kept', async (t) => {
    const h = withApi(t);
    const s = await h.signup({ v: 2, course: 'claude-code' });
    const id = s.learner.id;
    for (let i = 0; i < 200; i++) {
      h.backend.tables.course_pins.push({ id: crypto.randomUUID(), learner_id: id, course_key: 'claude-code', lesson_key: 'setup',
        anchor: `filler-${i}`, title: null, note: null, created_at: new Date(Date.now() - (300 - i) * 1000).toISOString(), resolved_at: i === 0 ? new Date().toISOString() : null });
    }
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      h.call({ action: 'pin', v: 2, course: 'claude-code', token: s.token, lesson: 'setup', anchor: `race-${i}` })));
    const saved = res.filter((r) => r.status === 200).map((r, i) => i);
    const kept = h.backend.tables.course_pins.filter((p) => p.learner_id === id && /^race-/.test(p.anchor) && !p.resolved_at);
    assert.equal(res.filter((r) => r.status === 200).length, kept.length, 'every "saved" pin is there');
    assert.equal(kept.length, 1);
    assert.ok(res.every((r) => r.status === 200 || r.status === 409));
    assert.equal(h.backend.tables.course_pins.filter((p) => p.learner_id === id).length, 200);
    void saved;
  });

  test('20 agents on one network, 40 calls each in ten minutes: none refused; each token still has its own budget', async (t) => {
    const h = withApi(t);
    const { loadCjs } = await import('./helpers/load-cjs.mjs');
    const store = useStore(h);
    const mcp = loadCjs(path.join(REPO, 'netlify/functions/learn-mcp.js'));
    const tokens = [];
    for (let i = 0; i < 20; i++) {
      const s = await signupAt(h, `203.0.113.${100 + i}`);
      tokens.push((await h.call({ action: 'agent_link', v: 2, token: s.json.token })).json.token);
    }
    const codes = {};
    for (let round = 0; round < 40; round++) {
      for (const tok of tokens) {
        const r = await mcp.handler({ httpMethod: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json', 'x-nf-client-connection-ip': '198.51.100.200' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
        codes[r.statusCode] = (codes[r.statusCode] || 0) + 1;
      }
      store.advance(14);
    }
    assert.deepEqual(codes, { 200: 800 });
    const perToken = h.backend.rateCalls.find((c) => c.bucket === 'learn:mcp:token');
    assert.equal(perToken.limit, 300);
    assert.ok(h.backend.rateCalls.find((c) => c.bucket === 'learn:mcp:ip').limit >= 2000, 'a generous ceiling per network');
  });
});
