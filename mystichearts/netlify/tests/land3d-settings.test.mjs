// node --test mystichearts/netlify/tests/land3d-settings.test.mjs
// Every setting of the private page's gate: on, off, unset and mistyped. A setting that is wrong switches its own part
// off, never something open. The parts themselves are tested in the other land3d files. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const SECRET = 'test-secret-test-secret-test-secret-0001', ANA = 'ana@example.org';
const BASE = {
  MH_TODO_PEOPLE: `Ana:${ANA},Ben:ben@example.org`, MH_TODO_SESSION_SECRET: SECRET, SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'service',
  LAND3D_OWNERS: ANA, LAND3D_REALTIME_KEY: 'anon', LAND3D_NOTES: '1', LAND3D_NOTE_PHOTOS: '1', LAND3D_STUDIO: '1', LAND3D_RENDER_KEY: 'r'.repeat(32),
};
const calls = []; let codes = true;
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url); calls.push(`${init.method || 'GET'} ${u.pathname}${u.search}`);
  if (u.pathname.endsWith('/rpc/land3d_door')) return codes ? reply(200, { codes: [], invite: null, guests: [] }) : reply(404, { code: 'PGRST202' });
  if (u.pathname.includes('/rpc/')) return reply(200, { head: null, saves: [], shots: [], renders: [] });
  return reply(200, []);
};
// a fresh copy of the gate for each case, since it remembers what the database last said
let n = 0;
async function gate(more = {}, unset = []) {
  for (const k of Object.keys(process.env)) if (/^(LAND3D_|MH_TODO_|SUPABASE_)/.test(k)) delete process.env[k];
  Object.assign(process.env, BASE, more); for (const k of unset) delete process.env[k]; calls.length = 0;
  const { default: handler } = await import(`../functions/land3d.mjs?settings=${++n}`);
  const pay = Buffer.from(`${ANA}|${Math.floor(Date.now() / 1000) + 9000}`).toString('base64url'), cookie = `mh_todo=${encodeURIComponent(`${pay}.${crypto.createHmac('sha256', SECRET).update(pay).digest('base64url')}`)}`;
  return async (path, { as = true, put } = {}) => { const r = await handler(new Request(`https://site.example.test/3dland/${path}`, { method: put ? 'PUT' : 'GET', headers: as ? { cookie } : {}, ...(put ? { body: JSON.stringify(put) } : {}) })); const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { /* a page */ } return { status: r.status, j, text }; };
}
const info = async (more, unset) => (await (await gate(more, unset))('api/together')).j;
const OFFS = ['', '0', 'true', 'yes'];   // only the figure 1 switches a thing on

test('everything on: the walk, notes, photos, the invite', async () => {
  const j = await info(); assert.ok(j.walk.room); assert.deepEqual(j.notes, { saved: true, photos: true }); assert.equal(j.me.host, true); assert.equal(j.book.on, false); assert.ok(!('wrong' in j));
});

test('MH_TODO_PEOPLE and MH_TODO_SESSION_SECRET: unset or too short, nobody gets in', async () => {
  for (const [more, unset] of [[{}, ['MH_TODO_PEOPLE']], [{ MH_TODO_PEOPLE: '' }, []], [{}, ['MH_TODO_SESSION_SECRET']], [{ MH_TODO_SESSION_SECRET: 'short' }, []]]) {
    const ask = await gate(more, unset); assert.ok([401, 403].includes((await ask('api/together')).status)); assert.equal((await ask('app.js')).status, 401); assert.equal((await ask('')).status, 401);
  }
});

test('LAND3D_REALTIME_KEY: unset or blank, no walk; the invite is still there', async () => {
  for (const [more, unset] of [[{}, ['LAND3D_REALTIME_KEY']], [{ LAND3D_REALTIME_KEY: '  ' }, []]]) { const j = await info(more, unset); assert.equal(j.walk, null); assert.equal(j.me.host, true); }
});

test('LAND3D_REALTIME_JWT_SECRET: unset or short, no pass is signed; long enough, one is', async () => {
  assert.ok(!('token' in (await info()).walk)); assert.ok(!('token' in (await info({ LAND3D_REALTIME_JWT_SECRET: 'short' })).walk)); assert.ok((await info({ LAND3D_REALTIME_JWT_SECRET: 'j'.repeat(32) })).walk.token);
});

test('LAND3D_NOTES and LAND3D_NOTE_PHOTOS: only 1 is on, and photos need notes', async () => {
  for (const v of OFFS) {
    const ask = await gate({ LAND3D_NOTES: v }); assert.deepEqual((await ask('api/together')).j.notes, { saved: false, photos: false }, v); assert.equal((await ask('api/notes')).status, 404); assert.ok(!calls.some((c) => c.includes('land3d_notes')));
    assert.deepEqual((await info({ LAND3D_NOTE_PHOTOS: v })).notes, { saved: true, photos: false }, v);
  }
  assert.deepEqual((await info({}, ['LAND3D_NOTES'])).notes, { saved: false, photos: false }); assert.deepEqual((await info({}, ['LAND3D_NOTE_PHOTOS'])).notes, { saved: true, photos: false });
});

