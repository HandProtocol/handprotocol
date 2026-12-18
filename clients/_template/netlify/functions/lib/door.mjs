// What stands behind the door (netlify/functions/kohsi.mjs): who may knock,
// which part of the site it can see, drafts, the private preview, and the
// record of calls that makes a repeat harmless. It knows content, photos and
// their history, and nothing else: editors, sign-in, keys, payments and
// bookings are not imported here, and a test keeps it that way.
//
// Env: <PREFIX>_KOHSI_TOKEN  at least 32 random bytes (openssl rand -base64 32). Not set,
//      or too short to be that: the door does not exist (404).

import crypto from 'node:crypto';
import { config, siteEnv, siteName } from './config.mjs';
import { needsSql, sb } from './db.mjs';
import { loadSite, toView } from './content.mjs';
import { NEW_SECTIONS, ROUTES, SECTIONS, routesOf, sanitize } from './site.mjs';
import { BLOCKS, HINTS, KEEP_DAYS, MAX_BLOCKS, MAX_PAGES, PAGES_SECTION, STARTERS, offerLists, pageAt, publicPage, restorePages, settlePages } from './pages.mjs';
import { timedPlaces } from './timed.mjs';
import { applyPaths, publicContent } from './sanitize.mjs';
import { SEARCH_SECTION } from './search.mjs';
import { SECTION_KEY as BOOKING_SECTION } from './booking.mjs';
import { matchRoute, renderRoute } from './render.mjs';
import { escapeHtml } from './html.mjs';
import { html } from './http.mjs';
import { checkDocument, conflict, failure, publishContent, readStored } from './publish.mjs';
import { changeHash, checkSignature, publishKeys, publishLocked } from './door-sign.mjs';
import { canonicalJson, mediaVersion, sha256Hex } from './version.mjs';

export const DOOR_VERSION = 2;
// Version 2 (pages, design, layout, timed, photo fields) answers a caller that
// sends "Kohsi-Door: 2"; anyone else gets exactly version 1.
export const doorVersion = (req) => (req.headers.get('kohsi-door') === '2' ? 2 : 1);
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // a function takes 6 MB; base64 adds a third
const DRAFT_DAYS = 7;
const PREVIEW_SECONDS = 3600;
const HEX32 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// --- the token -----------------------------------------------------------------

// '' when the door is off. 32 bytes are 43 base64 characters or 64 hex ones.
export function doorToken() {
  const t = siteEnv('KOHSI_TOKEN').trim();
  if (!t) return '';
  const strong = /^[A-Za-z0-9+/_-]{43,200}={0,2}$/.test(t) && !/^[0-9a-f]{1,63}$/i.test(t) && new Set(t).size >= 10;
  if (strong) return t;
  console.error(`[${config.slug}] ${config.envPrefix}_KOHSI_TOKEN is too weak (needs 32 random bytes); the door stays shut`);
  return '';
}

// Both sides are hashed first, so the compare takes the same time whatever was sent.
export function tokenMatches(req, token = doorToken()) {
  const m = /^Bearer ([^\s]{1,300})$/.exec(req.headers.get('authorization') || '');
  const hash = (v) => crypto.createHash('sha256').update(v).digest();
  return crypto.timingSafeEqual(hash(m ? m[1] : ''), hash(token)) && Boolean(m && token);
}

// --- what the door can see -------------------------------------------------------

// Booking settings and the owner's setup ticks live in the same document; the
// door has no business there.
export const DOOR_SECTIONS = SECTIONS.filter((s) => !s.hidden && s.key !== BOOKING_SECTION);

// Why the door may not write a field, or ''. The engine's own private search
// facts (address, hours) may be written, and are never read back. A list with
// a private column is locked whole: writing it would erase what the door cannot see.
function lockReason(section, field) {
  if (field.locked) return 'locked';
  if (field.private && section.key !== SEARCH_SECTION) return 'private';
  if (field.type === 'list' && field.item.some((f) => f.private)) return 'has a private column';
  return '';
}
const writable = (section, field) => !lockReason(section, field);

// A pack may have had a section of its own called `pages` or `design`; that one stays in version 1.
const isNew = (key) => Boolean(config[key]);
const sectionsFor = (v) => (v >= 2 ? DOOR_SECTIONS : DOOR_SECTIONS.filter((s) => !(NEW_SECTIONS.includes(s.key) && isNew(s.key))));

