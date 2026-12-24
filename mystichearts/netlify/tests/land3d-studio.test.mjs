// node --test mystichearts/netlify/tests/land3d-studio.test.mjs
// Saves, pictures, renders and the shared picture, through the real gate. No network, made-up people.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeStudioStandin, LIMITS } from './land3d-studio-standin.mjs';
import { makeDoorStandin } from './land3d-door-standin.mjs';

const SECRET = 'test-secret-test-secret-test-secret-0001', ANA = 'ana@example.org', BEN = 'ben@example.org', SAM = 'sam@example.org', KEY = 'render-key-render-key-render-key-0001';
const clock = { shift: 0 }, now = () => Date.now() + clock.shift, db = makeStudioStandin({ now }), codes = makeDoorStandin(), files = new Map(), box = { missing: false, stuck: false };
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url), out = (status, body) => new Response(JSON.stringify(body), { status }), name = u.pathname.split('/').pop(), method = init.method || 'GET';
  assert.equal(u.host, 'proj.example.test', 'nothing goes anywhere else'); assert.equal(init.headers.Authorization, 'Bearer service');
  if (codes.has(name)) return out(200, codes.call(name, JSON.parse(init.body)));
  if (name.startsWith('land3d_studio')) {
    if (box.missing || !db.has(name)) return out(404, { code: 'PGRST202' });
    try { return out(200, db.call(name, JSON.parse(init.body))); } catch (e) { return out(400, { code: e.code, message: e.message }); }
  }
  const f = u.pathname.match(/^\/storage\/v1\/object\/land3d-studio\/([\w./-]+)$/)?.[1]; if (!f) return out(404, {});
  if (method === 'POST') { await box.onPost?.(f); files.set(f, Buffer.from(init.body)); return out(200, {}); }
  if (method === 'DELETE' && box.stuck) return out(500, {});
  if (!files.has(f)) return out(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });   // as the real store says it
  if (method === 'DELETE') { files.delete(f); return out(200, {}); }
  return new Response(files.get(f));
};
let gate;
async function fresh(extra = {}) {
  for (const k of Object.keys(process.env)) if (/^(LAND3D_|MH_TODO_|SUPABASE_)/.test(k)) delete process.env[k];
  Object.assign(process.env, { MH_TODO_PEOPLE: `Ana:${ANA},Ben:${BEN},Sam:${SAM}`, MH_TODO_SESSION_SECRET: SECRET, SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'service', LAND3D_STUDIO: '1', LAND3D_RENDER_KEY: KEY, LAND3D_OWNERS: `${ANA},${BEN}`, LAND3D_HOUSE: 'one', ...extra });
  db.reset(); codes.reset(); files.clear(); clock.shift = 0; box.missing = box.stuck = false; box.onPost = null; gate = (await import(`../functions/land3d.mjs?${crypto.randomUUID()}`)).default;
}
const mailed = (email) => { const p = Buffer.from(`${email}|${Math.floor(Date.now() / 1000) + 86400}`).toString('base64url'); return `mh_todo=${encodeURIComponent(`${p}.${crypto.createHmac('sha256', SECRET).update(p).digest('base64url')}`)}`; };
const ask = async (path, { as, cookie, put, bytes, headers = {}, method } = {}) => {
  const r = await gate(new Request(`https://site.example.test/3dland/${path}`, { method: method || (put || bytes ? 'PUT' : 'GET'), headers: { ...(as ? { cookie: mailed(as) } : cookie ? { cookie } : {}), 'x-nf-client-connection-ip': '203.0.113.7', ...headers }, body: bytes || (put && JSON.stringify(put)) }));
  const raw = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(raw); } catch { /* a file or a page */ } return { status: r.status, j, raw, headers: r.headers };
};
const id = () => crypto.randomUUID(), save = (over = {}) => ({ parent: null, rev: 1, device: 'phone', data: { 'wall.kitchen': 'white' }, count: 1, says: ['Kitchen walls: white'], ...over });
// The smallest thing with a JPEG's beginning and its size in it.
const jpg = (w = 640, h = 360, extra = 0) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]), Buffer.alloc(extra), Buffer.from([0xff, 0xd9])]);
const glb = (n) => { const b = Buffer.alloc(n); b.write('glTF'); b.writeUInt32LE(2, 4); b.writeUInt32LE(n, 8); return b; };
const scene = { cam: { p: [1, 2, 3], q: [0, 0, 0, 1], fov: 50, aspect: 1.78 }, sun: { dir: [0, 1, 0], elevation: 40, on: true }, inside: true }, work = { 'x-render-key': KEY };
const shot = async (as = ANA, s = id()) => { assert.equal((await ask(`api/shots/${s}`, { as, put: { label: 'The porch', w: 640, h: 360 } })).status, 200); assert.equal((await ask(`api/shots/${s}/file`, { as, bytes: jpg() })).status, 200); return s; };
const render = async (as = ANA, r = id(), n = 40) => { const a = await ask(`api/renders/${r}`, { as, put: { label: 'Porch', size: 'hd', parts: 2, bytes: n, scene } }); if (a.status !== 200) return a; const g = glb(n); assert.equal((await ask(`api/renders/${r}/part/0`, { as, bytes: g.subarray(0, 20) })).status, 200); assert.equal((await ask(`api/renders/${r}/part/1`, { as, bytes: g.subarray(20) })).status, 200); return { ...await ask(`api/renders/${r}/send`, { as, put: {} }), id: r }; };

