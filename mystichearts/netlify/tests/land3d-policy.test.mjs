// node --test mystichearts/netlify/tests/land3d-policy.test.mjs
// The policy header of the private page: scripts run only from this site's own files and from the two inline
// scripts named by their hash. Its own process, because the published files are found once per process.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SECRET = 'test-secret-test-secret-test-secret-0001', MAP = '{"imports":{"a":"./a.js"}}';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'land3d-policy-')); fs.mkdirSync(path.join(dir, 'land3d-files/record'), { recursive: true });
fs.writeFileSync(path.join(dir, 'land3d-files/home.html'), `<!doctype html><title>t</title><script type="importmap">${MAP}</script><script type="module" src="app.js"></script>`);
fs.writeFileSync(path.join(dir, 'land3d-files/record/version.json'), JSON.stringify({ pv: 4, min: 3 }));
process.chdir(dir); process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { MH_TODO_PEOPLE: 'Ana:ana@example.org,Ben:ben@example.org', MH_TODO_SESSION_SECRET: SECRET });
const { default: handler } = await import('../functions/land3d.mjs');
const hash = (t) => `'sha256-${crypto.createHash('sha256').update(t).digest('base64')}'`;
function cookie(email) { const p = Buffer.from(`${email}|${Math.floor(Date.now() / 1000) + 86400}`).toString('base64url'); return `mh_todo=${encodeURIComponent(`${p}.${crypto.createHmac('sha256', SECRET).update(p).digest('base64url')}`)}`; }
const get = (p, as) => handler(new Request(`https://site.example.test/3dland/${p}`, { headers: as ? { cookie: cookie(as) } : {} }));
const scripts = (r) => (r.headers.get('content-security-policy').match(/script-src ([^;]*)/) || [])[1];

test('no inline script may run except the two that are named: the page\'s import map and the sign-in script', async () => {
  const signIn = await get(''), html = await signIn.text(); assert.equal(signIn.status, 401);
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]); assert.equal(inline.length, 1);
  const src = scripts(signIn); assert.ok(!src.includes('unsafe-inline')); assert.ok(!src.includes('unsafe-eval')); assert.ok(src.includes("'self'"));
  assert.ok(src.includes(hash(inline[0])), 'the sign-in script as it was sent matches its hash'); assert.ok(src.includes(hash(MAP)), 'the published import map matches its hash');
  const page = await get('', 'ana@example.org'); assert.equal(page.status, 200); assert.equal(scripts(page), src);
  assert.match(page.headers.get('content-security-policy'), /style-src 'self' 'unsafe-inline'/, 'styles keep theirs');
});

test('the sign-in page says to use one browser, and holds a place for what is waiting on this phone', async () => {
  const html = await (await get('')).text();
  assert.match(html, /Always open this page in the same browser, not inside the mail app/); assert.match(html, /id="waiting" role="status"><\/p>/);
  assert.match(html, /indexedDB\.databases/); assert.ok(!/\$\{/.test(html.match(/<script>([\s\S]*?)<\/script>/)[1]), 'nothing is put into the script');
});

test('the oldest page that may write is read from the published files', async () => {
  globalThis.fetch = async () => new Response('{}', { status: 404 });   // a database without migration 075, and never the network
  Object.assign(process.env, { SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'k' });
  assert.deepEqual((await (await get('api/together', 'ana@example.org')).json()).pv, { min: 3 });
});