test('LAND3D_STUDIO: only 1 is on; a shared picture\'s page is there only with it', async () => {
  const on = await gate(); assert.equal((await on('api/saves')).status, 200); assert.equal((await on('s', { as: false })).status, 200);
  for (const [more, unset] of [...OFFS.map((v) => [{ LAND3D_STUDIO: v }, []]), [{}, ['LAND3D_STUDIO']]]) { const ask = await gate(more, unset), r = await ask('api/saves'); assert.equal(r.status, 404); assert.equal(r.j.off, true); assert.equal((await ask('s', { as: false })).status, 401); }
});

test('LAND3D_RENDER_KEY: unset or under 32 characters, the render machine is not listened to', async () => {
  for (const [more, unset] of [[{}, ['LAND3D_RENDER_KEY']], [{ LAND3D_RENDER_KEY: '' }, []], [{ LAND3D_RENDER_KEY: 'short' }, []]]) { const r = await (await gate(more, unset))('api/render-work/claim', { as: false, put: { freeGb: 9 } }); assert.equal(r.j.off, true); }
  assert.ok([401, 403].includes((await (await gate())('api/render-work/claim', { as: false, put: { freeGb: 9 } })).status), 'on, and no key sent');
});

test('LAND3D_OWNERS: unset, blank or somebody not on the team list, nobody can invite', async () => {
  for (const [more, unset] of [[{}, ['LAND3D_OWNERS']], [{ LAND3D_OWNERS: ' , ' }, []], [{ LAND3D_OWNERS: 'x@example.net' }, []]]) { const ask = await gate(more, unset); assert.ok(!(await ask('api/together')).j.me.host); assert.equal((await ask('api/door')).status, 403); }
});

test('no migration 075, or no database key: no codes and no invite, and the emailed link still works', async () => {
  codes = false; const j = await info(); codes = true; assert.ok(!j.me.host); assert.ok(j.walk.room);
  const ask = await gate({}, ['SUPABASE_SERVICE_ROLE_KEY']), k = (await ask('api/together')).j; assert.ok(!k.me.host); assert.deepEqual(k.notes, { saved: false, photos: false }); assert.match((await ask('', { as: false })).text, /id="mail"/); assert.equal(calls.length, 0);
});

test('LAND3D_HOUSE: unset is the real house; mistyped, nothing is saved anywhere, and the setting is named', async () => {
  const home = await gate({}, ['LAND3D_HOUSE']); await home('api/notes'); assert.ok(calls.some((c) => c.includes('house=eq.home')));
  await (await gate({ LAND3D_HOUSE: 'practice' }))('api/notes'); assert.ok(calls.some((c) => c.includes('house=eq.practice')));
  for (const v of ['practice ', 'two words', 'x'.repeat(25)]) {
    const ask = await gate({ LAND3D_HOUSE: v }), j = (await ask('api/together')).j; assert.deepEqual(j.notes, { saved: false, photos: false }, v); assert.deepEqual(j.wrong, ['LAND3D_HOUSE']);
    assert.equal((await ask('api/notes')).status, 404); assert.equal((await ask('api/saves')).j.off, true); assert.ok(!calls.some((c) => c.includes('home')), 'the real house is never touched');
  }
});

test('LAND3D_TZ: unset or mistyped is Texas time, and a mistyped one is named; a zone that exists is used', async () => {
  assert.equal((await info()).tz, 'America/Chicago'); assert.equal((await info({ LAND3D_TZ: 'America/Denver' })).tz, 'America/Denver');
  const j = await info({ LAND3D_TZ: 'Austin' }); assert.equal(j.tz, 'America/Chicago'); assert.deepEqual(j.wrong, ['LAND3D_TZ']);
});

test('LAND3D_PV_MIN: unset, every page may write; a number is the floor; anything else is named', async () => {
  assert.equal((await info()).pv.min, 0); assert.equal((await info({ LAND3D_PV_MIN: '3' })).pv.min, 3);
  const j = await info({ LAND3D_PV_MIN: 'v3' }); assert.equal(j.pv.min, 0); assert.deepEqual(j.wrong, ['LAND3D_PV_MIN']);
});

test('the sign-in page tells a guest that no email comes to them', async () => {
  const { text } = await (await gate())('', { as: false }); assert.match(text, /Guests are not sent an email/); assert.match(text, /For the hosts and the team: enter your email/); assert.ok(!/If that address is on the list/.test(text), 'the guest list is a list too');
});
