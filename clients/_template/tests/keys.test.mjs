// /admin/ → Keys: owner-pasted Resend keys sealed in the secrets table (DB
// first, env second), and the database-key switch through Netlify's API with a
// token that is used once and never kept. Supabase, Resend and Netlify are all
// fetch, scripted here. The template ships with keys off (and no secrets table),
// so these tests turn both on for their duration.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { config, normalizeConfig } from '../netlify/functions/lib/config.mjs';
import { open, readSecret, seal } from '../netlify/functions/lib/secrets.mjs';
import { keyHint, loadSiteKeys, setStoredSiteKeys, siteKey, siteKeySource } from '../netlify/functions/lib/site-keys.mjs';
import { adminKeys, classifySiteKey } from '../netlify/functions/lib/keys-admin.mjs';
import { classifyDbKey, classifyToken, dbHint, fingerprint, supabaseKeysUrl } from '../netlify/functions/lib/db-key.mjs';
import { emailConfigured, sendEmail, sendEmailWithRetry, sendLoginEmail } from '../netlify/functions/lib/email.mjs';
import { destinations, renderAdminPage } from '../netlify/functions/lib/admin-page.mjs';
import { handleError } from '../netlify/functions/lib/http.mjs';

const PREFIX = config.envPrefix;
const was = { keys: config.keys, secrets: config.tables.secrets };
const turnOn = () => { config.keys = { database: true }; config.tables.secrets = `${config.dbPrefix}_secrets`; };
const asBefore = () => { config.keys = was.keys; if (was.secrets) config.tables.secrets = was.secrets; else delete config.tables.secrets; };
before(turnOn);
after(asBefore);

const OLD_DB = 'sb_secret_OLDK' + 'o'.repeat(30) + 'OLD1';
const NEW_DB = 'sb_secret_NEWK' + 'n'.repeat(30) + 'NEW1';
const TOKEN = 'nfp_' + 'T'.repeat(36) + 'tokn';
const SEND = 're_' + 'S'.repeat(30) + 'SEND';
const FULL = 're_' + 'F'.repeat(30) + 'FULL';
const OWNER = { id: 'ed-1', email: 'owner@example.com', role: 'owner' };
const EDITOR = { id: 'ed-2', email: 'helper@example.com', role: 'editor' };
const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SITE_ID', 'SITE_NAME', 'RESEND_API_KEY', 'EMAIL_FROM', `${PREFIX}_SESSION_SECRET`];

