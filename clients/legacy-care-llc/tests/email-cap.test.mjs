// Mail routing (2026-12-12): customer mail replies to the owner, and a
// per-site daily cap holds back customer mail (fails closed) without ever
// touching sign-in links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config, TABLES } from '../netlify/functions/lib/config.mjs';
import { _resetReplyToCache, maskEmails, ownerReplyTo, sendEmail, sendEmailWithRetry, sendLoginEmail, takeMailBudget } from '../netlify/functions/lib/email.mjs';
import { handleSubmission } from '../netlify/functions/lib/forms.mjs';
import { sendBookingEmail } from '../netlify/functions/lib/booking-email.mjs';
import { ENGINE_DEFAULTS, SECTION_KEY, settingsFrom } from '../netlify/functions/lib/booking.mjs';

// A pack may set its own reply address (config.email.replyTo), which wins over
// the fallbacks tested here.
delete config.email;

const P = config.envPrefix;
const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'RESEND_API_KEY', 'EMAIL_FROM', 'EMAIL_REPLY_TO', 'EMAIL_DAILY_CAP', 'EMAIL_ACCOUNT_DAILY_CAP', `${P}_BOOKING_NOTIFY`, `${P}_FORM_NOTIFY`, `${P}_OWNER_EMAILS`];

// A fake database + Resend. budget: true | false | 'error'; contact: the
// published contact.email (or null for no content row).
function fake({ budget = true, contact = null, db = true } = {}) {
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  const realFetch = globalThis.fetch;
  const sends = [], takes = [], reads = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/rpc/rate_take')) {
      const b = JSON.parse(init.body);
      takes.push(b);
      const v = budget && typeof budget === 'object' ? (b.p_bucket in budget ? budget[b.p_bucket] : true) : budget;
      if (v === 'error') return { ok: false, status: 503, text: async () => 'down' };
      return { ok: true, status: 200, json: async () => v };
    }
    if (u.includes(`/${TABLES.content}?`)) {
      reads.push(u);
      return { ok: true, status: 200, json: async () => (contact === null ? [] : [{ value: { contact: { email: contact } } }]) };
    }
    if (u.startsWith('https://api.resend.com/')) { sends.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ id: 'em' }) }; }
    throw new Error('unexpected fetch ' + u);
  };
  if (db) { process.env.SUPABASE_URL = 'https://db.test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'; }
  process.env.RESEND_API_KEY = 'r'; process.env.EMAIL_FROM = 'Site <hand@handprotocol.org>';
  _resetReplyToCache();
  return {
    sends, takes, reads,
    restore() {
      globalThis.fetch = realFetch;
      for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
      _resetReplyToCache();
    },
  };
}

test('ownerReplyTo: EMAIL_REPLY_TO, then config, then the published contact email, then the notice list', async () => {
  let f = fake({ contact: 'owner-public@handprotocol.org' });
  try {
    process.env[`${P}_BOOKING_NOTIFY`] = 'notices@handprotocol.org';
    assert.equal(await ownerReplyTo(), 'owner-public@handprotocol.org');
    process.env.EMAIL_REPLY_TO = 'set-by-hand@handprotocol.org';
    assert.equal(await ownerReplyTo(), 'set-by-hand@handprotocol.org');
  } finally { f.restore(); }
  f = fake({ contact: 'hello@example.com' }); // a template placeholder is never used
  try {
    process.env[`${P}_FORM_NOTIFY`] = 'bad, Notices@HandProtocol.org';
    assert.equal(await ownerReplyTo(), 'notices@handprotocol.org');
  } finally { f.restore(); }
  f = fake({ contact: null });
  try { assert.equal(await ownerReplyTo(), (config.booking && config.booking.notify && config.booking.notify[0]) || ''); } finally { f.restore(); }
});

