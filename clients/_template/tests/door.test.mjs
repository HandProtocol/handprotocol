// The door (/api/kohsi/*): shut without a strong token, never opens anything
// but words, photos and their history, previews privately, publishes once.
// Whole requests against an in-memory database. Works on any pack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import door, { config as route, resetLimits } from '../netlify/functions/kohsi.mjs';
import admin from '../netlify/functions/admin.mjs';
import auth from '../netlify/functions/auth.mjs';
import { config } from '../netlify/functions/lib/config.mjs';
import { ROUTES, SECTIONS, sanitize } from '../netlify/functions/lib/site.mjs';
import { COOKIE } from '../netlify/functions/lib/session.mjs';
import { renderRoute } from '../netlify/functions/lib/render.mjs';
import { runSweep } from '../netlify/functions/site-sweep.mjs';
import { canonicalJson, contentVersion, sha256Hex } from '../netlify/functions/lib/version.mjs';
import { editorFor, fakeDb, textFields } from './lib/fake-db.mjs';

const TOKEN = crypto.randomBytes(32).toString('base64url');
const ENV = `${config.envPrefix}_KOHSI_TOKEN`;
const [A, B] = textFields(SECTIONS);
const ORIGIN = 'https://site.test';
const chunk = (type, body) => { const l = Buffer.alloc(4); l.writeUInt32BE(body.length); return Buffer.concat([l, Buffer.from(type), body, Buffer.alloc(4)]); };
const PNG = (note = 'a') => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', Buffer.from([0, 0, 0, 8, 0, 0, 0, 4, 8, 2, 0, 0, 0])), chunk('tEXt', Buffer.from('GPS 30.26')), chunk('IDAT', Buffer.from(note)), chunk('IEND', Buffer.alloc(0))]);

