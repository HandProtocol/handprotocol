// Offline tests for the site's mail caps in netlify/functions/_email.js (and intake.js,
// which takes the same budget): one Telegram alert the first time a cap stops mail in a
// day, an alert that can never break a send, and no cap slot spent on a send that is
// refused anyway. Fake fetch only (helpers/fake-net.mjs).
// Run: node --test netlify/tests/email-caps.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fakeNet, load } from './helpers/fake-net.mjs';

let net;
beforeEach(() => { net = fakeNet(); });
afterEach(() => net.restore());

const DAY = 24 * 60 * 60 * 1000;
const opsMail = { subject: 'Note from Ana Lopez', text: 'hello from ana@example.com', tag: 'subscribe:ops' };
const receipt = { subject: 's', text: 't', html: '<p>t</p>' };
const fullSite = () => { process.env.EMAIL_DAILY_CAP = '2'; net.preset('email:day', 'site', 2); };
const fullAccount = () => { process.env.EMAIL_ACCOUNT_DAILY_CAP = '3'; net.preset('email:hand-account', 'all', 3); };

test('site cap: the first blocked send posts one alert to the alerts topic; the next does not', async () => {
  const { sendEmail } = load('_email');
  fullSite();
  assert.deepEqual(await sendEmail(opsMail), { ok: false, reason: 'email-daily-cap' });
  assert.equal(net.alerts().length, 1);
  const [alert] = net.alerts();
  assert.match(alert.text, /daily mail cap/i);
  assert.match(alert.text, /EMAIL_DAILY_CAP/);
  assert.match(alert.text, /\b2\b/, 'names the limit');
  assert.doesNotMatch(alert.text, /Ana|Lopez|ana@example\.com|Note from/, 'nothing about the visitor');
  assert.doesNotMatch(alert.text, /\u2014/, 'no em dash');

  assert.deepEqual(await sendEmail(opsMail), { ok: false, reason: 'email-daily-cap' });
  assert.deepEqual(await sendEmail({ ...opsMail, tag: 'feedback' }), { ok: false, reason: 'email-daily-cap' });
  assert.equal(net.alerts().length, 1, 'one alert a day, not one per blocked send');
  assert.equal(net.sent.length, 0);
});

test('account ceiling: its own alert, once a day, and a day later it alerts again', async () => {
  const { sendEmail } = load('_email');
  fullAccount();
  assert.deepEqual(await sendEmail(opsMail), { ok: false, reason: 'email-account-cap' });
  assert.deepEqual(await sendEmail(opsMail), { ok: false, reason: 'email-account-cap' });
  assert.equal(net.alerts().length, 1);
  assert.match(net.alerts()[0].text, /EMAIL_ACCOUNT_DAILY_CAP/);
  assert.match(net.alerts()[0].text, /shared/i);
  assert.doesNotMatch(net.alerts()[0].text, /ana@example\.com|Lopez/);

  net.clock += DAY + 1000;
  net.preset('email:hand-account', 'all', 3);
  await sendEmail(opsMail);
  assert.equal(net.alerts().length, 2, 'a new day, a new alert');
});

test('the site cap and the account ceiling are reported separately', async () => {
  const { sendEmail } = load('_email');
  fullAccount();
  await sendEmail(opsMail);
  net.hits = net.hits.filter((h) => h.bucket !== 'email:hand-account');
  fullSite();
  await sendEmail(opsMail);
  await sendEmail(opsMail);
  assert.equal(net.alerts().length, 2);
  assert.match(net.alerts()[0].text, /EMAIL_ACCOUNT_DAILY_CAP/);
  assert.match(net.alerts()[1].text, /EMAIL_DAILY_CAP/);
});