// One scripted world: a secrets table, Supabase REST, Resend, Netlify.
function world({ resend = () => null, netlify = () => null, supabase = () => null, sessionSecret = 'keys-test-secret' } = {}) {
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  const table = new Map();
  const calls = { resend: [], netlify: [], sb: [], warns: [] };
  const env = { variables: { SUPABASE_SERVICE_ROLE_KEY: { values: [{ context: 'production' }, { context: 'deploy-preview' }] } }, set: [], created: [], deleted: [], builds: 0 };
  console.warn = (...a) => calls.warns.push(a.join(' '));
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    const reply = (status, data) => ({ ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data) });
    if (u.startsWith('https://api.resend.com')) {
      const path = u.slice('https://api.resend.com'.length);
      calls.resend.push({ method, path, body, auth: init.headers.Authorization });
      const r = resend(path, method, body, init.headers.Authorization);
      if (r) return reply(r.status, r.body);
      return reply(200, path === '/domains' ? { data: [] } : { id: 'em_1' });
    }
    if (u.startsWith('https://api.netlify.com/api/v1')) {
      const path = u.slice('https://api.netlify.com/api/v1'.length);
      calls.netlify.push({ method, path, body, auth: init.headers.Authorization });
      const r = netlify(path, method, body);
      if (r) return reply(r.status, r.body);
      if (method === 'GET' && path.startsWith('/sites/')) return reply(200, { id: 'site-1', account_id: 'acct-1', name: 'shop' });
      const envm = /^\/accounts\/acct-1\/env\/([A-Z_]+)\?site_id=site-1$/.exec(path);
      if (envm && method === 'GET') return env.variables[envm[1]] ? reply(200, { key: envm[1], ...env.variables[envm[1]] }) : reply(404, { message: 'not found' });
      if (envm && method === 'PATCH') { env.set.push({ key: envm[1], ...body }); return reply(201, {}); }
      if (envm && method === 'DELETE') { env.deleted.push(envm[1]); return { ok: true, status: 204, json: async () => null }; }
      if (path === '/accounts/acct-1/env?site_id=site-1' && method === 'POST') { env.created.push(...body); return reply(201, body); }
      if (path === '/sites/site-1/builds' && method === 'POST') { env.builds += 1; return reply(200, { id: 'b1', deploy_id: 'd1' }); }
      return reply(404, { message: 'no route' });
    }
    const path = u.replace(/^https:\/\/db\.test\/rest\/v1/, '');
    calls.sb.push({ method, path, body, apikey: init.headers && init.headers.apikey });
    const s = supabase(path, method, init.headers || {});
    if (s) return reply(s.status, s.body);
    if (path === '/rpc/rate_take') return reply(200, true); // the daily cap has room
    if (path.startsWith(`/${config.tables.editors}`)) return reply(200, [{ id: 'ed-1' }]);
    if (path.startsWith(`/${config.tables.secrets}`)) {
      const name = (/name=eq\.([a-z_]+)/.exec(path) || [])[1];
      if (method === 'POST') { table.set(body.name, body); return { ok: true, status: 201, json: async () => null, text: async () => '' }; }
      if (method === 'DELETE') { table.delete(name); return { ok: true, status: 204, json: async () => null }; }
      if (name) return reply(200, table.has(name) ? [table.get(name)] : []);
      return reply(200, [...table.values()]);
    }
    throw new Error('unexpected fetch ' + method + ' ' + u);
  };
  process.env.SUPABASE_URL = 'https://db.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = OLD_DB;
  process.env.SITE_ID = 'site-1';
  process.env.SITE_NAME = 'shop';
  process.env.EMAIL_FROM = 'Shop <hello@shop.example.com>';
  process.env.RESEND_API_KEY = 're_' + 'E'.repeat(30) + 'ENVK';
  if (sessionSecret) process.env[`${PREFIX}_SESSION_SECRET`] = sessionSecret; else delete process.env[`${PREFIX}_SESSION_SECRET`];
  setStoredSiteKeys(null);
  return {
    calls, table, env,
    restore() {
      globalThis.fetch = realFetch;
      console.warn = realWarn;
      ENV_KEYS.forEach((k) => delete process.env[k]);
      setStoredSiteKeys(null);
    },
  };
}

const call = async (editor, method, sub, body) => {
  let res;
  try { res = await adminKeys(new Request(`https://shop.example.com/api/admin/keys${sub ? '/' + sub : ''}`, { method, headers: { origin: 'https://shop.example.com', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), editor, sub ? [sub] : []); }
  catch (err) { res = handleError(err); }
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text), text };
};

test('pasted text: Resend keys, webhook secrets, Supabase keys and Netlify tokens get plain-words reasons', () => {
  assert.deepEqual(classifySiteKey('resend-send', ` ${SEND}\n`), { ok: true, key: SEND });
  assert.match(classifySiteKey('resend-send', '').error, /Paste/);
  assert.match(classifySiteKey('resend-send', 'whsec_abc').error, /signing secret/);
  assert.match(classifySiteKey('resend-send', 'sk_live_abc').error, /does not look like a Resend key/);
  assert.equal(classifySiteKey('webhook-secret', 'whsec_' + Buffer.alloc(24, 7).toString('base64')).ok, true);
  assert.match(classifySiteKey('webhook-secret', 'whsec_abc').error, /does not look like a signing secret/);
  assert.match(classifySiteKey('webhook-secret', SEND).error, /API key/);
  assert.equal(classifyDbKey(NEW_DB).kind, 'secret');
  assert.match(classifyDbKey('sb_publishable_abc').error, /publishable/);
  const jwt = (role) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'sig'].join('.');
  assert.equal(classifyDbKey(jwt('service_role')).kind, 'legacy');
  assert.match(classifyDbKey(jwt('anon')).error, /anon key/);
  assert.match(classifyDbKey('hello').error, /does not look like/);
  assert.equal(classifyToken(TOKEN).ok, true);
  assert.match(classifyToken('').error, /Netlify token/);
  assert.match(classifyToken('short').error, /does not look like/);
  assert.equal(keyHint(SEND), 're_…SEND');
  assert.equal(dbHint(NEW_DB), 'sb_secret_NEWK…NEW1');
  assert.equal(fingerprint(NEW_DB).length, 16);
  assert.notEqual(fingerprint(NEW_DB), fingerprint(OLD_DB));
});

