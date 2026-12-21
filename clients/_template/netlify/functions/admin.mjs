// Editing API (session cookie required; see auth.mjs).
//
//   PUT    /api/admin/content                  { content, base? } → publish copy; base = the version the
//                                              editor was looking at, 409 + the current one when it changed
//   PATCH  /api/admin/content                  { base?, set: { '<section>.<field>': value } } → publish just those fields
//                                              (setup ticks, the Looks pick) without touching unpublished drafts
//   POST   /api/admin/preview                  form: content (JSON), path → that page as it would look, not stored
//   GET    /api/admin/revisions                → last 30 content snapshots (?kind=media | all)
//   POST   /api/admin/revisions/:id/restore    → publish an old snapshot, or put a photo list back
//   POST   /api/admin/media/upload-url         { name, type, size } → signed upload
//   POST   /api/admin/media                    register an uploaded object
//   PATCH  /api/admin/media/:id                { alt, caption, category, featured }
//   POST   /api/admin/media/:id/replace        swap in a new uploaded object, keep the slot
//   DELETE /api/admin/media/:id                hide it for 30 days (lib/media-store.mjs)
//   GET    /api/admin/media/removed            → photos removed or replaced in the last 30 days
//   POST   /api/admin/media/:id/restore        put one back
//   PUT    /api/admin/media/order              { ids }
//   POST   /api/admin/media/remove-placeholders
//   GET    /api/admin/editors                  (owner) list
//   POST   /api/admin/editors                  (owner) { email, role }
//   DELETE /api/admin/editors/:id              (owner)
//   *      /api/admin/bookings…                 the booking calendar (lib/booking-admin.mjs)
//   *      /api/admin/payments…                 connect the owner's Stripe (lib/payments.mjs)
//   *      /api/admin/keys…                     replace the site's keys (owner; lib/keys-admin.mjs)
//
// Every successful write purges the CDN cache for the home page.

import crypto from 'node:crypto';
import { createSignedUpload, objectExists, purgeSiteCache, sb } from './lib/db.mjs';
import { SECTIONS, sanitize } from './lib/site.mjs';
import { renderRoute } from './lib/render.mjs';
import { applyPaths } from './lib/sanitize.mjs';
import { failure, isHand, listRevisions, publishContent, readRevision, restored } from './lib/publish.mjs';
import { KEEP_DAYS, addMedia, daysLeft, mediaRows, removeMedia, removePlaceholders, removedRows, reorderMedia, replaceMedia, restoreMedia, restoreMediaRevision, updateMedia } from './lib/media-store.mjs';
import { loadSite, toView } from './lib/content.mjs';
import { handleError, json, readJson, requireEditor, sameOrigin } from './lib/http.mjs';
import { adminBookings } from './lib/booking-admin.mjs';
import { adminPayments } from './lib/payments.mjs';
import { adminKeys } from './lib/keys-admin.mjs';
import { loadStripeKeys } from './lib/stripe.mjs';

const ALLOWED_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' };
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UPLOAD_PATH_RE = /^uploads\/[0-9a-f-]{36}\.(jpg|png|webp|avif|gif)$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function clip(v, max) {
  const s = v == null ? '' : String(v).trim();
  return s.length > max ? s.slice(0, max) : s;
}

// `base` is the version the editor was looking at (GET /api/content). An editor
// page from before it existed sends none and is not checked.
function baseOf(body) {
  return body && typeof body.base === 'string' ? body.base : undefined;
}

const saved = async (r) => json(200, await withPurge({ ok: true, content: r.content, version: r.version }));

async function withPurge(result) {
  const purge = await purgeSiteCache();
  return { ...result, purged: purge.ok };
}

// The editor's unpublished words through the site's real renderer, for a
// signed-in editor only. A form post (content = JSON, path), so it can open in
// a frame or a new tab; nothing is stored.
async function previewPage(req, url) {
  const text = await req.text();
  if (text.length > 2 * 1024 * 1024) return json(413, { ok: false, error: 'Too long to preview' });
  const form = new URLSearchParams(text);
  let typed;
  try { typed = JSON.parse(form.get('content') || '{}'); } catch (_) { return json(400, { ok: false, error: 'Invalid JSON' }); }
  const site = await loadSite();
  const path = String(form.get('path') || '/');
  const page = await renderRoute(new Request(new URL(/^\/(?![/\\])/.test(path) ? path : '/', url.origin)), { load: async () => ({ ...site, content: sanitize(typed, site.content) }), preview: true });
  const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  return new Response(await page.text(), { status: page.status === 301 ? 404 : page.status, headers });
}