test('a form with no contact email set replies to that form\'s own recipients', async () => {
  const f = fake({ contact: null });
  const FORM = { label: 'Contact', notify: ['form-owner@handprotocol.org'], replyField: 'email', confirm: { subject: 'Thanks', body: 'Got it.' } };
  try {
    await handleSubmission({ formName: 'contact', data: { name: 'Ana', email: 'agentkoh010@gmail.com' }, form: FORM });
    assert.equal(f.sends[1].reply_to, 'form-owner@handprotocol.org');
  } finally { f.restore(); }
});

test('the published contact email is read once and cached', async () => {
  const f = fake({ contact: 'owner-public@handprotocol.org' });
  try {
    await ownerReplyTo(); await ownerReplyTo();
    assert.equal(f.reads.length, 1);
  } finally { f.restore(); }
});

test('form confirmation to a visitor replies to the owner; the owner notice replies to the visitor', async () => {
  const f = fake({ contact: 'owner-public@handprotocol.org' });
  const FORM = { label: 'Contact', notify: ['notices@handprotocol.org'], replyField: 'email', confirm: { subject: 'Thanks {name}', body: 'Got it.' } };
  try {
    const r = await handleSubmission({ formName: 'contact', data: { name: 'Ana', email: 'agentkoh010@gmail.com' }, form: FORM });
    assert.equal(r.confirmed, true);
    assert.equal(f.sends.length, 2);
    assert.equal(f.sends[0].reply_to, 'agentkoh010@gmail.com');
    assert.deepEqual(f.sends[1].to, ['agentkoh010@gmail.com']);
    assert.equal(f.sends[1].reply_to, 'owner-public@handprotocol.org');
    assert.equal(f.takes.length, 4); // two mails × (site cap + account ceiling)
    assert.deepEqual(f.takes[0], { p_bucket: 'site-mail', p_key: config.slug, p_window_seconds: 86400, p_limit: 30 });
    assert.deepEqual(f.takes[1], { p_bucket: 'email:hand-account', p_key: 'all', p_window_seconds: 86400, p_limit: 70 });
  } finally { f.restore(); }
});

test('daily cap reached: customer and owner mail held back, the sign-in link still goes and is not counted', async () => {
  const f = fake({ budget: false });
  try {
    assert.deepEqual(await sendEmail({ to: ['agentkoh010@gmail.com'], subject: 's', text: 't' }), { ok: false, reason: 'email-daily-cap' });
    assert.deepEqual(await sendEmail({ to: ['owner@handprotocol.org'], subject: 's', text: 't' }, { kind: 'owner' }), { ok: false, reason: 'email-daily-cap' });
    const takesBefore = f.takes.length;
    const r = await sendLoginEmail({ to: 'owner@handprotocol.org', link: 'https://site.test/admin/?t=x' });
    assert.equal(r.ok, true);
    assert.equal(f.takes.length, takesBefore);
    assert.equal(f.sends.length, 1);
  } finally { f.restore(); }
});

test('counter unreachable: customer mail fails closed, an owner notice and a sign-in link still go', async () => {
  const f = fake({ budget: 'error' });
  const realWarn = console.warn; const warns = []; console.warn = (...a) => warns.push(a.join(' '));
  try {
    assert.deepEqual(await sendEmail({ to: ['agentkoh010@gmail.com'], subject: 's', text: 't' }), { ok: false, reason: 'email-budget-unknown' });
    assert.equal((await sendEmail({ to: ['owner@handprotocol.org'], subject: 's', text: 't' }, { kind: 'owner' })).ok, true);
    assert.equal((await sendLoginEmail({ to: 'owner@handprotocol.org', link: 'https://site.test/admin/?t=x' })).ok, true);
    assert.equal(f.sends.length, 2);
    assert.ok(warns.some((w) => /held back/.test(w)));
  } finally { console.warn = realWarn; f.restore(); }
});

