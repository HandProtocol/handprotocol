// /3dland/: a private page, shown only to the people on the team list's allow-list.
//
// The files are never part of the public site. `scripts/publish-mhh.sh` copies them from a folder
// outside git into the deploy as `land3d-files/`, bundled with this function alone, and this
// function hands one out only to a signed-in person. Sign-in is the team list's own
// (netlify/functions/todo.mjs): the same emailed one-time link, the same `mh_todo` cookie, the same
// allow-list in MH_TODO_PEOPLE. Anyone else gets the sign-in page and nothing more.
//
// Env: MH_TODO_PEOPLE, MH_TODO_SESSION_SECRET (both read exactly as todo.mjs reads them).
//
// Under the page, for signed-in people only (JSON; anything that changes data must come from this site):
//   GET    /3dland/api/together          → { me, walk, notes }: who you are, and how to join the shared walk
//   GET    /3dland/api/notes             → { notes }
//   PUT    /3dland/api/notes/:id         { text, kind, status, room, roomName, point, on, view, made, edited, photo, deleted }
//   PUT    /3dland/api/notes/:id/photo   (image/jpeg body)     GET the same address reads it back
//
// "Walking together" is a Supabase Realtime channel on HAND's project. Nothing is stored: the pages relay
// camera poses to each other. This function never sends the service key to a browser. It hands a signed-in
// person the project's public key and a room name that changes every day and cannot be worked out from
// the page (an HMAC keyed with the session secret). The page may then open one WebSocket to that host,
// which is the only address besides this site that the Content-Security-Policy lets it reach.
//
// Env for these (all optional; unset = the feature is off and the page keeps to itself):
//   LAND3D_REALTIME_KEY         HAND's Supabase anon/publishable key (public by design). Turns the walk on.
//   SUPABASE_URL                already set for /todo; the realtime host is taken from it
//   LAND3D_NOTES=1              notes are kept in command.land3d_notes (migration 071) through
//   SUPABASE_SERVICE_ROLE_KEY   the service role. Unset: each browser keeps its own notes.
//   LAND3D_NOTE_PHOTOS=1        note photos go to the private storage bucket `land3d-notes`
//   LAND3D_REALTIME_JWT_SECRET  optional harder lock: also sign a 10-minute token for a private channel
//                               (needs the policy at the foot of migration 071; see the notes there)

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const config = { path: ['/3dland', '/3dland/*'] };

const COOKIE = 'mh_todo';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TYPES = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8', json: 'application/json', glb: 'model/gltf-binary',
  gltf: 'model/gltf+json', bin: 'application/octet-stream', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', ttf: 'font/ttf', woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
};
// Big files that only change with a new publish: the phone keeps them for a day.
const KEEP = new Set(['glb', 'gltf', 'bin', 'jpg', 'jpeg', 'png', 'webp', 'ttf', 'woff2']);