// --- media -----------------------------------------------------------------

async function uploadUrl(req) {
  const body = await readJson(req, 4096);
  const type = String(body.type || '');
  const ext = ALLOWED_TYPES[type];
  if (!ext) return json(400, { ok: false, error: 'Use a JPG, PNG, WebP, AVIF, or GIF image' });
  const size = Number(body.size) || 0;
  if (size > MAX_UPLOAD_BYTES) return json(400, { ok: false, error: 'Images must be under 15 MB' });
  const id = crypto.randomUUID();
  const path = `uploads/${id}.${ext}`;
  const signed = await createSignedUpload(path);
  return json(200, { ok: true, id, path, uploadUrl: signed.uploadUrl, token: signed.token });
}

async function uploadedFile(body) {
  const path = String(body.path || '');
  if (!UPLOAD_PATH_RE.test(path)) throw failure(400, 'Bad path');
  if (!(await objectExists(path))) throw failure(400, 'The upload did not finish. Try that photo again.');
  return { path, width: Number(body.width) || null, height: Number(body.height) || null, bytes: Number(body.bytes) || null, mime: clip(body.mime, 40) || null };
}

const withView = (row) => ({ ...row, view: toView(row) });

async function registerMedia(req, who) {
  const body = await readJson(req, 8192);
  const file = await uploadedFile(body);
  const row = await addMedia({ ...file, alt: clip(body.alt, 160), caption: clip(body.caption, 160), category: clip(body.category, 40) }, who);
  return json(200, await withPurge({ ok: true, media: withView(row) }));
}

async function replaceOne(req, id, who) {
  const body = await readJson(req, 8192);
  const file = await uploadedFile(body);
  if ('alt' in body) file.alt = clip(body.alt, 160);
  const { row, restorable } = await replaceMedia(id, file, who);
  return json(200, await withPurge({ ok: true, media: withView(row), restorable }));
}

async function patchMedia(req, id, who) {
  const body = await readJson(req, 8192);
  const patch = {};
  if ('alt' in body) patch.alt = clip(body.alt, 160);
  if ('caption' in body) patch.caption = clip(body.caption, 160);
  if ('category' in body) patch.category = clip(body.category, 40);
  if ('featured' in body) patch.featured = Boolean(body.featured);
  return json(200, await withPurge({ ok: true, media: withView(await updateMedia(id, patch, who)) }));
}

async function putOrder(req, who) {
  const body = await readJson(req, 64 * 1024);
  const ids = Array.isArray(body.ids) ? body.ids.filter((id) => UUID_RE.test(String(id))) : [];
  if (!ids.length) return json(400, { ok: false, error: 'No ids' });
  await reorderMedia(ids, who);
  return json(200, await withPurge({ ok: true }));
}

// --- editors (owner only) --------------------------------------------------

function requireOwner(editor) {
  if (editor.role !== 'owner') throw Object.assign(new Error('Owner access required'), { status: 403 });
}

async function listEditors() {
  const rows = await sb('/{editors}?select=id,email,role,created_at,last_login_at&order=created_at.asc');
  return json(200, { ok: true, editors: rows || [] });
}

async function addEditor(req, editor) {
  const body = await readJson(req, 4096);
  const email = String(body.email || '').trim().toLowerCase();
  const role = body.role === 'owner' ? 'owner' : 'editor';
  if (!EMAIL_RE.test(email) || email.length > 120) return json(400, { ok: false, error: 'Enter a valid email' });
  const existing = await sb(`/{editors}?email=ilike.${encodeURIComponent(email)}&select=id`);
  if (existing && existing.length) return json(409, { ok: false, error: 'That email can already sign in' });
  const rows = await sb('/{editors}', {
    method: 'POST',
    prefer: 'return=representation',
    body: { email, role, invited_by: editor.id },
  });
  const r = rows && rows[0];
  return json(200, { ok: true, editor: r ? { id: r.id, email: r.email, role: r.role, created_at: r.created_at } : null });
}

