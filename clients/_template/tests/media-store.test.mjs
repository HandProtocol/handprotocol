// Photos: hidden for 30 days instead of deleted, put back, the photo list in
// the history, the daily sweep, and a database from before the new SQL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import admin from '../netlify/functions/admin.mjs';
import { runSweep } from '../netlify/functions/site-sweep.mjs';
import { loadSite } from '../netlify/functions/lib/content.mjs';
import { editorFor, fakeDb } from './lib/fake-db.mjs';

const DAY = 86400000;
const run = (name, fn) => test(name, async () => {
  const db = fakeDb();
  try { await fn(db, await editorFor(db, admin)); } finally { db.restore(); }
});
const live = async () => (await loadSite()).media.map((m) => m.path);
const upload = (db, n) => { const path = `uploads/00000000-0000-4000-8000-00000000000${n}.jpg`; db.objects.set(path, { bytes: Buffer.from('n'), type: 'image/jpeg' }); return { path, width: 10, height: 10, bytes: 1, mime: 'image/jpeg' }; };
const age = (row, days) => { row.removed_at = new Date(Date.now() - days * DAY).toISOString(); };

run('a removed photo leaves the site, keeps its file, and comes back', async (db, call) => {
  const a = db.photo(), b = db.photo();
  const gone = await call('DELETE', `/api/admin/media/${a.id}`);
  assert.equal(gone.restorable, true);
  assert.deepEqual(await live(), [b.path]);
  assert.ok(db.objects.has(a.path));
  const list = await call('GET', '/api/admin/media/removed');
  assert.deepEqual(list.media.map((m) => [m.id, m.days_left]), [[a.id, 30]]);
  assert.equal((await call('POST', `/api/admin/media/${a.id}/restore`, {})).status, 200);
  assert.deepEqual(await live(), [a.path, b.path]);
  assert.equal((await call('GET', '/api/admin/media/removed')).media.length, 0);
});

run('a replaced photo can be swapped back into its slot, and back again', async (db, call) => {
  const a = db.photo({ alt: 'Old', caption: 'Kept', featured: true });
  const oldPath = a.path, next = upload(db, 1);
  const r = await call('POST', `/api/admin/media/${a.id}/replace`, { ...next, alt: 'New' });
  assert.equal(r.restorable, true);
  assert.deepEqual(await live(), [next.path]);
  assert.ok(db.objects.has(oldPath));
  const [hidden] = (await call('GET', '/api/admin/media/removed')).media;
  assert.equal(hidden.path, oldPath);
  await call('POST', `/api/admin/media/${hidden.id}/restore`, {});
  const slot = db.tables.media.find((m) => m.id === a.id);
  assert.deepEqual([slot.path, slot.alt, slot.caption, slot.featured], [oldPath, 'Old', 'Kept', true]);
  await call('POST', `/api/admin/media/${hidden.id}/restore`, {});
  assert.deepEqual(await live(), [next.path]);
});

run('no photo changes unless the list as it was is saved first', async (db, call) => {
  const a = db.photo(), b = db.photo();
  db.fail = (c) => c.table === 'revisions' && c.method === 'POST';
  const tries = [
    ['DELETE', `/api/admin/media/${a.id}`, undefined], ['PATCH', `/api/admin/media/${a.id}`, { alt: 'x' }],
    ['POST', `/api/admin/media/${a.id}/replace`, upload(db, 1)], ['POST', '/api/admin/media', upload(db, 2)],
    ['PUT', '/api/admin/media/order', { ids: [b.id, a.id] }], ['POST', '/api/admin/media/remove-placeholders', {}],
  ];
  const before = JSON.stringify(db.tables.media);
  for (const [m, path, body] of tries) {
    const r = await call(m, path, body);
    assert.equal(r.status, 503, path);
    assert.equal(r.code, 'no_undo');
  }
  assert.equal(JSON.stringify(db.tables.media), before);
  assert.ok(db.objects.has(a.path));
});

