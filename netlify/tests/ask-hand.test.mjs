// Offline tests for the "Ask HAND" bubble's server side (netlify/functions/feedback.js, kind 'ask').
// Supabase, Telegram and Resend are a fake fetch; nothing leaves this machine.
// Run: node --test netlify/tests/ask-hand.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The functions are CommonJS in .js files; compile them as such (see forms.test.mjs).
const FUNCTIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../functions');
const plainJs = Module._extensions['.js'];
Module._extensions['.js'] = (module, filename) => {
  if (!filename.startsWith(FUNCTIONS)) return plainJs(module, filename);
  module._compile(readFileSync(filename, 'utf8'), filename);
};
const require = createRequire(import.meta.url);

let hits, pins, telegram, sent, clock;
function fakeFetch(url, init) {
  const body = init && init.body ? JSON.parse(init.body) : {};
  const answer = (status, data) => Promise.resolve({ ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data) });
  const inWindow = (b) => hits.filter((h) => h.bucket === b.p_bucket && h.key === b.p_key && h.at > clock - b.p_window_seconds * 1000);
  if (url.endsWith('/rpc/rate_take')) {
    if (inWindow(body).length >= body.p_limit) return answer(200, false);
    hits.push({ bucket: body.p_bucket, key: body.p_key, at: clock });
    return answer(200, true);
  }
  if (url.endsWith('/rpc/rate_count')) return answer(200, inWindow(body).length);
  if (url.endsWith('/rest/v1/feedback_pins')) {
    pins.push(body);
    return answer(201, [{ id: `pin-${pins.length}` }]);
  }
  if (url.startsWith('https://api.telegram.org/')) {
    telegram.push(body);
    return answer(200, { ok: true });
  }
  if (url === 'https://api.resend.com/emails') {
    sent.push(body);
    return answer(200, { id: 'x' });
  }
  throw new Error(`unexpected fetch ${url}`);
}

beforeEach(() => {
  hits = []; pins = []; telegram = []; sent = []; clock = 1_800_000_000_000;
  globalThis.fetch = fakeFetch;
  Object.assign(process.env, {
    SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', RESEND_API_KEY: 'r',
    EMAIL_FROM: 'HAND Protocol <hand@handprotocol.org>', EMAIL_TO_OPS: 'hand@handprotocol.org',
    TELEGRAM_BOT_TOKEN: 't', FORUM_GROUP_ID: '-100', INSPECTOR_TOPIC_ID: '7',
  });
  delete process.env.EMAIL_DAILY_CAP; delete process.env.ASK_EMAIL_DAILY_CAP; delete process.env.FEEDBACK_EMAIL_DAILY_CAP;
});

let serial = 0;
const post = (payload) => require('../functions/feedback.js').handler({
  httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': `203.0.113.${++serial}` }, body: JSON.stringify({ path: '/', source: 'Foundation Campaign', ...payload }),
});

test('an ask needs an email to write back to', async () => {
  const res = await post({ kind: 'ask', text: 'How do I join?' });
  assert.equal(res.statusCode, 422);
  assert.equal(JSON.parse(res.body).field, 'email');
  assert.equal(pins.length + telegram.length + sent.length, 0);
});

test('an ask lands as a pin with the email, pages Telegram without it, and mails HAND with Reply-To set', async () => {
  const res = await post({ kind: 'ask', text: 'Can HAND help with my bakery website?', email: 'sam@example.org', name: 'Sam' });
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).status, 'synced');
  assert.equal(pins[0].author_email, 'sam@example.org');
  assert.equal(pins[0].element_context.kind, 'ask');
  assert.equal(pins[0].selector_primary, 'Foundation Campaign:ask');
  assert.match(telegram[0].text, /Ask HAND/);
  assert.equal(telegram[0].text.includes('sam@example.org'), false, 'the address never goes to Telegram');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].reply_to, 'sam@example.org');
  assert.match(sent[0].subject, /^💬 Ask HAND · Can HAND help/);
  assert.match(sent[0].text, /Reply to this email to answer them/);
});

test('feedback stays anonymous: no email kept, no Reply-To, even if one is sent', async () => {
  const res = await post({ kind: 'feedback', text: 'Love the new page', email: 'sam@example.org' });
  assert.equal(res.statusCode, 200);
  assert.equal(pins[0].author_email, null);
  assert.equal(pins[0].selector_primary, 'Foundation Campaign:page');
  assert.equal(sent[0].reply_to, undefined);
});

test('a page with the old widget (no kind) is still feedback', async () => {
  const res = await post({ text: 'Typo in the second section' });
  assert.equal(res.statusCode, 200);
  assert.equal(pins[0].author_email, null);
  assert.equal(pins[0].element_context.kind, 'feedback');
});

test('asks have their own email budget, apart from feedback', async () => {
  // FEEDBACK_EMAIL_DAILY_CAP is read when the module loads: the default, 10.
  for (let i = 0; i < 11; i += 1) await post({ text: `note number ${i}` });
  assert.equal(sent.length, 10, 'feedback mail stops at its cap');
  await post({ kind: 'ask', text: 'Still answered?', email: 'ana@example.org' });
  assert.equal(sent.length, 11, 'an ask still mails HAND');
  assert.equal(sent.at(-1).reply_to, 'ana@example.org');
});

test('an ask whose email was stopped by a cap tells Telegram to open the pin, not to answer from an email that never went', async () => {
  await post({ kind: 'ask', text: 'Mailed as usual?', email: 'sam@example.org' });
  const mailedLine = telegram.find((m) => /Ask HAND/.test(m.text)).text;
  assert.match(mailedLine, /answer from the ops email/);

  telegram = []; sent = [];
  process.env.EMAIL_DAILY_CAP = '0';
  const res = await post({ kind: 'ask', text: 'Anyone there on a full day?', email: 'ana@example.org' });
  assert.equal(res.statusCode, 200, 'the ask still lands');
  assert.equal(sent.length, 0, 'no email went');
  assert.equal(pins.at(-1).author_email, 'ana@example.org', 'the pin keeps the address');
  const line = telegram.find((m) => /Ask HAND/.test(m.text)).text;
  assert.match(line, /no email went for this one/);
  assert.equal(/answer from the ops email/.test(line), false);
  assert.equal(line.includes('ana@example.org'), false, 'the address still never goes to Telegram');
});