test('reading order: the sealed key first, the env var second; the mail goes out with the one in use', async () => {
  const w = world();
  try {
    await loadSiteKeys({ force: true });
    assert.equal(siteKey('resend_send'), process.env.RESEND_API_KEY);
    assert.equal(siteKeySource('resend_send'), 'server');
    w.table.set('sitekeys', { name: 'sitekeys', value: seal({ resend_send: SEND }), meta: { resend_send: { hint: keyHint(SEND) } } });
    await loadSiteKeys({ force: true });
    assert.equal(siteKey('resend_send'), SEND);
    assert.equal(siteKeySource('resend_send'), 'site');
    assert.equal(emailConfigured(), true);
    const r = await sendEmail({ to: ['a@b.co'], subject: 's', html: 'h', text: 't' });
    assert.equal(r.ok, true);
    assert.equal(w.calls.resend.at(-1).auth, `Bearer ${SEND}`);
    // nothing stored, no env: email is off
    setStoredSiteKeys(null);
    w.table.clear();
    delete process.env.RESEND_API_KEY;
    await loadSiteKeys({ force: true });
    assert.equal(emailConfigured(), false);
  } finally { w.restore(); }
});

test('replace the sending key: a test email WITH the new key to the owner, sealed, never echoed, marked replaced', async () => {
  const w = world();
  try {
    const r = await call(OWNER, 'POST', 'resend_send', { key: SEND });
    assert.equal(r.status, 200, r.text);
    assert.match(r.body.message, /test email to owner@example\.com/);
    assert.equal(r.text.includes(SEND), false);
    const sent = w.calls.resend.find((c) => c.path === '/emails');
    assert.equal(sent.auth, `Bearer ${SEND}`);
    assert.deepEqual(sent.body.to, ['owner@example.com']);
    const row = w.table.get('sitekeys');
    assert.equal(JSON.stringify(row).includes(SEND), false);
    assert.deepEqual(open(row.value), { resend_send: SEND });
    assert.equal(row.meta.resend_send.hint, 're_…SEND');
    assert.equal(row.meta.resend_send.replaced_by, 'owner@example.com');
    assert.ok(Date.parse(row.meta.resend_send.replaced_at));
    const k = r.body.keys.find((x) => x.id === 'resend_send');
    assert.equal(k.source, 'site');
    assert.equal(k.hint, 're_…SEND');
    assert.equal(k.deleteOld, 'https://resend.com/api-keys');
    assert.equal(siteKey('resend_send'), SEND); // this instance switches at once
    // the same key again is refused before Resend is asked
    const n = w.calls.resend.length;
    assert.match((await call(OWNER, 'POST', 'resend_send', { key: SEND })).body.error, /already uses/);
    assert.equal(w.calls.resend.length, n);
  } finally { w.restore(); }
});

test('replace refuses: a key Resend rejects, a key for another domain, the wrong format, an editor; nothing is stored', async () => {
  let w = world({ resend: () => ({ status: 401, body: { name: 'validation_error', message: 'API key is invalid' } }) });
  try {
    const r = await call(OWNER, 'POST', 'resend_send', { key: SEND });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /does not accept/);
    assert.equal(w.table.size, 0);
  } finally { w.restore(); }
  w = world({ resend: () => ({ status: 403, body: { name: 'validation_error', message: 'The shop.example.com domain is not verified.' } }) });
  try {
    const r = await call(OWNER, 'POST', 'resend_send', { key: SEND });
    assert.match(r.body.error, /cannot send from shop\.example\.com/);
    assert.equal(w.table.size, 0);
    assert.match((await call(OWNER, 'POST', 'resend_send', { key: 'pk_nope' })).body.error, /does not look like/);
    assert.equal((await call(EDITOR, 'POST', 'resend_send', { key: SEND })).status, 403);
    assert.equal((await call(EDITOR, 'GET', '')).status, 403);
    assert.equal((await call(OWNER, 'POST', 'nope', { key: SEND })).status, 404);
    assert.equal(w.table.size, 0);
  } finally { w.restore(); }
});