const SAFE = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};
// The page loads only its own files. The one other address it may reach is the realtime host, by
// WebSocket only, and only when walking together is switched on (LAND3D_REALTIME_KEY).
export function csp() {
  const rt = realtime();
  return `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' data: blob:${rt ? ` ${rt.origin}` : ''}; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
}

// --- who is asking (the same check as todo.mjs) ------------------------------------------

function allowed(email) {
  return String(process.env.MH_TODO_PEOPLE || '')
    .split(',')
    .map((entry) => entry.slice(entry.lastIndexOf(':') + 1).trim().toLowerCase())
    .filter((e) => EMAIL_RE.test(e))
    .includes(String(email || '').toLowerCase());
}

function sessionEmail(req) {
  const secret = process.env.MH_TODO_SESSION_SECRET || '';
  if (secret.length < 32) return null; // not set up = nobody gets in
  const raw = String(req.headers.get('cookie') || '').split(';').map((p) => p.trim()).find((p) => p.startsWith(`${COOKIE}=`));
  if (!raw) return null;
  let token;
  try { token = decodeURIComponent(raw.slice(COOKIE.length + 1)); } catch { return null; }
  const dot = token.lastIndexOf('.');
  if (dot < 1 || token.length > 600) return null;
  const payload = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(payload).digest('base64url'));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const [email, exp] = Buffer.from(payload, 'base64url').toString('utf8').split('|');
  if (!email || !/^\d+$/.test(exp || '') || Number(exp) * 1000 < Date.now()) return null;
  return allowed(email) ? email : null;
}

// --- walking together ------------------------------------------------------------------------

const DAY = 86400000;
const TURN = 10 * 3600000; // the room changes at 10:00 UTC (4 or 5 am in Texas), never during an evening call

// The realtime host, from SUPABASE_URL. null = walking together is off.
function realtime() {
  const key = String(process.env.LAND3D_REALTIME_KEY || '').trim();
  let u; try { u = new URL(String(process.env.SUPABASE_URL || '')); } catch { return null; }
  if (!key || !/^https?:$/.test(u.protocol)) return null;
  const origin = `${u.protocol === 'http:' ? 'ws' : 'wss'}://${u.host}`;
  return { key, origin, url: `${origin}/realtime/v1` };
}

// Today's room: the same for everyone signed in, different tomorrow, and not guessable without the secret.
export function roomFor(now = Date.now()) {
  const secret = process.env.MH_TODO_SESSION_SECRET || '';
  if (secret.length < 32) return null;
  const day = Math.floor((now - TURN) / DAY);
  return { room: `land3d-${crypto.createHmac('sha256', secret).update(`land3d-room|${day}`).digest('hex').slice(0, 32)}`, until: (day + 1) * DAY + TURN };
}

