// node --test mystichearts/netlify/tests/land3d-files.test.mjs
// The page's own files: sent smaller when the browser takes it, whole when it does not, and kept by the browser either way.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const SECRET = 'test-secret-test-secret-test-secret-0001', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'land3d-')), at = (f) => path.join(dir, 'land3d-files', f);
fs.mkdirSync(at('')); process.chdir(dir); test.after(() => { process.chdir('/'); fs.rmSync(dir, { recursive: true }); });
const JS = 'export const words = "the same words again and again";\n'.repeat(200), GLB = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(9000, 7)]), JPG = crypto.randomBytes(3000);
for (const [f, b] of [['home.html', '<body class="x">hello'], ['app.js', JS], ['house.glb', GLB], ['a.jpg', JPG]]) fs.writeFileSync(at(f), b);
Object.assign(process.env, { MH_TODO_PEOPLE: 'Ana:ana@example.org', MH_TODO_SESSION_SECRET: SECRET, SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'k' });
globalThis.fetch = async () => new Response('{}', { status: 404 });
const { default: gate } = await import('../functions/land3d.mjs');
const claim = Buffer.from(`ana@example.org|${Math.floor(Date.now() / 1000) + 86400}`).toString('base64url'), cookie = `mh_todo=${encodeURIComponent(`${claim}.${crypto.createHmac('sha256', SECRET).update(claim).digest('base64url')}`)}`;
const get = async (f, headers = {}, method = 'GET') => { const r = await gate(new Request(`https://site.example.test/3dland/${f}`, { method, headers: { cookie, ...headers } })); return { r, h: (k) => r.headers.get(k), body: Buffer.from(await r.arrayBuffer()) }; };

test('brotli, gzip or whole: the browser gets the same file', async () => {
  const a = await get('app.js', { 'accept-encoding': 'gzip, deflate, br, zstd' }); assert.equal(a.h('content-encoding'), 'br'); assert.ok(a.body.length < JS.length / 10); assert.equal(String(zlib.brotliDecompressSync(a.body)), JS); assert.match(a.h('vary'), /Accept-Encoding/);
  const b = await get('house.glb', { 'accept-encoding': 'gzip' }); assert.equal(b.h('content-encoding'), 'gzip'); assert.deepEqual(zlib.gunzipSync(b.body), GLB); assert.equal(b.h('content-type'), 'model/gltf-binary');
  for (const enc of ['', 'identity', 'br;q=0', 'br; q=0.0']) { const c = await get('app.js', { 'accept-encoding': enc }); assert.equal(c.h('content-encoding'), null, enc); assert.equal(String(c.body), JS); }
});
test('a picture and a tiny file go as they are', async () => { for (const f of ['a.jpg', 'home.html']) assert.equal((await get(f, { 'accept-encoding': 'br' })).h('content-encoding'), null); });
test('a file the browser already has is not sent again, though the host may have marked its tag', async () => {
  const br = { 'accept-encoding': 'br' }, tag = (await get('app.js', br)).h('etag'); assert.notEqual(tag, (await get('app.js')).h('etag'));
  for (const t of [tag, `W/${tag}`]) { const n = await get('app.js', { ...br, 'if-none-match': t }); assert.equal(n.r.status, 304); assert.equal(n.body.length, 0); }
});
test('nobody signed in gets no file, small or whole', async () => { const r = await gate(new Request('https://site.example.test/3dland/app.js', { headers: { 'accept-encoding': 'br' } })); assert.equal(r.status, 401); });