function findField(path, v = DOOR_VERSION) {
  const [s, f] = String(path).split('.');
  const section = sectionsFor(v).find((x) => x.key === s);
  if (section && section.kind === 'pages') return section.isId(f) ? { section, field: { key: f, type: 'page', label: 'Page' } } : null;
  const field = section && section.fields.find((x) => x.key === f);
  return field ? { section, field } : null;
}

// Pages go out whole, drafts too: the door is trusted to know what waits.
export function doorContent(content, v = 1) {
  const sections = sectionsFor(v).map((s) => (s.kind === 'pages' ? { ...s, publicView: (x) => x } : s));
  return publicContent(sections, Object.fromEntries(sections.map((s) => [s.key, (content && content[s.key]) || {}])));
}

// A version 1 caller knows a photo field as the text it was.
const spoken = (f, v) => (v < 2 && f.type === 'photo' ? { ...f, type: 'text', max: f.max || 64 } : f);

function pagesSchema() {
  return { kind: 'pages', path: 'pages.<page id>', id: '^p_[a-z0-9]{4,20}$', blocks: BLOCKS, starters: STARTERS, hints: HINTS, offers: offerLists(SECTIONS), reserved: [...ROUTES, ...config.pages.reserved], max_pages: MAX_PAGES, max_blocks: MAX_BLOCKS, keep_days: KEEP_DAYS };
}

function doorSchema(v) {
  return sectionsFor(v).map(({ key, label, help, fields, kind, tz }) => ({
    key, label, ...(help ? { help } : {}), ...(kind === 'pages' ? pagesSchema() : {}), ...(tz ? { tz, places: timedChoices() } : {}),
    fields: fields.filter((f) => !f.private || key === SEARCH_SECTION).map(({ private: hidden, go, ...f }) => {
      const out = { ...spoken(f, v), ...(hidden ? { write_only: true } : {}) };
      if (f.type === 'list') out.item = f.item.filter((x) => !x.private).map((x) => spoken(x, v));
      if (f.locked && v >= 2) out.locked_by = 'hand';
      if (!writable({ key }, f)) out.locked = true;
      return out;
    }),
  }));
}

function timedChoices() {
  const p = timedPlaces(SECTIONS);
  return { fields: p.fields.map(({ value, label }) => ({ value, label })), sections: p.sections };
}

const photo = (row, i) => {
  const v = toView(row);
  return { id: row.id, position: i + 1, src: v.src, full: v.full, alt: v.alt, caption: v.caption, category: v.category, featured: v.featured, width: v.width, height: v.height, is_placeholder: v.is_placeholder };
};
export const photos = (rows) => rows.map(photo);

async function databaseReady() {
  try {
    await Promise.all([sb('/{drafts}?select=id&limit=1'), sb('/{door_calls}?select=id&limit=1'), sb('/{media}?select=removed_at&limit=1'), sb('/{revisions}?select=actor&limit=1')]);
    return true;
  } catch (err) {
    if (needsSql(err)) return false;
    throw err;
  }
}

export async function manifest(v = 1) {
  const [site, ready] = await Promise.all([loadSite(), databaseReady()]);
  const { admin, ...tokens } = config.theme;
  return {
    site: { slug: config.slug, name: siteName(), url: config.productionUrl },
    version: site.version,
    media_version: mediaVersion(site.media),
    updated_at: site.updated_at,
    schema: doorSchema(v),
    pages: (v >= 2 ? routesOf(site.content) : ROUTES).map((path) => ({ path, url: `${config.productionUrl}${path}`, ...(v >= 2 && !ROUTES.includes(path) ? { id: pageAt(site.content, path).id } : {}) })),
    media: { slots: photos(site.media), accepts: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], max_bytes: MAX_IMAGE_BYTES },
    theme: { read_only: v < 2 || !config.design, tokens, fonts: { display: config.fonts.display, body: config.fonts.body } },
    capabilities: {
      door: v,
      versions: [1, 2],
      ready, // false = the site's database still needs its update; reading works, changes do not
      draft: ready, preview: ready, publish: ready, restore: ready,
      media: { add: ready, replace: ready, update: ready, remove: ready, restore: ready },
      search: config.search,
      redirects: config.search,
      ...(v >= 2 ? { design: Boolean(config.design), layout: Boolean(config.layout), pages: Boolean(config.pages), timed: config.timed ? { tz: config.timed.tz } : false, look: config.themes ? config.themes.field : null } : {}),
      signing: { context: 'kohsi-publish-v1', required: publishLocked(), keys: publishKeys().map((k) => ({ id: k.id, type: k.type })) },
    },
  };
}

