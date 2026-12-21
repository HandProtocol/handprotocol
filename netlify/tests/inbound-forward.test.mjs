// Offline tests for netlify/functions/resend-inbound-forward.js: the Svix signature
// check, route parsing, the loop skip, the size limit and the capped path. Resend,
// Telegram and the counter are a fake fetch (helpers/fake-net.mjs).
// Run: node --test netlify/tests/inbound-forward.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeNet, load } from './helpers/fake-net.mjs';

const KEY = Buffer.from('test-signing-key-not-a-real-secret');
const SECRET = `whsec_${KEY.toString('base64')}`;

let net;
beforeEach(() => {
  net = fakeNet();
  Object.assign(process.env, {
    RESEND_WEBHOOK_SECRET: SECRET,
    RESEND_FORWARD_ROUTES: 'arva@handprotocol.org=inbox@example.com; Team <team@handprotocol.org>=a@example.com,b@example.com',
  });
  net.received.em1 = { to: ['arva@handprotocol.org'], subject: 'Hello there', raw: { download_url: 'https://raw.test/eml' } };
});
afterEach(() => net.restore());

const sign = (body, { id = 'msg_1', ts = Math.floor(Date.now() / 1000), key = KEY } = {}) => ({
  'svix-id': id,
  'svix-timestamp': String(ts),
  'svix-signature': `v1,${crypto.createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64')}`,
});
const webhook = (data, extra = {}) => JSON.stringify({ type: 'email.received', data: { email_id: 'em1', from: 'Sam <sam@example.org>', to: ['arva@handprotocol.org'], subject: 'Hello there', ...data }, ...extra });
async function deliver(body, headers = sign(body)) {
  const res = await load('resend-inbound-forward').handler({ httpMethod: 'POST', headers, body });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}
const forwards = () => net.sent.filter((m) => Array.isArray(m.attachments));

test('a good signature is accepted and the mail is forwarded with the original attached', async () => {
  const res = await deliver(webhook());
  assert.deepEqual(res, { status: 200, body: { status: 'forwarded', id: 'em-1' } });
  const [fwd] = forwards();
  assert.deepEqual(fwd.to, ['inbox@example.com']);
  assert.deepEqual(fwd.reply_to, ['sam@example.org'], 'no Reply-To on the original: the sender');
  assert.equal(fwd.subject, 'Fwd: Hello there');
  assert.equal(fwd.from, 'HAND Protocol <reachout@handprotocol.org>');
  assert.equal(fwd.attachments[0].filename, 'forwarded_message.eml');
  assert.equal(Buffer.from(fwd.attachments[0].content, 'base64').toString(), net.raw.toString());
  assert.equal(net.buckets('email:forward'), 1);
  assert.equal(net.buckets('email:hand-account'), 1);
});

test('a form mail from hand@ with the applicant in Reply-To: Reply answers the applicant, and the mail says so', async () => {
  net.raw = Buffer.from('From: HAND Intake <hand@handprotocol.org>\r\nReply-To: "Pat Doe"\r\n <Pat@Example.org>\r\nSubject: [Reciprocate intake] Pat\r\n\r\nReply-To: wrong@example.org\r\nHello');
  assert.equal((await deliver(webhook({ from: 'HAND Intake <hand@handprotocol.org>' }))).body.status, 'forwarded');
  const [fwd] = forwards();
  assert.deepEqual(fwd.reply_to, ['pat@example.org']);
  assert.match(fwd.text, /Reply to this email to answer pat@example\.org\./);
});

test('replyAddresses: the header only, several at most five, never ours or a forward target, junk ignored', () => {
  const { replyAddresses } = load('resend-inbound-forward')._test;
  const of = (header, targets) => replyAddresses(Buffer.from(`Subject: x\r\n${header}\r\n\r\nbody`), targets);
  assert.deepEqual(of('From: a@example.org'), []);
  assert.deepEqual(of('reply-to: a@example.org, B <b@example.org>'), ['a@example.org', 'b@example.org']);
  assert.deepEqual(of('Reply-To: a@example.org, b@example.org'), ['a@example.org', 'b@example.org']);
  assert.deepEqual(of('Reply-To: "fake@example.net" <real@example.org>'), ['real@example.org']);
  assert.deepEqual(of('Reply-To: hand@handprotocol.org, <inbox@example.com>', ['inbox@example.com']), []);
  assert.deepEqual(of('Reply-To: undisclosed'), []);
  assert.equal(of(`Reply-To: ${Array.from({ length: 9 }, (_, i) => `p${i}@example.org`).join(', ')}`).length, 5);
  assert.deepEqual(replyAddresses(Buffer.from('Subject: x\nReply-To: lf@example.org\n\nbody')), ['lf@example.org']);
});

test('signature header case and a list of signatures (key rotation) are accepted', async () => {
  const body = webhook();
  const good = sign(body);
  const headers = { 'Svix-Id': good['svix-id'], 'Svix-Timestamp': good['svix-timestamp'], 'Svix-Signature': `v1,AAAA ${good['svix-signature']}` };
  assert.equal((await deliver(body, headers)).body.status, 'forwarded');
});

test('a bad, stale, future, tampered or missing signature is refused with 400 and nothing is fetched', async () => {
  const body = webhook();
  const now = Math.floor(Date.now() / 1000);
  const cases = {
    'wrong key': sign(body, { key: Buffer.from('another-key') }),
    'stale (6 minutes old)': sign(body, { ts: now - 6 * 60 }),
    'from the future (6 minutes)': sign(body, { ts: now + 6 * 60 }),
    'tampered body': sign(webhook({ subject: 'Changed' })),
    'no headers': {},
    'timestamp not a number': { ...sign(body), 'svix-timestamp': 'soon' },
  };
  for (const [name, headers] of Object.entries(cases)) {
    const res = await deliver(body, headers);
    assert.deepEqual(res, { status: 400, body: { error: 'Invalid webhook' } }, name);
  }
  delete process.env.RESEND_WEBHOOK_SECRET;
  assert.equal((await deliver(body)).status, 400, 'no secret set: refused, not open');
  assert.equal(net.sent.length, 0);
  assert.equal(net.hits.length, 0);
});

