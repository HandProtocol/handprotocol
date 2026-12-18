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
import { CONTENT_KEY, ROUTES, SECTIONS, routesOf, sanitize } from './site.mjs';
import { config, siteEnv } from './config.mjs';
import { designProblems } from './design.mjs';
import { layoutProblems } from './layout.mjs';
import { PAGES_SECTION, pagesProblems, restorePages, settlePages } from './pages.mjs';
import { timedProblems, timedVariants } from './timed.mjs';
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
  const problems = searchProblems(a, { routes: routesOf(next), mediaIds });
  if (problems.length) throw failure(400, problems[0].message, { code: 'bad_search', problems });
}

// The same for the engine's other sections. Only a section this change touches.
const CHECKS = [
  ['design', 'bad_design', (doc) => designProblems(doc)],
  ['layout', 'bad_layout', (doc) => layoutProblems(doc)],
  ['pages', 'bad_page', (doc, before) => pagesProblems(doc, before, ROUTES)],
  ['timed', 'bad_timed', (doc) => [...timedProblems(doc, SECTIONS), ...timedVariants(doc, SECTIONS).flatMap((v) => designProblems(v)).map((p) => ({ ...p, path: 'timed.changes' }))]],
];
export function checkDocument(next, before, mediaIds = null) {
  checkSearch(next, before, mediaIds);
  for (const [key, code, check] of CHECKS) {
    if (!config[key] || !next[key] || canonicalJson(next[key]) === canonicalJson((before || {})[key])) continue;
    const problems = check(next, before);
    if (problems.length) throw failure(400, problems[0].message, { code, problems });
  }
}

// Who is HAND: the sign-in addresses in <PREFIX>_HAND_EMAILS (comma separated),
// set on the site by HAND. Nobody when it is empty, so a lock then holds for all.
export function isHand(email) {
  const mail = String(email || '').trim().toLowerCase();
  return Boolean(mail) && siteEnv('HAND_EMAILS').toLowerCase().split(',').map((s) => s.trim()).includes(mail);
}

const LOCKED = SECTIONS.flatMap((s) => s.fields.filter((f) => f.locked).map((f) => [s.key, f.key, f.label]));
// A locked field keeps its value unless HAND changes it: refused, or (an older
// version put back) quietly left as it is.
function holdLocks(next, before, { keep = false } = {}) {
  const was = before || sanitize(undefined);
  let out = next;
  for (const [s, f, label] of LOCKED) {
    if (canonicalJson(next[s][f]) === canonicalJson(was[s][f])) continue;
    if (!keep) throw failure(403, `“${label}” is locked. Only HAND can change it.`, { code: 'locked_field', path: `${s}.${f}` });
    out = { ...out, [s]: { ...out[s], [f]: was[s][f] } };
  }
  return out;
}

// An older version, as the next document: the locks and the pages keep their own rules.
export function restored(current, snapshot) {
  return config.pages ? { ...snapshot, [PAGES_SECTION]: restorePages(current[PAGES_SECTION], (snapshot || {})[PAGES_SECTION]) } : snapshot;
}

// Publishes build(current document) → the next one (sanitized here either way).
//   base       the version the caller last saw; undefined = do not check
//   role       'owner' | 'editor' | 'hand': who may unlock, sign off, delete (lib/pages.mjs)
//   restoring  an older version put back: locked fields stay, pages keep the state they had
//   settled    the pages were already decided when the draft was made (the door)
//   beforeWrite(version)   called with the version about to go live
// Returns { content, version, revision }.
export async function publishContent({ build, base, editorId = null, actor = '', strict = false, beforeWrite, role = 'editor', name = '', restoring = false, settled = false }) {
  for (let i = 0; i < TRIES; i++) {
    const { row, version } = await readStored();
    if (base !== undefined && base !== version) throw conflict(version);
    const current = row ? sanitize(row.value) : undefined;
    let clean = sanitize(build(current || sanitize(undefined)), current);
    if (role !== 'hand') clean = holdLocks(clean, current, { keep: restoring });
    if (config.pages && !restoring && !settled) clean = settlePages(clean, current, { role, name });
    if (!restoring) checkDocument(clean, current);
    else checkSearch(clean, current);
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
