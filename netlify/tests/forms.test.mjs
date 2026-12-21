// Offline tests for the public forms' confirmation mail (netlify/functions/_email.js,
// subscribe.js, intake.js). Resend and Supabase are a fake fetch; nothing leaves this machine.
// Run: node --test netlify/tests/forms.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The functions are CommonJS in .js files. A package.json with "type": "module"
// above the checkout (some machines have one) would make Node read them as ESM,
// so compile them as CommonJS by hand.
const FUNCTIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../functions');
const plainJs = Module._extensions['.js'];
Module._extensions['.js'] = (module, filename) => {
  if (!filename.startsWith(FUNCTIONS)) return plainJs(module, filename);
  module._compile(readFileSync(filename, 'utf8'), filename);
};
const require = createRequire(import.meta.url);

// The fake: rate_take / rate_count over an in-memory table, and Resend.
let hits, sent, contacts, resendDown, clock, applied, kohsi, alerts;
function fakeFetch(url, init) {
  const body = init && init.body ? JSON.parse(init.body) : {};
  const answer = (status, data) => Promise.resolve({ ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data) });
  const inWindow = (b) => hits.filter((h) => h.bucket === b.p_bucket && h.key === b.p_key && h.at > clock - b.p_window_seconds * 1000);
  if (url.endsWith('/rpc/rate_take')) {
    if (inWindow(body).length >= body.p_limit) return answer(200, false);
    hits.push({ bucket: body.p_bucket, key: body.p_key, at: clock });
    return answer(200, true);
  }
  if (url.startsWith('https://api.telegram.org/')) { alerts.push(body.text); return answer(200, { ok: true }); }
  if (url === 'https://kohsi.test/v1/hand/signup') {
    if (kohsi === 'down') return Promise.reject(new TypeError('fetch failed'));
    if (kohsi === 'refuses') return answer(400, { ok: false, error: 'invalid', field: 'application.story' });
    applied.push({ key: init.headers.Authorization, mailsBefore: sent.length, body });
    return answer(200, { ok: true, signups: [] });
  }
  if (url.endsWith('/rpc/rate_count')) return answer(200, inWindow(body).length);
  if (url === 'https://api.resend.com/emails') {
    if (resendDown) return answer(500, { message: 'down' });
    sent.push(body);
    return answer(200, { id: 'x' });
  }
  if (/\/audiences\/[^/]+\/contacts$/.test(url)) {
    if (contacts.has(body.email)) return answer(409, { name: 'invalid_parameter', message: 'already exists' });
    contacts.add(body.email);
    return answer(200, { id: 'c' });
  }
  throw new Error(`unexpected fetch ${url}`);
}

beforeEach(() => {
  hits = []; sent = []; contacts = new Set(); resendDown = false; applied = []; kohsi = 'up'; alerts = []; clock = 1_800_000_000_000;
  globalThis.fetch = fakeFetch;
  Object.assign(process.env, {
    SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', RESEND_API_KEY: 'r',
    RESEND_AUDIENCE_ID: 'aud', EMAIL_FROM: 'HAND Protocol <hand@handprotocol.org>', EMAIL_TO_OPS: 'hand@handprotocol.org',
    KOHSI_HAND_URL: 'https://kohsi.test', HAND_SIGNUP_KEY: 'test-signup-key', TELEGRAM_BOT_TOKEN: 't', FORUM_GROUP_ID: '-1', ALERTS_TOPIC_ID: '2',
  });
  delete process.env.EMAIL_DAILY_CAP; delete process.env.EMAIL_RECEIPT_DAILY_CAP; delete process.env.RESEND_RECIPROCATE_AUDIENCE_ID;
});

const email = () => require('../functions/_email.js');
const post = (fn, payload, ip = '203.0.113.9') => require(`../functions/${fn}.js`).handler({
  httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': ip }, body: JSON.stringify(payload),
});
const toVisitor = (address) => sent.filter((m) => m.to === address);
const mail = { subject: 's', text: 't', html: '<p>t</p>' };

test('a burst of submits for one mailbox sends one receipt', async () => {
  const { sendReceipt } = email();
  const results = await Promise.all(Array.from({ length: 5 }, () => sendReceipt('note', 'ana@example.com', mail)));
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(toVisitor('ana@example.com').length, 1);
});