test('a signature inside the five minute window is accepted', async () => {
  const body = webhook();
  assert.equal((await deliver(body, sign(body, { ts: Math.floor(Date.now() / 1000) - 4 * 60 }))).body.status, 'forwarded');
});

test('parseRoutes: sources on our domain, valid targets off it, display names and duplicates handled', () => {
  const { parseRoutes } = load('resend-inbound-forward')._test;
  const routes = parseRoutes([
    'arva@handprotocol.org=one@example.com, Two <two@example.com>',
    'ARVA@handprotocol.org=one@example.com,three@example.com',
    'stranger@example.com=one@example.com',
    'loop@handprotocol.org=hand@handprotocol.org',
    'bad@handprotocol.org=not-an-address',
    'no-equals-sign',
    'mhhc@handprotocol.org=me@kohsi.example',
  ].join('\n'));
  assert.deepEqual([...routes.entries()], [
    ['arva@handprotocol.org', ['one@example.com', 'two@example.com', 'three@example.com']],
    ['mhhc@handprotocol.org', ['me@kohsi.example']],
  ]);
  assert.equal(parseRoutes('').size, 0);
  assert.equal(parseRoutes(undefined).size, 0);
});

test('routeFor: the envelope recipients decide; received_for and cc only when there is no envelope', () => {
  const { parseRoutes, routeFor } = load('resend-inbound-forward')._test;
  const routes = parseRoutes('hand-copy@handprotocol.org=copy@example.com; hand@handprotocol.org=gmail@example.com');
  assert.deepEqual(routeFor({ to: ['hand-copy@handprotocol.org'], received_for: ['hand@handprotocol.org'] }, routes),
    { sources: ['hand-copy@handprotocol.org'], targets: ['copy@example.com'] });
  assert.deepEqual(routeFor({ received_for: ['Hand <hand@handprotocol.org>'], cc: [] }, routes),
    { sources: ['hand@handprotocol.org'], targets: ['gmail@example.com'] });
  assert.deepEqual(routeFor({ to: ['nobody@handprotocol.org'] }, routes), { sources: [], targets: [] });
});

test('mail to an address with no route is left alone: nothing fetched, nothing sent', async () => {
  const res = await deliver(webhook({ to: ['other@handprotocol.org'] }));
  assert.deepEqual(res.body, { status: 'not-routed' });
  assert.equal(net.sent.length, 0);
});

test('a route listed twice sends one forward to each target once', async () => {
  net.received.em1.to = ['team@handprotocol.org', 'TEAM@handprotocol.org'];
  const res = await deliver(webhook({ to: ['team@handprotocol.org'] }));
  assert.equal(res.body.status, 'forwarded');
  assert.deepEqual(forwards()[0].to, ['a@example.com', 'b@example.com']);
});

test('loop skip: mail from a forward target or from the forwarder itself is not sent on', async () => {
  for (const from of ['inbox@example.com', 'Inbox <INBOX@example.com>', 'HAND Protocol <reachout@handprotocol.org>', '']) {
    const res = await deliver(webhook({ from }));
    assert.deepEqual(res.body, { status: 'skipped-loop' }, from || '(no sender)');
  }
  assert.equal(net.sent.length, 0);
  assert.equal(net.hits.length, 0, 'no cap slot spent on a loop');
});

test('size limit: a raw mail over 30 MB is not forwarded and spends no cap slot', async () => {
  net.raw = Buffer.alloc(30 * 1024 * 1024 + 1);
  const res = await deliver(webhook());
  assert.deepEqual(res, { status: 200, body: { status: 'too-large' } });
  assert.equal(net.sent.length, 0);
  assert.equal(net.hits.length, 0);
});

test('capped: the mail stays in Resend, one alert a day, nothing sent', async () => {
  process.env.EMAIL_FORWARD_DAILY_CAP = '1';
  net.preset('email:forward', 'all', 1);
  assert.deepEqual((await deliver(webhook())).body, { status: 'capped' });
  assert.deepEqual((await deliver(webhook())).body, { status: 'capped' });
  assert.equal(net.sent.length, 0);
  assert.equal(net.alerts().length, 1);
  assert.match(net.alerts()[0].text, /Inbound mail held/);
  assert.doesNotMatch(net.alerts()[0].text, /sam@example\.org|Hello there/, 'nothing about the sender');
});

test('capped by the shared account ceiling, with Telegram down: still a clean capped answer', async () => {
  process.env.EMAIL_ACCOUNT_DAILY_CAP = '1';
  net.preset('email:hand-account', 'all', 1);
  net.down.telegram = true;
  assert.deepEqual(await deliver(webhook()), { status: 200, body: { status: 'capped' } });
  assert.equal(net.sent.length, 0);
});

test('other events are ignored; a non-POST is 405; Resend lookup failures are a 502 and send nothing', async () => {
  assert.deepEqual((await deliver(webhook({}, { type: 'email.sent' }))).body, { status: 'ignored' });
  const get = await load('resend-inbound-forward').handler({ httpMethod: 'GET', headers: {}, body: '' });
  assert.equal(get.statusCode, 405);
  net.down.received = true;
  assert.equal((await deliver(webhook())).status, 502);
  net.down.received = false; net.down.raw = true;
  assert.equal((await deliver(webhook())).status, 502);
  assert.equal(net.sent.length, 0);
});
