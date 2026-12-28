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
import { hashCode } from '../functions/lib/land3d-door.mjs';

// The package as the gate uses it: a store of the deploy's own, whose conditional writes refuse when the blob has moved on.
const box = globalThis.fakeBlobs = { stores: new Map(), asked: [], clashes: 0, down: false, beforeSet: null };
const FAKE = `const box = globalThis.fakeBlobs; let n = 0;
export function getDeployStore(o) { box.asked.push(o); if (!box.stores.has(o.name)) box.stores.set(o.name, new Map()); const m = box.stores.get(o.name), up = () => { if (box.down) throw new Error('away'); };
  const read = async (d, type) => type === 'json' ? JSON.parse(await d.text()) : type === 'arrayBuffer' ? d.arrayBuffer() : d.text();
  return { async getWithMetadata(k, { type }) { up(); const v = m.get(k); await new Promise((ok) => setTimeout(ok, 1)); return v ? { data: await read(v.d, type), etag: v.etag, metadata: {} } : null; }, async get(k, { type } = {}) { up(); const v = m.get(k); return v ? read(v.d, type) : null; }, async delete(k) { up(); m.delete(k); },
    async set(k, d, c = {}) { up(); const v = m.get(k); if ((c.onlyIfNew && v) || (c.onlyIfMatch !== undefined && v?.etag !== c.onlyIfMatch)) { box.clashes++; return { modified: false }; } if (box.fail > 0 && c.onlyIfMatch) { box.fail--; return { modified: true, etag: '' }; } const etag = '"' + ++n + '"'; m.set(k, { d: new Blob([d]), etag }); return { modified: true, etag }; } }; }`;
registerHooks({ resolve: (name, ctx, next) => (name === '@netlify/blobs' ? { url: `data:text/javascript,${encodeURIComponent(FAKE)}`, shortCircuit: true }
  : name.endsWith('/practice/on.mjs') ? { url: `data:text/javascript,export const PRACTICE = ${box.on}; // ${crypto.randomUUID()}`, shortCircuit: true } : next(name, ctx)) });   // as the publish script leaves it

