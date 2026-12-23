// Offline tests for the visitor notices of the sites HAND looks after (netlify/functions/visit.js,
// SITES): a ping counts only from the site's own address, never for a team page, and nothing
// about the visitor's device reaches Telegram or the visit list. Fake fetch only.
// Run: node --test netlify/tests/visit-sites.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/fake-net.mjs';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0';
let real, env, calls;
beforeEach(() => {
  real = globalThis.fetch; env = { ...process.env }; calls = [];
  Object.assign(process.env, {
    SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', TELEGRAM_BOT_TOKEN: 't', FORUM_GROUP_ID: '-100', ACTIVITY_TOPIC_ID: '5',
  });
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return new Response('{"ok":true}', { status: 200 }); };
});
afterEach(() => { globalThis.fetch = real; process.env = env; });

const ping = (body, headers = {}) => load('visit').handler({
  httpMethod: 'POST',
  headers: { 'user-agent': UA, 'x-nf-client-connection-ip': '203.0.113.9', ...headers },
  body: JSON.stringify(body),
});
const rows = () => calls.filter((c) => c.url.startsWith('https://db.test/')).map((c) => c.body);
const alerts = () => calls.filter((c) => c.url.includes('api.telegram.org')).map((c) => c.body.text);

test('a Mystic Hearts page pings once, named, with no IP or browser line', async () => {
  const res = await ping({ site: 'mystichearts', path: '/the-land', title: 'The land', ref: 'https://www.google.com/' }, { origin: 'https://mysticheartshealing.com' });
  assert.equal(res.statusCode, 204);
  assert.deepEqual(rows().map((r) => [r.page_path, r.page_label, r.referrer, r.ua]), [
    ['mysticheartshealing.com/the-land/', 'Mystic Hearts · the-land', 'https://www.google.com/', null],
  ]);
  assert.equal(alerts().length, 1);
  assert.match(alerts()[0], /Visit · Mystic Hearts · the-land/);
  assert.doesNotMatch(alerts()[0], /203\.0\.113\.9|Firefox/);
});

test('Three Hands Healing home counts, from www too, and its own pages are not a referrer', async () => {
  await ping({ site: '3handshealing', path: '/', ref: 'https://3handshealing.com/services/' }, { origin: 'https://www.3handshealing.com' });
  assert.deepEqual(rows().map((r) => [r.page_path, r.page_label, r.referrer]), [['3handshealing.com/', 'Three Hands Healing · home', null]]);
});

test('a ping from another address, an unknown site, or a team page is dropped', async () => {
  await ping({ site: 'mystichearts', path: '/' }, { origin: 'https://example.com' });
  await ping({ site: 'mystichearts', path: '/' });
  await ping({ site: 'nobody', path: '/' }, { origin: 'https://mysticheartshealing.com' });
  await ping({ site: 'constructor', path: '/' }, { origin: 'https://mysticheartshealing.com' });
  await ping({ site: 'mystichearts', path: '/todo/' }, { origin: 'https://mysticheartshealing.com' });
  await ping({ site: '3handshealing', path: '/admin/' }, { origin: 'https://3handshealing.com' });
  await ping({ site: 'mystichearts', path: '/A/<b>/' }, { origin: 'https://mysticheartshealing.com' });
  assert.deepEqual(calls, []);
});

test('a plain-text body sent base64 still counts, and a crawler does not', async () => {
  const body = Buffer.from(JSON.stringify({ site: 'mystichearts', path: '/' })).toString('base64');
  await load('visit').handler({ httpMethod: 'POST', isBase64Encoded: true, headers: { 'user-agent': UA, origin: 'https://mysticheartshealing.com' }, body });
  await ping({ site: 'mystichearts', path: '/' }, { origin: 'https://mysticheartshealing.com', 'user-agent': 'Googlebot/2.1' });
  assert.equal(rows().length, 1);
});

test("HAND's own pages are unchanged", async () => {
  await ping({ path: '/governance/' });
  assert.deepEqual(rows().map((r) => [r.page_path, r.page_label]), [['/governance/', 'Governance']]);
  assert.match(alerts()[0], /203\.0\.113\.9/);
});

test('the projects page counts, under either way of writing its path', async () => {
  await ping({ path: '/p' });
  await ping({ path: '/p/' });
  assert.deepEqual(rows().map((r) => [r.page_path, r.page_label]), [['/p/', 'Projects (proposal)'], ['/p/', 'Projects (proposal)']]);
});

test('the second projects proposal counts under its own label', async () => {
  await ping({ path: '/p/2' });
  await ping({ path: '/p/2/' });
  assert.deepEqual(rows().map((r) => [r.page_path, r.page_label]), [['/p/2/', 'Projects (proposal 2)'], ['/p/2/', 'Projects (proposal 2)']]);
});
