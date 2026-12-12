// Mail caps on handprotocol.org functions (email routing review, 2026-12-12):
// every non-sign-in send also takes a slot of the shared HAND-account ceiling
// (bucket email:hand-account), the inbound forwarder has its own daily cap
// and fails open, and addresses are masked in logs. Faked fetch, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCjs } from './helpers/load-cjs.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FN = (f) => path.join(REPO, 'netlify/functions', f);
const KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'RESEND_API_KEY', 'EMAIL_FROM', 'EMAIL_TO_OPS', 'EMAIL_DAILY_CAP', 'EMAIL_ACCOUNT_DAILY_CAP', 'EMAIL_FORWARD_DAILY_CAP'];

// buckets: { 'email:day': true|false|'error', ... } (missing = true)
function fake(buckets = {}) {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', RESEND_API_KEY: 'r', EMAIL_FROM: 'HAND <hand@handprotocol.org>', EMAIL_TO_OPS: 'ops@handprotocol.org' });
  const realFetch = globalThis.fetch;
  const takes = [], sends = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/rest/v1/rpc/rate_take')) {
      const b = JSON.parse(init.body);
      takes.push(b);
      const v = b.p_bucket in buckets ? buckets[b.p_bucket] : true;
      if (v === 'error') return { ok: false, status: 503, text: async () => 'down', json: async () => ({}) };
      return { ok: true, status: 200, json: async () => v };
    }
    if (u === 'https://api.resend.com/emails') { sends.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ id: 'em' }), text: async () => '' }; }
    throw new Error('unexpected fetch ' + u);
  };
  return { takes, sends, restore() { globalThis.fetch = realFetch; for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } } };
}

test('sendEmail takes the site cap and then the shared account ceiling', async () => {
  const f = fake();
  try {
    const { sendEmail } = loadCjs(FN('_email.js'));
    assert.equal((await sendEmail({ subject: 'Hi', text: 'x' })).ok, true);
    assert.deepEqual(f.takes.map((t) => [t.p_bucket, t.p_key, t.p_limit]), [['email:day', 'site', 50], ['email:hand-account', 'all', 70]]);
  } finally { f.restore(); }
});

test('account ceiling reached or unreadable: the site mail is held back (fails closed)', async () => {
  for (const [state, reason] of [[false, 'email-account-cap'], ['error', 'email-budget-unknown']]) {
    const f = fake({ 'email:hand-account': state });
    const realWarn = console.warn; console.warn = () => {};
    try {
      const { sendEmail } = loadCjs(FN('_email.js'));
      const r = await sendEmail({ subject: 'Hi', text: 'x' });
      assert.deepEqual(r, { ok: false, reason });
      assert.equal(f.sends.length, 0);
    } finally { console.warn = realWarn; f.restore(); }
  }
});

test('EMAIL_ACCOUNT_DAILY_CAP: a number sets the ceiling, "off" skips it', async () => {
  const f = fake();
  try {
    const { sendEmail } = loadCjs(FN('_email.js'));
    process.env.EMAIL_ACCOUNT_DAILY_CAP = '12';
    await sendEmail({ subject: 'a', text: 'x' });
    assert.equal(f.takes[1].p_limit, 12);
    process.env.EMAIL_ACCOUNT_DAILY_CAP = 'off';
    await sendEmail({ subject: 'b', text: 'x' });
    assert.equal(f.takes.length, 3);
    assert.equal(f.sends.length, 2);
  } finally { f.restore(); }
});

test('forwarder budget: own cap 25 plus the account ceiling; capped when either is full; fails open when unreadable', async () => {
  let f = fake();
  try {
    const { forwardBudget } = loadCjs(FN('resend-inbound-forward.js'))._test;
    assert.equal(await forwardBudget(), 'send');
    assert.deepEqual(f.takes.map((t) => [t.p_bucket, t.p_limit]), [['email:forward', 25], ['email:hand-account', 70]]);
  } finally { f.restore(); }
  for (const buckets of [{ 'email:forward': false }, { 'email:hand-account': false }]) {
    f = fake(buckets);
    try { assert.equal(await loadCjs(FN('resend-inbound-forward.js'))._test.forwardBudget(), 'capped'); } finally { f.restore(); }
  }
  f = fake({ 'email:forward': 'error', 'email:hand-account': 'error' });
  const realWarn = console.warn; console.warn = () => {};
  try { assert.equal(await loadCjs(FN('resend-inbound-forward.js'))._test.forwardBudget(), 'send'); } finally { console.warn = realWarn; f.restore(); }
});

test('maskEmails keeps the first letter and the domain, and takes objects', () => {
  const { maskEmails } = loadCjs(FN('_email.js'));
  assert.equal(maskEmails('agentkoh010@gmail.com'), 'a***@gmail.com');
  assert.equal(maskEmails({ message: 'bad to: x.y@handprotocol.org' }), '{"message":"bad to: x***@handprotocol.org"}');
  assert.equal(maskEmails(undefined), '');
});