test('one receipt per mailbox per form per day; +tags and Gmail dots are the same mailbox', async () => {
  const { sendReceipt } = email();
  assert.equal((await sendReceipt('list', 'ana.b@gmail.com', mail)).ok, true);
  clock += 10 * 60 * 1000;
  assert.equal((await sendReceipt('list', 'anab+2@gmail.com', mail)).reason, 'receipt-already-sent');
  assert.equal((await sendReceipt('note', 'anab@gmail.com', mail)).ok, true, 'another form has its own slot');
  clock += 25 * 60 * 60 * 1000;
  assert.equal((await sendReceipt('list', 'anab@gmail.com', mail)).ok, true, 'a day later it sends again');
});

test('a failed send holds the mailbox for two minutes, not a day', async () => {
  const { sendReceipt } = email();
  resendDown = true;
  assert.equal((await sendReceipt('list', 'ana@example.com', mail)).ok, false);
  resendDown = false;
  assert.equal((await sendReceipt('list', 'ana@example.com', mail)).reason, 'receipt-already-sent');
  clock += 121 * 1000;
  assert.equal((await sendReceipt('list', 'ana@example.com', mail)).ok, true);
});

test('receipts stop at their share of the daily cap and leave the rest for ops mail', async () => {
  const { sendReceipt, sendEmail, receiptCap } = email();
  assert.equal(receiptCap(), 20);
  for (let i = 0; i < 20; i += 1) assert.equal((await sendReceipt('list', `p${i}@example.com`, mail)).ok, true);
  assert.equal((await sendReceipt('list', 'late@example.com', mail)).reason, 'receipt-cap');
  assert.equal((await sendEmail({ subject: 'ops', text: 'x' })).ok, true);
});

test('only a bare address is accepted: no display name, brackets, quotes or lists', async () => {
  const { isPlainEmail, sendReceipt } = email();
  for (const ok of ['ana@example.com', "o'brien+x@mail.example.org", 'A.B@Example.CO']) assert.equal(isPlainEmail(ok), true, ok);
  for (const bad of ['x<victim@example.com>', '"z"<victim@example.com>', 'a@b.com,c@d.com', 'a b@example.com', 'a@b', 'a@@b.com', 'a@b.c', '']) {
    assert.equal(isPlainEmail(bad), false, bad);
  }
  assert.equal((await sendReceipt('note', 'x<victim@example.com>', mail)).reason, 'receipt-bad-address');
  assert.equal(sent.length, 0);
});

test('subscribe: a display-name address is refused before anything is sent or stored', async () => {
  const res = await post('subscribe', { email: 'visit-evil.biz<victim@example.com>', name: 'Ana', audience: 'curious', message: 'hello there' });
  assert.equal(res.statusCode, 422);
  assert.equal(sent.length, 0);
  assert.equal(contacts.size, 0);
});

test('subscribe: a note with the box unticked reaches hand@ with reply-to, sends one receipt, joins no list', async () => {
  const payload = { email: 'ana@example.com', name: 'Ana Lopez', audience: 'business', message: 'We run a bakery <b>co-op</b>.' };
  const res = await post('subscribe', payload);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(res.body), { status: 'received', note: true, list: 'skipped', receipt: true });
  assert.equal(contacts.size, 0);
  const ops = sent.find((m) => m.to === 'hand@handprotocol.org');
  assert.equal(ops.reply_to, 'ana@example.com');
  assert.match(ops.text, /bakery/);
  const [receipt] = toVisitor('ana@example.com');
  assert.match(receipt.text, /^Hi Ana,/);
  assert.doesNotMatch(receipt.text + receipt.html, /bakery|Lopez/, 'the receipt never repeats what the visitor typed');
  const again = JSON.parse((await post('subscribe', payload)).body);
  assert.equal(again.receipt, false);
  assert.equal(toVisitor('ana@example.com').length, 1);
});

test('subscribe: when the note cannot reach hand@, the visitor gets an error and no receipt', async () => {
  resendDown = true;
  const res = await post('subscribe', { email: 'ana@example.com', name: 'Ana', audience: 'curious', message: 'hello there' });
  assert.equal(res.statusCode, 502);
  assert.equal(sent.length, 0);
});

