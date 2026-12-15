// Offline tests for netlify/functions/feedback.js: the ops mail, its daily limit, the
// rule that a note fails only when all three sinks (pin, Telegram, mail) fail, and the
// fallback address when EMAIL_TO_OPS is unset. Fake fetch only (helpers/fake-net.mjs).
// Run: node --test netlify/tests/feedback.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, load } from './helpers/fake-net.mjs';

let net, n;
beforeEach(() => { net = fakeNet(); n = 0; });
afterEach(() => net.restore());

// Each note has its own text (the same text twice in an hour is a no-op) and IP
// (5 per IP per 10 minutes), so only the rule under test decides.
const post = (extra = {}) => {
  n += 1;
  const body = { text: `The map on this page is hard to read, note ${n}`, path: '/deck/', source: 'mosquitos', name: 'Ana', ...extra };
  return load('feedback').handler({ httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': `203.0.113.${n}` }, body: JSON.stringify(body) })
    .then((res) => ({ status: res.statusCode, body: JSON.parse(res.body) }));
};
const inspector = () => net.telegram.filter((m) => m.message_thread_id === 9);

test('a note lands in all three sinks: pin, Inspector topic, and one mail to EMAIL_TO_OPS', async () => {
  const res = await post();
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'synced', pin: { id: 'pin-1' }, telegram: 'pinned', email: 'sent' });
  assert.equal(net.pins.length, 1);
  assert.equal(inspector().length, 1);
  assert.equal(net.sent.length, 1);
  const [mail] = net.sent;
  assert.equal(mail.to, 'ops@example.com');
  assert.equal(mail.subject, '🪶 Feedback · mosquitos · /deck/');
  assert.match(mail.text, /hard to read, note 1/);
  assert.match(mail.text, /pins\?pin=pin-1/);
  assert.match(mail.html, /pins\?pin=pin-1/);
});

test('mail text is escaped in the HTML part', async () => {
  await post({ text: 'A <script>x</script> & more', name: '<b>Ana</b>' });
  assert.doesNotMatch(net.sent[0].html, /<script>|<b>Ana/);
  assert.match(net.sent[0].html, /&lt;script&gt;/);
});

test('EMAIL_TO_OPS unset: the mail still goes, to hand@handprotocol.org', async () => {
  delete process.env.EMAIL_TO_OPS;
  const res = await post();
  assert.equal(res.body.email, 'sent');
  assert.equal(net.sent.length, 1);
  assert.equal(net.sent[0].to, 'hand@handprotocol.org');
});

test('daily mail limit: past FEEDBACK_EMAIL_DAILY_CAP a note is pin + Telegram only', async () => {
  process.env.FEEDBACK_EMAIL_DAILY_CAP = '2';
  assert.equal((await post()).body.email, 'sent');
  assert.equal((await post()).body.email, 'sent');
  const third = await post();
  assert.equal(third.status, 200);
  assert.equal(third.body.email, 'email-feedback-cap');
  assert.equal(third.body.telegram, 'pinned');
  assert.deepEqual(third.body.pin, { id: 'pin-3' });
  assert.equal(net.sent.length, 2);
  assert.equal(net.pins.length, 3);
});

test('a day the site cap is full does not spend the feedback mail limit', async () => {
  process.env.EMAIL_DAILY_CAP = '1';
  net.preset('email:day', 'site', 1);
  const res = await post();
  assert.equal(res.status, 200);
  assert.equal(res.body.email, 'email-daily-cap');
  assert.equal(net.buckets('email:feedback'), 0);
});

test('the request fails (502) only when all three sinks fail', async () => {
  const cases = [
    [{ pins: true, telegram: true, resend: true }, 502],
    [{ pins: true, telegram: true }, 200],
    [{ pins: true, resend: true }, 200],
    [{ telegram: true, resend: true }, 200],
    [{ pins: 'throw', telegram: 'throw', resend: 'throw' }, 502],
  ];
  for (const [down, status] of cases) {
    net.restore(); net = fakeNet();
    net.down = { ...down };
    const res = await post();
    assert.equal(res.status, status, JSON.stringify(down));
    if (status === 502) {
      assert.equal(res.body.status, 'failed');
      assert.match(res.body.error, /saved locally/);
    }
  }
});

test('mail capped and the other two down is a 502 too (no sink took the note)', async () => {
  process.env.FEEDBACK_EMAIL_DAILY_CAP = '0';
  net.down = { pins: true, telegram: true };
  const res = await post();
  assert.equal(res.status, 502);
  assert.equal(res.body.email, 'email-feedback-cap');
});

test('the same text twice in an hour does nothing the second time; the honeypot sends nothing', async () => {
  const body = { text: 'Same words twice', path: '/deck/' };
  const h = load('feedback').handler;
  const ev = (ip) => ({ httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': ip }, body: JSON.stringify(body) });
  assert.equal(JSON.parse((await h(ev('198.51.100.1'))).body).email, 'sent');
  const again = JSON.parse((await h(ev('198.51.100.2'))).body);
  assert.deepEqual(again, { status: 'synced', duplicate: true });
  const trap = await h({ httpMethod: 'POST', headers: {}, body: JSON.stringify({ ...body, text: 'other', website: 'x' }) });
  assert.equal(trap.statusCode, 200);
  assert.equal(net.sent.length, 1);
  assert.equal(net.pins.length, 1);
});