// The name on the allow-list ("Maria:maria@…" → "Maria"). The email itself never goes to the page.
function nameOf(email) {
  for (const entry of String(process.env.MH_TODO_PEOPLE || '').split(',')) {
    const cut = entry.lastIndexOf(':');
    if (cut > 0 && entry.slice(cut + 1).trim().toLowerCase() === String(email).toLowerCase()) return entry.slice(0, cut).trim().slice(0, 40) || 'Guest';
  }
  return 'Guest';
}

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function signToken(secret, claims) {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}`;
  return `${head}.${crypto.createHmac('sha256', secret).update(head).digest('base64url')}`;
}

function together(email, now = Date.now()) {
  const rt = realtime(), r = roomFor(now);
  let walk = null;
  if (rt && r) {
    walk = { url: rt.url, key: rt.key, room: r.room, until: r.until };
    const secret = process.env.LAND3D_REALTIME_JWT_SECRET || '';
    if (secret.length >= 32) {
      const exp = Math.floor(now / 1000) + 600;
      walk.token = signToken(secret, { role: 'authenticated', aud: 'authenticated', iat: Math.floor(now / 1000), exp, land3d_room: r.room });
      walk.tokenUntil = exp * 1000;
    }
  }
  return json(200, { me: { name: nameOf(email) }, walk, notes: { saved: notesOn(), photos: notesOn() && process.env.LAND3D_NOTE_PHOTOS === '1' } });
}

// --- notes on places -------------------------------------------------------------------------

const KINDS = ['Plumbing', 'Electrical', 'Cabinets', 'Appliances', 'Finish', 'Question', 'Idea', 'Fix on site'];
const STATUSES = ['open', 'decided', 'done'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BUCKET = 'land3d-notes';
const MAX_PHOTO = 1500000;

const notesOn = () => process.env.LAND3D_NOTES === '1' && !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...SAFE, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Cookie' } });
const fail = (status, message) => Object.assign(new Error(message), { status });
const nums = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => Number.isFinite(v));
const text = (v, max) => String(v ?? '').trimEnd().slice(0, max);

// Supabase with the service role, from this function only. `path` starts with /rest/v1 or /storage/v1.
async function sb(path, { method = 'GET', body, headers = {} } = {}) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const raw = body instanceof Uint8Array;
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Accept-Profile': 'command', 'Content-Profile': 'command', ...(raw ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  if (!res.ok && !(method === 'GET' && res.status === 404)) {
    const detail = await res.text().catch(() => '');
    throw fail(500, `supabase ${method} ${path.split('?')[0]} → ${res.status}: ${detail.slice(0, 200)}`);
  }
  return res;
}

// What the page sends → a row. Throws a 400 with a plain line if it cannot be a note.
function toRow(id, n, who, had) {
  const body = text(n.text, 2000);
  if (!body.trim() && !n.deleted) throw fail(400, 'A note needs some words.');
  if (n.point != null && !(nums(n.point, 3) && n.point.every((v) => Math.abs(v) < 5000))) throw fail(400, 'That spot is not in the house.');
  const v = n.view;
  if (v != null && !(nums(v.p, 3) && nums(v.q, 4) && Number.isFinite(v.f))) throw fail(400, 'That view could not be saved.');
  const made = Number.isFinite(n.made) ? n.made : Date.now();
  const edited = Number.isFinite(n.edited) ? Math.min(n.edited, Date.now() + 60000) : Date.now();
  return {
    id,
    body,
    kind: KINDS.includes(n.kind) ? n.kind : 'Question',
    status: STATUSES.includes(n.status) ? n.status : 'open',
    room_id: text(n.room, 60),
    room_name: text(n.roomName, 80),
    point: n.point ?? null,
    surface: text(n.on, 40),
    view: v ? { p: v.p, q: v.q, f: v.f } : null,
    created_at: had ? had.created_at : new Date(made).toISOString(),
    edited_at: new Date(edited).toISOString(),
    created_by: had ? had.created_by : who, // the first writer's name stays on the note
    edited_by: who,
    has_photo: !!n.photo,
    deleted: !!n.deleted,
  };
}
const fromRow = (r) => ({
  id: r.id, text: r.body, kind: r.kind, status: r.status, room: r.room_id, roomName: r.room_name, point: r.point, on: r.surface, view: r.view,
  by: r.created_by, made: Date.parse(r.created_at), edited: Date.parse(r.edited_at), photo: !!r.has_photo, deleted: !!r.deleted,
});

async function notes(req, rest, email) {
  if (!notesOn()) return json(404, { error: 'Notes are kept on each device for now.' });
  const who = nameOf(email);
  const [id, leaf, extra] = rest;
  if (!id) {
    if (req.method !== 'GET') throw fail(405, 'Not that way.');
    const rows = await (await sb('/rest/v1/land3d_notes?select=*&order=created_at.asc')).json();
    return json(200, { notes: rows.map(fromRow) });
  }
  if (!UUID_RE.test(id) || extra !== undefined) throw fail(404, 'No such note.');
  const one = async () => (await (await sb(`/rest/v1/land3d_notes?select=*&id=eq.${id}`)).json())[0] || null;

  if (leaf === 'photo') {
    if (process.env.LAND3D_NOTE_PHOTOS !== '1') return json(404, { error: 'Photos stay on each device for now.' });
    if (req.method === 'GET') {
      const res = await sb(`/storage/v1/object/${BUCKET}/${id}.jpg`);
      if (res.status === 404) throw fail(404, 'No photo on this note.');
      return new Response(await res.arrayBuffer(), { status: 200, headers: { ...SAFE, 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400', Vary: 'Cookie' } });
    }
    if (req.method !== 'PUT') throw fail(405, 'Not that way.');
    if (!(await one())) throw fail(404, 'Save the note first, then its photo.');
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length < 4 || bytes.length > MAX_PHOTO || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw fail(400, 'That photo is too big or is not a JPEG.');
    await sb(`/storage/v1/object/${BUCKET}/${id}.jpg`, { method: 'POST', body: bytes, headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'true' } });
    await sb(`/rest/v1/land3d_notes?id=eq.${id}`, { method: 'PATCH', body: { has_photo: true } });
    return json(200, { ok: true });
  }
  if (leaf !== undefined) throw fail(404, 'No such note.');
  if (req.method !== 'PUT') throw fail(405, 'Not that way.');
  let sent; try { sent = await req.json(); } catch { throw fail(400, 'That did not arrive whole. Try again.'); }
  if (!sent || typeof sent !== 'object') throw fail(400, 'That did not arrive whole. Try again.');
  const had = await one();
  const row = toRow(id, sent, who, had);
  // The newer edit wins; an older one gets the note as it stands, so that page catches up.
  if (had && Date.parse(had.edited_at) >= Date.parse(row.edited_at)) return json(200, { note: fromRow(had), kept: 'theirs' });
  const saved = await (await sb('/rest/v1/land3d_notes?on_conflict=id', { method: 'POST', body: row, headers: { Prefer: 'resolution=merge-duplicates,return=representation' } })).json();
  return json(200, { note: fromRow(saved[0] || row) });
}

async function api(req, rel, email) {
  try {
    const [head, ...rest] = rel.split('/');
    if (req.method !== 'GET') {
      // A change must come from this site's own page: same origin, and never a form post.
      const origin = req.headers.get('origin');
      if (origin && origin !== new URL(req.url).origin) throw fail(403, 'Not from here.');
      if (req.headers.get('sec-fetch-site') && req.headers.get('sec-fetch-site') !== 'same-origin') throw fail(403, 'Not from here.');
    }
    if (head === 'together' && !rest.length && req.method === 'GET') return together(email);
    if (head === 'notes') return await notes(req, rest, email);
    throw fail(404, 'Nothing at this address.');
  } catch (err) {
    if (err.status && err.status < 500) return json(err.status, { error: err.message });
    console.error('[3dland api]', err && (err.stack || err.message));
    return json(500, { error: 'Something went wrong. Try again in a moment.' });
  }
}

// --- the files -----------------------------------------------------------------------------

let rootPromise;
function root() {
  rootPromise ||= (async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const tries = [process.cwd(), process.env.LAMBDA_TASK_ROOT, here, path.join(here, '..'), path.join(here, '../..')]
      .filter(Boolean).map((d) => path.resolve(d, 'land3d-files'));
    for (const dir of tries) {
      try { if ((await fs.stat(path.join(dir, 'home.html'))).isFile()) return dir; } catch { /* next */ }
    }
    return null;
  })();
  return rootPromise;
}

async function file(req, rel) {
  const dir = await root();
  if (!dir) return page(503, 'Not here yet', 'This page has not been published yet.');
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(rel) || rel.includes('..') || rel.includes('//')) return page(404, 'Not found', 'There is nothing at this address.');
  const ext = rel.slice(rel.lastIndexOf('.') + 1).toLowerCase();
  const full = path.resolve(dir, rel);
  if (!TYPES[ext] || !full.startsWith(dir + path.sep)) return page(404, 'Not found', 'There is nothing at this address.');
  let body;
  try { body = await fs.readFile(full); } catch { return page(404, 'Not found', 'There is nothing at this address.'); }
  const etag = `"${crypto.createHash('sha1').update(body).digest('base64url')}"`;
  const headers = {
    ...SAFE,
    'Content-Type': TYPES[ext],
    'Content-Security-Policy': csp(),
    // private: never kept by a shared cache, only by the signed-in person's own browser.
    'Cache-Control': KEEP.has(ext) ? 'private, max-age=86400' : 'private, no-cache',
    ETag: etag,
    Vary: 'Cookie',
  };
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(req.method === 'HEAD' ? null : body, { status: 200, headers });
}

// --- the sign-in page ------------------------------------------------------------------------

function page(status, title, line, form = false) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title} | Mystic Hearts</title>
<style>
html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#f8f2e4;color:#2c3a22;font:17px/1.55 Georgia,'Times New Roman',serif;padding:24px;box-sizing:border-box}
main{width:100%;max-width:24rem}h1{font-weight:400;font-size:2rem;line-height:1.15;margin:0 0 .6rem}p{margin:0 0 1.2rem}
label{display:block;font:600 .95rem/1.4 system-ui,sans-serif;margin:0 0 .35rem}
input{width:100%;box-sizing:border-box;font:1.05rem system-ui,sans-serif;padding:.8rem .9rem;border:1px solid #9aa97c;border-radius:10px;background:#fffdf7;color:inherit}
button{margin-top:.9rem;width:100%;font:600 1.05rem system-ui,sans-serif;padding:.85rem 1rem;border:0;border-radius:999px;background:#44602f;color:#f8f2e4;cursor:pointer}
button:disabled{opacity:.6}input:focus-visible,button:focus-visible{outline:3px solid #c79a3b;outline-offset:2px}
#note{font:1rem/1.5 system-ui,sans-serif;min-height:1.5em;margin-top:1rem}
</style></head><body><main>
<h1>${title}</h1><p>${line}</p>
${form ? `<form id="f"><label for="e">Your email</label><input id="e" type="email" autocomplete="email" inputmode="email" required>
<button id="b">Email me a sign-in link</button></form><p id="note" role="status"></p>
<script>
const note = document.getElementById('note'), f = document.getElementById('f'), b = document.getElementById('b');
const post = (p, body) => fetch('/api/todo/auth/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => ({})) }));
const t = new URLSearchParams(location.search).get('t');
if (t) {
  f.hidden = true; note.textContent = 'Signing you in…';
  post('verify', { token: t }).then((r) => {
    if (r.ok) return location.replace(location.pathname);
    history.replaceState(null, '', location.pathname); f.hidden = false;
    note.textContent = r.body.error || 'This link did not work. Ask for a new one.';
  }).catch(() => { f.hidden = false; note.textContent = 'Could not reach the site. Check your connection and try again.'; });
}
f.addEventListener('submit', (ev) => {
  ev.preventDefault(); b.disabled = true; note.textContent = 'Sending…';
  post('request', { email: document.getElementById('e').value, next: '3dland' }).then((r) => {
    b.disabled = false;
    note.textContent = r.ok ? 'If that address is on the list, a sign-in link is on its way. It works once and lasts 20 minutes.' : (r.body.error || 'Something went wrong. Try again in a moment.');
  }).catch(() => { b.disabled = false; note.textContent = 'Could not reach the site. Check your connection and try again.'; });
});
</script>` : ''}
</main></body></html>`;
  return new Response(html, { status, headers: { ...SAFE, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp(), 'Cache-Control': 'no-store', Vary: 'Cookie' } });
}

// --- router ----------------------------------------------------------------------------------

export default async function handler(req) {
  try {
    const url = new URL(req.url);
    const isApi = url.pathname.startsWith('/3dland/api/');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !(isApi && req.method === 'PUT')) return new Response('GET only', { status: 405, headers: { ...SAFE, Allow: 'GET, HEAD' } });
    if (url.pathname === '/3dland') return new Response(null, { status: 308, headers: { ...SAFE, Location: `/3dland/${url.search}` } });
    const rel = url.pathname.slice('/3dland/'.length);
    if (!sessionEmail(req)) {
      // The page itself asks for sign-in; any file under it just says no.
      if (rel === '') return page(401, 'Private page', 'This page is for invited people. Enter your email and we will send you a link to sign in.', true);
      return new Response('Sign in first', { status: 401, headers: { ...SAFE, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    if (isApi) return await api(req, rel.slice('api/'.length), sessionEmail(req));
    return await file(req, rel === '' ? 'home.html' : rel);
  } catch (err) {
    console.error('[3dland]', err && (err.stack || err.message));
    return page(500, 'Something went wrong', 'Try again in a moment.');
  }
}