const SECRET = 'test-secret-test-secret-test-secret-0001', ANA = 'ana@example.org', KEY = 'practice-key-practice-key-practice-key';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'land3d-practice-')), FILE = path.join(dir, 'land3d-practice.json'); process.chdir(dir); process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
let calls = 0; globalThis.fetch = async () => { calls++; return new Response('{}', { status: 404 }); };   // a Supabase without any of the tables
const ADMIN = '4827159', GUEST = '604';   // made up, for the vault door
const TWO = [ANA, 'ben@example.org'];
async function fresh(set = { studio: true, renderKey: KEY, owners: TWO }, env = {}) {
  for (const k of Object.keys(process.env)) if (/^(LAND3D_|MH_TODO_|SUPABASE_)/.test(k)) delete process.env[k];
  Object.assign(process.env, { MH_TODO_PEOPLE: `Ana:${ANA},Ben:ben@example.org`, MH_TODO_SESSION_SECRET: SECRET, SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'service', LAND3D_REALTIME_KEY: 'anon', LAND3D_NOTES: '1', LAND3D_NOTE_PHOTOS: '1', LAND3D_OWNERS: `${ANA},ben@example.org`, LAND3D_PERSON_SECRET: 'p'.repeat(32), LAND3D_HOUSE: 'one', LAND3D_BOOK: '1', ...env });
  if (set === null) fs.rmSync(FILE, { force: true }); else fs.writeFileSync(FILE, typeof set === 'string' ? set : JSON.stringify(set));
  box.on = env.on ?? set !== null; delete process.env.on; box.stores.clear(); box.asked = []; box.clashes = 0; box.down = false; calls = 0; return again();
}
const again = async () => (await import(`../functions/land3d.mjs?${crypto.randomUUID()}`));   // another running copy of the function: nothing in memory
const mailed = (email) => { const p = Buffer.from(`${email}|${Math.floor(Date.now() / 1000) + 86400}`).toString('base64url'); return `mh_todo=${encodeURIComponent(`${p}.${crypto.createHmac('sha256', SECRET).update(p).digest('base64url')}`)}`; };
const ask = async (gate, where, { as = ANA, cookie, put, bytes, headers = {} } = {}) => { const r = await gate.default(new Request(`https://${box.host || 'try--site.netlify.app'}/3dland/${where}`, { method: put || bytes ? 'PUT' : 'GET', headers: { ...(cookie || as ? { cookie: cookie || mailed(as) } : {}), ...headers }, body: bytes || (put && JSON.stringify(put)) })); const raw = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(raw); } catch { /* a file */ } return { status: r.status, j, raw, cookie: r.headers.getSetCookie()[0]?.split(';')[0] }; };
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
test('practice is never on for the live site, and a preview that lost its settings never writes to the real records', async () => {
  const stray = await fresh({ studio: true, renderKey: KEY }, { on: false }); for (const p of ['', 'api/notes', 'api/together']) assert.equal((await ask(stray, p)).status, 500, 'a stray file'); assert.equal(calls, 0); assert.equal(box.asked.length, 0);
  const lost = await fresh(null, { on: true }); assert.equal((await ask(lost, `api/notes/${id()}`, { put: { text: 'Hello', made: 1, edited: 2 } })).status, 500); assert.equal(calls, 0, 'published as practice, its file left out');
  const g = await fresh(); for (box.host of ['mysticheartshealing.com', 'mysticheartshealing.netlify.app', 'mhh.handprotocol.org']) assert.equal((await ask(g, 'api/notes')).status, 500, box.host); box.host = ''; assert.equal(box.asked.length, 0); assert.equal((await ask(g, 'api/notes')).status, 200);
});
// The whole publish script in a made-up repository, with every program that would build, fetch or send replaced by a note of what it was asked.
test('the publish script: the live site never gets anything of practice, whatever the settings files say', () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'land3d-publish-')), here = new URL('../..', import.meta.url).pathname, site = path.join(top, 'mystichearts'), bin = path.join(top, 'bin'), sent = path.join(top, 'sent');
  try {
    for (const d of [`${site}/scripts`, `${site}/netlify`, `${top}/scripts`, `${top}/viewer`, bin]) fs.mkdirSync(d, { recursive: true });
    for (const f of ['publish-mhh.sh', 'simple-codes.mjs']) fs.copyFileSync(`${here}scripts/${f}`, `${site}/scripts/${f}`); fs.cpSync(`${here}netlify/functions`, `${site}/netlify/functions`, { recursive: true }); fs.writeFileSync(`${top}/viewer/home.html`, '<p>');
    const tool = (at, body) => fs.writeFileSync(at, `#!/bin/bash\n${body}\n`, { mode: 0o755 }); tool(`${top}/scripts/publish-guard.sh`, 'exit 0'); tool(`${bin}/npx`, 'mkdir -p out; echo hi > out/index.html'); tool(`${bin}/npm`, 'exit 0'); tool(`${bin}/git`, `[ "$2" = --short ] && echo abc || echo "${top}"`); tool(`${bin}/netlify`, `cp -r . "${sent}"; echo "$*" > "${sent}/args"`);
    const run = (env = {}, settings = '') => { fs.rmSync(sent, { recursive: true, force: true }); fs.writeFileSync(`${site}/.env.production`, settings); let bad = ''; try { execFileSync('bash', [`${site}/scripts/publish-mhh.sh`], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: top, LAND3D_DIR: `${top}/viewer`, NETLIFY_AUTH_TOKEN: 'none', ...env }, stdio: 'pipe' }); } catch (e) { bad = String(e.stderr) || 'stopped'; }
      const read = (f) => { try { return fs.readFileSync(`${sent}/${f}`, 'utf8'); } catch { return ''; } }; return { bad, args: read('args'), on: /^export const PRACTICE = true;$/m.test(read('functions/lib/practice/on.mjs')), file: read('land3d-practice.json') }; };
    const own = `${top}/.local/state/land3d/owners.txt`, none = run({ PRACTICE: '1', DRAFT: 'try-1' }); assert.match(none.bad, /nobody could invite/); assert.equal(none.args, '', 'no owners, nothing sent'); fs.writeFileSync(own, 'ana@example.org\nben@example.org\n');
    const codes = `${top}/.local/state/land3d/simple-codes.txt`, unset = run({ PRACTICE: '1', DRAFT: 'try-1' }); assert.match(unset.bad, /simple-codes\.txt is not there/); assert.equal(unset.args, '', 'no numbers, nothing sent'); fs.writeFileSync(codes, `admin ${ADMIN}\nguest ${GUEST}\n`, { mode: 0o644 });
    const live = run(); assert.equal(live.bad, ''); assert.match(live.args, /--prod/); assert.equal(live.on, false); assert.equal(live.file, '');
    const p = run({ PRACTICE: '1', DRAFT: 'try-1' }); assert.equal(p.bad, ''); assert.match(p.args, /--alias try-1/); assert.doesNotMatch(p.args, /--prod/); assert.equal(p.on, true); assert.equal(JSON.parse(p.file).studio, true); assert.deepEqual(JSON.parse(p.file).owners, TWO);
    // The two numbers stay in a private file on this computer; only their salted hashes are sent.
    const { simple } = JSON.parse(p.file); assert.deepEqual(Object.keys(simple).sort(), ['admin', 'at', 'guest']); for (const k of ['admin', 'guest']) assert.match(simple[k], /^[\w-]{22}\.[\w-]{43}$/); assert.equal(JSON.parse(p.file).codes, undefined, 'no long codes besides');
    assert.equal(fs.statSync(codes).mode & 0o777, 0o600); assert.equal(execFileSync('grep', ['-rlwE', `${ADMIN}|${GUEST}`, top], { encoding: 'utf8' }).trim(), codes, 'the numbers are in their own file and nowhere else, not in what is sent');
    for (const wrong of [`admin ${ADMIN}\n`, `admin ${ADMIN}\nguest ${ADMIN}\n`, `admin ${ADMIN}\nguest 12\n`, `admin ${ADMIN}\nadmin ${GUEST}\n`, `${ADMIN}\n`]) { fs.writeFileSync(codes, wrong); const r = run({ PRACTICE: '1', DRAFT: 'try-1' }); assert.match(r.bad, /simple-codes\.txt.*stop/); assert.ok(!r.bad.includes(ADMIN), 'and no number is printed'); assert.equal(r.args, ''); }
    fs.writeFileSync(codes, `admin ${ADMIN}\nguest ${GUEST}\n`);
    const draft = run({ DRAFT: 'try-1' }); assert.equal(draft.on, false); assert.equal(draft.file, '');
    for (const [env, settings] of [[{}, 'PRACTICE=1\n'], [{ DRAFT: 'try-1', PRACTICE: '1' }, 'DRAFT=\n'], [{ DRAFT: '--prod' }, '']]) { const r = run(env, settings); assert.notEqual(r.bad, '', settings); assert.equal(r.args, '', 'nothing was sent'); }
    // The hashes in anything that is not practice, the live site or a plain draft, wherever it lies: stop. The local file of numbers: never, in practice either.
    for (const at of [`${top}/viewer/land3d-practice.json`, `${site}/netlify/functions/land3d-practice.json`, `${site}/netlify/functions/lib/practice/land3d-practice.json`]) {
      fs.writeFileSync(at, p.file); for (const env of [{}, { DRAFT: 'try-1' }]) { const r = run(env); assert.match(r.bad, /practice preview is in this publish/, at); assert.equal(r.args, '', 'nothing was sent'); } fs.rmSync(at);
    }
    for (const name of ['simple-codes.txt', 'practice-codes.txt']) { fs.copyFileSync(codes, `${top}/viewer/${name}`); for (const env of [{}, { DRAFT: 'try-1', PRACTICE: '1' }]) { const r = run(env); assert.match(r.bad, /list of practice codes is in this publish/); assert.equal(r.args, ''); } fs.rmSync(`${top}/viewer/${name}`); }
    fs.writeFileSync(`${top}/viewer/land3d-practice.json`, '{}'); const s = run(); assert.match(s.bad, /practice preview is in this publish/); assert.equal(s.args, '');
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
});
test('the guest list a preview begins with is on it, stays, can be taken off, and lets nobody in', async () => {
  const g = await fresh({ studio: true, renderKey: KEY, owners: TWO, guests: ['Guest@Example.org'] }), list = async (x) => (await ask(x, 'api/door')).j.guests.map((y) => y.email);
  assert.deepEqual(await list(g), ['guest@example.org']); const one = (await ask(g, 'api/door')).j.guests[0]; assert.equal(one.inside, false); assert.equal(one.joined, null);
  assert.equal((await ask(g, 'api/door/guest', { put: { email: 'two@example.org' } })).status, 200); const g2 = await again(); assert.deepEqual(await list(g2), ['guest@example.org', 'two@example.org']); assert.equal((await ask(g2, 'api/door')).j.guests[0].id, one.id);
  assert.equal((await ask(g2, 'api/door', { as: 'guest@example.org' })).status, 403); assert.equal((await ask(g2, 'api/notes', { as: 'guest@example.org' })).status, 403);
  assert.equal((await ask(g2, 'api/door/forget', { put: { id: one.id } })).status, 200); assert.deepEqual(await list(await again()), ['two@example.org']); assert.equal(calls, 0);
});
test('who can invite on a preview comes from its own file, never from the live settings', async () => {
  const CY = 'cy@example.org', people = { MH_TODO_PEOPLE: `Ana:${ANA},Ben:ben@example.org,Cy:${CY}` }, put = { code: 'ABCD-EFGH-JKMN' };
  const g = await fresh(undefined, { ...people, LAND3D_OWNERS: CY }); for (const as of TWO) assert.equal((await ask(g, 'api/door', { as })).status, 200, as);
  assert.equal((await ask(g, 'api/door', { as: CY })).status, 403); assert.equal((await ask(g, 'api/door/invite', { as: CY, put: { old: null } })).status, 403); assert.equal((await ask(g, 'api/door/code', { as: CY, put })).status, 403);
  const n = await fresh({ studio: true, renderKey: KEY }, people); assert.equal((await ask(n, 'api/door')).status, 403, 'nobody named'); assert.equal(calls, 0);
});
// The vault door's two short numbers. Made up: nobody uses these.
const simple = async () => ({ admin: await hashCode(ADMIN), guest: await hashCode(GUEST), at: '2026-12-24T12:00:00.000Z' }), CODES = { studio: true, renderKey: KEY, owners: TWO, simple: await simple() };
const enter = (g, put, ip = '203.0.113.7') => ask(g, 'api/enter', { as: null, put, headers: { 'x-nf-client-connection-ip': ip } });
const BEN = 'ben@example.org', GIA = 'gia@example.net', own = (g, email = GIA, name = 'Gia') => enter(g, { email, code: GUEST, name });
test('an owner: their email and the owners\' number, then a host, as with the emailed link; the number alone, or with another email, is nothing', async () => {
  const g = await fresh(CODES), inside = await enter(g, { email: ' BEN@example.org ', code: ` ${ADMIN.slice(0, 3)}-${ADMIN.slice(3)}` }), { cookie } = inside; assert.deepEqual(inside.j, { ok: true }); assert.match(cookie, /^mh_3d=/); assert.ok(!Buffer.from(cookie.split('=')[1].split('.')[0], 'base64url').toString().includes(ADMIN));
  const g2 = await again(), me = (await ask(g2, 'api/together', { cookie })).j.me; assert.deepEqual(me, (await ask(g2, 'api/together', { as: BEN })).j.me); assert.equal(me.host, true); assert.equal((await ask(g2, 'api/notes', { cookie })).status, 200);
  const d = (await ask(g2, 'api/door', { cookie })).j; assert.ok(d.mine, 'so the page does not ask them to make one'); assert.deepEqual(d.guests, [], 'an owner is no guest'); assert.equal((await ask(g2, 'api/door/invite', { cookie, put: { old: null } })).status, 200);
  for (const put of [{ code: ADMIN }, { email: 'no email', code: ADMIN }]) assert.equal((await enter(g, put, '198.51.100.5')).status, 400); const no = await enter(g, { email: GIA, code: ADMIN, name: 'Gia' }, '198.51.100.5'), wrong = await enter(g, { email: BEN, code: '5555555' }, '198.51.100.5'), other = await enter(g, { email: BEN, code: GUEST, name: 'Benny' }, '198.51.100.5');
  for (const r of [no, wrong, other]) { assert.equal(r.status, 403); assert.equal(r.cookie, undefined); assert.deepEqual(r.j, no.j, 'which of the two was wrong is not told'); }
  assert.equal((await enter(await fresh({ ...CODES, owners: [ANA] }), { email: BEN, code: ADMIN })).status, 403, 'on the team list and not an owner'); assert.equal(calls, 0);
});
test('a guest: email, number, a name the first time; an account that is the same one next time and on another phone', async () => {
  const g = await fresh({ ...CODES, guests: ['listed@example.net'] }), first = await enter(g, { email: 'Gia@Example.net', code: GUEST }); assert.deepEqual(first.j, { name: true }); assert.equal(first.cookie, undefined, 'nobody is in yet');
  for (const [name, re] of [['ana', /hosts has that name/], ['B e n', /hosts has that name/], ['123', /letters/]]) { const r = await own(g, GIA, name); assert.equal(r.j.name, true); assert.match(r.j.say, re); assert.equal(r.cookie, undefined); }
  const a = await own(g, GIA, '  Gia <b>\n R. '), me = (await ask(g, 'api/together', { cookie: a.cookie })).j.me; assert.deepEqual(a.j, { ok: true }); assert.equal(me.role, 'guest'); assert.equal(me.name, 'Gia b R.'); assert.equal(me.host, undefined);
  const b = await enter(await again(), { email: GIA.toUpperCase(), code: GUEST }), same = (await ask(g, 'api/together', { cookie: b.cookie })).j; assert.equal(same.me.account, me.account); assert.equal(same.me.name, 'Gia b R.', 'not asked again'); assert.equal(same.walk.room, (await ask(g, 'api/together')).j.walk.room, 'the same walk as the hosts');
  assert.deepEqual((await enter(g, { email: 'listed@example.net', code: GUEST })).j, { name: true }, 'on the list, never here'); assert.equal((await own(g, 'listed@example.net', 'Lis')).status, 200);
  const seen = (await ask(g, 'api/door')).j.guests; assert.deepEqual(seen.map((x) => [x.email, x.name, x.visits]), [['listed@example.net', 'Lis', 1], [GIA, 'Gia b R.', 2]]); assert.ok(seen[1].last > Date.now() - 60000);
  for (const p of ['api/door', 'api/shots', 'api/renders', 'api/book', 'api/feedback']) assert.ok([403, 404].includes((await ask(g, p, { cookie: a.cookie })).status), p); for (const p of ['api/door/invite', 'api/door/code', `api/shots/${id()}`]) assert.equal((await ask(g, p, { cookie: a.cookie, put: { old: null, code: 'ABCD-EFGH-JKMN' } })).status, 403, p);
  assert.equal((await ask(g, 'api/door/forget', { put: { id: me.account } })).status, 200); for (const c of [a.cookie, b.cookie]) assert.equal((await ask(await again(), 'api/together', { cookie: c })).status, 401, 'taken off the list: out, on every phone'); assert.equal(calls, 0);
});
test('a guest\'s notes and design are their own: other guests are told of nothing, the owners read the notes, and no owner\'s thing can be reached', async () => {
  const g = await fresh(CODES), G = (await own(g)).cookie, H = (await own(g, 'hal@example.net', 'Hal')).cookie, n = id(), mine = id(), v = id(), note = (text) => ({ text, made: 1, edited: 2 });
  assert.equal((await ask(g, `api/notes/${mine}`, { put: note('The owners\' own words') })).status, 200); assert.equal((await ask(g, `api/notes/${n}`, { cookie: G, put: note('A bench here') })).j.note.by, 'Gia');
  const list = async (o) => (await ask(g, 'api/notes', o)).j.notes.map((x) => [x.text, x.by]); assert.deepEqual(await list({ cookie: G }), [['A bench here', 'Gia']]); assert.deepEqual(await list({ cookie: H }), []); assert.equal((await list({})).length, 2, 'the owners see both');
  for (const [c, to] of [[H, n], [G, mine], [H, mine]]) { const r = await ask(g, `api/notes/${to}`, { cookie: c, put: { ...note('taken over'), deleted: true } }); assert.equal(r.status, 404); assert.ok(!JSON.stringify(r.j).includes('words')); assert.equal((await ask(g, `api/notes/${to}/photo`, { cookie: c })).status, 403); }
  assert.equal((await ask(g, `api/notes/${n}`, { put: { ...note('A bench here'), status: 'decided', made: 1, edited: Date.now() } })).status, 200); assert.equal((await ask(g, 'api/notes', { cookie: G })).j.notes[0].status, 'decided', 'an owner may answer it, and it stays the guest\'s');
  assert.equal((await ask(g, `api/saves/${v}`, { cookie: G, put: save })).j.state, 'open'); assert.equal((await ask(g, `api/saves/${v}/keep`, { cookie: G, put: { expect: null } })).status, 200); assert.equal((await ask(g, 'api/saves', { cookie: G })).j.head, v);
  for (const o of [{}, { cookie: H }]) { const s = (await ask(g, 'api/saves', o)).j; assert.equal(s.head, null); assert.deepEqual(s.saves, []); assert.equal((await ask(g, `api/saves/${v}`, o)).status, 404); }
  const again2 = (await enter(await again(), { email: GIA, code: GUEST })).cookie, back = (await ask(g, 'api/saves', { cookie: again2 })).j; assert.equal(back.head, v, 'on another phone it is all there'); assert.equal(back.saves[0].by, 'Gia'); assert.equal(back.saves[0].mine, true);
  assert.equal(calls, 0);   // <body data-visitor> is looked at by the page's own browser suite: there is no page in here
});
test('feedback: kept, then mailed once to the one address, as plain text; the owners can read it, a guest cannot', async () => {
  const sent = [], was = globalThis.fetch; let mail = 200; const g = await fresh({ ...CODES, feedbackTo: 'maker@example.org' }, { RESEND_API_KEY: 'k', EMAIL_FROM: 'Page <page@example.org>' }), G = (await own(g)).cookie, f = id(), put = { text: ' <b>Lovely</b>\nmore light ', place: { room: 'Den', screen: '390 x 844', junk: 'x' } };
  globalThis.fetch = async (u, o) => { assert.equal(String(u), 'https://api.resend.com/emails'); sent.push(JSON.parse(o.body)); return new Response('{}', { status: mail }); };
  try {
    for (let i = 0; i < 2; i++) assert.deepEqual((await ask(g, `api/feedback/${f}`, { cookie: G, put })).j, { ok: true }); assert.equal(sent.length, 1, 'sent again after a lost answer: one mail');
    assert.deepEqual(sent[0].to, ['maker@example.org']); assert.equal(sent[0].reply_to, GIA); assert.match(sent[0].subject, /^\[preview\] 3D house feedback from Gia$/); assert.ok(sent[0].html.includes('&lt;b&gt;Lovely')); assert.ok(!sent[0].html.includes('<b>Lovely')); assert.match(sent[0].text, /Den · 390 x 844/);
    mail = 500; assert.equal((await ask(g, `api/feedback/${id()}`, { put: { text: 'from an owner' } })).status, 200, 'the mail service is away: kept all the same');
    const list = (await ask(g, 'api/feedback')).j.feedback; assert.deepEqual(list.map((x) => [x.name, x.body]), [['Ana', 'from an owner'], ['Gia', '<b>Lovely</b>\nmore light']]); assert.deepEqual(list[1].place, { room: 'Den', view: '', screen: '390 x 844', look: '' });
    assert.equal((await ask(g, 'api/feedback', { cookie: G })).status, 403); for (const text of ['', '  ', 'x'.repeat(2001)]) assert.equal((await ask(g, `api/feedback/${id()}`, { cookie: G, put: { text } })).status, 400); assert.equal((await ask(g, `api/feedback/${id()}`, { as: null, put: { text: 'x' } })).status, 401);
    mail = 200; for (let i = 0; i < 19; i++) assert.equal((await ask(g, `api/feedback/${id()}`, { cookie: G, put: { text: `n ${i}` } })).status, 200); assert.equal((await ask(g, `api/feedback/${id()}`, { cookie: G, put: { text: 'one more' } })).status, 429);
  } finally { globalThis.fetch = was; for (const k of ['RESEND_API_KEY', 'EMAIL_FROM']) delete process.env[k]; }
});
test('a run of wrong numbers is stopped: 5 from one address in 15 minutes, 30 from everybody in an hour; then a right one works again', async () => {
  const real = Date.now; let on = 0; Date.now = () => real() + on; try {
    const g = await fresh(CODES), bad = (ip, i) => enter(g, { email: ANA, code: String(1000 + i) }, ip);
    for (let i = 0; i < 5; i++) assert.equal((await bad('203.0.113.7', i)).status, 403); assert.equal((await bad('203.0.113.7', 9)).status, 429); assert.equal((await enter(g, { email: ANA, code: ADMIN })).status, 429, 'a right one is refused too, or the stop would say which is right'); assert.equal((await own(await again())).status, 429, 'in another copy of the gate as well');
    assert.equal((await enter(g, { email: GIA, code: GUEST, name: 'Gia' }, '198.51.100.1')).status, 200, 'somebody else is not held up'); on = 15 * 60000 + 1000; assert.equal((await own(g)).status, 200, 'a quarter of an hour later');
    for (let i = 0; i < 25; i++) assert.equal((await bad(`198.51.100.${10 + i}`, i)).status, 403, 'from ever new addresses'); assert.equal((await bad('198.51.100.99', 1)).status, 429); assert.equal((await enter(g, { email: ANA, code: ADMIN }, '198.51.100.98')).status, 429);
    on += 3600000; for (let i = 0; i < 12; i++) assert.equal((await enter(g, { email: ANA, code: ADMIN })).status, 200, 'right ones are never counted');
    const all = await Promise.all(Array.from({ length: 9 }, (_, i) => bad('192.0.2.1', i))); assert.equal(all.filter((x) => x.status === 403).length, 5, 'nine at once are no way round it');
  } finally { Date.now = real; }
});
test('the vault door is sent on a practice preview with its script named in the policy; the ways behind it still work', async () => {
  const g = await fresh(CODES), r = await g.default(new Request('https://try--site.netlify.app/3dland/')), html = await r.text(), policy = r.headers.get('content-security-policy'); assert.equal(r.status, 401); assert.match(html, /id="vault"/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]); assert.equal(scripts.length, 3); assert.equal((policy.match(/sha256-/g) || []).length, 3); for (const s of scripts) { assert.ok(policy.includes(`'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`)); new Function(s); } assert.ok(!policy.split(';').find((x) => x.includes('script-src')).includes('unsafe'));
  assert.ok(!/(?:src|href)=|@import|https?:\/\//.test(html), 'nothing from outside'); assert.ok(!html.includes('example.org')); for (const w of ['id="mail"', 'id="guest"', 'id="host"']) assert.ok(html.includes(w));
  const own = 'ABCD-EFGH-JKMN'; assert.equal((await ask(g, 'api/door/code', { put: { code: own } })).status, 200); assert.equal((await enter(g, { code: own })).status, 200, 'a code a host made for themselves');
  const inv = (await ask(g, 'api/door/invite', { put: { old: null } })).j.invite; assert.equal((await enter(g, { invite: inv.id, code: inv.code, email: 'x@example.org' })).status, 200, 'an invite');
});
// What the head script says on <html>, for a browser in a given state.
const opening = (html, { look = null, seen = null, less = false, hash = '', search = '', shut = false } = {}) => {
  const root = { dataset: {} }, meta = {}, store = (v) => ({ getItem: (k) => v[k] ?? null }), win = shut ? { get localStorage() { throw new Error('blocked'); }, get sessionStorage() { throw new Error('blocked'); } } : { localStorage: store({ 'mh-theme': look }), sessionStorage: store({ 'mh-book': seen }) };
  new Function('window', 'document', 'matchMedia', 'location', html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>\s*<style>/)[1])(win, { documentElement: root, querySelector: () => meta }, () => ({ matches: less }), { hash, search }); return { ...root.dataset, bar: meta.content };
};
test('the book opens in full once, short after that, and not at all for less motion or a link that skips the vault; the look follows the page', async () => {
  const g = await fresh(CODES), html = (await ask(g, '', { as: null })).raw.toString();
  assert.deepEqual(opening(html), { theme: 'dark', open: 'full', bar: '#161723' }); assert.deepEqual(opening(html, { look: 'light', seen: '1' }), { theme: 'light', open: 'short', bar: '#eeeef6' }); assert.equal(opening(html, { look: 'x' }).theme, 'dark');
  for (const o of [{ less: true }, { hash: '#invite=1' }, { search: '?t=abc' }, { search: '?a=1&t=abc' }]) assert.equal(opening(html, o).open, 'none'); assert.deepEqual(opening(html, { shut: true }), { theme: 'dark', open: 'full', bar: '#161723' }, 'a browser that blocks its stores');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1], js = html.slice(html.lastIndexOf('<script>'));
  assert.match(css, /prefers-reduced-motion:reduce\)\{\s*#vault \*,[^}]*animation:none!important/); for (const w of ["addEventListener('keydown', settle", "addEventListener('pointerdown'"]) assert.ok(js.includes(w), w);
  // Every opening move is asked for by data-open, only ever a transform, an opacity or the order of the sheets.
  const names = [...css.matchAll(/\[data-open=(?:full|short)\][^{]*\{animation(?:-name)?:([^}]*)\}/g)].flatMap((m) => m[1].split(/,(?![^(]*\))/).map((a) => a.trim().split(' ')[0])); assert.ok(names.length > 15);
  for (const name of new Set(names)) { const at = css.indexOf(`@keyframes ${name}{`); assert.ok(at > 0, name); const body = css.slice(at, css.indexOf('\n', at)); for (const [, prop] of body.matchAll(/[{;]([a-z-]+):/g)) assert.ok(['transform', 'opacity', 'z-index'].includes(prop), `${name} moves ${prop}`); }
  for (const part of ['class="scene" aria-hidden="true"', 'class="words" viewBox="-2 -74 632 102" aria-hidden="true"', 'aria-label="Number pad: enter your code"', 'id="say" role="status"', '<label for="em">Your email</label>', 'Nothing is sent to it.', '<span class="sr">Mystic Hearts</span>']) assert.ok(html.includes(part), part);
});
test('the words of the vault door can be read in both looks', async () => {
  const html = (await ask(await fresh(CODES), '', { as: null })).raw.toString(), vars = (from) => Object.fromEntries([...html.slice(html.indexOf(from), html.indexOf('color-scheme', html.indexOf(from))).matchAll(/--([a-z0-9]+):(#[0-9a-f]{3,6});/g)].map((m) => [m[1], m[2]])), dark = vars('html{--bg'), light = { ...dark, ...vars('html[data-theme=light]{--bg') };
  const lum = (c) => { const h = c.length === 4 ? [...c.slice(1)].map((x) => x + x).join('') : c.slice(1); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0); }, ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  assert.notEqual(dark.bg, light.bg); for (const [name, v] of Object.entries({ dark, light })) { for (const [a, b] of [['ink', 'bg'], ['soft', 'bg'], ['bad', 'bg'], ['soft', 'well'], ['ink', 'key'], ['ink', 'key2'], ['soft', 'plate'], ['soft', 'jamb'], ['ink', 'plate'], ['on', 'fill']]) assert.ok(ratio(v[a], v[b]) >= 4.5, `${name}: ${a} on ${b} is ${ratio(v[a], v[b]).toFixed(2)}`); for (const [a, b] of [['acc', 'well'], ['focus', 'bg'], ['focus', 'plate'], ['edge', 'field']]) assert.ok(ratio(v[a], v[b]) >= 3, `${name}: ${a} on ${b}`); }
});
test('with practice off none of it is there: the live page is the same to the byte, and neither a number nor a preview\'s cookie opens it', async () => {
  const g = await fresh(CODES), cookies = [(await enter(g, { email: ANA, code: ADMIN })).cookie, (await own(g)).cookie], other = await fresh({ ...CODES, simple: await simple() }); for (const cookie of cookies) assert.equal((await ask(other, 'api/together', { cookie })).status, 401, 'a new publish ends them');
  const was = globalThis.fetch, wants = { codes: '10ffe719b3471d4ce69a7447b460a1a79f16bad38553deaf5d8b67ad8d4a5ea5', none: '91ba494bd49cb438ee91f8537db30a95a6b8debccbd5fdb799bfd77216df6194' };
  try { for (const [k, want] of Object.entries(wants)) {   // the page as it was before the vault door, with migration 075 and without. Changed the live page on purpose? Then change these.
    const live = await fresh(null, { LAND3D_REALTIME_KEY: '' }); let tries = 0; globalThis.fetch = async (u) => { const p = String(u); if (p.endsWith('land3d_door_try')) tries++; return k === 'none' ? new Response('{}', { status: 404 }) : new Response(p.endsWith('land3d_door') ? '{"codes":[],"invite":null,"guests":[]}' : '1'); };
    const r = await live.default(new Request('https://site.example.test/3dland/')); assert.equal(crypto.createHash('sha256').update(await r.text()).digest('hex'), want, k); assert.equal((r.headers.get('content-security-policy').match(/sha256-/g) || []).length, 1);
    for (const code of [ADMIN, GUEST]) { const e = await enter(live, { code }); assert.equal(e.status, k === 'none' ? 404 : 403); assert.equal(e.cookie, undefined); } for (const cookie of cookies) assert.equal((await ask(live, 'api/together', { cookie })).status, 401);
  } } finally { globalThis.fetch = was; }
  // Switched on for the live site by LAND3D_SIMPLE: the same door, from the env's hashes. Mistyped: the older page, and the numbers open nothing.
  const { admin, guest, at } = await simple(), twin = (await import('./land3d-door-standin.mjs')).makeDoorStandin(), keep = globalThis.fetch; globalThis.fetch = async (u, o) => { const name = String(u).split('/').pop(); return twin.has(name) ? new Response(JSON.stringify(twin.call(name, JSON.parse(o.body)))) : new Response('{}', { status: 404 }); };
  try { for (const [set, on] of [[`${admin}|${guest}|${at}`, true], [`${admin}|${guest}`, false], [`${admin}|604|${at}`, false], [`${admin}|${guest}|${at}|x`, false]]) {
    twin.reset(); const live = await fresh(null, { LAND3D_SIMPLE: set }), html = await (await live.default(new Request('https://site.example.test/3dland/'))).text(); assert.equal(html.includes('id="vault"'), on, set.slice(-30)); const e = await enter(live, { email: ANA, code: ADMIN }); assert.equal(e.status, on ? 200 : 403); if (on) { assert.equal((await ask(live, 'api/together', { cookie: e.cookie })).j.me.host, true); assert.deepEqual(twin.state.visits.map((x) => [x.email, x.name, x.role]), [[ANA, 'Ana', 'owner']], 'who came is written down'); }
  } } finally { globalThis.fetch = keep; }
  const stray = await fresh(CODES, { on: false }), e = await enter(stray, { email: ANA, code: ADMIN }); assert.equal(e.status, 500); assert.equal(e.cookie, undefined); assert.equal(box.asked.length, 0);
});
