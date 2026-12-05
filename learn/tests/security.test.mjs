// The security round (fix/learn-sec): sign-up email abuse, alert floods,
// write limits, sign-in, sessions, the coach view and the agent endpoint.
// Each describe names the finding it closes; every test failed before the fix.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { setup, REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';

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

const HOSTILE = 'Your account is locked. Verify at evil.example/x';

describe('sign-up email (finding 1)', () => {
  test('the welcome email greets by a first name cut to letters, never the text the sign-up chose', async (t) => {
    const h = withApi(t);
    await h.signup({ v: 2, name: HOSTILE, email: 'victim@example.com' });
    const welcome = h.backend.emails.find((e) => e.to === 'victim@example.com');
    assert.ok(welcome, 'welcome email sent');
    assert.match(welcome.text, /^Hi Your,\n/);
    assert.ok(!/locked|evil/.test(welcome.text + welcome.subject));
    await h.signup({ v: 2, name: 'https://evil.example', email: 'v2@example.com' });
    assert.match(h.backend.emails.find((e) => e.to === 'v2@example.com').text, /^Hi httpsevilexample,/);
    await h.signup({ v: 2, name: '!!!', email: 'v3@example.com' });
    assert.match(h.backend.emails.find((e) => e.to === 'v3@example.com').text, /^Hi there,/);
  });

  test('line breaks never reach a header or the stored name', async (t) => {
    const h = withApi(t);
    const s = await h.signup({ v: 2, name: 'Eve\r\nBcc: x@example.com', email: 'eve@example.com' });
    for (const e of h.backend.emails) assert.ok(!/[\r\n]/.test(e.subject), e.subject);
    assert.equal(s.learner.name, 'Eve Bcc: x@example.com');
    assert.ok(!/[\r\n]/.test(h.backend.tables.course_learners[0].name));
  });

  test('Learn has its own daily email budget (default 20), taken before the site-wide one; sign-up still works past it', async (t) => {
    const h = withApi(t);
    h.backend.rate = countingLimiter();
    for (let i = 0; i < 12; i++) {
      const r = await h.call({ action: 'signup', v: 2, name: 'A', email: `cohort-${i}@example.com`, passcode: 'fake-pass-1' }, { ip: `198.51.100.${i}` });
      assert.equal(r.status, 200, `sign-up ${i + 1}`);
    }
    assert.equal(h.backend.emails.length, 20, 'two emails a sign-up until the Learn budget of 20 is gone');
    const learn = h.backend.rateCalls.filter((c) => c.bucket === 'email:learn');
    assert.equal(learn[0].limit, 20);
    assert.equal(learn[0].window, 86400);
    // The site-wide bucket is touched only for emails Learn's budget let through.
    assert.equal(h.backend.rateCalls.filter((c) => c.bucket === 'email:day').length, 20);
    assert.equal(h.backend.tables.course_learners.length, 12);
  });

  test('LEARN_EMAIL_DAILY_CAP sets the budget', async (t) => {
    const h = withApi(t, { env: { LEARN_EMAIL_DAILY_CAP: '3' } });
    await h.signup({ v: 2 });
    assert.equal(h.backend.rateCalls.find((c) => c.bucket === 'email:learn').limit, 3);
  });

  for (const failure of ['error', 'throw']) {
    test(`an unreadable Learn email budget (${failure}) sends nothing, and the sign-up still works`, async (t) => {
      const h = withApi(t);
      h.backend.rate = (bucket) => (bucket === 'email:learn' ? failure : true);
      const r = await h.call({ action: 'signup', v: 2, name: 'A', email: 'a@example.com', passcode: 'fake-pass-1' });
      assert.equal(r.status, 200);
      assert.equal(h.backend.emails.length, 0);
    });
  }

  test('no email env: no budget spent, no 500', async (t) => {
    const h = withApi(t, { env: { RESEND_API_KEY: undefined, EMAIL_FROM: undefined, EMAIL_TO_OPS: undefined, TELEGRAM_BOT_TOKEN: undefined } });
    const r = await h.call({ action: 'signup', v: 2, name: 'A', email: 'a@example.com', passcode: 'fake-pass-1' });
    assert.equal(r.status, 200);
    assert.equal(h.backend.rateCalls.filter((c) => c.bucket.startsWith('email:')).length, 0);
  });

  test('sign-up, sign-in and coach refuse anything but JSON (a plain form or text/plain post needs no CORS check)', async (t) => {
    const h = withApi(t);
    for (const action of ['signup', 'login', 'coach']) {
      const r = await h.call({ action, name: 'x', email: 'csrf@example.com', passcode: 'whatever1', password: 'x' }, { headers: { 'content-type': 'text/plain' } });
      assert.equal(r.status, 415, action);
    }
    const form = await h.call({ action: 'signup' }, { headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.equal(form.status, 415);
    assert.equal(h.backend.tables.course_learners.length, 0);
  });

  test('a foreign Origin is refused; our own, a deploy preview and no Origin at all are fine', async (t) => {
    const h = withApi(t, { env: { DEPLOY_PRIME_URL: 'https://deploy-preview-9--hand.netlify.app' } });
    const body = (email) => ({ action: 'signup', v: 2, name: 'A', email, passcode: 'fake-pass-1' });
    assert.equal((await h.call(body('x1@example.com'), { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await h.call(body('x2@example.com'), { headers: { origin: 'null' } })).status, 403);
    assert.equal((await h.call(body('ok1@example.com'), { headers: { origin: 'https://handprotocol.org' } })).status, 200);
    assert.equal((await h.call(body('ok2@example.com'), { headers: { origin: 'https://deploy-preview-9--hand.netlify.app' } })).status, 200);
    assert.equal((await h.call(body('ok3@example.com'))).status, 200);
    const login = await h.call({ action: 'login', email: 'ok3@example.com', passcode: 'fake-pass-1' }, { headers: { origin: 'https://evil.example' } });
    assert.equal(login.status, 403);
  });

  test('a signed-in action (the token is the proof) still takes any content type, as old tabs send', async (t) => {
    const h = withApi(t);
    const s = await h.signup({ v: 2 });
    const r = await h.call({ action: 'me', v: 2, token: s.token }, { headers: { 'content-type': 'text/plain' } });
    assert.equal(r.status, 200);
  });
});

describe('network keys (IPv6 by /64)', () => {
  const shared = () => loadCjs(path.join(REPO, 'netlify/functions/_learn-shared.js'));
  test('IPv4 as is, IPv6 by its /64, mapped IPv4 as IPv4', () => {
    const { networkOf } = shared();
    assert.equal(networkOf('203.0.113.7'), '203.0.113.7');
    assert.equal(networkOf('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
    assert.equal(networkOf('2001:0db8:0001:0002:ffff:ffff:ffff:ffff'), '2001:db8:1:2::/64');
    assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0::/64');
    assert.equal(networkOf('::ffff:198.51.100.4'), '198.51.100.4');
    assert.equal(networkOf(''), 'unknown');
  });
});

describe('alert floods (finding 2)', () => {
  const stuckAlerts = (h) => h.backend.telegram.filter((m) => /stuck/i.test(m.text));

  test('one stuck alert per learner per module an hour; later ones are saved, not sent', async (t) => {
    const h = withApi(t);
    h.backend.rate = countingLimiter();
    const s = await h.signup({ v: 2, course: 'claude-code' });
    const answers = [];
    for (let i = 0; i < 10; i++) {
      const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.token, lesson: 'setup', note: `flood ${i}` });
      assert.equal(r.status, 200);
      answers.push(r.json.alerted);
    }
    assert.equal(stuckAlerts(h).length, 1);
    assert.deepEqual(answers, [true, ...Array(9).fill(false)]);
    const events = h.backend.tables.course_events.filter((e) => e.kind === 'stuck');
    assert.equal(events.length, 10, 'every one recorded');
    assert.equal(events[9].detail.alert, 'held');
    assert.equal(events[9].detail.note, 'flood 9');
    assert.equal(h.backend.tables.course_progress.find((r) => r.lesson_key === 'setup').checkpoint.stuck_note, 'flood 9');
  });

  test('at most five stuck alerts per learner an hour across modules; another learner is not held back', async (t) => {
    const h = withApi(t);
    h.backend.rate = countingLimiter();
    const reg = (await import(path.join(REPO, 'learn/courses.json'), { with: { type: 'json' } })).default;
    const mods = reg.courses.find((c) => c.key === 'claude-code').modules.map((m) => m.key);
    const s = await h.signup({ v: 2, course: 'claude-code' });
    for (const m of mods) await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.token, lesson: m, note: 'x' });
    assert.equal(stuckAlerts(h).length, 5);
    const other = await h.signup({ v: 2, course: 'claude-code' });
    const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: other.token, lesson: 'setup' });
    assert.equal(r.json.alerted, true);
    assert.equal(stuckAlerts(h).length, 6);
  });

  test('the limiter down still lets a stuck alert out (fail open)', async (t) => {
    const h = withApi(t);
    const s = await h.signup({ v: 2, course: 'claude-code' });
    h.backend.rate = (bucket) => (bucket.startsWith('learn:alert') ? 'error' : true);
    const r = await h.call({ action: 'stuck', v: 2, course: 'claude-code', token: s.token, lesson: 'setup' });
    assert.equal(r.json.alerted, true);
    assert.equal(stuckAlerts(h).length, 1);
  });

  test('door flip-flops ping at most once per learner per course an hour; every switch is still recorded', async (t) => {
    const h = withApi(t);
    h.backend.rate = countingLimiter();
    const s = await h.signup({ v: 2, course: 'claude-code' });
    const before = h.backend.telegram.length;
    for (let i = 0; i < 20; i++) {
      const r = await h.call({ action: 'enroll', v: 2, course: 'local-audit', token: s.token, door: i % 2 ? 'rep' : 'owner' });
      assert.equal(r.status, 200);
    }
    assert.equal(h.backend.telegram.length - before, 1);
    assert.equal(h.backend.tables.course_events.filter((e) => e.kind === 'door' || e.kind === 'enroll').length, 20);
  });

  test('learn_stuck through the agent endpoint: the same limit, and the agent is told not to send it again', async (t) => {
    const h = withApi(t);
    h.backend.rate = countingLimiter();
    const mcp = loadCjs(path.join(REPO, 'netlify/functions/learn-mcp.js'));
    const s = await h.signup({ v: 2, course: 'claude-code' });
    const link = await h.call({ action: 'agent_link', v: 2, token: s.token });
    const texts = [];
    for (let i = 0; i < 5; i++) {
      const res = await mcp.handler({
        httpMethod: 'POST',
        headers: { authorization: `Bearer ${link.json.token}`, 'mcp-protocol-version': '2025-11-25', 'x-nf-client-connection-ip': '203.0.113.20' },
        body: JSON.stringify({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: 'learn_stuck', arguments: { course: 'claude-code', module: 'setup', note: `help me please ${i}` } } }),
      });
      const result = JSON.parse(res.body).result;
      texts.push(result.content[0].text);
      assert.equal(result.structuredContent.sent, i === 0);
    }
    assert.equal(stuckAlerts(h).length, 1);
    assert.match(texts[1], /Do not send it again/);
  });
});
