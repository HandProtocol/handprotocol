// The one way words reach the live site, for /admin/ and for the door
// (netlify/functions/kohsi.mjs). Three promises:
//
//   1. Nothing is published unless its undo is saved. The document being
//      replaced is in the history first (added when it is not there yet),
//      then the new one, and only then the page. Any of those failing stops it.
//   2. Nobody's change is lost without a word. The write only lands on the
//      document that was read (compare-and-swap on updated_at). With `base`
//      (the version the caller was looking at) a changed page answers 409
//      with the current version; without it (an editor page from before this
//      existed) the change is applied again to the newer document.
//   3. The history says who. `actor` is plain text beside editor_id. Before
//      the SQL has run the column is missing and the row is saved without it.

import { needsSql, sb } from './db.mjs';
import { CONTENT_KEY, ROUTES, sanitize } from './site.mjs';
import { SEARCH_SECTION, searchProblems } from './search.mjs';
import { canonicalJson, contentVersion } from './version.mjs';

const ROW = `/{content}?key=eq.${CONTENT_KEY}`;
const TRIES = 4;

export function failure(status, message, extra) {
  return Object.assign(new Error(message), { status, expose: true, extra });
}

export function conflict(version, message = 'Someone else changed the page. Nothing was published.') {
  return failure(409, message, { code: 'changed', version });
}

// The stored row ({ value, updated_at }) and its version.
export async function readStored() {
  const rows = await sb(`${ROW}&select=value,updated_at`);
  const row = (rows && rows[0]) || null;
  return { row, version: contentVersion(row ? row.value : null) };
}

// One history row; returns its id. `actor` is dropped when the column is not
// there yet, unless the caller needs it recorded.
export async function saveRevision({ kind, snapshot, editorId = null, actor = '', strict = false }) {
  const insert = (body) => sb('/{revisions}', { method: 'POST', prefer: 'return=representation', body });
  const body = { editor_id: editorId, kind, snapshot };
  let rows;
  try {
    rows = await insert(actor ? { ...body, actor } : body);
  } catch (err) {
    if (!actor || strict || !needsSql(err)) throw err;
    rows = await insert(body);
  }
  return rows && rows[0] ? rows[0].id : null;
}

async function saveUndo(args) {
  try {
    return await saveRevision(args);
  } catch (err) {
    if (needsSql(err)) throw err;
    console.error('revision insert failed, nothing published:', err && err.message);
    throw failure(503, 'Nothing was published: the copy that lets you undo it could not be saved. Try again in a minute.', { code: 'no_undo' });
  }
}

async function dropRevision(id) {
  if (id == null) return;
  await sb(`/{revisions}?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', prefer: 'return=minimal' })
    .catch((err) => console.warn('revision cleanup failed:', err.message));
}

// The page as it is now must be in the history before it is replaced: the
// first publish ever has nothing behind it, and an older engine could publish
// without saving.
async function ensureCurrentSaved(row) {
  const current = row ? row.value : sanitize(undefined);
  const last = await sb('/{revisions}?kind=eq.content&select=snapshot&order=created_at.desc,id.desc&limit=1');
  if (last && last[0] && canonicalJson(last[0].snapshot) === canonicalJson(current)) return;
  await saveUndo({ kind: 'content', snapshot: current, actor: 'The page as it was before' });
}

// Writes the document only over the row that was read. false = someone was faster.
async function writeOver(row, value, editorId) {
  const now = new Date(Math.max(Date.now(), row ? Date.parse(row.updated_at) + 1 || 0 : 0)).toISOString();
  const body = { value, updated_at: now, updated_by: editorId };
  const rows = row
    ? await sb(`${ROW}&updated_at=eq.${encodeURIComponent(row.updated_at)}`, { method: 'PATCH', prefer: 'return=representation', body })
    : await sb('/{content}', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=representation', body: { key: CONTENT_KEY, ...body } });
  return Boolean(rows && rows.length);
}

// What a publish must refuse in the search section: only what this change
// touches, so a row that went stale (a page that has since become real) never
// blocks an unrelated edit.
export function checkSearch(next, before, mediaIds = null) {
  const a = next[SEARCH_SECTION];
  if (!a || canonicalJson(a) === canonicalJson((before || {})[SEARCH_SECTION])) return;
  const problems = searchProblems(a, { routes: ROUTES, mediaIds });
  if (problems.length) throw failure(400, problems[0].message, { code: 'bad_search', problems });
}

// Publishes build(current document) → the next one (sanitized here either way).
//   base       the version the caller last saw; undefined = do not check
//   beforeWrite(version)   called with the version about to go live
// Returns { content, version, revision }.
export async function publishContent({ build, base, editorId = null, actor = '', strict = false, beforeWrite }) {
  for (let i = 0; i < TRIES; i++) {
    const { row, version } = await readStored();
    if (base !== undefined && base !== version) throw conflict(version);
    const current = row ? sanitize(row.value) : undefined;
    const clean = sanitize(build(current || sanitize(undefined)), current);
    checkSearch(clean, current);
    await ensureCurrentSaved(row);
    const next = contentVersion(clean);
    if (beforeWrite) await beforeWrite(next);
    const revision = await saveUndo({ kind: 'content', snapshot: clean, editorId, actor, strict });
    let landed = false;
    try {
      landed = await writeOver(row, clean, editorId);
    } catch (err) {
      console.error('publish failed:', err && err.message);
      // The answer may have been lost after the write landed: look before cleaning up.
      const after = await readStored().catch(() => null);
      if (after && after.version === next && after.row && after.row.updated_at !== (row && row.updated_at)) return { content: clean, version: next, revision };
      if (after) await dropRevision(revision);
      throw failure(503, 'Nothing was published: the site could not be saved just now. Try again in a minute.', { code: 'not_saved' });
    }
    if (landed) return { content: clean, version: next, revision };
    await dropRevision(revision);
  }
  throw conflict((await readStored()).version);
}

// --- history -------------------------------------------------------------------

// The last 30 revisions, newest first, without their snapshots.
export async function listRevisions(kind = 'content') {
  const filter = kind === 'all' ? '' : `kind=eq.${kind}&`;
  const list = (cols) => sb(`/{revisions}?${filter}select=id,created_at,kind,editor_id,${cols}editor:{editors}(email)&order=created_at.desc,id.desc&limit=30`);
  try {
    return (await list('actor,')) || [];
  } catch (err) {
    if (!needsSql(err)) throw err;
    return (await list('')) || [];
  }
}

export async function readRevision(id) {
  if (!/^\d{1,18}$/.test(String(id))) return null;
  const rows = await sb(`/{revisions}?id=eq.${id}&select=id,kind,snapshot`);
  return (rows && rows[0]) || null;
}
