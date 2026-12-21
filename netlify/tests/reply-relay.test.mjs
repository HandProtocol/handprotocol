// Offline tests for the reply relay: netlify/functions/_reply-relay.js and its part of resend-inbound-forward.js.
// Run: node --test netlify/tests/reply-relay.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeNet, load } from './helpers/fake-net.mjs';

const KEY = Buffer.from('test-signing-key-not-a-real-secret');
const SECRET = `whsec_${KEY.toString('base64')}`;
const ORIGINAL = '1f916692-d179-4f17-a4f6-21386a61be8e';
const STAFF = 'team-inbox@example.com';
const QUOTE = 'On Thu, Dec 17, 2026 at 10:40\u202fAM HAND Protocol <reachout@handprotocol.org>\nwrote:\n\n> Forwarded mail for hand-copy@handprotocol.org\n>\n> Reply within 5 business days. Even if it\'s a not-yet, send a real reply.\n>\n';

let net;
beforeEach(() => {
  net = fakeNet();
  Object.assign(process.env, {
    RESEND_WEBHOOK_SECRET: SECRET,
    RESEND_FORWARD_ROUTES: `arva@handprotocol.org=inbox@example.com; hand@handprotocol.org=${STAFF}; hand-copy@handprotocol.org=${STAFF}`,
  });
  net.raw = Buffer.from('From: HAND Intake <hand@handprotocol.org>\r\nReply-To: pat@example.org\r\nSubject: [Reciprocate intake] Pat\r\n\r\nHello');
  net.received[ORIGINAL] = { to: ['hand-copy@handprotocol.org'], from: 'hand@handprotocol.org', subject: '[Reciprocate intake] Pat Doe · Artist', message_id: '<o@x>', raw: { download_url: 'https://raw.test/eml' } };
  reply({});
});
afterEach(() => net.restore());

const reply = (over) => { net.received.re1 = { from: STAFF, text: `Thanks Pat!\n\n${QUOTE}`, authentication: { dmarc: 'pass' }, attachments: [], headers: {}, ...over }; };
async function deliver(data) {
  const body = JSON.stringify({ type: 'email.received', data });
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = { 'svix-id': 'm', 'svix-timestamp': ts, 'svix-signature': `v1,${crypto.createHmac('sha256', KEY).update(`m.${ts}.${body}`).digest('base64')}` };
  const res = await load('resend-inbound-forward').handler({ httpMethod: 'POST', headers, body });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}
const address = () => load('_reply-relay').relayAddress(ORIGINAL, SECRET);
const sendReply = (over = {}) => deliver({ email_id: 're1', from: `HAND <${STAFF}>`, to: [address()], subject: 'Re: [Reciprocate intake] Pat', ...over });

test('the whole way: an application is forwarded, Reply is pressed, the applicant gets the words from hand@', async () => {
  assert.equal((await deliver({ email_id: ORIGINAL, from: 'hand@handprotocol.org', to: ['hand-copy@handprotocol.org'], subject: '[Reciprocate intake] Pat Doe' })).body.status, 'forwarded');
  const [fwd] = net.sent;
  assert.match(fwd.text, /Reply to this email to answer pat@example\.org\. They get your words from hand@/);
  assert.match(fwd.reply_to[0], /^"pat \(through HAND\)" <hand-copy\+[0-9a-f]{52}@handprotocol\.org>$/);
  assert.equal(fwd.from, fwd.reply_to[0], 'answering the sender works too');
  const to = fwd.reply_to[0].match(/<(.+)>/)[1];
  assert.ok(to.split('@')[0].length <= 64);
  assert.deepEqual((await sendReply({ to: [to] })).body, { status: 'relayed', id: 'em-2' });
  assert.deepEqual(net.sent[1], {
    from: 'HAND Protocol <hand@handprotocol.org>', to: ['pat@example.org'], reply_to: 'hand@handprotocol.org',
    subject: 'Re: Your note about your work is in · HAND Protocol', text: 'Thanks Pat!',
  });
  assert.equal(net.onceKeys[1], 'relay-re1', 'a second call for the same reply sends nothing twice');
});

test('a person who wrote to hand@ themselves: same subject, same thread, files passed on', async () => {
  net.raw = Buffer.from('From: Sam <sam@example.org>\r\nSubject: Hi\r\n\r\nHello');
  Object.assign(net.received[ORIGINAL], { from: 'Sam <sam@example.org>', subject: 'Hi there' });
  reply({ attachments: [{ id: 'a' }] });
  net.files.re1 = [{ filename: 'plan.pdf', download_url: 'https://files.test/plan' }];
  assert.equal((await sendReply()).body.status, 'relayed');
  assert.deepEqual(net.sent[0].to, ['sam@example.org']);
  assert.equal(net.sent[0].subject, 'Re: Hi there');
  assert.deepEqual(net.sent[0].headers, { 'In-Reply-To': '<o@x>', References: '<o@x>' });
  assert.deepEqual(net.sent[0].attachments, [{ filename: 'plan.pdf', path: 'https://files.test/plan' }]);
});

