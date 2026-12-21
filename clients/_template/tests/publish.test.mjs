// Publishing: the base check, the undo that must be saved first, two people at
// once, and a database from before the new SQL. Whole requests to admin.mjs
// against an in-memory database. Works on any pack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import admin from '../netlify/functions/admin.mjs';
import contentApi from '../netlify/functions/content.mjs';
import { SECTIONS, sanitize } from '../netlify/functions/lib/site.mjs';
import { canonicalJson, contentVersion } from '../netlify/functions/lib/version.mjs';
import { editorFor, fakeDb, textFields } from './lib/fake-db.mjs';

const [A, B] = textFields(SECTIONS);
const docWith = (a, b) => { const d = sanitize(undefined); if (a !== undefined) d[A.s][A.f] = a; if (b !== undefined) d[B.s][B.f] = b; return d; };
const stored = (db) => db.tables.content[0] && db.tables.content[0].value;
const run = (name, fn) => test(name, async () => {
  const db = fakeDb();
  try { await fn(db, await editorFor(db, admin)); } finally { db.restore(); }
});

test('canonical JSON does not depend on key order, and the version is an opaque hash of the document', () => {
  assert.equal(canonicalJson({ b: [1, { d: 'é', c: null }], a: undefined }), '{"b":[1,{"c":null,"d":"é"}]}');
  assert.equal(contentVersion({ a: 1, b: 2 }), contentVersion({ b: 2, a: 1 }));
  assert.notEqual(contentVersion({ a: 1 }), contentVersion({ a: 2 }));
  assert.match(contentVersion(null), /^[0-9a-f]{32}$/);
});

run('a publish with the right base lands and answers the next version; an old base answers 409 with the current one', async (db, call) => {
  const first = await call('PUT', '/api/admin/content', { content: docWith('one'), base: contentVersion(null) });
  assert.equal(first.status, 200);
  assert.equal(first.version, contentVersion(stored(db)));
  const second = await call('PUT', '/api/admin/content', { content: docWith('two'), base: first.version });
  assert.equal(second.status, 200);
  const late = await call('PUT', '/api/admin/content', { content: docWith('three'), base: first.version });
  assert.equal(late.status, 409);
  assert.equal(late.code, 'changed');
  assert.equal(late.version, second.version);
  assert.equal(stored(db)[A.s][A.f], 'two');
  assert.equal((await call('PATCH', '/api/admin/content', { set: { [A.path]: 'x' }, base: first.version })).status, 409);
});

run('an editor page that sends no base keeps working', async (db, call) => {
  assert.equal((await call('PUT', '/api/admin/content', { content: docWith('one') })).status, 200);
  assert.equal((await call('PATCH', '/api/admin/content', { set: { [A.path]: 'two' } })).status, 200);
  assert.equal(stored(db)[A.s][A.f], 'two');
});

run('the editor is told the version, a visitor is not', async (db, call) => {
  await call('PUT', '/api/admin/content', { content: docWith('one') });
  const visitor = await (await contentApi(new Request('https://site.test/api/content'))).json();
  assert.equal('version' in visitor, false);
  const asEditor = await editorFor(db, contentApi);
  assert.equal((await asEditor('GET', '/api/content')).version, contentVersion(stored(db)));
});

run('the copy to go back to is saved before the page changes, and the very first publish can be undone', async (db, call) => {
  const order = [];
  db.before = async (c) => { if (c.method !== 'GET' && ['revisions', 'content'].includes(c.table)) order.push(c.table); };
  await call('PUT', '/api/admin/content', { content: docWith('one') });
  assert.deepEqual(order, ['revisions', 'revisions', 'content']);
  assert.equal(canonicalJson(db.tables.revisions[0].snapshot), canonicalJson(sanitize(undefined)));
  await call('PUT', '/api/admin/content', { content: docWith('two') });
  assert.equal(db.tables.revisions.length, 3, 'the page was already in the history, so one row is added');
  const back = await call('POST', `/api/admin/revisions/${db.tables.revisions[0].id}/restore`, {});
  assert.equal(back.status, 200);
  assert.equal(canonicalJson(stored(db)), canonicalJson(sanitize(undefined)));
});

run('when the undo cannot be saved nothing is published, and the answer says so', async (db, call) => {
  await call('PUT', '/api/admin/content', { content: docWith('one') });
  db.fail = (c) => c.table === 'revisions' && c.method === 'POST';
  for (const [m, body] of [['PUT', { content: docWith('two') }], ['PATCH', { set: { [A.path]: 'two' } }]]) {
    const r = await call(m, '/api/admin/content', body);
    assert.equal(r.status, 503);
    assert.equal(r.code, 'no_undo');
    assert.match(r.error, /^Nothing was published/);
    assert.equal(/supabase|boom/.test(r.error), false);
  }
  assert.equal(stored(db)[A.s][A.f], 'one');
});

run('when the page cannot be saved, the history does not claim it was', async (db, call) => {
  await call('PUT', '/api/admin/content', { content: docWith('one') });
  const before = db.tables.revisions.length;
  db.fail = (c) => c.table === 'content' && c.method === 'PATCH';
  const r = await call('PUT', '/api/admin/content', { content: docWith('two') });
  assert.equal(r.status, 503);
  assert.equal(r.code, 'not_saved');
  assert.equal(db.tables.revisions.length, before);
});

run('two people at once: with a base the slower one hears about it; without one both changes survive', async (db, call) => {
  const { version } = await call('PUT', '/api/admin/content', { content: docWith('one', 'one') });
  const race = () => { db.before = async (c) => { if (c.table === 'content' && c.method === 'PATCH') { db.before = null; Object.assign(db.tables.content[0], { value: docWith('one', 'theirs'), updated_at: new Date(Date.now() + 50).toISOString() }); } }; };
  race();
  const r = await call('PATCH', '/api/admin/content', { set: { [A.path]: 'mine' }, base: version });
  assert.equal(r.status, 409);
  assert.equal(stored(db)[A.s][A.f], 'one');
  race();
  assert.equal((await call('PATCH', '/api/admin/content', { set: { [A.path]: 'mine' } })).status, 200);
  assert.equal(stored(db)[A.s][A.f], 'mine');
  assert.equal(stored(db)[B.s][B.f], 'theirs');
});

run('before the new SQL has run, publishing, history and restore work as before', async (db, call) => {
  db.old = true;
  assert.equal((await call('PUT', '/api/admin/content', { content: docWith('one') })).status, 200);
  assert.equal((await call('PUT', '/api/admin/content', { content: docWith('two') })).status, 200);
  const list = await call('GET', '/api/admin/revisions');
  assert.equal(list.status, 200);
  assert.ok(list.revisions.length >= 2);
  assert.equal('snapshot' in list.revisions[0], false);
  assert.equal((await call('POST', `/api/admin/revisions/${list.revisions[1].id}/restore`, {})).status, 200);
  assert.equal(stored(db)[A.s][A.f], 'one');
});