const raw = (method, path, { token = TOKEN, body, headers = {} } = {}) =>
  door(new Request(`${ORIGIN}/api/kohsi/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }));
const call = async (method, path, body, o = {}) => { const r = await raw(method, path, { body, ...o }); return { status: r.status, ...(await r.json()) }; };
let n = 0;
const key = () => `test-key-${++n}`;
const run = (name, fn, env = {}) => test(name, async () => {
  const db = fakeDb({ env: { [ENV]: TOKEN, [`${config.envPrefix}_PUBLISH_LOCK`]: undefined, [`${config.envPrefix}_PUBLISH_KEYS`]: undefined, ...env } });
  resetLimits();
  try { await fn(db); } finally { db.restore(); }
});
const stored = (db) => db.tables.content[0] && db.tables.content[0].value;
const draftOf = async (text, more = {}) => call('POST', 'draft', { set: { [A.path]: text }, asked_by: 'the owner', ...more });
const go = async (text) => { const d = await draftOf(text); return call('POST', 'publish', { draft: d.draft.id, base: d.draft.base, idempotency_key: key() }); };

for (const [name, value] of [['no token', undefined], ['a short token', 'hunter2hunter2'], ['32 hex characters', 'a1b2c3d4e5f60718293a4b5c6d7e8f90'], ['one letter repeated', 'a'.repeat(60)]]) {
  run(`the door does not exist with ${name}`, async (db) => {
    const r = await raw('GET', 'manifest', { token: value || 'x' });
    assert.equal(r.status, 404);
    assert.deepEqual(await r.json(), { ok: false, error: 'Unknown endpoint' });
    assert.equal((await raw('GET', 'preview?draft=x&exp=1&sig=y', { token: '' })).status, 404);
    assert.equal(db.calls.length, 0);
  }, { [ENV]: value });
}

run('only the exact bearer token opens it: no cookie, no query, no CORS; guessing is slowed', async (db) => {
  for (const o of [{ token: '' }, { token: `${TOKEN}x` }, { token: TOKEN.slice(1) }, { token: '', headers: { authorization: TOKEN } }, { token: '', headers: { cookie: `${COOKIE}=${TOKEN}` } }]) assert.equal((await raw('GET', 'manifest', o)).status, 401);
  assert.equal((await raw('GET', `manifest?token=${TOKEN}`, { token: '' })).status, 401);
  assert.equal(db.calls.length, 0, 'a wrong token never reaches the database');
  const ok = await raw('GET', 'manifest', { headers: { origin: 'https://evil.test' } });
  assert.equal(ok.status, 200);
  assert.equal([...ok.headers.keys()].some((h) => h.startsWith('access-control')), false);
  assert.equal((await raw('OPTIONS', 'manifest')).status, 404);
  for (let i = 0; i < 10; i++) await raw('GET', 'manifest', { token: 'wrong' });
  assert.equal((await raw('GET', 'manifest', { token: 'wrong' })).status, 429);
  assert.equal(route.path, '/api/kohsi/*');
  assert.ok(route.rateLimit.windowLimit > 0);
});

run('the token opens no admin or sign-in route, and the door has none of them', async (db) => {
  const src = fs.readFileSync(new URL('../netlify/functions/admin.mjs', import.meta.url), 'utf8');
  const heads = [...new Set([...src.matchAll(/head === '([\w-]+)'/g)].map((m) => m[1]))];
  for (const h of ['content', 'revisions', 'media', 'editors', 'bookings', 'payments', 'keys', 'site']) assert.ok(heads.includes(h), h);
  const id = crypto.randomUUID();
  const paths = heads.flatMap((h) => ['', `/${id}`, `/${id}/restore`, `/${id}/replace`, '/upload-url', '/connect', '/summary', '/feed'].map((t) => h + t));
  for (const path of paths) {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const body = method === 'GET' ? undefined : '{}';
      for (const headers of [{ authorization: `Bearer ${TOKEN}` }, { cookie: `${COOKIE}=${TOKEN}` }]) {
        const r = await admin(new Request(`${ORIGIN}/api/admin/${path}`, { method, headers, body }));
        assert.equal(r.status, 401, `${method} /api/admin/${path}`);
      }
    }
  }
  for (const path of ['me', 'set-password']) {
    const r = await auth(new Request(`${ORIGIN}/api/auth/${path}`, { method: path === 'me' ? 'GET' : 'POST', headers: { authorization: `Bearer ${TOKEN}`, cookie: `${COOKIE}=${TOKEN}` }, body: path === 'me' ? undefined : '{"password":"long enough password"}' }), { params: { action: path } });
    assert.equal(r.status, 401, `/api/auth/${path}`);
  }
  assert.equal(db.calls.length, 0, 'none of it reached the database');
  for (const path of [...heads.filter((h) => !['content', 'revisions', 'media'].includes(h)), 'auth/me', 'login', 'sessions', 'secrets', 'booking']) {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      resetLimits();
      assert.equal((await raw(method, path, { body: method === 'GET' ? undefined : {} })).status, 404, `${method} /api/kohsi/${path}`);
    }
  }
});

run('the door’s own code imports none of it and touches only its tables', async (db) => {
  const seen = new Set();
  const walk = (file) => { if (seen.has(file.href)) return; seen.add(file.href); for (const m of fs.readFileSync(file, 'utf8').matchAll(/from '(\.[^']+)'/g)) walk(new URL(m[1], file)); };
  const base = new URL('../netlify/functions/', import.meta.url);
  walk(new URL('kohsi.mjs', base));
  for (const f of ['admin.mjs', 'auth.mjs', 'lib/keys-admin.mjs', 'lib/site-keys.mjs', 'lib/db-key.mjs', 'lib/netlify-api.mjs', 'lib/payments.mjs', 'lib/password.mjs', 'lib/booking-admin.mjs', 'lib/booking-db.mjs', 'lib/booking-act.mjs']) assert.equal(seen.has(new URL(f, base).href), false, f);
  db.photo();
  await go('one'); await call('GET', 'manifest'); await call('GET', 'content'); await call('GET', 'revisions');
  const tables = new Set(db.calls.map((c) => c.table));
  for (const t of ['editors', 'login_tokens', 'secrets', 'bookings']) assert.equal(tables.has(t), false, t);
});

run('manifest and content: the schema, versions, photos and abilities; nothing private, hidden or about bookings', async (db) => {
  const photo = db.photo();
  const doc = sanitize(undefined);
  const secret = 'ZZSECRET';
  for (const s of SECTIONS) for (const f of s.fields) { if (f.private && f.type === 'text') doc[s.key][f.key] = secret; }
  db.tables.content.push({ key: 'site', value: doc, updated_at: new Date().toISOString() });
  const m = await call('GET', 'manifest'), c = await call('GET', 'content');
  assert.equal(m.version, contentVersion(doc));
  assert.equal(m.version, c.version);
  assert.equal(m.media_version, c.media_version);
  assert.deepEqual(m.pages.map((p) => p.path), ROUTES);
  assert.equal(m.media.slots[0].id, photo.id);
  assert.equal(m.theme.tokens.accent, config.theme.accent);
  assert.deepEqual([m.capabilities.door, m.capabilities.ready, m.capabilities.signing.required], [1, true, false]);
  const text = JSON.stringify([m, c]);
  assert.equal(text.includes(secret), false);
  for (const s of SECTIONS.filter((x) => x.hidden || x.key === 'calendar')) { assert.equal(s.key in c.content, false); assert.equal(m.schema.some((x) => x.key === s.key), false); }
  assert.equal(text.includes('service-key') || text.includes(TOKEN), false);
});

run('draft: shows before and after, changes nothing live, and refuses what it must', async (db) => {
  const d = await draftOf(`  ${'x'.repeat(A.max + 5)}`);
  assert.equal(d.status, 201);
  const [change] = d.draft.changes;
  assert.equal(change.after, 'x'.repeat(A.max));
  assert.deepEqual([change.path, change.changed, change.adjusted], [A.path, true, true]);
  assert.equal(d.draft.hash, sha256Hex(canonicalJson(d.draft.set)));
  assert.equal(stored(db), undefined);
  assert.equal((await call('GET', `draft/${d.draft.id}`)).draft.hash, d.draft.hash);
  const refuse = async (body, status, code) => { const r = await call('POST', 'draft', body); assert.deepEqual([r.status, r.code], [status, code], JSON.stringify(body)); };
  await refuse({ set: { 'no.such': 'x' } }, 400, 'unknown_field');
  await refuse({ set: { __proto__: 1, 'constructor.name': 'x' } }, 400, 'unknown_field');
  await refuse({ set: [] }, 400, 'bad_set');
  await refuse({ set: { [A.path]: sanitize(undefined)[A.s][A.f] } }, 400, 'nothing_to_change');
  await refuse({ set: { [A.path]: 'x' }, base: 'old' }, 409, 'changed');
  await refuse({ set: { [A.path]: 'a\u0000b' } }, 400, 'bad_text');
  for (const s of SECTIONS.filter((x) => x.hidden || x.key === 'calendar')) await refuse({ set: { [`${s.key}.${s.fields[0].key}`]: true } }, 400, 'unknown_field');
  assert.equal((await raw('POST', 'draft', { body: { set: { [A.path]: 'y'.repeat(300 * 1024) } } })).status, 413);
});

run('preview: the real page with the draft in it, for whoever has the link, for an hour, never stored or indexed', async () => {
  const d = await draftOf('Only in the preview <b>');
  const url = new URL(d.preview.url);
  const open = (u) => door(new Request(u));
  const r = await open(url);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('netlify-cdn-cache-control'), 'no-store');
  assert.equal(r.headers.get('netlify-cache-tag'), null);
  assert.match(r.headers.get('x-robots-tag'), /noindex/);
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  const want = sanitize(undefined); want[A.s][A.f] = 'Only in the preview <b>';
  const real = await (await renderRoute(new Request(`${ORIGIN}/`), { load: async () => ({ content: want, media: (await import('../netlify/functions/lib/config.mjs')).seedMedia() }) })).text();
  const strip = (h) => h.replace(/href="[^"]*"/g, '');
  assert.equal(strip(await r.text()), strip(real));
  for (const [k, v] of [['sig', 'x'.repeat(43)], ['exp', String(Number(url.searchParams.get('exp')) + 60)], ['draft', crypto.randomUUID()]]) {
    const u = new URL(url); u.searchParams.set(k, v);
    assert.equal((await open(u)).status, 404, k);
  }
  const { previewLink, previewResponse } = await import('../netlify/functions/lib/door.mjs');
  assert.equal((await previewResponse(new URL(previewLink(d.draft.id, ORIGIN, Date.now() - 2 * 3600e3).url))).status, 410);
  const bad = new URL(url); bad.searchParams.set('path', '/admin/');
  assert.equal((await open(bad)).status, 404);
  await go('Someone else');
  assert.equal((await open(url)).status, 409, 'it no longer shows what would go live');
});

run('publish: once, with who asked in the history, and the same key answers the same', async (db) => {
  const d = await draftOf('Live now');
  const k = key();
  const first = await call('POST', 'publish', { draft: d.draft.id, base: d.draft.base, idempotency_key: k });
  assert.deepEqual([first.status, first.purged, first.signed], [200, true, false]);
  assert.equal(first.version, contentVersion(stored(db)));
  assert.equal(stored(db)[A.s][A.f], 'Live now');
  const last = db.tables.revisions.at(-1);
  assert.deepEqual([last.actor, last.editor_id, last.id], ['Kohsi, asked by the owner', null, first.revision]);
  const count = db.tables.revisions.length;
  const again = await call('POST', 'publish', { draft: d.draft.id, base: d.draft.base, idempotency_key: k });
  assert.deepEqual([again.status, again.replayed, again.version, again.revision], [200, true, first.version, first.revision]);
  assert.equal(db.tables.revisions.length, count);
  assert.equal((await call('POST', 'publish', { draft: crypto.randomUUID(), base: d.draft.base, idempotency_key: k })).code, 'key_reused');
  assert.equal((await call('POST', 'publish', { draft: d.draft.id, base: d.draft.base, idempotency_key: key() })).code, 'already_published');
  assert.equal((await call('POST', 'publish', { draft: d.draft.id, base: d.draft.base })).code, 'key_required');
  assert.equal((await call('POST', 'publish', { draft: crypto.randomUUID(), base: 'x', idempotency_key: key() })).code, 'no_draft');
});

run('publish refuses when the site changed since the preview, through any door', async (db) => {
  const d = await draftOf('From Kohsi');
  const editor = await editorFor(db, admin);
  const theirs = await editor('PATCH', '/api/admin/content', { set: { [B.path]: 'From the owner' } });
  const r = await call('POST', 'publish', { draft: d.draft.id, base: d.draft.base, idempotency_key: key() });
  assert.deepEqual([r.status, r.code, r.version], [409, 'changed', theirs.version]);
  assert.equal((await call('POST', 'publish', { draft: d.draft.id, base: theirs.version, idempotency_key: key() })).code, 'changed', 'a newer base does not carry an old preview over');
  assert.equal(stored(db)[A.s][A.f], sanitize(undefined)[A.s][A.f]);
  assert.equal(stored(db)[B.s][B.f], 'From the owner');
});

run('publish stops when the undo is not saved; the same key works once it can be', async (db) => {
  const d = await draftOf('Later');
  const body = { draft: d.draft.id, base: d.draft.base, idempotency_key: key() };
  db.fail = (c) => c.table === 'revisions' && c.method === 'POST';
  assert.deepEqual(await call('POST', 'publish', body).then((r) => [r.status, r.code]), [503, 'no_undo']);
  assert.equal(stored(db), undefined);
  db.fail = null;
  assert.equal((await call('POST', 'publish', body)).status, 200);
});

run('a publish that landed and then lost its answer is recognised, not refused or repeated', async (db) => {
  const d = await draftOf('Landed');
  db.before = async (c) => { if (c.table === 'drafts' && c.body && c.body.published_at) throw new Error('the function died'); };
  db.fail = (c) => c.table === 'door_calls' && c.method === 'PATCH';
  await call('POST', 'publish', { draft: d.draft.id, base: d.draft.base, idempotency_key: key() });
  db.before = null; db.fail = null;
  const count = db.tables.revisions.length;
  const r = await call('POST', 'publish', { draft: d.draft.id, base: d.draft.base, idempotency_key: key() });
  assert.deepEqual([r.status, r.version], [200, contentVersion(stored(db))]);
  assert.equal(db.tables.revisions.length, count);
});

run('revisions and restore: back to an earlier version; booking settings and editors’ addresses stay out of it', async (db) => {
  const editor = await editorFor(db, admin);
  await go('one'); await go('two');
  await editor('PATCH', '/api/admin/content', { set: { [B.path]: 'three' } });
  const { revisions, version } = await call('GET', 'revisions');
  assert.equal(revisions.filter((r) => r.current).length, 1);
  assert.equal(revisions[0].current, true);
  assert.equal(revisions[0].by, 'Someone in the site’s editor');
  assert.equal(JSON.stringify(revisions).includes('owner@site.test'), false);
  const one = revisions[2];
  assert.equal((await call('POST', 'restore', { revision: one.id, idempotency_key: key() })).code, 'base_required');
  assert.equal((await call('POST', 'restore', { revision: one.id, base: one.version, idempotency_key: key() })).code, 'changed');
  const r = await call('POST', 'restore', { revision: one.id, base: version, asked_by: 'Ana', idempotency_key: key() });
  assert.equal(r.status, 200);
  assert.equal(stored(db)[A.s][A.f], 'one');
  assert.equal(stored(db)[B.s][B.f], sanitize(undefined)[B.s][B.f]);
  assert.equal(db.tables.revisions.at(-1).actor, 'Kohsi, asked by Ana');
  const { restoredOver } = await import('../netlify/functions/lib/door.mjs');
  const hidden = SECTIONS.find((s) => s.hidden || s.key === 'calendar');
  if (hidden) assert.deepEqual(restoredOver({ ...sanitize(undefined), [hidden.key]: { kept: 1 } }, { [hidden.key]: { kept: 2 } })[hidden.key], { kept: 1 });
});

run('photos: added by bytes with alt text, cleaned, changed, removed and put back', async (db) => {
  const first = db.photo({ featured: true });
  const data = PNG().toString('base64');
  const refuse = async (body, status, code) => assert.deepEqual(await call('POST', 'media', { idempotency_key: key(), ...body }).then((r) => [r.status, r.code]), [status, code]);
  await refuse({ data }, 400, 'alt_required');
  await refuse({ data, alt: '   ' }, 400, 'alt_required');
  await refuse({ alt: 'x', data: 'not base64!' }, 400, 'bad_data');
  await refuse({ alt: 'x', data: Buffer.from('<svg onload=1>').toString('base64') }, 415, 'bad_image');
  await refuse({ alt: 'x', data: Buffer.alloc(4 * 1024 * 1024 + 3).toString('base64') }, 413, 'too_large');
  assert.equal(db.objects.size, 1);
  const k = key();
  const added = await call('POST', 'media', { data, alt: 'A blue door', caption: 'Front', filename: 'x.svg', idempotency_key: k });
  assert.equal(added.status, 200);
  assert.equal((await call('POST', 'media', { data, alt: 'A blue door', caption: 'Front', idempotency_key: k })).replayed, true);
  assert.equal(db.tables.media.length, 2);
  const row = db.tables.media.find((m) => m.id === added.id);
  assert.match(row.path, /^uploads\/[0-9a-f-]{36}\.png$/);
  assert.deepEqual([row.width, row.height, row.mime], [8, 4, 'image/png']);
  assert.equal(db.objects.get(row.path).bytes.includes('GPS'), false);
  assert.equal((await call('PATCH', `media/${added.id}`, { alt: '' })).code, 'alt_required');
  assert.equal((await call('PATCH', `media/${added.id}`, { caption: 'New', featured: true })).media.find((m) => m.featured).id, added.id);
  assert.equal((await call('PATCH', `media/${added.id}`, { caption: 'Late', base: 'old' })).code, 'changed');
  const swapped = await call('POST', 'media', { data: PNG('b').toString('base64'), alt: 'Another', replace: first.id, idempotency_key: key() });
  assert.equal(swapped.id, first.id);
  const gone = await call('DELETE', `media/${added.id}`, {});
  assert.equal(gone.restorable, true);
  const { removed_photos } = await call('GET', 'revisions');
  assert.equal(removed_photos.length, 2);
  const back = await call('POST', 'restore', { media: added.id, idempotency_key: key() });
  assert.ok(back.media.some((m) => m.id === added.id));
  assert.ok(db.tables.revisions.filter((r) => r.kind === 'media').every((r) => r.actor === 'Kohsi'));
  db.fail = (c) => c.table === 'media' && c.method === 'POST';
  const files = db.objects.size;
  assert.equal((await call('POST', 'media', { data, alt: 'x', idempotency_key: key() })).status, 500);
  assert.equal(db.objects.size, files, 'a photo that could not be listed leaves no file behind');
});

run('before the new SQL has run the door reads, and says what is missing for the rest', async (db) => {
  db.old = true;
  const photo = db.photo();
  const m = await call('GET', 'manifest');
  assert.deepEqual([m.status, m.capabilities.ready, m.capabilities.publish], [200, false, false]);
  assert.equal((await call('GET', 'content')).status, 200);
  for (const [method, path, body] of [['POST', 'draft', { set: { [A.path]: 'x' } }], ['DELETE', `media/${photo.id}`, {}], ['PATCH', `media/${photo.id}`, { alt: 'x' }], ['GET', 'revisions'], ['POST', 'restore', { media: photo.id, idempotency_key: key() }]]) {
    assert.deepEqual(await call(method, path, body).then((r) => [r.status, r.code]), [503, 'needs_sql'], `${method} ${path}`);
  }
  assert.equal(db.tables.media.length, 1);
  assert.ok(db.objects.has(photo.path));
});

run('errors never carry the database’s own words; old drafts and call records are swept', async (db) => {
  db.fail = () => true;
  const r = await call('GET', 'content');
  assert.deepEqual([r.status, r.error], [500, 'Something went wrong']);
  db.fail = null;
  await go('one');
  db.tables.drafts[0].expires_at = new Date(Date.now() - 1000).toISOString();
  db.tables.door_calls[0].created_at = new Date(Date.now() - 8 * 86400000).toISOString();
  await runSweep();
  assert.deepEqual([db.tables.drafts.length, db.tables.door_calls.length], [0, 0]);
});

run('the search section through the door: address and hours go in and never come out; a bad redirect is refused', async (db) => {
  if (!config.search) return;
  const d = await call('POST', 'draft', { set: { 'search.address_street': '1 Secret Lane', 'search.redirects': [{ from: '/old', to: '/' }] } });
  assert.equal(d.status, 201);
  const p = await call('POST', 'publish', { draft: d.draft.id, base: d.draft.base, idempotency_key: key() });
  assert.equal(p.status, 200);
  assert.equal(stored(db).search.address_street, '1 Secret Lane');
  for (const answer of [d, await call('GET', `draft/${d.draft.id}`), await call('GET', 'content'), await call('GET', 'revisions'), await call('GET', 'manifest')]) assert.equal(JSON.stringify(answer).includes('1 Secret Lane'), false);
  const bad = await call('POST', 'draft', { set: { 'search.redirects': [{ from: '/old', to: 'https://evil.test' }] } });
  assert.deepEqual([bad.status, bad.code, bad.problems[0].path], [400, 'bad_search', 'search.redirects']);
});
