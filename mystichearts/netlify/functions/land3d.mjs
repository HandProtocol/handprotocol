// /3dland/: a private page, shown only to the people on the team list's allow-list.
//
// The files are never part of the public site. `scripts/publish-mhh.sh` copies them from a folder
// outside git into the deploy as `land3d-files/`, bundled with this function alone, and this
// function hands one out only to a signed-in person. Sign-in is the team list's own
// (netlify/functions/todo.mjs): the same emailed one-time link, the same `mh_todo` cookie, the same
// allow-list in MH_TODO_PEOPLE. Anyone else gets the sign-in page and nothing more.
//
// Env: MH_TODO_PEOPLE, MH_TODO_SESSION_SECRET (both read exactly as todo.mjs reads them).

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
// The page loads only its own files; nothing from any other address.
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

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
    'Content-Security-Policy': CSP,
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
  return new Response(html, { status, headers: { ...SAFE, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP, 'Cache-Control': 'no-store', Vary: 'Cookie' } });
}

// --- router ----------------------------------------------------------------------------------

export default async function handler(req) {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('GET only', { status: 405, headers: { ...SAFE, Allow: 'GET, HEAD' } });
    const url = new URL(req.url);
    if (url.pathname === '/3dland') return new Response(null, { status: 308, headers: { ...SAFE, Location: `/3dland/${url.search}` } });
    const rel = url.pathname.slice('/3dland/'.length);
    if (!sessionEmail(req)) {
      // The page itself asks for sign-in; any file under it just says no.
      if (rel === '') return page(401, 'Private page', 'This page is for invited people. Enter your email and we will send you a link to sign in.', true);
      return new Response('Sign in first', { status: 401, headers: { ...SAFE, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    return await file(req, rel === '' ? 'home.html' : rel);
  } catch (err) {
    console.error('[3dland]', err && (err.stack || err.message));
    return page(500, 'Something went wrong', 'Try again in a moment.');
  }
}
