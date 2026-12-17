// /api/kohsi/* — the door Kohsi uses to read, preview, publish and undo on
// this site. It does not exist (404) until <PREFIX>_KOHSI_TOKEN is set. Every
// call but the preview page carries "Authorization: Bearer <token>"; cookies
// are never read and no CORS header is ever sent.
//
//   GET    manifest            what this site has and what the door can do
//   GET    content             the words and photos as they are live
//   ("Kohsi-Door: 2" adds pages, design, layout and timed changes; without it, version 1)
//   POST   draft               { set, base?, asked_by?, as? } → a draft and its private preview address
//   GET    draft/:id           the draft again, with a fresh preview address
//   GET    preview?draft&exp&sig[&path]   the page itself (the signed link is the key)
//   POST   publish             { draft, base, idempotency_key, asked_by?, signature? }
//   GET    revisions           the last 30 versions, and the photos that can come back
//   POST   restore             { revision, base, … } or { media, … }, idempotency_key
//   POST   media               { data, alt, caption?, category?, replace?, base?, … } image bytes as base64
//   PATCH  media/:id           { alt?, caption?, category?, featured?, base?, … }
//   DELETE media/:id           { base?, … } hidden for 30 days
//
// It reaches the content document, the photos and their history, and its own
// two tables. Never editors, sign-in, keys, payments or bookings; the booking
// settings inside the content document are left out too (lib/door.mjs).
// Signed publishing: lib/door-sign.mjs. Errors: { ok: false, error, code }.

import { deleteObjects, dbConfigured, needsSql, purgeSiteCache, sb, uploadObject } from './lib/db.mjs';
import { loadSite } from './lib/content.mjs';
import { clientIp, handleError, json, readJson } from './lib/http.mjs';
import { failure, publishContent, readRevision } from './lib/publish.mjs';
import { addMedia, daysLeft, mediaRows, removeMedia, removedRows, replaceMedia, restoreMedia, restoreMediaRevision, updateMedia } from './lib/media-store.mjs';
import { cleanImage } from './lib/image-bytes.mjs';
import { contentVersion, mediaVersion, sha256Hex } from './lib/version.mjs';
import { MAX_IMAGE_BYTES, actorLine, approved, createDraft, describeDraft, doorContent, doorToken, manifest, once, photos, doorVersion, previewResponse, publishDraft, readDraft, restoredOver, tokenMatches } from './lib/door.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY_MAX = 256 * 1024;
const MEDIA_BODY_MAX = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 16 * 1024;

const clip = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

// --- rate limit ------------------------------------------------------------------
// Netlify counts per address (config below). This second count is per running
// function and needs no platform: it stops a runaway caller and a guesser.
const counts = new Map();
export function tooMany(key, limit, now = Date.now()) {
  const minute = Math.floor(now / 60000);
  if (counts.size > 500) counts.clear();
  const c = counts.get(key);
  if (!c || c.minute !== minute) { counts.set(key, { minute, n: 1 }); return false; }
  c.n += 1;
  return c.n > limit;
}
export const resetLimits = () => counts.clear();
const slowDown = () => json(429, { ok: false, error: 'Too many requests. Try again in a minute.', code: 'slow_down' }, { 'Retry-After': '60' });

// --- helpers ---------------------------------------------------------------------

async function body(req, max = BODY_MAX) {
  if (Number(req.headers.get('content-length')) > max) throw failure(413, 'That is too much to send at once.', { code: 'too_large' });
  const b = await readJson(req, max);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw failure(400, 'Send a JSON object.', { code: 'bad_body' });
  return b;
}

// The key that makes a repeat harmless: the Idempotency-Key header or the body.
function keyOf(req, b, required = true) {
  const key = String(req.headers.get('idempotency-key') || b.idempotency_key || '');
  if (!key && !required) return null;
  if (!/^[\w.:-]{8,120}$/.test(key)) throw failure(400, 'Send an idempotency_key (8 to 120 letters, digits, . : _ -), a new one for each change.', { code: 'key_required' });
  return key;
}

async function live(result) {
  const purge = await purgeSiteCache();
  return { ...result, purged: purge.ok };
}

const who = (b) => ({ editorId: null, actor: actorLine(b.asked_by), strict: true, ...(typeof b.base === 'string' ? { base: b.base } : {}) });

async function mediaAnswer(extra) {
  const rows = (await mediaRows()).filter((r) => !r.removed_at);
  return live({ ok: true, ...extra, media: photos(rows), media_version: mediaVersion(rows) });
}

