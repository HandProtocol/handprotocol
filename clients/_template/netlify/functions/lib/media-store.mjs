// Every change to the photos, for /admin/ and for the door. Same promise as
// the words (lib/publish.mjs): the list as it was is saved first, and when
// that fails nothing changes.
//
// A removed or replaced photo is hidden, not deleted: `removed_at` is set, the
// file stays, and it can be put back for 30 days. Replacing keeps the slot's
// row and puts the old file in a hidden row of its own (`replaced_in` = the
// slot), so putting it back swaps the two files. sweepMedia() deletes what is
// past its 30 days, once a day (netlify/functions/site-sweep.mjs).
//
// Before the SQL has run (gen-migration.mjs --door) the columns are missing:
// removing and replacing then delete the old file at once, as they always did,
// and the answer says restorable: false.

import { deleteObjects, needsSql, objectExists, sb } from './db.mjs';
import { failure, saveRevision } from './publish.mjs';
import { mediaVersion } from './version.mjs';

export const KEEP_DAYS = 30;
const DAY = 86400000;
const COALESCE_MS = 5 * 60000;
const FILE_KEYS = ['path', 'width', 'height', 'bytes', 'mime', 'alt', 'is_placeholder'];
const COPY_KEYS = [...FILE_KEYS, 'sort', 'caption', 'category'];

const pick = (row, keys) => Object.fromEntries(keys.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]));
const isUpload = (row) => !row.is_placeholder && !String(row.path).startsWith('/');
const notFound = () => failure(404, 'Image not found');

export async function mediaRows() {
  return (await sb('/{media}?select=*&order=sort.asc,created_at.asc')) || [];
}

// The photo list is saved before a change. who = { editorId, actor, strict }.
// A run of small edits by one person (typing a caption saves every pause)
// shares the copy made when the run began.
async function snapshot(rows, who = {}, { coalesce = false } = {}) {
  if (coalesce && who.editorId) {
    const last = await sb('/{revisions}?kind=eq.media&select=id,editor_id,created_at&order=created_at.desc,id.desc&limit=1');
    if (last && last[0] && last[0].editor_id === who.editorId && Date.now() - Date.parse(last[0].created_at) < COALESCE_MS) return;
  }
  try {
    await saveRevision({ kind: 'media', snapshot: rows, editorId: who.editorId, actor: who.actor, strict: who.strict });
  } catch (err) {
    if (needsSql(err)) throw err;
    console.error('media revision insert failed, nothing changed:', err && err.message);
    throw failure(503, 'Nothing was changed: the copy that lets you undo it could not be saved. Try again in a minute.', { code: 'no_undo' });
  }
}

// Reads the list, checks `base` (the version the caller saw) and saves the copy.
async function begin(who, options) {
  const rows = await mediaRows();
  if (who && who.base !== undefined && who.base !== mediaVersion(rows)) {
    throw failure(409, 'The photos changed since you looked. Nothing was changed.', { code: 'changed', media_version: mediaVersion(rows) });
  }
  const id = options && options.id;
  const row = id ? rows.find((r) => r.id === id && (options.removed ? r.removed_at : !r.removed_at)) : null;
  if (id && !row) throw notFound();
  await snapshot(rows, who, options);
  return { rows, row };
}