test('a stranger with the address sends nothing; an unproven sender, a bad seal or a lost original gets a notice, never a send', async () => {
  assert.equal((await sendReply({ from: 'evil@example.net' })).body.status, 'relay-refused');
  assert.equal(net.sent.length, 0);
  const why = async (over) => (await sendReply(over)).body.why;
  reply({ authentication: { dmarc: 'fail' } });
  assert.equal(await why(), 'unproven');
  reply({});
  assert.equal(await why({ to: [address().replace(/.@/, (m) => (m[0] === '0' ? '1@' : '0@'))] }), 'link');
  delete net.received[ORIGINAL];
  assert.equal(await why(), 'gone');
  assert.equal(net.sent.length, 3);
  for (const m of net.sent) { assert.deepEqual(m.to, [STAFF]); assert.equal(m.subject, 'Your reply was not delivered'); }
});

test('words under the quote are not dropped in silence', async () => {
  reply({ text: `See below\n\n${QUOTE}Yes to this\n> more` });
  assert.equal((await sendReply()).body.why, 'below');
  assert.deepEqual(net.sent[0].to, [STAFF]);
});

test('when Resend is down the call fails, so it is tried again, and it is said once', async () => {
  net.down.received = true;
  assert.equal((await sendReply()).status, 502);
  assert.equal((await sendReply()).status, 502);
  assert.equal(net.alerts().length, 1);
  net.down.received = false; net.down.resend = true;
  assert.equal((await sendReply()).status, 502);
  assert.equal(net.sent.length, 0);
});

test('a reply that stops at hand@ itself (an older forward) is answered; one with a person on it, or a new mail, is not', async () => {
  const stop = (headers, subject = 'Re: [Reciprocate intake] Pat') => { reply({ headers }); return deliver({ email_id: 're1', from: STAFF, to: ['hand-copy@handprotocol.org'], subject }); };
  assert.deepEqual((await stop({ to: 'hand@handprotocol.org' })).body, { status: 'not-sent', why: 'stopped' });
  assert.equal((await stop({ to: 'hand@handprotocol.org', cc: 'Pat <pat@example.org>' })).body.status, 'skipped-loop');
  assert.equal((await stop({ to: 'hand@handprotocol.org' }, 'A note to us')).body.status, 'skipped-loop');
  assert.equal(net.sent.length, 1);
});

test('other forwarded addresses keep the direct reply', async () => {
  net.received[ORIGINAL].to = ['arva@handprotocol.org'];
  await deliver({ email_id: ORIGINAL, from: 'hand@handprotocol.org', to: ['arva@handprotocol.org'], subject: 'x' });
  assert.deepEqual(net.sent[0].reply_to, ['pat@example.org']);
  assert.equal(net.sent[0].from, 'HAND Protocol <reachout@handprotocol.org>');
});

test('ownWords: the real shape of a Gmail reply, broken lines joined, own lines that look like a quote kept', () => {
  const { ownWords } = load('_reply-relay');
  assert.equal(ownWords(`Thanks for your application Pat!\n\nWe will reach out to you soon to plan the next steps to raising within our\ncurrent round in giveth.io\n\n\n-koH\nHAND Protocol\n${QUOTE}`).text,
    'Thanks for your application Pat!\n\nWe will reach out to you soon to plan the next steps to raising within our current round in giveth.io\n\n\n-koH\nHAND Protocol');
  assert.equal(ownWords(`On Monday we can talk.\nHere is what Sam wrote:\nhello\n\n${QUOTE}`).text, 'On Monday we can talk.\nHere is what Sam wrote:\nhello');
  assert.equal(ownWords('No quote at all').text, 'No quote at all');
  assert.equal(ownWords(`Hi\r\n\r\n________________________________\r\nFrom: HAND Protocol <reachout@handprotocol.org>\r\nSent: now`).text, 'Hi');
  assert.equal(ownWords(`Hi\n\nFrom: pat (through HAND) <hand-copy+${'a'.repeat(52)}@handprotocol.org>\nSent: now`).text, 'Hi');
  assert.equal(ownWords(`Second note\nOn Sat, Dec 19, 2026 at 12:24 PM Hand Protocol <team-inbox@example.com>\nwrote:\n\n> First note\n>\n> ${QUOTE.trim().replace(/\n/g, '\n> ')}\n`).text, 'Second note', 'a second reply in the thread');
  assert.equal(ownWords(QUOTE).why, 'empty');
  assert.equal(ownWords('').why, 'empty');
  assert.equal(ownWords('Hola\n\nEl jue, HAND Protocol <reachout@handprotocol.org> escribió:\n\n> x').why, 'unclear');
});