// --- routes ----------------------------------------------------------------------

async function getContent(v) {
  const site = await loadSite();
  return { ok: true, version: site.version, updated_at: site.updated_at, source: site.source, content: doorContent(site.content, v), media: photos(site.media), media_version: mediaVersion(site.media) };
}

async function getRevisions() {
  const [site, rows, media] = await Promise.all([
    loadSite(),
    sb('/{revisions}?select=id,created_at,kind,editor_id,actor,snapshot&order=created_at.desc,id.desc&limit=30'),
    mediaRows(),
  ]);
  let seen = false;
  const revisions = (rows || []).map((r) => {
    const version = r.kind === 'content' ? contentVersion(r.snapshot) : undefined;
    const current = version === site.version && !seen;
    if (current) seen = true;
    // Who signs in to the editor is not the door's to know: no address, no id.
    return { id: String(r.id), kind: r.kind, created_at: r.created_at, by: r.actor || (r.editor_id ? 'Someone in the site’s editor' : ''), ...(version ? { version, current } : {}) };
  });
  const gone = removedRows(media);
  return { ok: true, version: site.version, revisions, removed_photos: photos(gone).map((p, i) => ({ ...p, position: undefined, removed_at: gone[i].removed_at, days_left: daysLeft(gone[i]) })) };
}

async function restore(req) {
  const b = await body(req);
  const key = keyOf(req, b);
  const { signature, idempotency_key: _, ...request } = b;
  if (b.media !== undefined) {
    if (!UUID_RE.test(String(b.media))) throw failure(404, 'Image not found', { code: 'not_found' });
    return once(key, { action: 'restore', request }, () => approved({ signature, action: 'media.restore', change: { media: b.media }, base: b.base }, async () => {
      await restoreMedia(b.media, who(b));
      return mediaAnswer();
    }));
  }
  if (typeof b.base !== 'string') throw failure(400, 'Send the version you are looking at as base.', { code: 'base_required' });
  return once(key, { action: 'restore', request }, async () => {
    const rev = await readRevision(b.revision);
    if (!rev) throw failure(404, 'That version is not here.', { code: 'not_found' });
    if (rev.kind === 'media') {
      return approved({ signature, action: 'restore', change: { revision: String(rev.id) }, base: b.base }, async () => mediaAnswer(await restoreMediaRevision(rev.snapshot, who(b))));
    }
    return approved({ signature, action: 'restore', change: { revision: String(rev.id), version: contentVersion(rev.snapshot) }, base: b.base }, async () => {
      const r = await publishContent({ base: b.base, actor: actorLine(b.asked_by), strict: true, role: 'owner', restoring: true, build: (current) => restoredOver(current, rev.snapshot) });
      return live({ ok: true, version: r.version, revision: r.revision });
    });
  });
}

function imageBytes(data) {
  const s = typeof data === 'string' ? data : '';
  if (!s || s.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) throw failure(400, 'Send the photo’s bytes as base64 in data.', { code: 'bad_data' });
  const bytes = Buffer.from(s, 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) throw failure(413, 'Photos through this door must be under 4 MB.', { code: 'too_large' });
  return bytes;
}

async function addPhoto(req) {
  const b = await body(req, MEDIA_BODY_MAX);
  const key = keyOf(req, b);
  const alt = clip(b.alt, 160);
  if (!alt) throw failure(400, 'Say in a few words what the photo shows (alt).', { code: 'alt_required' });
  const replace = b.replace === undefined || b.replace === null ? '' : String(b.replace);
  if (replace && !UUID_RE.test(replace)) throw failure(404, 'Image not found', { code: 'not_found' });
  const sent = imageBytes(b.data);
  const clean = cleanImage(sent);
  const words = { alt, caption: clip(b.caption, 160), category: clip(b.category, 40) };
  const change = { ...words, replace, sha256: sha256Hex(sent) };
  return once(key, { action: 'media.add', change, base: b.base ?? null }, () => approved({ signature: b.signature, action: 'media.add', change, base: b.base }, async () => {
    const path = `uploads/${crypto.randomUUID()}.${clean.ext}`;
    const file = { path, width: clean.width, height: clean.height, bytes: clean.bytes.length, mime: clean.type };
    await uploadObject(path, clean.bytes, clean.type);
    let row;
    try {
      row = replace ? (await replaceMedia(replace, { ...file, alt }, who(b))).row : await addMedia({ ...file, ...words }, who(b));
    } catch (err) {
      await deleteObjects([path]).catch(() => {});
      throw err;
    }
    return mediaAnswer({ id: row.id });
  }));
}