async function removeEditor(id, editor) {
  if (id === editor.id) return json(400, { ok: false, error: 'You cannot remove yourself' });
  const owners = await sb('/{editors}?role=eq.owner&select=id');
  const target = await sb(`/{editors}?id=eq.${id}&select=id,role`);
  if (!target || !target[0]) return json(404, { ok: false, error: 'Not found' });
  if (target[0].role === 'owner' && owners.length <= 1) return json(400, { ok: false, error: 'Keep at least one owner' });
  await sb(`/{editors}?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal' });
  return json(200, { ok: true });
}

// --- router ----------------------------------------------------------------

export default async (req) => {
  try {
    const editor = await requireEditor(req);
    if (req.method !== 'GET' && !sameOrigin(req)) return json(403, { ok: false, error: 'Cross-origin request blocked' });
    await loadStripeKeys(); // the Bookings tab and its deposit actions need the connected keys
    const url = new URL(req.url);
    const parts = url.pathname.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean);
    const [head, second, third] = parts;
    const m = req.method;
    const who = { editorId: editor.id };
    const asWho = { editorId: editor.id, name: editor.email, role: isHand(editor.email) ? 'hand' : editor.role === 'owner' ? 'owner' : 'editor' };

    if (head === 'content' && m === 'PUT') {
      const body = await readJson(req);
      return await saved(await publishContent({ build: () => body.content, base: baseOf(body), ...asWho }));
    }
    if (head === 'content' && m === 'PATCH') {
      const body = await readJson(req, 128 * 1024);
      return await saved(await publishContent({ build: (current) => applyPaths(SECTIONS, current, body.set), base: baseOf(body), ...asWho }));
    }
    if (head === 'revisions' && !second && m === 'GET') {
      const kind = url.searchParams.get('kind');
      return json(200, { ok: true, revisions: await listRevisions(['media', 'all'].includes(kind) ? kind : 'content') });
    }
    if (head === 'revisions' && second && third === 'restore' && m === 'POST') {
      const rev = await readRevision(second);
      if (!rev) return json(404, { ok: false, error: 'Revision not found' });
      if (rev.kind === 'media') {
        const r = await restoreMediaRevision(rev.snapshot, who);
        return json(200, await withPurge({ ok: true, ...r }));
      }
      const body = await readJson(req, 4096);
      return await saved(await publishContent({ build: (current) => restored(current, rev.snapshot), base: baseOf(body), ...asWho, restoring: true }));
    }

    if (head === 'preview' && m === 'POST') return await previewPage(req, url);

    if (head === 'media') {
      if (second === 'upload-url' && m === 'POST') return await uploadUrl(req);
      if (!second && m === 'POST') return await registerMedia(req, who);
      if (second === 'order' && m === 'PUT') return await putOrder(req, who);
      if (second === 'removed' && m === 'GET') {
        const gone = removedRows(await mediaRows());
        return json(200, { ok: true, keep_days: KEEP_DAYS, media: gone.map((row) => ({ ...withView(row), days_left: daysLeft(row) })) });
      }
      if (second === 'remove-placeholders' && m === 'POST') {
        await removePlaceholders(who);
        return json(200, await withPurge({ ok: true }));
      }
      if (second && UUID_RE.test(second) && third === 'replace' && m === 'POST') return await replaceOne(req, second, who);
      if (second && UUID_RE.test(second) && third === 'restore' && m === 'POST') {
        await restoreMedia(second, who);
        return json(200, await withPurge({ ok: true }));
      }
      if (second && UUID_RE.test(second) && !third && m === 'PATCH') return await patchMedia(req, second, who);
      if (second && UUID_RE.test(second) && !third && m === 'DELETE') {
        const r = await removeMedia(second, who);
        return json(200, await withPurge({ ok: true, ...r }));
      }
    }

    if (head === 'editors') {
      requireOwner(editor);
      if (!second && m === 'GET') return await listEditors();
      if (!second && m === 'POST') return await addEditor(req, editor);
      if (second && UUID_RE.test(second) && m === 'DELETE') return await removeEditor(second, editor);
    }

    if (head === 'bookings') {
      const url2 = url;
      return await adminBookings(req, editor, parts.slice(1), url2);
    }

    if (head === 'payments') return await adminPayments(req, editor, parts.slice(1));
    if (head === 'keys') return await adminKeys(req, editor, parts.slice(1));

    if (head === 'site' && m === 'GET') {
      const site = await loadSite();
      return json(200, { ok: true, ...site });
    }

    return json(404, { ok: false, error: 'Unknown endpoint' });
  } catch (err) {
    return handleError(err);
  }
};

export const config = { path: '/api/admin/*' };