run('typing a caption saves one copy of the list, not one per pause', async (db, call) => {
  const a = db.photo();
  for (const alt of ['T', 'Two', 'Two cats']) await call('PATCH', `/api/admin/media/${a.id}`, { alt });
  assert.equal(db.tables.revisions.filter((r) => r.kind === 'media').length, 1);
  assert.equal(db.tables.media[0].alt, 'Two cats');
});

run('a photo revision puts the whole list back; photos added since are hidden, and nothing loses its file', async (db, call) => {
  const a = db.photo({ alt: 'A' }), b = db.photo({ alt: 'B' });
  const aPath = a.path, added = upload(db, 3), swapped = upload(db, 4);
  await call('DELETE', `/api/admin/media/${b.id}`); // saves the list with a and b
  const rev = db.tables.revisions.find((r) => r.kind === 'media');
  await call('POST', `/api/admin/media/${a.id}/replace`, swapped);
  await call('POST', '/api/admin/media', added);
  const r = await call('POST', `/api/admin/revisions/${rev.id}/restore`, {});
  assert.deepEqual([r.status, r.restored, r.missing], [200, 2, 0]);
  assert.deepEqual(await live(), [aPath, b.path]);
  const hidden = (await call('GET', '/api/admin/media/removed')).media.map((m) => m.path).sort();
  assert.deepEqual(hidden, [added.path, swapped.path]);
  assert.deepEqual((await call('GET', '/api/admin/revisions?kind=all')).revisions.every((x) => x.kind === 'media'), true);
});

run('a photo whose file is gone for good is left out of a restore, and the answer counts it', async (db, call) => {
  const a = db.photo(), b = db.photo();
  await call('DELETE', `/api/admin/media/${a.id}`);
  db.objects.delete(a.path);
  assert.equal((await call('POST', `/api/admin/media/${a.id}/restore`, {})).status, 410);
  const rev = db.tables.revisions.find((r) => r.kind === 'media');
  const r = await call('POST', `/api/admin/revisions/${rev.id}/restore`, {});
  assert.deepEqual([r.restored, r.missing], [1, 1]);
  assert.deepEqual(await live(), [b.path]);
});

run('the sweep deletes a file only after 30 days, only when nothing else uses it, and tries again when the storage fails', async (db) => {
  const keep = db.photo(), fresh = db.photo(), old = db.photo(), shared = db.photo(), copy = db.photo({ path: shared.path });
  age(fresh, 29); age(old, 31); age(copy, 31);
  db.storageDown = true;
  assert.equal((await runSweep()).media.deleted, 1, 'only the row whose file is still used went');
  assert.ok(db.tables.media.some((m) => m.id === old.id), 'the failed one is kept for tomorrow');
  db.storageDown = false;
  assert.equal((await runSweep()).media.deleted, 1);
  assert.equal(db.objects.has(old.path), false);
  for (const p of [keep, fresh, shared]) assert.ok(db.objects.has(p.path));
  assert.deepEqual(db.tables.media.map((m) => m.id).sort(), [keep.id, fresh.id, shared.id].sort());
});

run('before the new SQL has run, removing and replacing work as they always did, and the sweep does nothing', async (db, call) => {
  db.old = true;
  const a = db.photo(), b = db.photo(), c = db.photo();
  const aPath = a.path, next = upload(db, 1);
  const gone = await call('DELETE', `/api/admin/media/${b.id}`);
  assert.deepEqual([gone.status, gone.restorable], [200, false]);
  assert.equal(db.objects.has(b.path), false);
  const r = await call('POST', `/api/admin/media/${a.id}/replace`, next);
  assert.deepEqual([r.status, r.restorable], [200, false]);
  assert.equal(db.objects.has(aPath), false);
  assert.deepEqual(await live(), [next.path, c.path]);
  assert.deepEqual((await call('GET', '/api/admin/media/removed')).media, []);
  assert.deepEqual(await runSweep(), { ok: true, media: { deleted: 0, reason: 'needs-sql' }, door: { ok: false, reason: 'needs-sql' } });
  const back = await call('POST', `/api/admin/revisions/${db.tables.revisions[0].id}/restore`, {});
  assert.deepEqual([back.status, back.code], [503, 'needs_sql']);
  assert.deepEqual(await live(), [next.path, c.path]);
});