// --- who asked --------------------------------------------------------------------

// The history line. Always starts with Kohsi, whatever the caller wrote.
export function actorLine(askedBy) {
  const who = [...String(askedBy == null ? '' : askedBy)].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c)).join('').replace(/\s+/g, ' ').trim().slice(0, 80);
  return who ? `Kohsi, asked by ${who}` : 'Kohsi';
}

// --- calls: once each ---------------------------------------------------------------

const insertCall = async (id, request) =>
  (await sb('/{door_calls}', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=representation', body: { id, request } })) || [];
const callPath = (id) => `/{door_calls}?id=eq.${encodeURIComponent(id)}`;

// Runs a change at most once per idempotency key. A repeat with the same key
// gets the first answer; the same key for something else is refused. A change
// that failed frees its key.
export async function once(key, request, run) {
  if (key === null) return run();
  const id = `key:${key}`;
  const print = sha256Hex(canonicalJson(request));
  if (!(await insertCall(id, print)).length) {
    const row = ((await sb(`${callPath(id)}&select=request,response,created_at`)) || [])[0];
    if (row && row.request !== print) throw failure(422, 'That idempotency key was used for a different change.', { code: 'key_reused' });
    if (row && row.response) return { ...row.response, replayed: true };
    const busy = () => failure(409, 'That change is being made right now.', { code: 'in_progress' });
    if (!row || Date.now() - Date.parse(row.created_at) < 60000) throw busy();
    // The first try died without an answer. One retry takes over.
    const mine = await sb(`${callPath(id)}&created_at=eq.${encodeURIComponent(row.created_at)}`, { method: 'PATCH', prefer: 'return=representation', body: { created_at: new Date().toISOString() } });
    if (!mine || !mine.length) throw busy();
  }
  let response;
  try {
    response = await run();
  } catch (err) {
    await sb(callPath(id), { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
    throw err;
  }
  await sb(callPath(id), { method: 'PATCH', prefer: 'return=minimal', body: { response } }).catch((err) => console.warn('door call not recorded:', err.message));
  return response;
}

// Checks the signature (lib/door-sign.mjs), spends it, and runs the change. A
// refusal that certainly changed nothing gives the approval back.
export async function approved({ signature, action, change, base }, run) {
  const s = checkSignature({ signature, action, change: typeof change === 'string' ? change : changeHash(change), base });
  if (s.replayId && !(await insertCall(s.replayId, action)).length) throw failure(409, 'That approval was already used. Approve the change again.', { code: 'signature_replayed' });
  try {
    return { ...(await run()), signed: s.signed };
  } catch (err) {
    if (s.replayId && err.status >= 400 && err.status < 500) await sb(callPath(s.replayId), { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
    throw err;
  }
}

// --- drafts --------------------------------------------------------------------------

const DRAFT_COLS = 'id,created_at,expires_at,base,set,hash,actor,target_version,published_at';
const draftPath = (id) => `/{drafts}?id=eq.${encodeURIComponent(id)}`;

export async function readDraft(id) {
  const rows = HEX32.test(String(id)) ? await sb(`${draftPath(id)}&select=${DRAFT_COLS}`) : null;
  const row = rows && rows[0];
  if (!row || Date.parse(row.expires_at) < Date.now()) throw failure(404, 'That draft is not here any more. Make it again.', { code: 'no_draft' });
  return row;
}

const valuesAt = (doc, set) => Object.fromEntries(Object.keys(set).map((p) => { const [s, f] = p.split('.'); return [p, doc[s][f]]; }));
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
// Text a jsonb column cannot hold: NUL, or half of an emoji.
const unstorable = (v) => /\\u0000|\\ud[89a-f][0-9a-f]{2}/i.test(JSON.stringify(v));

function assertPaths(set, v) {
  if (!set || typeof set !== 'object' || Array.isArray(set)) throw failure(400, 'set must be an object of "<section>.<field>": value', { code: 'bad_set' });
  for (const path of Object.keys(set)) {
    const hit = findField(path, v);
    if (!hit || path.split('.').length !== 2) throw failure(400, `There is no field ${path.slice(0, 80)} on this site.`, { code: 'unknown_field', path: path.slice(0, 80) });
    if (hit.field.locked) throw failure(403, `${path} is locked. Only HAND can change it.`, { code: 'locked_field', path });
    if (!writable(hit.section, hit.field)) throw failure(403, `${path} is changed in the site’s own editor: it ${lockReason(hit.section, hit.field) === 'private' ? 'is private' : 'has a private column'}.`, { code: 'locked_field', path });
  }
}

// Applies a set through the sanitizer until it no longer changes: cutting a
// long text can leave a space at the end that a second pass would trim.
function applySet(current, set) {
  const once1 = sanitize(applyPaths(SECTIONS, current, set), current);
  return sanitize(applyPaths(SECTIONS, current, valuesAt(once1, set)), current);
}

// Photos a change names that the site does not have.
function missingPhotos(next, set, ids) {
  const out = [];
  const look = (fields, v, path) => {
    for (const f of fields) {
      const x = v && v[f.key];
      if (f.type === 'photo' && x && !ids.includes(x)) out.push({ path, message: 'That photo is not one of the site’s photos.' });
      if (f.type === 'list' && Array.isArray(x)) x.forEach((r) => look(f.item, r, path));
    }
  };
  for (const path of Object.keys(set)) {
    const [s, k] = path.split('.');
    if (s === SEARCH_SECTION) continue; // checkSearch says it in its own words
    const { section, field } = findField(path);
    if (section.kind !== 'pages') { look([field], next[s], path); continue; }
    const page = next[s][k];
    if (!page || page.status === 'deleted') continue;
    look([{ key: 'share', type: 'photo' }], page, path);
    page.blocks.forEach((b) => look(BLOCKS[b.type].fields, b, path));
  }
  return out;
}

// as: 'owner' = an owner said yes to this, so a page may go live and be
// deleted; anyone else's page waits for the owner (lib/pages.mjs).
export async function createDraft({ set, base, askedBy, as, v = 1 }, origin) {
  assertPaths(set, v);
  if (as !== undefined && as !== 'owner' && as !== 'editor') throw failure(400, 'as is owner or editor.', { code: 'bad_as' });
  const site = await loadSite();
  if (base !== undefined && base !== site.version) throw conflict(site.version, 'Someone else changed the page. Read it again.');
  let next = applySet(site.content, set);
  if (config.pages) {
    next = sanitize(settlePages(next, site.content, { role: as || 'editor', name: String(askedBy || '').slice(0, 80) }), next);
    // A new address takes the page's search settings along.
    if (next[SEARCH_SECTION] && !same(next[SEARCH_SECTION].pages, site.content[SEARCH_SECTION].pages)) set = { ...set, [`${SEARCH_SECTION}.pages`]: next[SEARCH_SECTION].pages };
  }
  const clean = valuesAt(next, set);
  if (unstorable(clean)) throw failure(400, 'There is a character in the text that cannot be saved.', { code: 'bad_text' });
  const ids = site.media.map((m) => m.id);
  const lost = missingPhotos(next, set, ids);
  if (lost.length) throw failure(400, lost[0].message, { code: 'bad_photo', problems: lost });
  checkDocument(next, site.content, ids);
  if (same(next, site.content)) throw failure(400, 'The site already says that. There is nothing to change.', { code: 'nothing_to_change' });
  const rows = await sb('/{drafts}', {
    method: 'POST',
    prefer: 'return=representation',
    body: { base: site.version, set: clean, hash: changeHash(clean), actor: actorLine(askedBy), expires_at: new Date(Date.now() + DRAFT_DAYS * 86400000).toISOString() },
  });
  return describeDraft(rows[0], site, origin, set);
}

// A page may be sent in part: only what was sent counts as tidied.
const sentPart = (path, sent, after) => (path.startsWith(`${PAGES_SECTION}.`) ? Object.fromEntries(Object.keys(sent).map((k) => [k, after[k]])) : after);

// A draft as the caller sees it: what each field says now and would say. The
// value of a write-only field is never repeated.
export function describeDraft(draft, site, origin, sent) {
  const hidden = (p) => Boolean(findField(p) && findField(p).field.private);
  const changes = Object.entries(draft.set).map(([path, after]) => {
    if (hidden(path)) return { path, write_only: true };
    const before = valuesAt(site.content, { [path]: 1 })[path] ?? null;
    return { path, before, after, changed: !same(before, after), ...(sent && !same(sent[path], sentPart(path, sent[path], after)) ? { adjusted: true } : {}) };
  });
  return {
    draft: {
      id: draft.id, base: draft.base, hash: draft.hash, created_at: draft.created_at, expires_at: draft.expires_at, published_at: draft.published_at || null,
      set: Object.fromEntries(Object.entries(draft.set).filter(([p]) => !hidden(p))),
      changes,
      stale: !draft.published_at && draft.base !== site.version,
    },
    preview: { ...previewLink(draft.id, origin), ...previewPages(draft, origin) },
  };
}

export async function publishDraft({ id, base, askedBy, signature }) {
  if (typeof base !== 'string') throw failure(400, 'Send the version the draft was made against as base.', { code: 'base_required' });
  const draft = await readDraft(id);
  const done = (version, revision) => ({ ok: true, draft: draft.id, version, revision });
  if (draft.published_at) throw failure(409, 'That draft is already live.', { code: 'already_published' });
  const { version } = await readStored();
  // A first try that landed and died before it could answer.
  if (draft.target_version && draft.target_version === version && version !== draft.base) {
    await sb(draftPath(id), { method: 'PATCH', prefer: 'return=minimal', body: { published_at: new Date().toISOString() } });
    return { ...done(version, null), signed: publishLocked() }; // behind the lock nothing lands unsigned
  }
  if (base !== draft.base || base !== version) throw conflict(version, 'The page changed since the preview. Nothing was published.');
  return approved({ signature, action: 'publish', change: draft.hash, base }, async () => {
    const r = await publishContent({
      base,
      actor: askedBy === undefined ? draft.actor : actorLine(askedBy),
      strict: true,
      role: 'owner',
      settled: true, // who may do what with a page was decided when the draft was made
      build: (current) => {
        const next = sanitize(applyPaths(SECTIONS, current, draft.set), current);
        if (changeHash(valuesAt(next, draft.set)) !== draft.hash) throw failure(409, 'The site’s fields changed since the preview. Make the change again.', { code: 'stale_draft', version });
        return next;
      },
      beforeWrite: (target) => sb(draftPath(id), { method: 'PATCH', prefer: 'return=minimal', body: { target_version: target } }),
    });
    await sb(draftPath(id), { method: 'PATCH', prefer: 'return=minimal', body: { published_at: new Date().toISOString() } }).catch((err) => console.warn('draft not closed:', err.message));
    return done(r.version, r.revision);
  });
}

// An older version of the words, laid over the page as it is: only the fields
// the door may write go back. Booking settings and private fields stay.
export function restoredOver(current, snapshot) {
  const out = { ...current };
  for (const s of DOOR_SECTIONS) {
    if (s.kind === 'pages') { out[s.key] = restorePages(current[s.key], (snapshot && snapshot[s.key]) || {}); continue; }
    out[s.key] = { ...current[s.key] };
    for (const f of s.fields) {
      const old = snapshot && snapshot[s.key] && snapshot[s.key][f.key];
      if (old !== undefined && writable(s, f)) out[s.key][f.key] = old;
    }
  }
  return out;
}

// --- the private preview ----------------------------------------------------------------

// Signed with a key made from the door's token, so closing the door or
// changing the token ends every link, and a link says nothing about sessions.
function previewSignature(id, exp, token = doorToken()) {
  const key = Buffer.from(crypto.hkdfSync('sha256', token, config.slug, 'kohsi-preview:v1', 32));
  return crypto.createHmac('sha256', key).update(`${id}.${exp}`).digest('base64url');
}

export function previewLink(id, origin, now = Date.now()) {
  const exp = Math.floor(now / 1000) + PREVIEW_SECONDS;
  return { url: `${origin}/api/kohsi/preview?draft=${id}&exp=${exp}&sig=${previewSignature(id, exp)}`, expires_at: new Date(exp * 1000).toISOString() };
}

// The pages a draft changes, each with its own preview address.
function previewPages(draft, origin) {
  const pages = Object.entries(draft.set).filter(([p, v]) => p.startsWith(`${PAGES_SECTION}.`) && v && v.status !== 'deleted');
  return pages.length ? { pages: pages.map(([p, v]) => ({ id: p.split('.')[1], path: v.slug, public: Boolean(publicPage(v)), url: `${previewLink(draft.id, origin).url}&path=${encodeURIComponent(v.slug)}` })) } : {};
}

const PRIVATE = { 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };

function note(status, title, text) {
  const res = html(status, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head><body style="font-family:system-ui;padding:2rem;max-width:34rem"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p><p><a href="/">${escapeHtml(siteName())}</a></p></body></html>`);
  for (const [k, v] of Object.entries(PRIVATE)) res.headers.set(k, v);
  return res;
}

// The draft through the site's real renderer. &path=/about opens another page.
export async function previewResponse(url, now = Date.now()) {
  const id = url.searchParams.get('draft') || '';
  const exp = url.searchParams.get('exp') || '';
  const sig = Buffer.from(url.searchParams.get('sig') || '');
  const want = Buffer.from(previewSignature(id, exp));
  if (!HEX32.test(id) || !/^\d{1,12}$/.test(exp) || sig.length !== want.length || !crypto.timingSafeEqual(sig, want)) return note(404, 'This preview link is not valid', 'Ask for a new one where you got it.');
  if (Number(exp) * 1000 < now) return note(410, 'This preview has closed', 'Preview links last an hour. Ask for a new one where you got it.');
  let draft;
  try { draft = await readDraft(id); } catch (err) { if (err.status !== 404) throw err; return note(410, 'This preview has closed', 'The draft is not here any more. Ask for a new one.'); }
  if (draft.published_at) return note(410, 'This change is live now', 'Open the site to see it.');
  const site = await loadSite();
  if (site.version !== draft.base) return note(409, 'The page changed since this preview was made', 'Ask for a new preview, so you see exactly what would go live.');
  const content = sanitize(applyPaths(SECTIONS, site.content, draft.set), site.content);
  // This site's pages, with the owner's own as they are being written.
  const match = (path) => matchRoute(path) || (config.pages ? (pageAt(content, path, { preview: true }) || {}).slug : null) || null;
  const route = match(url.searchParams.get('path') || '/');
  if (!route) return note(404, 'There is no such page', 'The preview can only show pages this site has.');
  // &at=<ISO time>: the page as it will read then (timed changes).
  const at = Date.parse(url.searchParams.get('at') || '');
  const page = await renderRoute(new Request(`${url.origin}${route}`), { load: async () => ({ ...site, content }), preview: true, now: Number.isNaN(at) ? now : at });
  const base = `/api/kohsi/preview?draft=${id}&exp=${exp}&sig=${url.searchParams.get('sig')}`;
  // Links between this site's pages stay inside the preview.
  const body = (await page.text()).replace(/href="(\/[^"#?]*)(#[^"]*)?"/g, (all, path, hash = '') => (match(path) ? `href="${escapeHtml(`${base}&path=${encodeURIComponent(match(path))}`)}${hash}"` : all));
  const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', ...PRIVATE });
  return new Response(body, { status: page.status, headers });
}

// --- housekeeping ---------------------------------------------------------------------------

export async function sweepDoor(now = Date.now()) {
  const before = (ms) => encodeURIComponent(new Date(now - ms).toISOString());
  try {
    await sb(`/{drafts}?expires_at=lt.${before(0)}`, { method: 'DELETE', prefer: 'return=minimal' });
    await sb(`/{door_calls}?created_at=lt.${before(7 * 86400000)}`, { method: 'DELETE', prefer: 'return=minimal' });
    return { ok: true };
  } catch (err) {
    if (needsSql(err)) return { ok: false, reason: 'needs-sql' };
    throw err;
  }
}