test('a save grows, is kept, and then only its name changes; no email leaves', async () => {
  await fresh(); const a = id(), b = id();
  assert.deepEqual((await ask(`api/saves/${a}`, { as: ANA, put: save() })).j, { ok: true, rev: 1, state: 'open' });
  assert.equal((await ask(`api/saves/${a}`, { as: ANA, put: save({ rev: 3, data: { x: 1 } }) })).j.rev, 3);
  assert.equal((await ask(`api/saves/${a}`, { as: ANA, put: save({ rev: 2 }) })).j.rev, 3, 'an older one changes nothing'); assert.deepEqual((await ask(`api/saves/${a}`, { as: BEN })).j.data, { x: 1 });
  assert.equal((await ask(`api/saves/${a}`, { as: BEN, put: save({ rev: 9 }) })).status, 403);
  assert.deepEqual((await ask(`api/saves/${a}/keep`, { as: ANA, put: { expect: null, name: 'First' } })).j, { head: a }); assert.deepEqual((await ask(`api/saves/${a}/keep`, { as: ANA, put: { expect: null } })).j, { head: a }, 'twice is harmless');
  const late = await ask(`api/saves/${a}`, { as: ANA, put: save({ rev: 9 }) }); assert.equal(late.status, 409); assert.equal(late.j.ended, true);
  await ask(`api/saves/${b}`, { as: BEN, put: save({ parent: a }) }); const moved = await ask(`api/saves/${b}/keep`, { as: BEN, put: { expect: null } }); assert.equal(moved.status, 409); assert.equal(moved.j.moved, true); assert.equal(moved.j.head, a);
  assert.equal((await ask(`api/saves/${b}/keep`, { as: BEN, put: { expect: a } })).j.head, b); assert.deepEqual((await ask(`api/saves/${a}/keep`, { as: ANA, put: { expect: null } })).j, { head: b }, 'a keep sent again never takes the newer one back');
  assert.equal((await ask(`api/saves/${a}/name`, { as: BEN, put: { name: `  ${'n'.repeat(80)}` } })).status, 200);
  const list = await ask('api/saves', { as: BEN }); assert.deepEqual(list.j.saves.map((v) => [v.id, v.by, v.mine, v.state, v.name?.length]), [[b, 'Ben', true, 'kept', undefined], [a, 'Ana', false, 'kept', 60]]); assert.ok(!list.raw.includes('@') && !list.raw.includes('"data"')); assert.ok(Number.isInteger(list.j.saves[0].made));
});
test('left for 30 minutes or behind a newer sitting: previous. Discarded is kept, and comes back', async () => {
  await fresh(); const a = id(), b = id(), c = id(), st = async () => Object.fromEntries((await ask('api/saves', { as: ANA })).j.saves.map((v) => [v.id, v.state]));
  await ask(`api/saves/${a}`, { as: ANA, put: save() }); await ask(`api/saves/${b}`, { as: ANA, put: save() }); await ask(`api/saves/${c}`, { as: ANA, put: save({ device: 'laptop' }) });
  assert.deepEqual(await st(), { [a]: 'previous', [b]: 'open', [c]: 'open' }); clock.shift = 31 * 60000; assert.equal((await st())[b], 'previous'); assert.equal((await ask(`api/saves/${b}`, { as: ANA, put: save({ rev: 2 }) })).j.state, 'open');
  assert.equal((await ask(`api/saves/${b}/discard`, { as: BEN, put: {} })).status, 403); assert.equal((await ask(`api/saves/${b}/discard`, { as: ANA, put: {} })).status, 200); assert.equal((await st())[b], 'discarded');
  assert.equal((await ask(`api/saves/${b}`, { as: ANA, put: save({ rev: 5 }) })).j.ended, true); await ask(`api/saves/${b}/restore`, { as: ANA, put: {} }); assert.equal((await st())[b], 'previous');
});
test('a save that cannot be one is refused, and so is a tree that bites its tail', async () => {
  await fresh(); const a = id(), b = id(), put = (over) => ask(`api/saves/${a}`, { as: ANA, put: save(over) }).then((r) => r.status);
  assert.equal(await put({ data: { ['k'.repeat(161)]: 1 } }), 400); assert.equal(await put({ data: { x: 'y'.repeat(65537) } }), 413); assert.equal(await put({ data: [] }), 400); assert.equal(await put({ parent: 'nope' }), 400); assert.equal(await put({ rev: -1 }), 400); assert.equal(await put({ data: { x: 'a\u0000' } }), 400);
  assert.equal(await put({}), 200); await ask(`api/saves/${b}`, { as: ANA, put: save({ parent: a }) }); assert.equal(await put({ rev: 2, parent: b }), 400); assert.equal(await put({ rev: 2, parent: a }), 400);
});
test('a small picture on a save: checked, and not replaced once the save has ended', async () => {
  await fresh(); const a = id(); await ask(`api/saves/${a}`, { as: ANA, put: save() }); assert.equal((await ask(`api/saves/${a}/thumb`, { as: ANA })).status, 404);
  assert.equal((await ask(`api/saves/${a}/thumb`, { as: ANA, bytes: Buffer.from('not a picture') })).status, 400); assert.equal((await ask(`api/saves/${a}/thumb`, { as: ANA, bytes: jpg(9, 9, 41000) })).status, 413); assert.equal((await ask(`api/saves/${a}/thumb`, { as: BEN, bytes: jpg() })).status, 403);
  await ask(`api/saves/${a}/keep`, { as: ANA, put: { expect: null } }); assert.equal((await ask(`api/saves/${a}/thumb`, { as: ANA, bytes: jpg() })).status, 200, 'one that was still on its way'); assert.equal((await ask(`api/saves/${a}/thumb`, { as: ANA, bytes: jpg(9, 9) })).status, 200, 'sent twice is no fault');
  const r = await ask(`api/saves/${a}/thumb`, { as: BEN }); assert.equal(r.headers.get('content-type'), 'image/jpeg'); assert.deepEqual(r.raw, jpg()); assert.equal((await ask('api/saves', { as: BEN })).j.saves[0].thumb, true);
});
test('pictures: listed when the file is there, forgotten by their maker or a host, file and all', async () => {
  await fresh(); const a = id(); await ask(`api/shots/${a}`, { as: SAM, put: { label: 'Porch', w: 10, h: 10 } }); assert.deepEqual((await ask('api/shots', { as: ANA })).j.shots, []);
  assert.equal((await ask(`api/shots/${a}/file`, { as: SAM, bytes: Buffer.from('GIF89a') })).status, 400); assert.equal((await ask(`api/shots/${a}/file`, { as: SAM, bytes: jpg(9, 9, 4.6 * 1048576) })).status, 413); await shot(SAM, a);
  const s = (await ask('api/shots', { as: ANA })).j.shots[0]; assert.deepEqual([s.by, s.mine, s.kind, s.link], ['Sam', false, 'photo', null]); assert.deepEqual((await ask(`api/shots/${a}/file`, { as: ANA })).raw, jpg());
  const b = await shot(ANA); assert.equal((await ask(`api/shots/${b}/forget`, { as: SAM, put: {} })).status, 403);
  box.stuck = true; assert.equal((await ask(`api/shots/${a}/forget`, { as: ANA, put: {} })).status, 200); assert.equal((await ask(`api/shots/${a}/file`, { as: ANA })).status, 404); assert.equal(files.size, 2);
  box.stuck = false; assert.equal((await ask(`api/shots/${a}/forget`, { as: ANA, put: {} })).status, 200, 'twice is harmless, and the file that would not go goes now'); assert.equal(files.size, 1);
  assert.equal((await ask(`api/shots/${a}`, { as: SAM, put: { label: 'x', w: 1, h: 1 } })).j.ended, true, 'and it does not come back');
});
test('there is an end to the room for pictures', async () => {
  await fresh(); for (let i = 0; i < LIMITS.shotsEach; i++) db.call('land3d_studio_shot_put', { p_house: 'one', p_id: id(), p_who: ANA, p_label: '', p_w: 1, p_h: 1, p_save: null });
  assert.equal((await ask(`api/shots/${id()}`, { as: ANA, put: { label: '', w: 1, h: 1 } })).status, 429); assert.equal((await ask(`api/shots/${id()}`, { as: BEN, put: { label: '', w: 1, h: 1 } })).status, 200);
});
test('a shared link opens one picture for anyone, until it is switched off, and says nothing else', async () => {
  await fresh(); const a = await shot(); assert.equal((await ask(`api/shots/${a}/link`, { as: SAM, put: { on: true, days: 7 } })).status, 403); assert.equal((await ask(`api/shots/${a}/link`, { as: ANA, put: { on: true, days: 8 } })).status, 400);
  const l = (await ask(`api/shots/${a}/link`, { as: ANA, put: { on: true, days: 7 } })).j, t = l.url.split('#')[1]; assert.match(l.url, /^https:\/\/site\.example\.test\/3dland\/s#[\w-]{43}$/); assert.ok(l.until > Date.now() + 6.9 * 864e5);
  assert.equal((await ask(`api/shots/${a}/link`, { as: ANA, put: { on: true, days: null } })).j.url, l.url, 'the same link, now without an end'); assert.deepEqual((await ask('api/shots', { as: BEN })).j.shots[0].link, { url: l.url, until: null });
  assert.ok(!JSON.stringify(db.state).includes(t), 'the token is kept nowhere');
  const got = await ask('api/shared', { put: { token: t } }); assert.equal(got.status, 200); assert.deepEqual(got.raw, jpg()); assert.equal(got.headers.get('cache-control'), 'no-store'); assert.equal(got.headers.get('content-type'), 'image/jpeg');
  assert.equal((await ask('api/shared', { put: { token: t.slice(1) + 'A' } })).status, 404); assert.equal((await ask('api/shared', { put: { token: 5 } })).status, 404); assert.equal((await ask('api/shared', {})).status, 405); assert.equal((await ask('api/shared', { put: { token: t }, headers: { origin: 'https://other.example.net' } })).status, 403);
  await ask(`api/shots/${a}/link`, { as: ANA, put: { on: false } }); assert.equal((await ask('api/shared', { put: { token: t } })).status, 404);
  const l2 = (await ask(`api/shots/${a}/link`, { as: BEN, put: { on: true, days: 1 } })).j; assert.notEqual(l2.url, l.url); clock.shift = 25 * 3600000; assert.equal((await ask('api/shared', { put: { token: l2.url.split('#')[1] } })).status, 404); assert.equal((await ask('api/shots', { as: ANA })).j.shots[0].link, null);
  let last; for (let i = 0; i < 70; i++) last = await ask('api/shared', { put: { token: 'A'.repeat(43) } }); assert.equal(last.status, 429); assert.equal((await ask('api/shared', { put: { token: 'A'.repeat(43) }, headers: { 'x-nf-client-connection-ip': '198.51.100.4' } })).status, 404);
});
test('a link made under another secret has ended, and a new one can be made in one tap', async () => {
  await fresh(); const a = await shot(), l = (await ask(`api/shots/${a}/link`, { as: ANA, put: { on: true, days: 7 } })).j; db.state.shots[a].hash = 'f'.repeat(64);   // as if the secret had changed since
  assert.equal((await ask('api/shots', { as: ANA })).j.shots[0].link, null); const again = await ask(`api/shots/${a}/link`, { as: ANA, put: { on: true, days: 7 } }); assert.equal(again.status, 200); assert.notEqual(again.j.url, l.url);
});
test('the page of a shared picture: public, still, and quiet about the house', async () => {
  await fresh(); const r = await ask('s'), html = String(r.raw), p = r.headers.get('content-security-policy'); assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store'); assert.match(r.headers.get('x-robots-tag'), /noindex/); assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  const h = (tag) => `'sha256-${crypto.createHash('sha256').update(html.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))[1]).digest('base64')}'`; assert.ok(p.includes(`script-src ${h('script')};`) && p.includes(`style-src ${h('style')};`) && !p.includes('unsafe')); assert.match(html, /<title>A shared picture<\/title>/); assert.ok(!/mystic|heart|house|home|og:image/i.test(html));
  await fresh({ LAND3D_STUDIO: '' }); assert.equal((await ask('s')).status, 401); assert.equal((await ask('api/shared', { put: { token: 'A'.repeat(43) } })).j.off, true);
});
test('a render: sent in pieces, drawn once, and then a picture like any other; the model is gone', async () => {
  await fresh(); const r = await render(); assert.equal(r.status, 200); const none = await ask('api/render-work/claim', { put: { freeGb: 4.9 }, headers: work }); assert.equal(none.j.job, null);
  const l = (await ask('api/renders', { as: BEN })).j; assert.equal(l.on, true); assert.equal(l.ahead, 1); assert.deepEqual([l.renders[0].by, l.renders[0].mine, l.renders[0].state, l.renders[0].shot], ['Ana', false, 'waiting', null]);
  const { job } = (await ask('api/render-work/claim', { put: { freeGb: 50 }, headers: work })).j; assert.deepEqual(job, { id: r.id, size: 'hd', scene, parts: 2 }); assert.equal((await ask('api/render-work/claim', { put: { freeGb: 50 }, headers: work })).j.job, null, 'one at a time');
  assert.deepEqual(Buffer.concat([(await ask(`api/render-work/${r.id}/part/0`, { headers: work })).raw, (await ask(`api/render-work/${r.id}/part/1`, { headers: work })).raw]), glb(40)); assert.equal((await ask(`api/render-work/${r.id}/part/2`, { headers: work })).status, 404);
  assert.deepEqual((await ask(`api/render-work/${r.id}/progress`, { put: { pct: 41.6 }, headers: work })).j, { stop: false }); assert.equal((await ask('api/renders', { as: ANA })).j.renders[0].progress, 42);
  assert.equal((await ask(`api/render-work/${r.id}/result`, { bytes: Buffer.from('nope'), headers: work })).status, 400); for (let i = 0; i < 2; i++) assert.equal((await ask(`api/render-work/${r.id}/result`, { bytes: jpg(1920, 1080), headers: work })).status, 200, 'twice is harmless');
  const done = (await ask('api/renders', { as: ANA })).j.renders[0]; assert.equal(done.state, 'done'); const s = (await ask('api/shots', { as: ANA })).j.shots; assert.equal(s.length, 1); assert.deepEqual([s[0].id, s[0].kind, s[0].w, s[0].h, s[0].by, s[0].label], [done.shot, 'render', 1920, 1080, 'Ana', 'Porch']);
  assert.deepEqual([...files.keys()], [`one/shots/${done.shot}.jpg`]); assert.equal((await ask(`api/shots/${done.shot}/link`, { as: ANA, put: { on: true, days: 30 } })).status, 200); await ask(`api/shots/${done.shot}/forget`, { as: ANA, put: {} }); assert.equal((await ask('api/renders', { as: ANA })).j.renders[0].shot, null); assert.equal(files.size, 0);
});
test('a render can be cancelled, fail, or be left behind by the machine', async () => {
  await fresh(); const a = await render(), claim = async () => (await ask('api/render-work/claim', { put: { freeGb: 50 }, headers: work })).j.job; assert.equal((await claim()).id, a.id);
  assert.equal((await ask(`api/renders/${a.id}/cancel`, { as: SAM, put: {} })).status, 403); await ask(`api/renders/${a.id}/cancel`, { as: ANA, put: {} }); assert.deepEqual((await ask(`api/render-work/${a.id}/progress`, { put: { pct: 50 }, headers: work })).j, { stop: true }); assert.equal((await ask(`api/render-work/${a.id}/result`, { bytes: jpg(), headers: work })).status, 409); assert.equal(files.size, 0);
  const b = await render(BEN); assert.equal((await claim()).id, b.id); clock.shift = 46 * 60000; assert.equal((await claim()).id, b.id, 'given back once'); clock.shift *= 2; assert.equal(await claim(), null); const x = (await ask('api/renders', { as: BEN })).j.renders[0]; assert.equal(x.state, 'failed'); assert.ok(x.say); assert.equal(files.size, 0);
  const c = await render(BEN); await claim(); await ask(`api/render-work/${c.id}/failed`, { put: { say: 'Too big for this machine.' }, headers: work }); assert.equal((await ask('api/renders', { as: BEN })).j.renders[0].say, 'Too big for this machine.');
});
test('what is not a model, or not all of it, is not taken', async () => {
  await fresh(); const r = id(), put = (o = {}) => ask(`api/renders/${r}`, { as: ANA, put: { label: '', size: 'hd', parts: 2, bytes: 40, scene, ...o } }).then((x) => x.status); assert.equal(await put({ size: '8k' }), 400); assert.equal(await put({ parts: 17 }), 400); assert.equal(await put({ bytes: 9e7 }), 400); assert.equal(await put({ scene: { ...scene, cam: { p: [1] } } }), 400); assert.equal(await put(), 200);
  const part = (n, bytes, as = ANA) => ask(`api/renders/${r}/part/${n}`, { as, bytes }).then((x) => x.status); assert.equal(await part(0, Buffer.alloc(20)), 400); assert.equal(await part(0, glb(20)), 400, 'its own length is not what was said'); assert.equal(await part(0, glb(40).subarray(0, 20)), 200); assert.equal((await ask(`api/renders/${r}/send`, { as: ANA, put: {} })).j.parts, true); assert.equal(await part(1, Buffer.alloc(30)), 409); assert.equal(await part(2, Buffer.alloc(1)), 409); assert.equal(await part(1, Buffer.alloc(20), BEN), 403); assert.equal(files.size, 1);
});
test('two on the way for each person, ten a day', async () => {
  await fresh(); const a = await render(), b = await render(); assert.equal((await render()).status, 429); assert.equal((await render(BEN)).status, 200); for (const x of [a, b]) await ask(`api/renders/${x.id}/cancel`, { as: ANA, put: {} });
  for (let i = 0; i < 8; i++) { const r = await render(); assert.equal(r.status, 200); await ask(`api/renders/${r.id}/cancel`, { as: ANA, put: {} }); } assert.match((await render()).j.error, /ten in one day/);
});
test('the render machine needs its key; a short key switches renders off', async () => {
  await fresh(); for (const h of [{}, { 'x-render-key': KEY.slice(1) }]) assert.equal((await ask('api/render-work/claim', { put: { freeGb: 50 }, headers: h })).status, 403); assert.equal((await ask('api/render-work/claim', { as: ANA, put: { freeGb: 50 } })).status, 403);
  await fresh({ LAND3D_RENDER_KEY: 'short' }); assert.equal((await ask('api/render-work/claim', { put: { freeGb: 50 }, headers: { 'x-render-key': 'short' } })).j.off, true); assert.equal((await ask('api/renders', { as: ANA })).j.on, false); assert.equal((await render()).j.off, true);
});
test('guests and strangers get nothing; another house sees nothing; before the switch or the migration it says off', async () => {
  await fresh(); const a = id(), s = await shot(); await ask(`api/saves/${a}`, { as: ANA, put: save() });
  const inv = (await ask('api/door/invite', { as: ANA, put: { old: null } })).j.invite, g = (await ask('api/enter', { put: { invite: inv.id, code: inv.code, email: 'guest@example.net' } })).headers.getSetCookie()[0].split(';')[0];
  for (const p of ['api/saves', `api/saves/${a}`, 'api/shots', `api/shots/${s}/file`, 'api/renders']) { assert.equal((await ask(p, { cookie: g })).status, 403, p); assert.equal((await ask(p)).status, 401, p); } assert.equal((await ask(`api/shots/${id()}`, { cookie: g, put: { label: '', w: 1, h: 1 } })).status, 403);
  assert.equal((await ask('api/saves', { as: ANA, method: 'POST', bytes: Buffer.from('{}') })).status, 405);
  process.env.LAND3D_HOUSE = 'two'; assert.deepEqual((await ask('api/saves', { as: ANA })).j, { head: null, saves: [] }); assert.equal((await ask(`api/saves/${a}`, { as: ANA })).status, 404); assert.equal((await ask(`api/saves/${a}`, { as: ANA, put: save({ rev: 9 }) })).status, 404); assert.equal((await ask(`api/shots/${s}/file`, { as: ANA })).status, 404);
  process.env.LAND3D_HOUSE = 'one'; box.missing = true; const off = await ask('api/saves', { as: ANA }); assert.equal(off.status, 404); assert.equal(off.j.off, true); await fresh({ LAND3D_STUDIO: '0' }); assert.equal((await ask('api/shots', { as: ANA })).j.off, true);
});
test('a small picture sent twice at the same moment, after its save was kept, is still there', async () => {
  await fresh(); const a = id(), put = () => ask(`api/saves/${a}/thumb`, { as: ANA, bytes: jpg() }); await ask(`api/saves/${a}`, { as: ANA, put: save() }); await ask(`api/saves/${a}/keep`, { as: ANA, put: { expect: null } });
  let go; const held = new Promise((ok) => { go = ok; }); let n = 0; box.onPost = () => (++n === 1 ? held : null); const slow = put(); while (!n) await new Promise((ok) => setTimeout(ok, 1)); assert.equal((await put()).status, 200); go(); assert.equal((await slow).status, 200);
  assert.equal((await ask(`api/saves/${a}/thumb`, { as: ANA })).status, 200);
});
test('a shared link ends when the person who switched it on leaves the team, and does not come back to life', async () => {
  await fresh(); const s = await shot(SAM), open = (url) => ask('api/shared', { put: { token: url.split('#')[1] } }).then((r) => r.status), on = (as) => ask(`api/shots/${s}/link`, { as, put: { on: true, days: null } }).then((r) => r.j.url);
  const first = await on(SAM); assert.equal(await open(first), 200); assert.equal(await on(SAM), first, 'the same address while it lives'); assert.ok(!JSON.stringify((await ask('api/shots', { as: ANA })).j).includes('@'));
  process.env.MH_TODO_PEOPLE = `Ana:${ANA},Ben:${BEN}`; assert.equal(await open(first), 404); assert.equal((await ask('api/shots', { as: ANA })).j.shots[0].link, null);
  const [x, y] = await Promise.all([on(ANA), on(BEN)]); assert.equal(x, y, 'two hosts at once get one address'); assert.notEqual(x, first); assert.equal(await open(x), 200); assert.equal(await open(first), 404);
  process.env.MH_TODO_PEOPLE = `Ana:${ANA},Ben:${BEN},Sam:${SAM}`; assert.equal(await open(first), 404, 'nor when they are back');
});
test('a picture begun, given up after a day, and sent after all is not swept away', async () => {
  await fresh(); const late = id(), begin = () => ask(`api/shots/${late}`, { as: SAM, put: { label: '', w: 1, h: 1 } }); await begin(); clock.shift = 90000000; const other = await shot(ANA); assert.equal(db.state.trash.length, 1);
  await begin(); assert.equal((await ask(`api/shots/${late}/file`, { as: SAM, bytes: jpg() })).status, 200); await ask(`api/shots/${other}/forget`, { as: ANA, put: {} }); assert.equal((await ask(`api/shots/${late}/file`, { as: SAM })).status, 200);
});
test('room is counted by the larger of two files sent at once, and the pieces of renders have a limit together', async () => {
  await fresh(); const s = id(), a = { p_house: 'one', p_id: s, p_who: ANA }, file = (p_bytes, p_done) => db.call('land3d_studio_shot_file', { ...a, p_bytes, p_done }); db.call('land3d_studio_shot_put', { ...a, p_label: '', p_w: 1, p_h: 1, p_save: null });
  file(4e6, false); file(10, false); file(4e6, true); file(10, true); assert.equal(db.state.shots[s].bytes, 4e6);
  const put = (p_who, p_id = id(), p_bytes = 64 * 1048576) => db.call('land3d_studio_render_put', { p_house: 'one', p_id, p_who, p_label: '', p_size: 'hd', p_parts: 16, p_bytes, p_scene: {} }).refused, small = id();
  assert.equal(put(ANA), undefined); assert.equal(put(ANA), undefined); assert.equal(put(BEN), undefined); assert.equal(put(BEN, small, 20), undefined); assert.equal(put(BEN, small), undefined, 'four of 64 MB'); assert.equal(put(SAM, id(), 20), 'queue');
});
