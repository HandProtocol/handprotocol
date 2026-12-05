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