async function changePhoto(req, id) {
  const b = await body(req);
  const set = {};
  if ('alt' in b) {
    set.alt = clip(b.alt, 160);
    if (!set.alt) throw failure(400, 'Say in a few words what the photo shows (alt).', { code: 'alt_required' });
  }
  if ('caption' in b) set.caption = clip(b.caption, 160);
  if ('category' in b) set.category = clip(b.category, 40);
  if ('featured' in b) {
    if (b.featured !== true) throw failure(400, 'To change the featured photo, set featured to true on the new one.', { code: 'bad_featured' });
    set.featured = true;
  }
  if (!Object.keys(set).length) throw failure(400, 'Nothing to change.', { code: 'nothing_to_change' });
  const change = { id, set };
  return once(keyOf(req, b, false), { action: 'media.update', change, base: b.base ?? null }, () => approved({ signature: b.signature, action: 'media.update', change, base: b.base }, async () => {
    await updateMedia(id, set, who(b));
    return mediaAnswer({ id });
  }));
}

async function removePhoto(req, id) {
  const b = await body(req);
  return once(keyOf(req, b, false), { action: 'media.remove', id, base: b.base ?? null }, () => approved({ signature: b.signature, action: 'media.remove', change: { id }, base: b.base }, async () => {
    const r = await removeMedia(id, who(b));
    return mediaAnswer({ id, ...r });
  }));
}

async function publish(req) {
  const b = await body(req);
  const key = keyOf(req, b);
  return once(key, { action: 'publish', draft: b.draft, base: b.base }, async () => live(await publishDraft({ id: b.draft, base: b.base, askedBy: b.asked_by, signature: b.signature })));
}

// --- router ------------------------------------------------------------------------

const nothingHere = () => json(404, { ok: false, error: 'Unknown endpoint' });

export default async (req) => {
  try {
    if (!doorToken()) return nothingHere();
    const url = new URL(req.url);
    const [head, id, extra] = url.pathname.replace(/^\/api\/kohsi\/?/, '').split('/').filter(Boolean);
    const m = req.method;
    const ip = clientIp(req) || 'unknown';

    if (head === 'preview' && !id && m === 'GET') {
      if (tooMany(`preview:${ip}`, 60)) return slowDown();
      if (!dbConfigured()) return nothingHere();
      return await previewResponse(url);
    }

    if (!tokenMatches(req)) return tooMany(`bad:${ip}`, 10) ? slowDown() : json(401, { ok: false, error: 'Not allowed', code: 'bad_token' });
    if (tooMany('calls', 120)) return slowDown();
    if (!dbConfigured()) return json(503, { ok: false, error: 'This site has no database yet.', code: 'no_database' });
    if (extra) return nothingHere();

    if (m === 'GET' && !id) {
      if (head === 'manifest') return json(200, { ok: true, ...(await manifest(doorVersion(req))) });
      if (head === 'content') return json(200, await getContent(doorVersion(req)));
      if (head === 'revisions') return json(200, await getRevisions());
    }
    if (head === 'draft' && id && m === 'GET') {
      const draft = await readDraft(id);
      return json(200, { ok: true, ...describeDraft(draft, await loadSite(), url.origin) });
    }
    if (m === 'POST' && !id) {
      if (head === 'draft') {
        const b = await body(req);
        return json(201, { ok: true, ...(await createDraft({ set: b.set, base: b.base, askedBy: b.asked_by, as: b.as, v: doorVersion(req) }, url.origin)) });
      }
      if (head === 'publish') return json(200, await publish(req));
      if (head === 'restore') return json(200, await restore(req));
      if (head === 'media') return json(200, await addPhoto(req));
    }
    if (head === 'media' && id && UUID_RE.test(id)) {
      if (m === 'PATCH') return json(200, await changePhoto(req, id.toLowerCase()));
      if (m === 'DELETE') return json(200, await removePhoto(req, id.toLowerCase()));
    }
    return nothingHere();
  } catch (err) {
    if (needsSql(err)) return json(503, { ok: false, error: 'This site’s database needs its update before Kohsi can change anything.', code: 'needs_sql' });
    return handleError(err);
  }
};

export const config = {
  path: '/api/kohsi/*',
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
