// node --test mystichearts/netlify/tests/land3d-practice.test.mjs
// A practice preview: everything the gate does works, from a made-up @netlify/blobs, and nothing goes to Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';

// The package as the gate uses it: a store of the deploy's own, whose conditional writes refuse when the blob has moved on.
const box = globalThis.fakeBlobs = { stores: new Map(), asked: [], clashes: 0, down: false, beforeSet: null };
const FAKE = `const box = globalThis.fakeBlobs; let n = 0;
export function getDeployStore(o) { box.asked.push(o); if (!box.stores.has(o.name)) box.stores.set(o.name, new Map()); const m = box.stores.get(o.name), up = () => { if (box.down) throw new Error('away'); };
  const read = async (d, type) => type === 'json' ? JSON.parse(await d.text()) : type === 'arrayBuffer' ? d.arrayBuffer() : d.text();
  return { async getWithMetadata(k, { type }) { up(); const v = m.get(k); await new Promise((ok) => setTimeout(ok, 1)); return v ? { data: await read(v.d, type), etag: v.etag, metadata: {} } : null; }, async get(k, { type } = {}) { up(); const v = m.get(k); return v ? read(v.d, type) : null; }, async delete(k) { up(); m.delete(k); },
    async set(k, d, c = {}) { up(); const v = m.get(k); if ((c.onlyIfNew && v) || (c.onlyIfMatch !== undefined && v?.etag !== c.onlyIfMatch)) { box.clashes++; return { modified: false }; } if (box.fail > 0 && c.onlyIfMatch) { box.fail--; return { modified: true, etag: '' }; } const etag = '"' + ++n + '"'; m.set(k, { d: new Blob([d]), etag }); return { modified: true, etag }; } }; }`;
registerHooks({ resolve: (name, ctx, next) => (name === '@netlify/blobs' ? { url: `data:text/javascript,${encodeURIComponent(FAKE)}`, shortCircuit: true } : next(name, ctx)) });

const SECRET = 'test-secret-test-secret-test-secret-0001', ANA = 'ana@example.org', KEY = 'practice-key-practice-key-practice-key';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'land3d-practice-')), FILE = path.join(dir, 'land3d-practice.json'); process.chdir(dir); process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
let calls = 0; globalThis.fetch = async () => { calls++; return new Response('{}', { status: 404 }); };   // a Supabase without any of the tables
async function fresh(set = { studio: true, renderKey: KEY }, env = {}) {
  for (const k of Object.keys(process.env)) if (/^(LAND3D_|MH_TODO_|SUPABASE_)/.test(k)) delete process.env[k];
  Object.assign(process.env, { MH_TODO_PEOPLE: `Ana:${ANA},Ben:ben@example.org`, MH_TODO_SESSION_SECRET: SECRET, SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'service', LAND3D_REALTIME_KEY: 'anon', LAND3D_NOTES: '1', LAND3D_NOTE_PHOTOS: '1', LAND3D_OWNERS: `${ANA},ben@example.org`, LAND3D_PERSON_SECRET: 'p'.repeat(32), LAND3D_HOUSE: 'one', LAND3D_BOOK: '1', ...env });
  if (set === null) fs.rmSync(FILE, { force: true }); else fs.writeFileSync(FILE, typeof set === 'string' ? set : JSON.stringify(set));
  box.stores.clear(); box.asked = []; box.clashes = 0; box.down = false; calls = 0; return again();
}
const again = async () => (await import(`../functions/land3d.mjs?${crypto.randomUUID()}`));   // another running copy of the function: nothing in memory
const mailed = (email) => { const p = Buffer.from(`${email}|${Math.floor(Date.now() / 1000) + 86400}`).toString('base64url'); return `mh_todo=${encodeURIComponent(`${p}.${crypto.createHmac('sha256', SECRET).update(p).digest('base64url')}`)}`; };
const ask = async (gate, where, { as = ANA, cookie, put, bytes, headers = {} } = {}) => { const r = await gate.default(new Request(`https://site.example.test/3dland/${where}`, { method: put || bytes ? 'PUT' : 'GET', headers: { ...(cookie || as ? { cookie: cookie || mailed(as) } : {}), ...headers }, body: bytes || (put && JSON.stringify(put)) })); const raw = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(raw); } catch { /* a file */ } return { status: r.status, j, raw, cookie: r.headers.getSetCookie()[0]?.split(';')[0] }; };
const id = () => crypto.randomUUID(), jpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 9, 0, 16, 1, 1, 0x11, 0, 0xff, 0xd9]), save = { parent: null, rev: 1, device: 'd', data: { a: 1 }, count: 1, says: [] };