test('EMAIL_DAILY_CAP sets the limit; retries take one budget hit per mail, not per try', async () => {
  const f = fake();
  try {
    process.env.EMAIL_DAILY_CAP = '7';
    await takeMailBudget('customer');
    assert.equal(f.takes[0].p_limit, 7);
    const r = await sendEmailWithRetry({ to: ['owner@handprotocol.org'], subject: 's', text: 't' }, { kind: 'owner', sleep: async () => {} });
    assert.equal(r.ok, true);
    assert.equal(f.takes.length, 4); // (site cap + account ceiling) for the direct take, then once more for the mail
  } finally { f.restore(); }
});

test('the shared account ceiling: full holds customer mail back; "off" skips it for a site on its own Resend account', async () => {
  let f = fake({ budget: { 'email:hand-account': false } });
  const realWarn = console.warn; console.warn = () => {};
  try {
    assert.deepEqual(await sendEmail({ to: ['agentkoh010@gmail.com'], subject: 's', text: 't' }), { ok: false, reason: 'email-account-cap' });
  } finally { console.warn = realWarn; f.restore(); }
  f = fake({ budget: { 'email:hand-account': false } });
  try {
    process.env.EMAIL_ACCOUNT_DAILY_CAP = 'off';
    assert.equal((await sendEmail({ to: ['agentkoh010@gmail.com'], subject: 's', text: 't' })).ok, true);
    assert.deepEqual(f.takes.map((t) => t.p_bucket), ['site-mail']);
  } finally { f.restore(); }
});

test('no database configured (local dev, tests): no counter, nothing held back', async () => {
  const f = fake({ db: false, budget: false });
  try {
    assert.equal((await sendEmail({ to: ['agentkoh010@gmail.com'], subject: 's', text: 't' })).ok, true);
    assert.equal(f.takes.length, 0);
  } finally { f.restore(); }
});

test('maskEmails keeps the first letter and the domain only', () => {
  assert.equal(maskEmails('to agentkoh010@gmail.com and x.y+z@handprotocol.org'), 'to a***@gmail.com and x***@handprotocol.org');
  assert.equal(maskEmails('no address here'), 'no address here');
});

// Review 2026-12-12: a customer who already booked never loses the owner's
// confirmation or a reminder to the caps (the reminder job marks a reminder
// done whether or not it went). Only "request received", which anyone can
// trigger by typing an address, is held back.
const SETTINGS = settingsFrom({ [SECTION_KEY]: ENGINE_DEFAULTS });
const BOOKED = {
  id: 'b1', status: 'confirmed', service_key: 'brakes', service_label: 'Brakes', starts_at: '2026-09-17T13:00:00Z', ends_at: '2026-09-17T17:00:00Z', tz: 'America/Chicago', window: 'Morning',
  name: 'Ana', phone: '', email: 'agentkoh010@gmail.com', lang: 'en', contact_pref: 'email', address: '', city: '', intake: {}, notes: '', created_at: '2026-09-16T15:00:00Z', updated_at: '2026-09-16T15:00:00Z',
};
for (const [label, budget] of [['full', false], ['unreadable', 'error'], ['account ceiling full', { 'email:hand-account': false }]]) {
  test(`caps ${label}: booking mail after the owner acts still goes; "received" is held back`, async () => {
    const f = fake({ budget, contact: 'owner-public@handprotocol.org' });
    const realWarn = console.warn; console.warn = () => {};
    try {
      const ctx = { booking: BOOKED, origin: 'https://s', manageUrl: 'https://s/m', settings: SETTINGS, intake: [], expect: '' };
      for (const kind of ['confirmed', 'proposed', 'declined', 'cancelled', 'reminder']) {
        const r = await sendBookingEmail(kind, ctx);
        assert.equal(r.ok, true, kind);
      }
      assert.equal(f.sends.length, 5);
      assert.equal(f.sends.every((m) => m.reply_to === 'owner-public@handprotocol.org'), true);
      const received = await sendBookingEmail('received', { ...ctx, booking: { ...BOOKED, status: 'requested' } });
      assert.equal(received.ok, false);
      assert.equal(f.sends.length, 5);
    } finally { console.warn = realWarn; f.restore(); }
  });
}