const patchRow = async (id, body) => {
  const rows = await sb(`/{media}?id=eq.${id}`, { method: 'PATCH', prefer: 'return=representation', body: { ...body, updated_at: new Date().toISOString() } });
  if (!rows || !rows[0]) throw notFound();
  return rows[0];
};
const insertRow = async (body) => {
  const rows = await sb('/{media}', { method: 'POST', prefer: 'return=representation', body });
  return rows && rows[0];
};
const deleteRow = (id) => sb(`/{media}?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal' });

export async function addMedia(fields, who) {
  const { rows } = await begin(who, { coalesce: true });
  const sort = rows.length ? Math.max(...rows.map((r) => Number(r.sort) || 0)) + 10 : 10;
  return insertRow({ ...fields, is_placeholder: false, featured: false, sort });
}

export async function updateMedia(id, patch, who) {
  await begin(who, { id, coalesce: true });
  if (patch.featured) await sb('/{media}?featured=eq.true', { method: 'PATCH', prefer: 'return=minimal', body: { featured: false } });
  return patchRow(id, patch);
}

// Swaps a new file into a slot: place, caption, category and featured stay.
// Returns { row, restorable }.
export async function replaceMedia(id, file, who) {
  const { row } = await begin(who, { id });
  let hidden = null;
  let restorable = isUpload(row) && row.path !== file.path;
  if (restorable) {
    try {
      hidden = await insertRow({ ...pick(row, COPY_KEYS), featured: false, removed_at: new Date().toISOString(), replaced_in: id });
    } catch (err) {
      if (!needsSql(err)) throw err;
      restorable = false;
    }
  }
  let updated;
  try {
    updated = await patchRow(id, { ...file, is_placeholder: false });
  } catch (err) {
    if (hidden) await deleteRow(hidden.id).catch(() => {});
    throw err;
  }
  if (!restorable && isUpload(row) && row.path !== file.path) await deleteObjects([row.path]);
  return { row: updated, restorable };
}

export async function removeMedia(id, who) {
  const { row } = await begin(who, { id });
  try {
    await patchRow(id, { removed_at: new Date().toISOString(), replaced_in: null });
    return { restorable: true };
  } catch (err) {
    if (!needsSql(err)) throw err;
  }
  await deleteRow(id);
  if (isUpload(row)) await deleteObjects([row.path]);
  return { restorable: false };
}

// The sample pictures ship with the site, so their rows go for good; a photo
// revision brings them back.
export async function removePlaceholders(who) {
  await begin(who);
  await sb('/{media}?is_placeholder=eq.true', { method: 'DELETE', prefer: 'return=minimal' });
}

export async function reorderMedia(ids, who) {
  await begin(who, { coalesce: true });
  await Promise.all(ids.map((id, i) => sb(`/{media}?id=eq.${id}`, { method: 'PATCH', prefer: 'return=minimal', body: { sort: (i + 1) * 10 } })));
}

// --- putting back ----------------------------------------------------------------

export const daysLeft = (row, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(row.removed_at) + KEEP_DAYS * DAY - now) / DAY));

export function removedRows(rows, now = Date.now()) {
  return rows.filter((r) => r.removed_at && daysLeft(r, now) > 0).sort((a, b) => Date.parse(b.removed_at) - Date.parse(a.removed_at));
}

export async function restoreMedia(id, who) {
  const { rows, row } = await begin(who, { id, removed: true });
  if (isUpload(row) && !(await objectExists(row.path))) throw failure(410, 'That photo is past its 30 days and is gone.', { code: 'gone' });
  const slot = row.replaced_in && rows.find((r) => r.id === row.replaced_in && !r.removed_at);
  if (slot) {
    const back = await patchRow(slot.id, pick(row, FILE_KEYS));
    if (isUpload(slot)) await patchRow(row.id, { ...pick(slot, FILE_KEYS), removed_at: new Date().toISOString() });
    else await deleteRow(row.id);
    return back;
  }
  const featured = Boolean(row.featured) && !rows.some((r) => !r.removed_at && r.featured);
  return patchRow(id, { removed_at: null, replaced_in: null, featured });
}

// Puts the whole list back as a photo revision has it. Photos added since are
// hidden (30 days), never deleted. Returns how many files were already gone.
export async function restoreMediaRevision(snap, who) {
  try {
    return await putListBack(snap, who);
  } catch (err) {
    if (!needsSql(err)) throw err;
    throw failure(503, 'Nothing was changed: this site needs its database update before photos can be put back.', { code: 'needs_sql' });
  }
}

async function putListBack(snap, who) {
  const { rows } = await begin(who);
  const wanted = (Array.isArray(snap) ? snap : []).filter((r) => r && r.id && r.path && !r.removed_at);
  const keep = [];
  let missing = 0;
  for (const r of wanted) {
    if (!isUpload(r) || (await objectExists(r.path))) keep.push(r);
    else missing++;
  }
  if (wanted.length && !keep.length) throw failure(410, 'The photos in that version are gone.', { code: 'gone' });
  const now = new Date().toISOString();
  const keepIds = new Set(keep.map((r) => r.id));
  const keepPaths = new Set(keep.map((r) => r.path));
  // Everything on the site now that the old version does not have is hidden first.
  for (const r of rows.filter((x) => !x.removed_at)) {
    if (!keepIds.has(r.id)) await patchRow(r.id, { removed_at: now, replaced_in: null });
    else if (isUpload(r) && !keepPaths.has(r.path)) await insertRow({ ...pick(r, COPY_KEYS), featured: false, removed_at: now, replaced_in: r.id });
  }
  for (const r of keep) {
    await sb('/{media}', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: { id: r.id, ...pick(r, [...COPY_KEYS, 'featured', 'created_at']), removed_at: null, replaced_in: null, updated_at: now },
    });
  }
  // A hidden copy of a file that is shown again has nothing left to restore.
  for (const r of rows.filter((x) => x.removed_at && !keepIds.has(x.id) && keepPaths.has(x.path))) await deleteRow(r.id);
  return { restored: keep.length, missing };
}

// --- the sweep -------------------------------------------------------------------

// Deletes photos hidden for more than 30 days: the row first and only if it is
// still hidden (so a photo being put back right now is safe), then the file
// when no other row uses it. A file the storage would not delete gets its row
// back and is tried again tomorrow.
export async function sweepMedia(now = Date.now()) {
  const cutoff = encodeURIComponent(new Date(now - KEEP_DAYS * DAY).toISOString());
  let gone;
  try {
    gone = (await sb(`/{media}?removed_at=lt.${cutoff}&select=*&limit=100`)) || [];
  } catch (err) {
    if (needsSql(err)) return { deleted: 0, reason: 'needs-sql' };
    throw err;
  }
  let deleted = 0;
  for (const row of gone) {
    const taken = await sb(`/{media}?id=eq.${row.id}&removed_at=lt.${cutoff}`, { method: 'DELETE', prefer: 'return=representation' });
    if (!taken || !taken.length) continue;
    if (isUpload(row)) {
      const used = await sb(`/{media}?path=eq.${encodeURIComponent(row.path)}&select=id&limit=1`);
      if (!(used && used.length) && !(await deleteObjects([row.path]))) { await insertRow(row); continue; }
    }
    deleted++;
  }
  return { deleted };
}