test('status lists only the keys this site uses, with hints and never a value', async () => {
  const w = world();
  try {
    const r = await call(OWNER, 'GET', '');
    assert.equal(r.status, 200);
    const ids = r.body.keys.map((k) => k.id);
    assert.ok(ids.includes('resend_send'));
    assert.equal(ids.includes('resend_inbound'), Boolean(config.questions && config.questions.inboundDomain));
    assert.equal(r.text.includes(process.env.RESEND_API_KEY), false);
    assert.equal(r.text.includes(OLD_DB), false);
    assert.equal(r.body.database.hint, 'sb_secret_OLDK…OLD1');
    assert.equal(r.body.database.canReplace, true);
    assert.equal(r.body.database.keysUrl, supabaseKeysUrl());
    assert.match(r.body.database.tokenUrl, /^https:\/\/app\.netlify\.com\//);
    assert.equal(r.body.database.deploysUrl, 'https://app.netlify.com/sites/shop/deploys');
  } finally { w.restore(); }
});

test('database key: checked against the project, PATCHed for every context, a build started, the token never kept or logged', async () => {
  const w = world();
  try {
    const r = await call(OWNER, 'POST', 'database', { key: NEW_DB, token: TOKEN });
    assert.equal(r.status, 200, r.text);
    assert.match(r.body.message, /restarts in about a minute/);
    assert.equal(r.body.database.pending, true);
    // the new key was tried on this project before anything changed
    const probe = w.calls.sb.find((c) => c.apikey === NEW_DB);
    assert.match(probe.path, new RegExp(`^/${config.tables.editors}\\?select=id&limit=1`));
    // every Netlify call carried the token; the env got the new key for both contexts; one build
    assert.ok(w.calls.netlify.every((c) => c.auth === `Bearer ${TOKEN}`));
    assert.deepEqual(w.env.set.map((s) => [s.context, s.value]), [['production', NEW_DB], ['deploy-preview', NEW_DB]]);
    assert.equal(w.env.builds, 1);
    assert.deepEqual(w.env.created, []); // the site has a session secret: nothing else to change
    // never stored, logged or echoed
    const everything = JSON.stringify([...w.table.values()]) + w.calls.warns.join('\n') + r.text;
    assert.equal(everything.includes(TOKEN), false);
    assert.equal(everything.includes(NEW_DB), false);
    const meta = w.table.get('dbkey').meta;
    assert.equal(meta.pending.fingerprint, fingerprint(NEW_DB));
    assert.equal(meta.old_hint, 'sb_secret_OLDK…OLD1');
    assert.equal(meta.replaced_by, 'owner@example.com');
    // a second switch while the first is restarting is refused
    assert.equal((await call(OWNER, 'POST', 'database', { key: 'sb_secret_' + 'x'.repeat(30), token: TOKEN })).status, 409);
    // still the old deploy: pending
    assert.equal((await call(OWNER, 'GET', 'database')).body.database.pending, true);
    // the new deploy runs with the new key: live, pending cleared, the old key may go
    process.env.SUPABASE_SERVICE_ROLE_KEY = NEW_DB;
    const live = await call(OWNER, 'GET', 'database');
    assert.equal(live.body.database.pending, false);
    assert.equal(live.body.database.live, true);
    assert.equal(live.body.database.old_hint, 'sb_secret_OLDK…OLD1');
    assert.equal(w.table.get('dbkey').meta.pending, undefined);
    assert.ok(w.table.get('dbkey').meta.live_at);
  } finally { w.restore(); }
});

test('database key: a key the project refuses or a bad token changes nothing; a failed step undoes the ones before it', async () => {
  let w = world({ supabase: (path, method, headers) => (headers.apikey === NEW_DB ? { status: 401, body: { message: 'Invalid API key' } } : null) });
  try {
    const r = await call(OWNER, 'POST', 'database', { key: NEW_DB, token: TOKEN });
    assert.match(r.body.error, /does not accept that key/);
    assert.equal(w.calls.netlify.length, 0);
  } finally { w.restore(); }
  w = world({ netlify: (path) => (path.startsWith('/sites/') ? { status: 401, body: {} } : null) });
  try {
    assert.match((await call(OWNER, 'POST', 'database', { key: NEW_DB, token: TOKEN })).body.error, /does not accept that token/);
    assert.equal(w.env.set.length, 0);
    assert.equal(w.table.has('dbkey'), false);
  } finally { w.restore(); }
  w = world({ netlify: (path, method) => (method === 'GET' && path.includes('/env/') ? { status: 404, body: {} } : null) });
  try {
    assert.match((await call(OWNER, 'POST', 'database', { key: NEW_DB, token: TOKEN })).body.error, /not set on this website/);
    assert.equal(w.env.set.length, 0);
  } finally { w.restore(); }
  // the second context fails: the first goes back to the old key
  let patches = 0;
  w = world({ netlify: (path, method) => (method === 'PATCH' && ++patches === 2 ? { status: 500, body: {} } : null) });
  try {
    const r = await call(OWNER, 'POST', 'database', { key: NEW_DB, token: TOKEN });
    assert.match(r.body.error, /Nothing was changed/);
    assert.deepEqual(w.env.set.map((s) => [s.context, s.value]), [['production', NEW_DB], ['production', OLD_DB]]);
    assert.equal(w.env.builds, 0);
    assert.equal(w.table.has('dbkey'), false);
  } finally { w.restore(); }
  // the build does not start: both contexts go back
  w = world({ netlify: (path, method) => (path.endsWith('/builds') && method === 'POST' ? { status: 422, body: {} } : null) });
  try {
    const r = await call(OWNER, 'POST', 'database', { key: NEW_DB, token: TOKEN });
    assert.match(r.body.error, /could not start the restart\. Nothing was changed/);
    assert.deepEqual(w.env.set.slice(2).map((s) => s.value), [OLD_DB, OLD_DB]);
    assert.equal(w.table.has('dbkey'), false);
    assert.equal(r.text.includes(TOKEN), false);
    assert.equal(w.calls.warns.join('\n').includes(TOKEN), false);
  } finally { w.restore(); }
  // an editor never gets this far
  w = world();
  try {
    assert.equal((await call(EDITOR, 'POST', 'database', { key: NEW_DB, token: TOKEN })).status, 403);
    assert.equal(w.calls.netlify.length, 0);
  } finally { w.restore(); }
});

test('database key on a site whose sealing root IS the database key: a new session secret, and the stored keys carried across', async () => {
  const w = world({ sessionSecret: '' });
  try {
    // a stored key, sealed under the old root (the old database key)
    w.table.set('sitekeys', { name: 'sitekeys', value: seal({ resend_send: SEND }, OLD_DB), meta: {} });
    const r = await call(OWNER, 'POST', 'database', { key: NEW_DB, token: TOKEN });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.database.signs_out, true);
    assert.equal(w.env.created.length, 1);
    const made = w.env.created[0];
    assert.equal('scopes' in made, false); // refused below Netlify's Pro plan
    assert.equal(made.key, `${PREFIX}_SESSION_SECRET`);
    const newRoot = made.values[0].value;
    assert.ok(newRoot.length >= 40);
    assert.equal(w.table.has('rekey'), true);
    assert.equal(JSON.stringify([...w.table.values()]).includes(newRoot), false); // the root itself is never stored
    // the new deploy: new key, new root. The old row does not open under it, the bundle carries it.
    process.env.SUPABASE_SERVICE_ROLE_KEY = NEW_DB;
    process.env[`${PREFIX}_SESSION_SECRET`] = newRoot;
    const s = await readSecret('sitekeys');
    assert.deepEqual(s.value, { resend_send: SEND });
    assert.deepEqual(open(w.table.get('sitekeys').value, newRoot), { resend_send: SEND }); // re-sealed
    const live = await call(OWNER, 'GET', 'database');
    assert.equal(live.body.database.live, true);
    assert.equal(w.table.has('rekey'), false); // finished and removed
  } finally { w.restore(); }
  // and if the build fails there, the new session secret and the bundle go too
  const w2 = world({ sessionSecret: '', netlify: (path, method) => (path.endsWith('/builds') && method === 'POST' ? { status: 500, body: {} } : null) });
  try {
    const r = await call(OWNER, 'POST', 'database', { key: NEW_DB, token: TOKEN });
    assert.match(r.body.error, /Nothing was changed/);
    assert.deepEqual(w2.env.deleted, [`${PREFIX}_SESSION_SECRET`]);
    assert.equal(w2.table.has('rekey'), false);
  } finally { w2.restore(); }
});