test('a failing alert changes nothing: Telegram down, Telegram throwing, Telegram unset, the alert counter down', async () => {
  const setups = [
    () => { net.down.telegram = true; },
    () => { net.down.telegram = 'throw'; },
    () => { delete process.env.TELEGRAM_BOT_TOKEN; },
    () => { net.down.rateFor = (b) => b === 'email:cap-alert'; },
  ];
  for (const setup of setups) {
    net.restore(); net = fakeNet();
    const { sendEmail } = load('_email');
    setup();
    fullSite();
    assert.deepEqual(await sendEmail(opsMail), { ok: false, reason: 'email-daily-cap' });
    assert.equal(net.alerts().length, 0);
    // and a send under the caps still goes out
    net.hits = net.hits.filter((h) => h.bucket !== 'email:day');
    assert.deepEqual(await sendEmail(opsMail), { ok: true });
    assert.equal(net.sent.length, 1);
  }
});

test('a Telegram that never answers holds a refused send for at most a few seconds', async () => {
  const { sendEmail } = load('_email');
  net.down.telegram = 'hang';
  fullSite();
  const started = Date.now();
  assert.deepEqual(await sendEmail(opsMail), { ok: false, reason: 'email-daily-cap' });
  assert.ok(Date.now() - started < 4000, 'the alert gives up after its timeout');
});

test('a send under both caps posts no alert', async () => {
  const { sendEmail } = load('_email');
  assert.deepEqual(await sendEmail(opsMail), { ok: true });
  assert.equal(net.telegram.length, 0);
});

test('account ceiling already full: the refused send does not spend a site slot', async () => {
  const { sendEmail } = load('_email');
  fullAccount();
  for (let i = 0; i < 5; i += 1) assert.equal((await sendEmail(opsMail)).reason, 'email-account-cap');
  assert.equal(net.buckets('email:day'), 0, 'no site slot spent on refused sends');
});

test('site cap or account ceiling full: a receipt does not spend its share', async () => {
  for (const fill of [fullSite, fullAccount]) {
    net.restore(); net = fakeNet();
    const { sendReceipt } = load('_email');
    fill();
    const r = await sendReceipt('list', 'ana@example.com', receipt);
    assert.equal(r.ok, false);
    assert.equal(net.buckets('email:receipt'), 0, `receipt share untouched (${fill.name})`);
    assert.equal(net.sent.length, 0);
  }
});

test('receipts still stop at their share, and a refused receipt alerts nobody', async () => {
  const { sendReceipt, receiptCap } = load('_email');
  process.env.EMAIL_RECEIPT_DAILY_CAP = '1';
  assert.equal(receiptCap(), 1);
  assert.equal((await sendReceipt('list', 'a@example.com', receipt)).ok, true);
  assert.equal((await sendReceipt('list', 'b@example.com', receipt)).reason, 'receipt-cap');
  assert.equal(net.alerts().length, 0, 'the receipt share is not a site cap');
});

test('without rate_count (migration 066 missing or down) the caps still hold', async () => {
  const { sendEmail } = load('_email');
  net.down.count = true;
  fullAccount();
  assert.equal((await sendEmail(opsMail)).reason, 'email-account-cap');
  net.hits = net.hits.filter((h) => h.bucket !== 'email:hand-account');
  fullSite();
  assert.equal((await sendEmail(opsMail)).reason, 'email-daily-cap');
  assert.equal(net.sent.length, 0);
});

const intake = { variant: 'business', name: 'Ana Lopez', email: 'ana@example.com', story: 'We run a bakery co-op on the east side and want a site.' };
const postIntake = () => load('intake').handler({ httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': '203.0.113.9' }, body: JSON.stringify(intake) });

test('intake: account ceiling full is a 502, alerts once, and spends no site slot', async () => {
  fullAccount();
  assert.equal((await postIntake()).statusCode, 502);
  assert.equal(net.buckets('email:day'), 0);
  assert.equal(net.alerts().length, 1);
  assert.doesNotMatch(net.alerts()[0].text, /Ana|bakery|ana@example\.com/);
});

test('intake: site cap full is a 502 and alerts once', async () => {
  fullSite();
  assert.equal((await postIntake()).statusCode, 502);
  assert.equal(net.alerts().length, 1);
  assert.match(net.alerts()[0].text, /EMAIL_DAILY_CAP/);
});
