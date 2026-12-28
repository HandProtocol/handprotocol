// /3dland/: a private page, shown only to the people on the team list's allow-list.
//
// The files are never part of the public site. `scripts/publish-mhh.sh` copies them from a folder
// outside git into the deploy as `land3d-files/`, bundled with this function alone, and this
// function hands one out only to a signed-in person. There are two ways in:
//   - a code (lib/land3d-door.mjs, migration 075): each host has their own, and a guest uses an invite's link and
//     share code. Until migration 075 is applied this way is simply not there;
//   - the team list's own sign-in (netlify/functions/todo.mjs): the emailed one-time link and the `mh_todo` cookie,
//     for the people in MH_TODO_PEOPLE. It is how a host comes in to make a code, or when a code is lost.
// Anyone else gets the sign-in page and nothing more. A guest gets the page and the walk: no notes, no record, no list.
//
// Env: MH_TODO_PEOPLE, MH_TODO_SESSION_SECRET (both read exactly as todo.mjs reads them).
//
// Under the page, for signed-in people only (JSON; anything that changes data must come from this site):
//   PUT    /3dland/api/enter             { code } or { invite, code, email }: the only one for people not signed in
//          on a practice preview also a short number, { code, who? }: see lib/land3d-door.mjs
//   *      /3dland/api/door/…            the invite, the guest list, my code: hosts only, see lib/land3d-door.mjs
//   GET    /3dland/api/together          → { me, walk, notes, book, … }: who you are, and how to join the shared walk
//          wrong: [names of settings that are there and cannot be used], only when there are any
//          book: { on } and, when LAND3D_BOOK asks for the record but a setting keeps it off, wrong: [names of those settings]
//   GET    /3dland/api/notes             → { notes }
//   PUT    /3dland/api/notes/:id         { text, kind, status, room, roomName, point, on, view, made, edited, photo, deleted }
//   PUT    /3dland/api/notes/:id/photo   (image/jpeg body)     GET the same address reads it back
//          a note id that belongs to another house: 404 { error, house: true } on these three; every other 404 has no `house`
//   GET    /3dland/api/book?since=N      → { house, head, lines, more, me, owners, pv }     owners only
//   PUT    /3dland/api/book/:batch       { house, lines: [1 to 20] } → { saved, refused, head }     owners only
//   *      /3dland/api/saves|shots|renders/…   versions, pictures and renders: see lib/land3d-studio.mjs
//   PUT    /3dland/api/shared, * /3dland/api/render-work/…   not signed in: a shared picture's token, the render machine's key
//   GET    /3dland/s                     the page of a shared picture (its token follows a #)
//   PUT    /3dland/api/book/blank/:seq   { id } → { ok, seq } | { refused }: take the typed words out of one line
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
//   LAND3D_OWNERS               emails, comma separated, each also on MH_TODO_PEOPLE: the hosts, the only ones who may
//                               invite people or have a code of their own. Unset: nobody can. Set it before migration 075.
//   LAND3D_SIMPLE               the vault door's two numbers as salted hashes, "admin|guest|when" (scripts/simple-codes.mjs
//                               writes it). Set: the sign-in page is the pop-up book, an email and a number. Needs 075.
//   LAND3D_FEEDBACK_TO          the address the Feedback button's words are mailed to (RESEND_API_KEY, EMAIL_FROM). Needs 077.
//   LAND3D_BOOK=1               the record of choices and agreements is kept in command.land3d_book (migration 071).
//                               On only when all of these are also set: LAND3D_OWNERS (emails, comma separated, at
//                               least two, each also on MH_TODO_PEOPLE), LAND3D_PERSON_SECRET (32+ characters; NEVER
//                               change it: it is what says who said yes), LAND3D_HOUSE (1 to 24 letters, digits or dashes).
//   LAND3D_STUDIO=1             saves, pictures and renders are kept (migration 076, private bucket `land3d-studio`)
//   LAND3D_RENDER_KEY           32+ characters: the render machine's own key. Unset: nobody can ask for a render.
//   LAND3D_TZ                   the one time zone for every date shown (unset, or no such zone: America/Chicago)
//   LAND3D_HOUSE                which house notes, saves and the record belong to. Unset: "home". Mistyped: all three are off.
//   LAND3D_PV_MIN               optional: refuse writes from a page older than this version, as record/version.json does. A whole number
//   LAND3D_REALTIME_JWT_SECRET  optional harder lock: also sign a 10-minute token for a private channel
//                               (needs the policy at the foot of migration 071; see the notes there)

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { SAY, checkLine, itemState, pickOf, precheck } from './lib/land3d-rules.mjs';
import { makeDoor } from './lib/land3d-door.mjs';
import { makeStudio } from './lib/land3d-studio.mjs';
import { makeFeedback } from './lib/land3d-feedback.mjs';
import { findPractice, makePractice } from './lib/land3d-practice.mjs';
import { PRACTICE } from './lib/practice/on.mjs';
import { VAULT_HEAD, VAULT_JS, vaultPage } from './lib/practice/vault.mjs';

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
// Scripts: this site's own files, and the two inline ones named by their hash (the published page's import map and
// the sign-in page's script). No 'unsafe-inline': text that reaches the page as markup cannot run as a script.
const hashOf = (text) => `'sha256-${crypto.createHash('sha256').update(text).digest('base64')}'`;
let mapHash = '', mapReady = null;
async function readMapHash() {   // worked out once from the published home.html; '' until then and when there is none
  try { const dir = await root(); if (!dir) return; const m = (await fs.readFile(path.join(dir, 'home.html'), 'utf8')).match(/<script type="importmap">([\s\S]*?)<\/script>/); mapHash = m ? ` ${hashOf(m[1])}` : ''; } catch { mapHash = ''; }
}
export function csp() {
  const rt = realtime();
  return `default-src 'self'; script-src 'self'${mapHash} ${SIGNIN_HASH}${simpleCodes() ? ` ${VAULT_HASH}` : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' data: blob:${rt ? ` ${rt.origin}` : ''}; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
}

// --- who is asking (the same check as todo.mjs) ------------------------------------------

function allowed(email) {
  return String(process.env.MH_TODO_PEOPLE || '')
    .split(',')
    .map((entry) => entry.slice(entry.lastIndexOf(':') + 1).trim().toLowerCase())
    .filter((e) => EMAIL_RE.test(e))
    .includes(String(email || '').toLowerCase());
}

// The email in a cookie that is sound and not expired, whether or not that person is still on the list.
function cookieEmail(req) {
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
  return email;
}
function sessionEmail(req) { const email = cookieEmail(req); return email && allowed(email) ? email : null; }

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
// With an invite open, the room is that invite's: replacing it moves the walk to a room the old guests were never told.
export function roomFor(now = Date.now(), invite = '') {
  const secret = process.env.MH_TODO_SESSION_SECRET || '';
  if (secret.length < 32) return null;
  const day = Math.floor((now - TURN) / DAY);
  return { room: `land3d-${crypto.createHmac('sha256', secret).update(`land3d-room|${day}${invite ? `|${invite}` : ''}`).digest('hex').slice(0, 32)}`, until: (day + 1) * DAY + TURN };
}

// The name on the allow-list ("Name:email" → "Name"). The email itself never goes to the page.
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

async function together(me, now = Date.now()) {
  const { email } = me, rt = realtime(), at = await door.now(), r = roomFor(now, practice ? `practice|${at.invite}` : at.invite);   // a practice walk never meets the real one
  let walk = null;
  if (rt && r) {
    walk = { url: rt.url, key: rt.key, room: r.room, until: Math.min(r.until, at.until) };   // an invite that ends moves everybody to the next room at one moment
    const secret = process.env.LAND3D_REALTIME_JWT_SECRET || '';
    if (secret.length >= 32) {
      const exp = Math.floor(now / 1000) + 600;
      walk.token = signToken(secret, { role: 'authenticated', aud: 'authenticated', iat: Math.floor(now / 1000), exp, land3d_room: r.room });
      walk.tokenUntil = exp * 1000;
    }
  }
  if (me.role === 'guest') return json(200, { me: { name: me.name, role: 'guest', ...(me.account ? { account: me.id, pk: `g${me.id.replaceAll('-', '').slice(0, 20)}` } : {}) }, walk, ...(practice ? { practice: true } : {}), notes: { saved: !!me.account && notesOn(), photos: false }, book: { on: false }, tz: bookSet().tz, pv: { min: await pvMin() } });
  const set = bookSet(), mine = whoIs(email, set), wrong = wrongSettings();
  return json(200, {
    ...(wrong.length ? { wrong } : {}),
    me: { name: nameOf(email), ...(mine.pk ? { pk: mine.pk, role: mine.role } : {}), ...(at.open && door.isHost(email) ? { host: true } : {}) }, walk, ...(practice ? { practice: true } : {}),
    notes: { saved: notesOn(), photos: notesOn() && process.env.LAND3D_NOTE_PHOTOS === '1' },
    owners: set.owners.map(({ pk, name }) => ({ pk, name })), house: set.house, tz: set.tz, book: { on: set.on, ...(set.wrong.length ? { wrong: set.wrong } : {}) }, pv: { min: await pvMin() },
  });
}

// --- notes on places -------------------------------------------------------------------------

const KINDS = ['Plumbing', 'Electrical', 'Cabinets', 'Appliances', 'Finish', 'Question', 'Idea', 'Fix on site'];
const STATUSES = ['open', 'decided', 'done'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BUCKET = 'land3d-notes';
const MAX_PHOTO = 1500000, OWN_NOTES = 300;   // OWN_NOTES: one guest's

const notesOn = () => process.env.LAND3D_NOTES === '1' && !houseWrong() && !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
const json = (status, body, cookies = []) => new Response(JSON.stringify(body), { status, headers: [...Object.entries({ ...SAFE, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Cookie' }), ...cookies.map((c) => ['Set-Cookie', c])] });
const fail = (status, message) => Object.assign(new Error(message), { status });
const nums = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => Number.isFinite(v));
const text = (v, max) => String(v ?? '').trimEnd().slice(0, max);

// A practice preview (lib/land3d-practice.mjs): set before anything is answered, null everywhere else. It answers only at
// a test deploy's own address (name--site.netlify.app): put on the live address by hand, it answers nothing.
const PREVIEW = /^[a-z0-9-]+--[a-z0-9-]+\.netlify\.app$/;
let practice = null, practiceReady = null;
async function readPractice() {
  const set = await findPractice(places());
  if (!!set !== PRACTICE) throw new Error(set ? 'a practice file, and this was not published as practice' : 'published as practice, and its file is not here');
  if (set) practice = { ...set, sb: makePractice({ guests: set.guests, refuse: (db, dbCode, say) => Object.assign(fail(500, say), { db, dbCode }) }).sb };
}

// Supabase with the service role, from this function only. `path` starts with /rest/v1 or /storage/v1.
async function sb(path, { method = 'GET', body, headers = {}, within } = {}) {   // within: give up after so many milliseconds
  if (practice) return practice.sb(path, { method, body });   // a practice preview never reaches Supabase
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const raw = body instanceof Uint8Array;
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Accept-Profile': 'command', 'Content-Profile': 'command', ...(raw ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    ...(within ? { signal: AbortSignal.timeout(within) } : {}),
  });
  if (!res.ok && !(method === 'GET' && res.status === 404)) {
    const detail = await res.text().catch(() => '');
    let code = ''; try { code = String(JSON.parse(detail).code || ''); } catch { /* not JSON: only the status is known */ }
    // Still a 500 to whoever does not catch it. The database's own status and error code ride along, so a caller can
    // tell "this one thing was refused" from "the database could not be asked".
    throw Object.assign(fail(500, `supabase ${method} ${path.split('?')[0]} → ${res.status}: ${detail.slice(0, 200)}`), { db: res.status, dbCode: code });
  }
  return res;
}
// A refusal that is about the data handed over: a check of the table, text the database cannot hold, something too
// large (error classes 22, 23 and 54, or a body the REST layer could not read). Anything else (this function's key or
// rights, a missing table or function, too many requests, the database away) is not about the data: that stays a 500,
// so a phone keeps what it sent and tries again instead of throwing it away.
const dataFault = (err) => !!err && err.db >= 400 && err.db < 500 && /^(22|23|54)|^PGRST102$/.test(err.dbCode || '');

// Notes and saves belong to one house (LAND3D_HOUSE, or "home" when it is not set, which is the column's default). Set and
// mistyped, it is no house at all: notes and saves are off, so what was meant for a practice house never lands in the real one.
const HOUSE_RE = /^[A-Za-z0-9-]{1,24}$/;
const houseWrong = () => !!process.env.LAND3D_HOUSE && !HOUSE_RE.test(process.env.LAND3D_HOUSE);
const noteHouse = () => process.env.LAND3D_HOUSE || 'home';
// Fields this function does not know (what a newer page adds to a note) are kept as they came and sent back, 4 KB in all.
const NOTE_KNOWN = new Set(['id', 'text', 'kind', 'status', 'room', 'roomName', 'point', 'on', 'view', 'by', 'made', 'edited', 'photo', 'deleted', 'base']);
function extraOf(n) {
  const x = {};
  for (const [k, v] of Object.entries(n)) if (!NOTE_KNOWN.has(k) && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k) && v !== undefined) x[k] = v;
  if (Buffer.byteLength(JSON.stringify(x)) > 4096) throw fail(400, 'That note carries too much.');
  return x;
}
const NOTE_SAME = ['body', 'kind', 'status', 'room_id', 'room_name', 'point', 'surface', 'view', 'has_photo', 'deleted', 'extra'];
// "Nothing changed" is judged by content: the database gives a JSON column back with its keys in its own order, so the
// keys are put in one order on both sides before the two are compared.
const keyed = (v) => (Array.isArray(v) ? v.map(keyed) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, keyed(v[k])])) : v);
const sameNote = (a, b) => NOTE_SAME.every((k) => JSON.stringify(keyed(a[k] ?? null)) === JSON.stringify(keyed(b[k] ?? null)));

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
    house: noteHouse(),
    extra: extraOf(n),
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
  ...(r.extra && typeof r.extra === 'object' && !Array.isArray(r.extra) ? r.extra : {}),
  id: r.id, text: r.body, kind: r.kind, status: r.status, room: r.room_id, roomName: r.room_name, point: r.point, on: r.surface, view: r.view,
  by: r.created_by, made: Date.parse(r.created_at), edited: Date.parse(r.edited_at), photo: !!r.has_photo, deleted: !!r.deleted,
});

// `me.account`: a guest with an account. They read and write their own notes and are told of no others; the owners see everybody's.
async function notes(req, rest, me) {
  if (!notesOn()) return json(404, { error: 'Notes are kept on each device for now.' });
  const { email } = me, own = me.account ? me.id : null, who = own ? me.name : nameOf(email);
  const [id, leaf, extra] = rest;
  if (!id) {
    if (req.method !== 'GET') throw fail(405, 'Not that way.');
    const rows = await (await sb(`/rest/v1/land3d_notes?select=*&house=eq.${encodeURIComponent(noteHouse())}${own ? `&person=eq.${own}` : ''}&order=created_at.asc`)).json();
    return json(200, { notes: rows.map(fromRow) });
  }
  if (!UUID_RE.test(id) || extra !== undefined) throw fail(404, 'No such note.');
  // A note is found by its id alone, then checked: an id that belongs to another house is "no such note" here,
  // so a save can never land on another house's row. That 404 alone carries `house: true` (for the note and for its
  // photo), so a page can tell "this one note is of the other house: set it aside and go on" from "notes are not
  // taken here now: wait". A note that exists nowhere, and notes or photos switched off, answer without it.
  const one = async () => { const r = (await (await sb(`/rest/v1/land3d_notes?select=*&id=eq.${id}`)).json())[0] || null; if (r && (r.house || 'home') !== noteHouse()) throw Object.assign(fail(404, 'No such note.'), { house: true }); if (r && own && r.person !== own) throw fail(404, 'No such note.'); return r; };

  if (leaf === 'photo') {
    if (own) throw fail(403, 'Photos stay on your phone.');
    if (process.env.LAND3D_NOTE_PHOTOS !== '1') return json(404, { error: 'Photos stay on each device for now.' });
    if (req.method === 'GET') {
      if (!(await one())) throw fail(404, 'No photo on this note.');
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
  if (own) { row.person = own; if (!had && (await (await sb(`/rest/v1/land3d_notes?select=id&house=eq.${encodeURIComponent(noteHouse())}&person=eq.${own}`)).json()).length >= OWN_NOTES) throw fail(400, 'That is as many notes as one guest can keep here.'); }
  // Remove takes the words out, when it comes from the note's writer or an owner. From anyone else it only hides the note.
  if (row.deleted && (!had || had.created_by === who || own || whoIs(email).role === 'owner')) row.body = '';
  if (pvOf(req) >= 1) {
    // A page that says its version: a clash is settled by this function's clock and never a phone's. The page sends
    // `base`, the `edited` it last had from here for this note. If the stored note has moved on since, the stored one
    // stands. One exception, so a save whose answer was lost is not called a clash when it is sent again: a save that
    // would change nothing answers as saved.
    if (had) {
      if (sameNote(had, row)) return json(200, { note: fromRow(had) });
      if (Date.parse(had.edited_at) !== (Number.isFinite(sent.base) ? sent.base : null)) return json(200, { note: fromRow(had), kept: 'theirs' });
    }
    row.edited_at = new Date(Math.max(Date.now(), had ? Date.parse(had.edited_at) + 1 : 0)).toISOString();
  } else if (had && Date.parse(had.edited_at) >= Date.parse(row.edited_at)) {
    // An older page: the newer edit wins; an older one gets the note as it stands, so that page catches up.
    return json(200, { note: fromRow(had), kept: 'theirs' });
  }
  let saved;
  try { saved = await (await sb('/rest/v1/land3d_notes?on_conflict=id', { method: 'POST', body: row, headers: { Prefer: 'resolution=merge-duplicates,return=representation' } })).json(); }
  catch (err) { if (dataFault(err)) throw fail(400, 'That note could not be kept as it is.'); throw err; }   // this note is refused; the ones after it go on
  return json(200, { note: fromRow(saved[0] || row) });
}

// --- the book: choices, yeses and agreements -----------------------------------------------------
// Lines are added and never changed (migration 071: the service role may read the table and call two
// functions, nothing else). What a line may be and what the lines add up to is decided by one rules file,
// lib/land3d-rules.mjs, which the page runs too. This function adds what a page must never set by itself:
// the house, who is speaking, their role, and who has to agree.

const team = () => String(process.env.MH_TODO_PEOPLE || '').split(',').map((entry) => {
  const cut = entry.lastIndexOf(':');
  return cut > 0 ? { name: entry.slice(0, cut).trim().slice(0, 40) || 'Guest', email: entry.slice(cut + 1).trim().toLowerCase() } : null;
}).filter(Boolean);

// A person in the record is an opaque key, never an email and never a first name: the email does not leave this
// function, and a changed name orphans nothing.
export function pkOf(email) {
  const secret = process.env.LAND3D_PERSON_SECRET || '';
  if (secret.length < 32) return null;
  return crypto.createHmac('sha256', secret).update(`land3d-pk|${String(email).toLowerCase()}`).digest('hex').slice(0, 12);
}

// LAND3D_OWNERS: who may invite (lib/land3d-door.mjs), and who must agree in the record.
const ownersNamed = () => [...new Set(String(process.env.LAND3D_OWNERS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean))];

// The record's settings. It is on only when every one of them is present and sound; a name in LAND3D_OWNERS
// that is not on the team list switches it off instead of quietly shrinking who must agree.
function bookSet() {
  const house = HOUSE_RE.test(process.env.LAND3D_HOUSE || '') ? process.env.LAND3D_HOUSE : '';
  const named = ownersNamed(), people = team();
  const owners = named.map((email) => people.find((p) => p.email === email)).filter(Boolean).map((p) => ({ pk: pkOf(p.email), name: p.name, email: p.email }));
  const sound = owners.length >= 2 && owners.length === named.length && owners.every((o) => o.pk) && new Set(owners.map((o) => o.pk)).size === owners.length;
  const on = !practice && process.env.LAND3D_BOOK === '1' && sound && !!house && !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
  // LAND3D_BOOK asks for the record and it is off: which settings keep it off, by NAME only, never a value. GET
  // api/together hands the names to a signed-in person, so a wrong setting does not just leave the page as it was.
  const wrong = [];
  if (process.env.LAND3D_BOOK && !on && !practice) {
    if (process.env.LAND3D_BOOK !== '1') wrong.push('LAND3D_BOOK');
    if (named.length < 2 || named.some((email) => !allowed(email))) wrong.push('LAND3D_OWNERS');                               // fewer than two, or one who is not on the team list
    if (named.some((email) => allowed(email) && !people.some((p) => p.email === email))) wrong.push('MH_TODO_PEOPLE');         // an owner is on the team list without a name
    if (String(process.env.LAND3D_PERSON_SECRET || '').length < 32) wrong.push('LAND3D_PERSON_SECRET');
    if (!house) wrong.push('LAND3D_HOUSE');
    for (const name of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) if (!process.env[name]) wrong.push(name);
  }
  return { on, wrong, house, tz: zone() || 'America/Chicago', owners: sound ? owners : [] };
}
// LAND3D_TZ when it is a time zone; '' when it is unset or no zone at all (the page cannot write a date in one that does not exist).
function zone() { const tz = process.env.LAND3D_TZ || ''; try { if (tz) new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return ''; } }
// Settings that are there and cannot be used, by NAME only, for whoever looks at GET api/together. The record's own are in book.wrong.
const wrongSettings = () => [houseWrong() && 'LAND3D_HOUSE', process.env.LAND3D_TZ && !zone() && 'LAND3D_TZ', process.env.LAND3D_PV_MIN && !/^\d+$/.test(process.env.LAND3D_PV_MIN) && 'LAND3D_PV_MIN'].filter(Boolean);
function whoIs(email, set = bookSet()) {
  const mine = set.owners.find((o) => o.email === String(email).toLowerCase());
  return { pk: mine ? mine.pk : pkOf(email), name: nameOf(email), role: mine ? 'owner' : 'member' };
}

// The oldest page version that may still write: from the published files (record/version.json, { "pv", "min" }),
// or from LAND3D_PV_MIN, whichever is higher. 0: every page may.
let pvFile;
async function pvMin() {
  pvFile ||= (async () => {
    try { const dir = await root(); if (!dir) return 0; const j = JSON.parse(await fs.readFile(path.join(dir, 'record', 'version.json'), 'utf8')); return Number.isInteger(j.min) && j.min > 0 ? j.min : 0; } catch { return 0; }
  })();
  const env = Number(process.env.LAND3D_PV_MIN || 0);
  return Math.max(await pvFile, Number.isInteger(env) && env > 0 ? env : 0);
}
const pvOf = (req) => { const v = Number(req.headers.get('x-land3d-pv') || 0); return Number.isInteger(v) && v >= 0 && v < 1e6 ? v : 0; };

const lineOut = (r) => ({ seq: Number(r.seq), id: r.id, at: Date.parse(r.said_at), pk: r.pk, by: r.who, role: r.role, kind: r.kind, item: r.item, idea: r.idea, body: r.body || {}, walk: r.walk || '', phoneAt: r.phone_at ?? null, pv: r.pv || 0, build: r.build || '' });
const q = encodeURIComponent;
const bookRows = async (house, query) => (await sb(`/rest/v1/land3d_book?house=eq.${q(house)}&${query}`)).json();
const BATCH_MAX = 20, BATCH_BYTES = 64 * 1024, PAGE = 500, TAKE_FOR = 6000, TRIES = 3;
// What the table holds (migration 071) where the rules file allows a little more: a thing's id of 120 characters and a
// body of 16,000 bytes. And no text with half of a two-part character or a zero character in it, which the database
// cannot store. A line outside these is refused by itself, as a line that cannot be read, before the database is asked.
const ITEM_MAX = 120, BODY_MAX = 16000, UNSOUND = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const sound = (v) => (typeof v === 'string' ? !UNSOUND.test(v) : !v || typeof v !== 'object' || Object.entries(v).every(([k, x]) => !UNSOUND.test(k) && sound(x)));
const fits = (e) => e.item.length <= ITEM_MAX && Buffer.byteLength(JSON.stringify(e.body)) <= BODY_MAX && sound(e);

async function book(req, rest, email) {
  const set = bookSet();
  if (!set.on) throw fail(404, 'The record is not switched on for this page yet.');
  const me = whoIs(email, set);
  if (me.role !== 'owner') throw fail(403, SAY.role);
  const owners = set.owners.map(({ pk, name }) => ({ pk, name })), who = { pk: me.pk, role: 'owner', owners: owners.map((o) => o.pk) };
  const min = await pvMin();

  if (req.method === 'GET') {
    if (rest.length) throw fail(404, 'Nothing at this address.');
    const raw = new URL(req.url).searchParams.get('since') || '0';
    if (!/^\d{1,15}$/.test(raw)) throw fail(400, 'That could not be read.');
    const since = Number(raw), rows = await bookRows(set.house, `select=*&seq=gt.${since}&order=seq.asc&limit=${PAGE}`);
    const lines = rows.map(lineOut);
    return json(200, { house: set.house, head: lines.length ? lines.at(-1).seq : since, lines, more: lines.length === PAGE, me: { name: me.name, pk: me.pk, role: me.role }, owners, pv: { min } });
  }
  if (req.method !== 'PUT') throw fail(405, 'Not that way.');
  if (pvOf(req) < min) return json(409, { error: SAY.old, reload: true, pv: { min } });
  const text = await req.text();
  if (Buffer.byteLength(text) > BATCH_BYTES) throw fail(413, 'That is too much at once.');
  let sent; try { sent = JSON.parse(text); } catch { throw fail(400, 'That did not arrive whole. Try again.'); }
  if (!sent || typeof sent !== 'object' || Array.isArray(sent)) throw fail(400, 'That did not arrive whole. Try again.');
  const stamp = { house: set.house, pk: me.pk, who: me.name, role: 'owner', pv: pvOf(req) };

  if (rest[0] === 'blank') {
    if (rest.length !== 2 || !/^\d{1,15}$/.test(rest[1]) || !UUID_RE.test(String(sent.id || ''))) throw fail(400, 'That could not be read.');
    const seq = Number(rest[1]);
    const again = await bookRows(set.house, `select=seq&id=eq.${sent.id}`);                 // asked twice (the first answer was lost): the same answer
    if (again.length) return json(200, { ok: true, seq: Number(again[0].seq) });
    const target = await bookRows(set.house, `select=seq,item&seq=eq.${seq}`);
    if (!target.length) return json(200, { refused: 'nothing' });
    const e = { ...stamp, id: sent.id, kind: 'blank', item: target[0].item, idea: '', body: { seq }, walk: '', phone_at: null, build: '' };
    const got = await (await sb('/rest/v1/rpc/land3d_blank', { method: 'POST', body: { p_house: set.house, p_seq: seq, e } })).json();
    return json(200, got && got.seq ? { ok: true, seq: Number(got.seq) } : { refused: 'nothing' });
  }

  if (rest.length !== 1 || !UUID_RE.test(rest[0])) throw fail(404, 'Nothing at this address.');
  if (!Array.isArray(sent.lines) || sent.lines.length < 1 || sent.lines.length > BATCH_MAX) throw fail(400, 'That could not be read.');
  const began = Date.now(), saved = [], refused = [], idOf = (l) => (l && typeof l.id === 'string' && UUID_RE.test(l.id) ? l.id : null);
  const refuse = (l, code) => refused.push({ id: idOf(l), code, say: SAY[code] || SAY.shape });
  if (sent.house !== set.house) { for (const l of sent.lines) refuse(l, 'house'); return json(200, { saved, refused, head: 0 }); }

  // 0. Already kept? A line that was saved, whose answer was lost, must come back "saved", not be checked
  //    against a world it has itself changed.
  const ids = [...new Set(sent.lines.map(idOf).filter(Boolean))], kept = new Map();
  if (ids.length) for (const r of await bookRows(set.house, `select=id,seq,said_at&id=in.(${ids.join(',')})`)) kept.set(r.id, { id: r.id, seq: Number(r.seq), at: Date.parse(r.said_at) });

  // A thing is read once per batch and then kept up to date from the lines this batch saves. Every line of it is
  // read, choices too, and folded in order by the shared rules: a choice by the asker after their ask ends that ask,
  // and which ask a later line meets depends on exactly where that choice fell.
  const things = new Map(), picks = new Map();
  const readThing = async (item) => {
    const top = await bookRows(set.house, `select=seq&item=eq.${q(item)}&order=seq.desc&limit=1`);   // first, so anything that lands after it shows as "moved"
    const lines = [];
    for (let after = 0; ;) {   // a page at a time, so a thing with many lines is never cut short by the database's row limit
      const some = (await bookRows(set.house, `select=*&item=eq.${q(item)}&seq=gt.${after}&order=seq.asc&limit=${PAGE}`)).map(lineOut);
      lines.push(...some); if (some.length < PAGE) break; after = some.at(-1).seq;
    }
    const t = { expect: top.length ? Number(top[0].seq) : 0, lines, st: itemState(lines) }; things.set(item, t); return t;
  };
  const readPick = async (l) => {
    const k = `${l.item}|${l.idea}|${l.body.key}`;
    if (!picks.has(k)) picks.set(k, (await bookRows(set.house, `select=*&item=eq.${q(l.item)}&kind=eq.choice&pk=eq.${q(me.pk)}&idea=eq.${l.idea}&body->>key=eq.${q(l.body.key)}&order=seq.desc&limit=1`)).map(lineOut)[0] || null);
    return picks.get(k);
  };

  for (const l of sent.lines) {
    const id = idOf(l);
    if (id && kept.has(id)) { saved.push(kept.get(id)); continue; }
    if (Date.now() - began > TAKE_FOR) break;                       // not reached: in neither list, and still waiting on the phone
    const bad = checkLine(l, 'owner');
    if (bad) { refuse(l, bad.code); continue; }
    const body = l.kind === 'propose' ? { ...l.body, owners: who.owners } : l.body;
    const e = { ...stamp, id: l.id, kind: l.kind, item: l.item, idea: l.idea, body, walk: l.walk || '', phone_at: l.phoneAt ?? null, build: l.build || '' };
    if (!fits(e)) { refuse(l, 'shape'); continue; }
    let done = false;
    for (let tries = 0; tries < TRIES && !done; tries++) {
      let t = null, pick;
      if (l.kind !== 'flip') {
        t = (tries === 0 && things.get(l.item)) || await readThing(l.item);
        if (l.kind === 'choice') { if (tries > 0) picks.delete(`${l.item}|${l.idea}|${l.body.key}`); pick = pickOf(t.st, await readPick(l), l.body.key); }
        const no = precheck(l, t.st, who, pick);
        if (no) { refuse(l, no.code); done = true; break; }
      }
      let got;
      try { got = await (await sb('/rest/v1/rpc/land3d_append', { method: 'POST', body: { e, expect: t ? t.expect : null } })).json(); } catch (err) {
        if (!dataFault(err)) throw err;
        // The database refused this one line as data. It is told as a line that could not be read, and the batch goes on.
        console.warn(`[3dland book] the database refused one ${l.kind} line: ${err.db} ${err.dbCode}`);
        refuse(l, 'shape'); done = true; break;
      }
      if (got && got.refused === 'moved') continue;                 // someone else's line landed first: read the thing again
      if (!got || got.refused || !got.seq) { refuse(l, got && got.refused === 'rate' ? 'rate' : 'shape'); done = true; break; }
      const seq = Number(got.seq), at = Date.parse(got.at), line = { seq, id: l.id, at, pk: me.pk, by: me.name, role: 'owner', kind: l.kind, item: l.item, idea: l.idea, body };
      const out = { id: l.id, seq, at };
      if (t) {
        const before = t.st.agreed.length; t.expect = seq;
        t.lines.push(line); t.st = itemState(t.lines);
        if (l.kind === 'choice') picks.set(`${l.item}|${l.idea}|${l.body.key}`, line);
        if (t.st.agreed.length > before) out.agreed = true;
      }
      saved.push(out); done = true;
    }
    if (!done) refuse(l, 'moved');
  }
  return json(200, { saved, refused, head: saved.reduce((m, s) => Math.max(m, s.seq), 0) });
}

// The codes, the invite and the guest list.
// The vault door's two numbers: a practice preview's own, or LAND3D_SIMPLE on the live site. Mistyped: none, and the older sign-in page.
const HASH_RE = /^[\w-]{22}\.[\w-]{43}$/;
function simpleCodes() {
  if (practice) return practice.simple || null;
  const [admin, guest, at, more] = String(process.env.LAND3D_SIMPLE || '').trim().split('|');
  return more === undefined && HASH_RE.test(admin || '') && HASH_RE.test(guest || '') && Number.isFinite(Date.parse(at)) ? { admin, guest, at } : null;
}
// A guest may not call themselves what somebody on the team list is called: their notes would read as that person's.
const isTeamName = (name) => { const plain = (v) => v.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase(), mine = plain(name); return team().some((p) => { const full = plain(p.name), first = plain(p.name.split(' ')[0]); return mine === full || mine === first; }); };
const door = makeDoor({ sb, allowed, hosts: () => (practice ? practice.owners : ownersNamed()), simple: () => simpleCodes(), named: isTeamName, nameOf, json, fail });

// Saves of the design, pictures and renders (lib/land3d-studio.mjs, migration 076).
const studioOn = () => !houseWrong() && (practice ? practice.studio : process.env.LAND3D_STUDIO === '1') && !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
const renderKey = () => (practice ? practice.renderKey : process.env.LAND3D_RENDER_KEY || '');
const studio = makeStudio({ sb, allowed, isHost: door.isHost, nameOf, json, fail, safe: SAFE, house: noteHouse, on: studioOn, renderKey, from: door.from });
// A guest's own copy of the design: the same functions on a house of their own, so nothing of it can reach the owners' versions.
const guestHouse = (id) => `g-${id.replaceAll('-', '').slice(0, 22)}`;
const studioFor = (me) => makeStudio({ sb, allowed, isHost: () => false, nameOf: () => me.name, json, fail, safe: SAFE, house: () => guestHouse(me.id), on: studioOn, renderKey: () => '', from: door.from });
// What people think, kept and mailed (lib/land3d-feedback.mjs, migration 077).
const feedback = makeFeedback({ sb, json, fail, house: noteHouse, practice: () => !!practice, to: () => { const v = practice ? practice.feedbackTo : String(process.env.LAND3D_FEEDBACK_TO || '').trim(); return EMAIL_RE.test(v) ? v : ''; } });

// Who is asking: { role: 'host' | 'team' | 'guest', email?, name? } or null. A code outranks the emailed sign-in.
async function whoAsks(req, fresh) {
  let by = null, trouble = null; try { by = await door.who(req, fresh); } catch (err) { trouble = err; }
  if (by && by.role === 'host') return by;
  const email = sessionEmail(req); if (email) return { role: 'team', email };   // the emailed sign-in never needs the database
  if (trouble) throw trouble; return by;
}

async function api(req, rel, me) {
  try {
    const [head, ...rest] = rel.split('/');
    if (req.method !== 'GET') {
      // A change must come from this site's own page: same origin, and never a form post.
      const origin = req.headers.get('origin');
      if (origin && origin !== new URL(req.url).origin) throw fail(403, 'Not from here.');
      if (req.headers.get('sec-fetch-site') && req.headers.get('sec-fetch-site') !== 'same-origin') throw fail(403, 'Not from here.');
    }
    if (rel === 'enter' && req.method === 'PUT') return await door.enter(req);
    if (Object.hasOwn(studio.open, head)) return await studio.open[head](req, rest);   // a shared picture, and the render machine with its key
    if (!me) throw fail(401, 'Sign in first.');
    if (head === 'together' && !rest.length && req.method === 'GET') return await together(me);
    if (head === 'feedback' && (me.role !== 'guest' || me.account)) return await feedback(req, rest, { email: me.email, name: me.name || nameOf(me.email), role: me.role === 'guest' ? 'guest' : door.isHost(me.email) ? 'owner' : 'team' });
    if (me.role === 'guest' && me.account && head === 'notes') return await notes(req, rest, me);
    if (me.role === 'guest' && me.account && head === 'saves') return await studioFor(me).handle(head, req, rest, me.email);
    if (me.role === 'guest') throw fail(403, 'Guests can look around and join the walk.');
    const { email } = me;
    if (head === 'door') return await door.manage(req, rest, email);
    if (head === 'book') return await book(req, rest, email);
    if (head === 'notes') return await notes(req, rest, me);
    if (studio.has(head)) return await studio.handle(head, req, rest, email);
    throw fail(404, 'Nothing at this address.');
  } catch (err) {
    if (err.status && err.status < 500) return json(err.status, { error: err.message, ...(err.house === true ? { house: true } : {}), ...(err.more || {}) });
    console.error('[3dland api]', err && (err.stack || err.message));
    return json(500, { error: 'Something went wrong. Try again in a moment.' });
  }
}

// --- the files -----------------------------------------------------------------------------

// Where the files that ride along with this function may lie.
const here = path.dirname(fileURLToPath(import.meta.url));
const places = () => [process.cwd(), process.env.LAMBDA_TASK_ROOT, here, path.join(here, '..'), path.join(here, '../..')].filter(Boolean);
let rootPromise;
function root() {
  rootPromise ||= (async () => {
    for (const dir of places().map((d) => path.resolve(d, 'land3d-files'))) {
      try { if ((await fs.stat(path.join(dir, 'home.html'))).isFile()) return dir; } catch { /* next */ }
    }
    return null;
  })();
  return rootPromise;
}

// Files that shrink are sent smaller: on a phone network it was the largest part of the wait for the first picture.
// Kept in memory by content, so each copy of the function does the work once a file. (The host does not do it for a function's answers.)
const SHRINK = new Set(['html', 'css', 'js', 'mjs', 'json', 'glb', 'gltf', 'bin', 'svg', 'ttf', 'txt', 'md']), small = new Map();
const br = promisify(zlib.brotliCompress), gz = promisify(zlib.gzip);
function smaller(req, ext, body, tag) {
  const takes = String(req.headers.get('accept-encoding') || '').toLowerCase().split(',').map((x) => x.trim()).filter((x) => !/;\s*q=0(\.0+)?$/.test(x)).map((x) => x.split(';')[0]);
  const how = !SHRINK.has(ext) || body.length < 1024 ? '' : takes.includes('br') ? 'br' : takes.includes('gzip') ? 'gzip' : '';
  if (!how) return { how, bytes: async () => body };
  return { how, bytes: () => {
    const key = `${how}:${tag}`; let job = small.get(key);
    if (!job) {
      job = how === 'br' ? br(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } }) : gz(body, { level: 6 });
      if (small.size >= 200) small.delete(small.keys().next().value);
      small.set(key, job); job.catch(() => small.delete(key));
    }
    return job;
  } };
}

async function file(req, rel, me) {
  const dir = await root();
  if (!dir) return page(503, 'Not here yet', 'This page has not been published yet.');
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(rel) || rel.includes('..') || rel.includes('//')) return page(404, 'Not found', 'There is nothing at this address.');
  const ext = rel.slice(rel.lastIndexOf('.') + 1).toLowerCase();
  const full = path.resolve(dir, rel);
  if (!TYPES[ext] || !full.startsWith(dir + path.sep)) return page(404, 'Not found', 'There is nothing at this address.');
  let body;
  try { body = await fs.readFile(full); } catch { return page(404, 'Not found', 'There is nothing at this address.'); }
  if (me.role === 'guest' && rel === 'home.html') body = Buffer.from(String(body).replace('<body ', me.account ? `<body data-visitor="${me.id}" ` : '<body data-guest '));   // data-guest: looks and walks. data-visitor: a guest with an account, who may try things and write notes of their own
  const tag = crypto.createHash('sha1').update(body).digest('base64url'), send = smaller(req, ext, body, tag);
  const etag = `"${tag}${send.how && `-${send.how}`}"`;
  const headers = {
    ...SAFE,
    'Content-Type': TYPES[ext],
    'Content-Security-Policy': csp(),
    // private: never kept by a shared cache, only by the signed-in person's own browser.
    'Cache-Control': KEEP.has(ext) ? 'private, max-age=86400' : 'private, no-cache',
    ETag: etag,
    Vary: 'Cookie, Accept-Encoding',
    ...(send.how ? { 'Content-Encoding': send.how } : {}),
  };
  // the host may mark a tag as weak (W/) on its way through; the file is the same
  if (String(req.headers.get('if-none-match') || '').replace(/^W\//, '') === etag) return new Response(null, { status: 304, headers });
  return new Response(req.method === 'HEAD' ? null : await send.bytes(), { status: 200, headers });
}

// --- the sign-in page ------------------------------------------------------------------------

// The sign-in page's one script. It is sent as it stands (no values are put into it), so the policy header can name it by its hash.
// An invite's link is /3dland/#invite=<id>. What follows # is never sent to a server by the browser, so it stays out of every log.
const SIGNIN_JS = `
const $ = (id) => document.getElementById(id), note = $('note'), LOST = 'Could not reach the site. Check your connection and try again.';
const send = (url, method, body) => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => ({})) }));
const invite = (location.hash.match(/invite=([0-9a-f-]{36})/) || [])[1], codes = !!$('host');
const show = (id) => { for (const f of document.querySelectorAll('form')) f.hidden = f.id !== id; $('line').textContent = $(id).dataset.line; $('other').hidden = !codes || id === 'mail'; note.textContent = ''; };
const first = !codes ? 'mail' : invite ? 'guest' : 'host'; show(first);
addEventListener('hashchange', () => location.reload());
$('lost').addEventListener('click', () => { show('mail'); $('e').focus(); });
const on = (id, busy, ask, done) => { if ($(id)) $(id).addEventListener('submit', (ev) => {
  ev.preventDefault(); const b = $(id).querySelector('button'); b.disabled = true; note.textContent = busy;
  ask().then((r) => { b.disabled = false; if (r.ok) return done(); note.textContent = r.body.error || 'Something went wrong. Try again in a moment.'; }).catch(() => { b.disabled = false; note.textContent = LOST; });
}); };
const goIn = () => { if (invite || !location.hash) return location.replace(location.pathname); history.replaceState(null, '', location.pathname + location.hash); location.reload(); };   // a link to a view keeps its place
on('host', 'Opening…', () => send('/3dland/api/enter', 'PUT', { code: $('c').value }), goIn);
on('guest', 'Opening…', () => send('/3dland/api/enter', 'PUT', { invite, code: $('s').value, email: $('g').value }), goIn);
on('mail', 'Sending…', () => send('/api/todo/auth/request', 'POST', { email: $('e').value, next: '3dland' }), () => { note.textContent = 'If that is a host’s or a team member’s email, a sign-in link is on its way. It works once and lasts 20 minutes. Guests are not sent an email: open the invite link you were given.'; });
const t = new URLSearchParams(location.search).get('t');
if (t) {
  for (const f of document.querySelectorAll('form')) f.hidden = true; note.textContent = 'Signing you in…';
  send('/api/todo/auth/verify', 'POST', { token: t }).then((r) => {
    if (r.ok) return goIn();
    history.replaceState(null, '', location.pathname); show('mail'); note.textContent = r.body.error || 'This link did not work. Ask for a new one.';
  }).catch(() => { show('mail'); note.textContent = LOST; });
}
// What this browser is still holding for the page, if anything. The database is only looked at when the browser can
// list it: opening one that is not there would create it empty and break the page's own set-up.
(async () => {
  try {
    if (!indexedDB.databases || !(await indexedDB.databases()).some((d) => d.name === 'land3d-record')) return;
    const db = await new Promise((ok, no) => { const r = indexedDB.open('land3d-record'); r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => no(); r.onupgradeneeded = () => { r.transaction.abort(); no(); }; });
    if (!db.objectStoreNames.contains('outbox')) return db.close();
    const n = await new Promise((ok) => { const q = db.transaction('outbox').objectStore('outbox').count(); q.onsuccess = () => ok(q.result); q.onerror = () => ok(0); });
    db.close();
    if (n > 0) document.getElementById('waiting').textContent = (n === 1 ? '1 thing on this phone is' : n + ' things on this phone are') + ' waiting to be sent. ' + (n === 1 ? 'It goes' : 'They go') + ' as soon as you sign in.';
  } catch { /* nothing to say */ }
})();
`;
const SIGNIN_HASH = hashOf(SIGNIN_JS), VAULT_HASH = `${hashOf(VAULT_HEAD)} ${hashOf(VAULT_JS)}`;   // the second: a practice preview's vault door and what runs before it is painted, named in the policy there only
// The three forms. One shows at a time: a host's code, a guest's email and share code, or the emailed link.
const FORMS = (codes) => `${codes ? `<form id="host" data-line="Enter your own code to come in.">
<label for="c">Your code</label><input id="c" class="code" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" required><button>Come in</button></form>
<form id="guest" data-line="You are invited. Enter your email and the share code you were given." hidden>
<label for="g">Your email</label><input id="g" type="email" autocomplete="email" inputmode="email" maxlength="254" required>
<label for="s">Share code</label><input id="s" class="code" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" required>
<p class="small">Your email goes on the hosts’ guest list. We do not check it or send you anything.</p><button>Come in</button></form>` : ''}
<form id="mail" data-line="${codes ? 'For the hosts and the team: enter' : 'This page is for invited people. Enter'} your email and we will send you a link to sign in."${codes ? ' hidden' : ''}>
<label for="e">Your email</label><input id="e" type="email" autocomplete="email" inputmode="email" required><button>Email me a sign-in link</button></form>
<p id="note" role="status"></p><p class="small" id="other"${codes ? '' : ' hidden'}>A guest? Open the invite link you were sent. A host without a code? <button type="button" id="lost" class="link">Get a sign-in link by email</button></p>`;
const STYLE = `
html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#f8f2e4;color:#2c3a22;font:17px/1.55 Georgia,'Times New Roman',serif;padding:24px;box-sizing:border-box}
main{width:100%;max-width:24rem}h1{font-weight:400;font-size:2rem;line-height:1.15;margin:0 0 .6rem}p{margin:0 0 1.2rem}
label{display:block;font:600 .95rem/1.4 system-ui,sans-serif;margin:0 0 .35rem}
.small{font-size:.9rem;line-height:1.45;margin:0 0 .6rem;opacity:.85}.small:empty{display:none}
input{width:100%;box-sizing:border-box;font:1.05rem system-ui,sans-serif;padding:.8rem .9rem;border:1px solid #9aa97c;border-radius:10px;background:#fffdf7;color:inherit}
button{margin-top:.9rem;width:100%;font:600 1.05rem system-ui,sans-serif;padding:.85rem 1rem;border:0;border-radius:999px;background:#44602f;color:#f8f2e4;cursor:pointer}
button:disabled{opacity:.6}input:focus-visible,button:focus-visible{outline:3px solid #c79a3b;outline-offset:2px}
label+input+label{margin-top:.9rem}form .small{margin-top:.6rem}form[hidden],[hidden]{display:none}.code{letter-spacing:.12em;text-transform:uppercase}
.link{display:inline;width:auto;margin:0;padding:.6rem 0;background:none;color:inherit;font:inherit;text-decoration:underline;border-radius:4px}
#note{font:1rem/1.5 system-ui,sans-serif;min-height:1.5em;margin-top:1rem}
`;
function page(status, title, line, form = '') {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title} | Mystic Hearts</title>
<style>${STYLE}</style></head><body><main>
<h1>${title}</h1><p id="line">${line}</p>
${form ? `${form}
<p class="small">Always open this page in the same browser, not inside the mail app, so what you write on this phone stays together.</p><p class="small" id="waiting" role="status"></p>
<script>${SIGNIN_JS}</script>` : ''}
</main></body></html>`;
  return sent(status, html);
}
function sent(status, html) {
  return new Response(html, { status, headers: { ...SAFE, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': csp(), 'Cache-Control': 'no-store', Vary: 'Cookie' } });
}

// --- router ----------------------------------------------------------------------------------

export default async function handler(req) {
  try {
    await (mapReady ||= readMapHash());
    await (practiceReady ||= readPractice().catch((err) => { practiceReady = null; throw err; }));   // unreadable: nothing is answered
    const url = new URL(req.url);
    if (practice && !PREVIEW.test(url.hostname)) throw new Error(`practice, asked for at ${url.hostname}`);
    const isApi = url.pathname.startsWith('/3dland/api/');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !(isApi && req.method === 'PUT')) return new Response('GET only', { status: 405, headers: { ...SAFE, Allow: 'GET, HEAD' } });
    if (url.pathname === '/3dland') return new Response(null, { status: 308, headers: { ...SAFE, Location: `/3dland/${url.search}` } });
    const rel = url.pathname.slice('/3dland/'.length);
    // Not signed in, and not asked to: the page of a shared picture, and the two calls that carry their own key.
    if (rel === 's' && studioOn()) return studio.page();
    if (isApi && Object.hasOwn(studio.open, rel.split('/')[1])) return await api(req, rel.slice('api/'.length), null);
    let me;
    try { me = await whoAsks(req, isApi); } catch (err) {   // a code's sign-in, and the database cannot be asked: not let in, and not told to sign in again either
      console.error('[3dland door]', err && (err.stack || err.message));
      return isApi ? json(503, { error: 'Something went wrong. Try again in a moment.' }) : page(503, 'One moment', 'The page could not check who you are. Try again in a moment.');
    }
    if (!me && url.pathname === '/3dland/api/enter') return await api(req, 'enter', null);
    if (!me) {
      // Signed in once, taken off the list since: the page is told, so it can clear what this phone holds.
      if (isApi && (cookieEmail(req) || door.wasHost(req))) return json(403, { error: 'You are no longer on the list for this page.', gone: true });
      // The page itself asks for sign-in; any file under it just says no.
      if (rel === '' && simpleCodes()) return sent(401, vaultPage({ style: STYLE, forms: FORMS(true), script: SIGNIN_JS }));
      if (rel === '') return page(401, 'Private page', '', FORMS(await door.open()));
      return new Response('Sign in first', { status: 401, headers: { ...SAFE, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    if (isApi) return await api(req, rel.slice('api/'.length), me);
    return await file(req, rel === '' ? 'home.html' : rel, me);
  } catch (err) {
    console.error('[3dland]', err && (err.stack || err.message));
    return page(500, 'Something went wrong', 'Try again in a moment.');
  }
}