test('the Keys place: owner only, its script before admin.js, the box on the page', () => {
  const html = renderAdminPage();
  assert.match(html, /<link rel="stylesheet" href="\/admin\/keys\.css\?v=/);
  assert.match(html, /<script src="\/admin\/keys\.js\?v=[^"]+" defer><\/script>\s*<script src="\/admin\/admin\.js/);
  assert.match(html, /id="panel-keys" hidden[\s\S]*<div class="keys" id="keysbox"><\/div>/);
  assert.match(html, /data-go="keys" data-owner-only hidden/);
  assert.equal(destinations({ booking: null, payments: null, themes: null, tasks: [], keys: { database: false } }).find((d) => d.go === 'keys').owner, true);
});

test('keys: off unless the site asks, and the database key asks by itself', () => {
  const base = { slug: 'x-y', name: 'X', theme: { bg: '#000', ink: '#fff', accent: '#f00' } };
  assert.equal(normalizeConfig(base).keys, null);
  assert.equal('secrets' in normalizeConfig(base).tables, false);
  assert.deepEqual(normalizeConfig({ ...base, keys: true }).keys, { database: false });
  assert.equal(normalizeConfig({ ...base, keys: true }).tables.secrets, 'x_y_secrets');
  assert.deepEqual(normalizeConfig({ ...base, keys: { database: true } }).keys, { database: true });
  assert.throws(() => normalizeConfig({ ...base, keys: 'yes' }), /keys must be/);
  assert.throws(() => normalizeConfig({ ...base, keys: [] }), /keys must be/);
});