test('notes, photos, codes, saves, pictures and renders all work and stay, and Supabase is never asked', async () => {
  const g = await fresh(), n = id(), v = id(), s = id(), r = id();
  assert.equal((await ask(g, `api/notes/${n}`, { put: { text: 'Hello', made: 1, edited: 2 } })).status, 200); assert.equal((await ask(g, `api/notes/${n}/photo`, { bytes: jpg })).status, 200);
  const code = 'ABCD-EFGH-JKMN'; assert.equal((await ask(g, 'api/door/code', { put: { code } })).status, 200); assert.equal((await ask(g, `api/saves/${v}`, { put: save })).j.state, 'open'); assert.equal((await ask(g, `api/saves/${v}`, { put: { ...save, rev: 2, data: { x: 'a\u0000' } } })).status, 400);
  assert.equal((await ask(g, `api/shots/${s}`, { put: { label: 'P', w: 16, h: 9 } })).status, 200); assert.equal((await ask(g, `api/shots/${s}/file`, { bytes: jpg })).status, 200); const token = (await ask(g, `api/shots/${s}/link`, { put: { on: true, days: 1 } })).j.url.split('#')[1];
  const g2 = await again(); assert.equal((await ask(g2, 'api/notes')).j.notes[0].photo, true); assert.deepEqual((await ask(g2, `api/notes/${n}/photo`)).raw, jpg); assert.deepEqual((await ask(g2, `api/saves/${v}`)).j.data, { a: 1 }); assert.deepEqual((await ask(g2, 'api/shared', { as: null, put: { token } })).raw, jpg);
  const inside = await ask(g2, 'api/enter', { as: null, put: { code } }); assert.equal(inside.status, 200); assert.equal((await ask(g2, 'api/together', { cookie: inside.cookie })).j.me.name, 'Ana');
  const glb = Buffer.alloc(20); glb.write('glTF'); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(20, 8); const key = { 'x-render-key': KEY };
  assert.equal((await ask(g2, `api/renders/${r}`, { put: { label: '', size: 'hd', parts: 1, bytes: 20, scene: { cam: { p: [0, 0, 0], q: [0, 0, 0, 1], fov: 50, aspect: 1 }, sun: { dir: [0, 1, 0], elevation: 1, on: true }, inside: false } } })).status, 200); assert.equal((await ask(g2, `api/renders/${r}/part/0`, { bytes: glb })).status, 200); assert.equal((await ask(g2, `api/renders/${r}/send`, { put: {} })).status, 200);
  assert.equal((await ask(g, 'api/render-work/claim', { as: null, put: { freeGb: 9 }, headers: key })).j.job.id, r); assert.deepEqual((await ask(g, `api/render-work/${r}/part/0`, { as: null, headers: key })).raw, glb); assert.equal((await ask(g, `api/render-work/${r}/result`, { as: null, bytes: jpg, headers: key })).status, 200); assert.equal((await ask(g, 'api/renders')).j.renders[0].state, 'done');
  assert.equal((await ask(g, `api/shots/${s}/forget`, { put: {} })).status, 200); assert.equal((await ask(g, `api/shots/${s}/file`)).status, 404);
  assert.equal(calls, 0); assert.ok(box.asked.every((o) => o.name === 'land3d-practice' && o.consistency === 'strong')); const kept = [...box.stores.get('land3d-practice').keys()]; assert.ok(!kept.some((k) => k.includes(s) || k.includes('/renders/')), 'files that are done with are gone');
});
test('a write that failed quietly is done again', async () => {
  const g = await fresh(), a = id(); await ask(g, `api/saves/${a}`, { put: save }); box.fail = 2; assert.equal((await ask(g, `api/saves/${a}`, { put: { ...save, rev: 2, data: { b: 2 } } })).status, 200); assert.equal(box.fail, 0); assert.deepEqual((await ask(g, `api/saves/${a}`)).j.data, { b: 2 });
});
test('the walk has a room of its own, the page is told, and the record is off', async () => {
  const g = await fresh(), t = (await ask(g, 'api/together')).j; assert.equal(t.practice, true); assert.notEqual(t.walk.room, g.roomFor().room); assert.deepEqual(t.book, { on: false }); assert.equal((await ask(g, 'api/book')).status, 404);
  const real = await fresh(null, { LAND3D_BOOK: '' }), u = (await ask(real, 'api/together')).j; assert.equal(u.practice, undefined); assert.equal(u.walk.room, real.roomFor().room); assert.ok(calls > 0); assert.equal(box.asked.length, 0, 'without the file, Blobs is never asked for');
  assert.equal((await ask(real, 'api/render-work/claim', { as: null, put: { freeGb: 9 }, headers: { 'x-render-key': KEY } })).j.off, true, 'the settings of practice hold in practice only');
});
test('many writes at once: each is kept', async () => {
  await fresh(); const gates = await Promise.all(Array.from({ length: 6 }, again)), ids = gates.map(id), got = await Promise.all(gates.map((g, i) => ask(g, `api/saves/${ids[i]}`, { put: { ...save, device: String(i) } }))); assert.deepEqual(got.map((x) => x.status), [200, 200, 200, 200, 200, 200]); assert.ok(box.clashes > 0); assert.equal((await ask(gates[0], 'api/saves')).j.saves.length, 6);
  const keeps = await Promise.all(gates.map((g, i) => ask(g, `api/saves/${ids[i]}/keep`, { put: { expect: null } }))); assert.equal(keeps.filter((k) => k.status === 200).length, 1); assert.equal(calls, 0);
});
test('a practice that cannot be read, or a store that is away, is an error and never the real records', async () => {
  const bad = await fresh('{ not json'); assert.equal((await ask(bad, 'api/notes')).status, 500); assert.equal(calls, 0); const g = await fresh(); box.down = true; assert.equal((await ask(g, 'api/notes')).status, 500); assert.equal((await ask(g, `api/saves/${id()}`, { put: save })).status, 500); assert.equal(calls, 0);
});
test('publishing refuses practice without a draft', () => {
  const run = (env) => { try { execFileSync('bash', [new URL('../../scripts/publish-mhh.sh', import.meta.url).pathname], { env: { PATH: process.env.PATH, ...env }, stdio: 'pipe' }); return ''; } catch (e) { return `${e.status} ${e.stderr}`; } }; assert.match(run({ PRACTICE: '1' }), /^1 PRACTICE=1 goes with DRAFT/); assert.match(run({ PRACTICE: 'yes', DRAFT: 'x' }), /^1 PRACTICE=1 goes with DRAFT/);
});