test('subscribe: a plain signup is welcomed once; a repeat sends nothing', async () => {
  const payload = { email: 'ana@example.com', name: 'Ana', audience: 'curious' };
  assert.equal(JSON.parse((await post('subscribe', payload)).body).status, 'subscribed');
  assert.equal(toVisitor('ana@example.com').length, 1);
  const before = sent.length;
  assert.equal(JSON.parse((await post('subscribe', payload)).body).status, 'already_subscribed');
  assert.equal(sent.length, before);
});

test('intake: delivered to hand@, one receipt, and a second one inside two days is a follow-up', async () => {
  const payload = { variant: 'business', name: 'Ana Lopez', email: 'ana@example.com', story: 'We run a bakery co-op on the east side and want a site.' };
  const first = await post('intake', payload);
  assert.equal(first.statusCode, 200);
  assert.deepEqual(JSON.parse(first.body), { status: 'received', receipt: true });
  assert.doesNotMatch(toVisitor('ana@example.com')[0].text, /bakery|Lopez/);
  clock += 60 * 60 * 1000;
  assert.equal(JSON.parse((await post('intake', payload)).body).status, 'already_received');
  assert.equal(toVisitor('ana@example.com').length, 1);
});

test('intake: a display-name address is refused; a failed notification is a 502 with no receipt', async () => {
  const base = { variant: 'business', name: 'Ana', story: 'We run a bakery co-op on the east side and want a site.' };
  assert.equal((await post('intake', { ...base, email: 'x<victim@example.com>' })).statusCode, 422);
  resendDown = true;
  assert.equal((await post('intake', { ...base, email: 'ana@example.com' })).statusCode, 502);
  assert.equal(sent.length, 0);
});

const APPLICATION = {
  variant: 'local_business', name: 'Ana Lopez', email: 'Ana@Example.com', location: 'Austin, TX', role: 'Baker', signals: ['website', 'not_sure'],
  story: 'We run a bakery co-op on the east side and want a site.',
  variant_fields: { 'local-business-name': 'East Side Bread', 'local-business-what': 'A bakery co-op', 'local-business-sales': 'In person', reach_now: 'word_of_mouth' },
};

test('intake: after the mail to hand@, the application goes on the list in Kohsi, the same one under the same id', async () => {
  assert.equal((await post('intake', APPLICATION)).statusCode, 200);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].key, 'Bearer test-signup-key');
  assert.equal(applied[0].mailsBefore, 1, 'the mail to hand@ is out first');
  const { requestId, ...body } = applied[0].body;
  assert.match(requestId, /^apply-[0-9a-f]{32}$/);
  assert.deepEqual(body, {
    source: 'reciprocates', email: 'ana@example.com', name: 'Ana Lopez', kinds: ['application'], updatesOptIn: false,
    application: {
      path: 'local_business', project: 'East Side Bread', line: 'A bakery co-op', online: null, story: APPLICATION.story, location: 'Austin, TX', role: 'Baker',
      couldUse: ['website', 'not_sure'], answers: [{ label: 'sales', text: 'In person' }, { label: 'Found through', text: 'word of mouth' }],
    },
  });
  await post('intake', APPLICATION);
  assert.equal(applied.at(-1).body.requestId, requestId);
  assert.equal(alerts.length, 0);
});

test('intake: Kohsi down, refusing or without a key: the applicant still hears it arrived, and the team hears why, naming no one', async () => {
  for (const [state, why] of [['down', /Kohsi unreachable/], ['refuses', /Kohsi answered 400 \(application\.story\)/], ['no key', /HAND_SIGNUP_KEY is not set/]]) {
    hits = []; sent = []; alerts = []; kohsi = state;
    if (state === 'no key') delete process.env.HAND_SIGNUP_KEY;
    const answered = await post('intake', APPLICATION);
    assert.deepEqual([answered.statusCode, JSON.parse(answered.body).status], [200, 'received']);
    assert.equal(sent.length, 2, 'hand@ and the receipt');
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], why);
    assert.doesNotMatch(alerts[0], /Ana|Bread|bakery|example\.com/i);
  }
});

test('intake: a mail that did not go out saves nothing in Kohsi', async () => {
  resendDown = true;
  assert.equal((await post('intake', APPLICATION)).statusCode, 502);
  assert.equal(applied.length, 0);
});