test('keys off: no place, no files, 404, and a mail goes out on the env key without reading the secrets table', async () => {
  const w = world();
  try {
    config.keys = null; // the table may still be there: a site with Payments and no Keys
    w.table.set('sitekeys', { name: 'sitekeys', value: seal({ resend_send: SEND }), meta: {} });
    const html = renderAdminPage();
    assert.doesNotMatch(html, /keys\.js|keys\.css|keysbox|data-go="keys"/);
    assert.equal((await call(OWNER, 'GET', '')).status, 404);
    assert.equal((await call(OWNER, 'POST', 'resend_send', { key: FULL })).status, 404);
    assert.equal((await sendEmail({ to: ['a@example.com'], subject: 'Hi', text: 'Hi' }, { kind: 'signin' })).ok, true);
    assert.equal(w.calls.resend[0].auth, `Bearer ${process.env.RESEND_API_KEY}`);
    assert.deepEqual(w.calls.sb, []);
  } finally { turnOn(); w.restore(); }
});

test('keys without the database part: the owner sees no database key and cannot replace it', async () => {
  const w = world();
  try {
    config.keys = { database: false };
    const all = await call(OWNER, 'GET', '');
    assert.equal(all.body.database, null);
    assert.equal(all.text.includes('OLD1'), false);
    assert.equal((await call(OWNER, 'GET', 'database')).status, 404);
    assert.equal((await call(OWNER, 'POST', 'database', { key: NEW_DB, token: TOKEN })).status, 404);
    assert.equal(w.calls.netlify.length, 0);
  } finally { turnOn(); w.restore(); }
});

test('a site with only the owner\'s pasted key sends, retries and signs in; the daily cap still counts', async () => {
  const w = world({ supabase: (path) => (path === '/rpc/rate_take' ? { status: 200, body: false } : null) });
  try {
    delete process.env.RESEND_API_KEY;
    w.table.set('sitekeys', { name: 'sitekeys', value: seal({ resend_send: SEND }), meta: {} });
    const m = { to: ['a@example.com'], subject: 'Hi', text: 'Hi' };
    assert.equal((await sendEmail(m, { kind: 'customer' })).reason, 'email-daily-cap');
    assert.equal(w.calls.resend.length, 0);
    setStoredSiteKeys(null);
    assert.equal((await sendEmailWithRetry(m, { kind: 'booking' })).ok, true);
    setStoredSiteKeys(null);
    assert.equal((await sendLoginEmail({ to: 'a@example.com', link: 'https://shop.example.com/admin/?t=x' })).ok, true);
    assert.deepEqual(w.calls.resend.map((c) => c.auth), [`Bearer ${SEND}`, `Bearer ${SEND}`]);
  } finally { w.restore(); }
});

test('adminLinks: extra buttons in the top bar, https only', () => {
  const links = normalizeConfig({ slug: 'x-y', name: 'X', theme: { bg: '#000', ink: '#fff', accent: '#f00' }, adminLinks: [{ label: 'Bad', href: 'javascript:alert(1)' }, { label: 'Book <1>', href: 'https://a.example/c' }] }).adminLinks;
  assert.deepEqual(links, [{ label: 'Book <1>', href: 'https://a.example/c' }]);
  const before = config.adminLinks;
  try {
    config.adminLinks = links;
    assert.match(renderAdminPage(), /href="https:\/\/a\.example\/c" target="_blank" rel="noopener">Book &lt;1&gt; ↗<\/a>/);
  } finally { config.adminLinks = before; }
});
