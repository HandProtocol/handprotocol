// node --test mystichearts/netlify/tests/land3d.test.mjs
// The private page's gate: who gets the walk's room, what the page may connect to, and the note routes
// against a pretend Supabase (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const SECRET = 'test-secret-test-secret-test-secret-0001';
const BASE = {
  MH_TODO_PEOPLE: 'Ana:ana@example.org,Ben:ben@example.org', MH_TODO_SESSION_SECRET: SECRET,
  SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key-never-leaves',
};
const KEYS = [...Object.keys(BASE), 'LAND3D_REALTIME_KEY', 'LAND3D_NOTES', 'LAND3D_NOTE_PHOTOS', 'LAND3D_REALTIME_JWT_SECRET'];
function env(extra = {}) { for (const k of KEYS) delete process.env[k]; Object.assign(process.env, BASE, extra); }
const { default: handler, roomFor, csp } = await import('../functions/land3d.mjs');
globalThis.fetch = async () => new Response('{}', { status: 404 });   // a database without migration 075, and never the network

function cookie(email, secret = SECRET, days = 1) {
  const payload = Buffer.from(`${email}|${Math.floor(Date.now() / 1000) + days * 86400}`).toString('base64url');
  return `mh_todo=${encodeURIComponent(`${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}`)}`;
}
const ask = (path, { as = 'ana@example.org', method = 'GET', body, headers = {} } = {}) => handler(new Request(`https://site.example.test/3dland/${path}`, {
  method, headers: { ...(as ? { cookie: cookie(as) } : {}), ...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}), ...headers },
  body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
}));

// A pretend Supabase: the one table and the one bucket, and a list of every call made to it.
// Like Postgres, it gives a JSON column back with its keys in its own order (shorter names first), not as they were sent.
const pgKeys = (v) => (Array.isArray(v) ? v.map(pgKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map((k) => [k, pgKeys(v[k])])) : v);
const asStored = (r) => ({ ...r, point: pgKeys(r.point), view: pgKeys(r.view), extra: pgKeys(r.extra) });
function pretend() {
  const rows = new Map(), files = new Map(), calls = [], box = { fault: null };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method || 'GET'; calls.push({ method, path: u.pathname + u.search, headers: init.headers || {} });
    const out = (status, body) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (u.host !== 'proj.example.test' || init.headers?.Authorization !== 'Bearer service-key-never-leaves') return out(401, { message: 'no' });
    if (u.pathname === '/rest/v1/land3d_notes') {
      const id = (u.searchParams.get('id') || '').replace('eq.', '');
      const house = (u.searchParams.get('house') || '').replace('eq.', '');
      if (method === 'GET') return out(200, (id ? [rows.get(id)].filter(Boolean) : [...rows.values()].filter((r) => !house || (r.house || 'home') === house)).map(asStored));
      if (method === 'POST') { if (box.fault) return out(...box.fault); const r = JSON.parse(init.body); rows.set(r.id, r); return out(201, [asStored(r)]); }
      if (method === 'PATCH') { Object.assign(rows.get(id), JSON.parse(init.body)); return out(204, null); }
    }
    const m = u.pathname.match(/^\/storage\/v1\/object\/land3d-notes\/(.+)$/);
    if (m && method === 'POST') { files.set(m[1], init.body); return out(200, { Key: m[1] }); }
    if (m && method === 'GET') return files.has(m[1]) ? new Response(files.get(m[1]), { status: 200 }) : out(404, { message: 'not found' });
    return out(400, { message: 'the pretend Supabase does not know this call' });
  };
  return Object.assign(box, { rows, files, calls, done: () => { globalThis.fetch = real; } });
}
const ID = '11111111-2222-4333-8444-555555555555';
const NOTE = { text: 'Move the hose bib 2 ft left', kind: 'Plumbing', status: 'open', room: 'kitchen', roomName: 'Kitchen', point: [120.5, 300, 36], on: 'wall', view: { p: [1, 1.6, -3], q: [0, 0, 0, 1], f: 70 }, made: 1000, edited: 2000 };

test('nobody signed in gets nothing from the api; someone taken off the list is told so, and gets nothing else', async () => {
  env({ LAND3D_REALTIME_KEY: 'anon-key' });
  assert.equal((await ask('api/together', { as: null })).status, 401);
  const gone = await ask('api/together', { as: 'eve@example.org' });   // a sound cookie, an address no longer on the list
  assert.equal(gone.status, 403); const said = await gone.json(); assert.equal(said.gone, true); assert.deepEqual(Object.keys(said).sort(), ['error', 'gone']);
  assert.equal((await ask('', { as: 'eve@example.org' })).status, 401, 'the page itself asks for sign-in again');
  assert.equal((await ask('app.js', { as: 'eve@example.org' })).status, 401);
  const forged = await handler(new Request('https://site.example.test/3dland/api/together', { headers: { cookie: cookie('ana@example.org', 'another-secret-another-secret-another-0') } }));
  assert.equal(forged.status, 401);
  assert.equal((await ask('api/notes/' + ID, { as: null, method: 'PUT', body: NOTE })).status, 401);
});

test('together: off until the key is set, then a room, the public key and a first name, never an email or the service key', async () => {
  env();
  let j = await (await ask('api/together')).json();
  assert.equal(j.walk, null); assert.deepEqual(j.me, { name: 'Ana' }); assert.deepEqual(j.notes, { saved: false, photos: false });
  env({ LAND3D_REALTIME_KEY: 'anon-key' });
  const res = await ask('api/together'), raw = await res.text(); j = JSON.parse(raw);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(j.walk.url, 'wss://proj.example.test/realtime/v1'); assert.equal(j.walk.key, 'anon-key');
  assert.match(j.walk.room, /^land3d-[0-9a-f]{32}$/); assert.equal(j.walk.token, undefined);
  assert.ok(!raw.includes('example.org') && !raw.includes('service-key') && !raw.includes(SECRET));
  const ben = await (await ask('api/together', { as: 'ben@example.org' })).json();
  assert.equal(ben.walk.room, j.walk.room, 'two signed-in people get the same room'); assert.equal(ben.me.name, 'Ben');
});

test('the room changes every day at 10:00 UTC, and with the secret', () => {
  env();
  const day = Date.UTC(2026, 11, 22, 10, 0, 0), a = roomFor(day + 1000), b = roomFor(day + 86400000 - 1000), c = roomFor(day - 1000), d = roomFor(day + 86400000 + 1000);
  assert.equal(a.room, b.room); assert.notEqual(a.room, c.room); assert.notEqual(a.room, d.room); assert.equal(a.until, day + 86400000);
  process.env.MH_TODO_SESSION_SECRET = 'a-different-secret-a-different-secret-00'; assert.notEqual(roomFor(day + 1000).room, a.room);
  process.env.MH_TODO_SESSION_SECRET = 'short'; assert.equal(roomFor(day), null);
});

test('the optional token: signed, ten minutes, names only its room', async () => {
  const jwtSecret = 'jwt-secret-jwt-secret-jwt-secret-0000001';
  env({ LAND3D_REALTIME_KEY: 'anon-key', LAND3D_REALTIME_JWT_SECRET: jwtSecret });
  const { walk } = await (await ask('api/together')).json(), [h, p, s] = walk.token.split('.');
  assert.equal(s, crypto.createHmac('sha256', jwtSecret).update(`${h}.${p}`).digest('base64url'));
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(claims.land3d_room, walk.room); assert.equal(claims.exp - claims.iat, 600); assert.equal(claims.role, 'authenticated');
  assert.ok(!('email' in claims) && !('sub' in claims));
});

test('the page may connect to itself, and to the realtime host only when the walk is on', async () => {
  env();
  assert.match(csp(), /connect-src 'self' data: blob:;/);
  env({ LAND3D_REALTIME_KEY: 'anon-key' });
  assert.match(csp(), /connect-src 'self' data: blob: wss:\/\/proj\.example\.test;/);
  assert.ok(!csp().includes('https://proj.example.test'), 'WebSocket only, no plain requests to that host');
  const page = await ask('', { as: null });
  assert.equal(page.status, 401); assert.match(page.headers.get('content-security-policy'), /wss:\/\/proj\.example\.test/);
  env({ LAND3D_REALTIME_KEY: 'anon-key', SUPABASE_URL: 'not a url' }); assert.match(csp(), /connect-src 'self' data: blob:;/);
});

test('notes: off without the flag; with it, saved through the service role and read back', async () => {
  env(); const sbx = pretend();
  try {
    assert.equal((await ask('api/notes')).status, 404); assert.equal(sbx.calls.length, 0);
    env({ LAND3D_NOTES: '1' });
    const put = await ask('api/notes/' + ID, { method: 'PUT', body: { ...NOTE, by: 'Someone Else' }, headers: { origin: 'https://site.example.test' } });
    assert.equal(put.status, 200);
    const { note } = await put.json();
    assert.equal(note.by, 'Ana', 'the name comes from the sign-in, not from the page'); assert.equal(note.text, NOTE.text); assert.deepEqual(note.point, NOTE.point);
    assert.equal(sbx.rows.get(ID).created_by, 'Ana'); assert.ok(!JSON.stringify([...sbx.rows.values()]).includes('example.org'), 'no email in the table');
    const list = await (await ask('api/notes', { as: 'ben@example.org' })).json();
    assert.equal(list.notes.length, 1); assert.equal(list.notes[0].made, 1000); assert.equal(list.notes[0].edited, 2000); assert.deepEqual(list.notes[0].view, NOTE.view);
    assert.ok(sbx.calls.every((c) => c.headers['Accept-Profile'] === 'command'));
  } finally { sbx.done(); }
});

test('notes: the newer edit wins, the first writer stays on the note, a delete is a marker', async () => {
  env({ LAND3D_NOTES: '1' }); const sbx = pretend();
  try {
    await ask('api/notes/' + ID, { method: 'PUT', body: NOTE });
    const older = await (await ask('api/notes/' + ID, { as: 'ben@example.org', method: 'PUT', body: { ...NOTE, text: 'stale', edited: 1500 } })).json();
    assert.equal(older.kept, 'theirs'); assert.equal(older.note.text, NOTE.text);
    const newer = await (await ask('api/notes/' + ID, { as: 'ben@example.org', method: 'PUT', body: { ...NOTE, status: 'decided', edited: 3000 } })).json();
    assert.equal(newer.note.status, 'decided'); assert.equal(newer.note.by, 'Ana'); assert.equal(sbx.rows.get(ID).edited_by, 'Ben');
    await ask('api/notes/' + ID, { method: 'PUT', body: { ...NOTE, deleted: true, edited: 4000 } });
    assert.equal(sbx.rows.get(ID).deleted, true); assert.equal(sbx.rows.size, 1);
  } finally { sbx.done(); }
});

test('notes: what is refused', async () => {
  env({ LAND3D_NOTES: '1' }); const sbx = pretend();
  try {
    const bad = (body, path = 'api/notes/' + ID, extra = {}) => ask(path, { method: 'PUT', body, ...extra }).then((r) => r.status);
    assert.equal(await bad({ ...NOTE, text: '   ' }), 400);
    assert.equal(await bad({ ...NOTE, point: [1, 2] }), 400);
    assert.equal(await bad({ ...NOTE, point: [1, 2, 99999] }), 400);
    assert.equal(await bad({ ...NOTE, view: { p: [1, 2, 3] } }), 400);
    assert.equal(await bad(NOTE, 'api/notes/not-an-id'), 404);
    assert.equal(await bad(NOTE, 'api/notes/' + ID, { headers: { origin: 'https://elsewhere.example' } }), 403);
    assert.equal(await bad(NOTE, 'api/notes/' + ID, { headers: { 'sec-fetch-site': 'cross-site' } }), 403);
    assert.equal((await ask('api/notes/' + ID, { method: 'POST', body: NOTE })).status, 405);
    assert.equal((await ask('api/nothing')).status, 404);
    assert.equal(sbx.rows.size, 0);
    const odd = await (await ask('api/notes/' + ID, { method: 'PUT', body: { ...NOTE, kind: 'Gossip', status: 'whatever' } })).json();
    assert.equal(odd.note.kind, 'Question'); assert.equal(odd.note.status, 'open');
  } finally { sbx.done(); }
});

test('photos: off without the flag; with it, a JPEG goes to the private bucket and comes back only through the gate', async () => {
  env({ LAND3D_NOTES: '1' }); const sbx = pretend(), jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  try {
    await ask('api/notes/' + ID, { method: 'PUT', body: NOTE });
    assert.equal((await ask(`api/notes/${ID}/photo`, { method: 'PUT', body: jpeg })).status, 404);
    env({ LAND3D_NOTES: '1', LAND3D_NOTE_PHOTOS: '1' });
    assert.equal((await ask(`api/notes/${ID}/photo`, { method: 'PUT', body: new Uint8Array([1, 2, 3, 4, 5]) })).status, 400, 'not a JPEG');
    assert.equal((await ask(`api/notes/${ID}/photo`, { method: 'PUT', body: new Uint8Array(1500001).fill(0xff) })).status, 400, 'too big');
    assert.equal((await ask('api/notes/99999999-2222-4333-8444-555555555555/photo', { method: 'PUT', body: jpeg })).status, 404, 'no note, no photo');
    assert.equal((await ask(`api/notes/${ID}/photo`, { method: 'PUT', body: jpeg })).status, 200);
    assert.equal(sbx.rows.get(ID).has_photo, true); assert.ok(sbx.files.has(`${ID}.jpg`));
    const got = await ask(`api/notes/${ID}/photo`, { as: 'ben@example.org' });
    assert.equal(got.status, 200); assert.equal(got.headers.get('content-type'), 'image/jpeg'); assert.match(got.headers.get('cache-control'), /private/);
    assert.deepEqual(new Uint8Array(await got.arrayBuffer()), jpeg);
    assert.equal((await ask(`api/notes/${ID}/photo`, { as: null })).status, 401);
  } finally { sbx.done(); }
});

test('the page itself still only answers GET, and files still need the sign-in', async () => {
  env();
  assert.equal((await ask('home.html', { method: 'PUT', body: {} })).status, 405);
  assert.equal((await ask('app.js', { as: null })).status, 401);
});

// --- added with the record (2026-12-22): notes per house, fields kept, a clash on the gate's clock, removing words

const NEW = { 'x-land3d-pv': '1' };   // a page that says its version gets the gate's-clock rule
const putNote = async (body, opts = {}) => { const r = await ask('api/notes/' + (opts.id || ID), { method: 'PUT', body, ...opts }); return { status: r.status, ...(await r.json()) }; };

test('notes belong to one house: another house does not list them, cannot overwrite them, cannot read their photo', async () => {
  env({ LAND3D_NOTES: '1', LAND3D_NOTE_PHOTOS: '1', LAND3D_HOUSE: 'dev' }); const db = pretend();
  try {
    assert.equal((await putNote(NOTE)).status, 200); assert.equal(db.rows.get(ID).house, 'dev');
    assert.equal((await ask('api/notes/' + ID + '/photo', { method: 'PUT', body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]), headers: { 'content-type': 'image/jpeg' } })).status, 200);
    process.env.LAND3D_HOUSE = 'practice';
    assert.deepEqual((await (await ask('api/notes')).json()).notes, []);
    assert.equal((await putNote({ ...NOTE, text: 'over the top' })).status, 404); assert.equal(db.rows.get(ID).body, NOTE.text);
    assert.equal((await ask('api/notes/' + ID + '/photo')).status, 404);
    process.env.LAND3D_HOUSE = 'dev'; assert.equal((await (await ask('api/notes')).json()).notes.length, 1); assert.equal((await ask('api/notes/' + ID + '/photo')).status, 200);
    delete process.env.LAND3D_HOUSE; assert.equal((await putNote(NOTE, { id: ID.replace(/5$/, '6') })).status, 200); assert.equal(db.rows.get(ID.replace(/5$/, '6')).house, 'home');
  } finally { db.done(); }
});

test('notes: fields the gate does not know are kept and sent back; too much is refused; odd keys are dropped', async () => {
  env({ LAND3D_NOTES: '1' }); const db = pretend();
  try {
    const sent = { ...NOTE, thing: { id: 't1', area: 'fx' }, decided: { by: 'Ana', at: 5 }, 'bad key': 1, 9: 2 };
    const r = await putNote(sent); assert.equal(r.status, 200); assert.deepEqual(db.rows.get(ID).extra, { thing: { id: 't1', area: 'fx' }, decided: { by: 'Ana', at: 5 } });
    assert.deepEqual(r.note.thing, { id: 't1', area: 'fx' }); assert.equal(r.note.text, NOTE.text);
    const back = (await (await ask('api/notes')).json()).notes[0]; assert.deepEqual(back.decided, { by: 'Ana', at: 5 }); assert.equal(back['bad key'], undefined);
    const sly = await putNote({ ...NOTE, extra: { text: 'x' }, id: 'other', by: 'Eve' }, { as: 'ben@example.org' }); assert.equal(sly.note.id, ID); assert.equal(sly.note.by, 'Ana', 'a known field cannot be set through the extras');
    assert.equal((await putNote({ ...NOTE, big: 'x'.repeat(5000) })).status, 400);
  } finally { db.done(); }
});

test('notes from a page that says its version: the gate\'s clock settles a clash, a phone\'s clock changes nothing', async () => {
  env({ LAND3D_NOTES: '1' }); const db = pretend();
  try {
    const far = Date.now() + 40000, a = await putNote({ ...NOTE, edited: far }, { headers: NEW });
    assert.ok(Math.abs(a.note.edited - Date.now()) < 5000, 'stamped by the gate, not by the phone'); assert.equal(a.kept, undefined);
    const lost = await putNote({ ...NOTE, edited: 1 }, { headers: NEW }); assert.equal(lost.kept, undefined, 'the same note sent again after a lost answer is saved, not a clash'); assert.equal(lost.note.edited, a.note.edited);
    const b = await putNote({ ...NOTE, text: 'Ben was first', base: a.note.edited, edited: 1 }, { as: 'ben@example.org', headers: NEW }); assert.equal(b.kept, undefined); assert.ok(b.note.edited > a.note.edited);
    const c = await putNote({ ...NOTE, text: 'Ana, a moment later, from the old copy', base: a.note.edited, edited: far * 2 }, { headers: NEW });
    assert.equal(c.kept, 'theirs'); assert.equal(c.note.text, 'Ben was first'); assert.equal(db.rows.get(ID).body, 'Ben was first');
    const none = await putNote({ ...NOTE, text: 'no base at all' }, { headers: NEW }); assert.equal(none.kept, 'theirs');
    const d = await putNote({ ...NOTE, text: 'Ana, caught up', base: c.note.edited }, { headers: NEW }); assert.equal(d.kept, undefined); assert.equal(db.rows.get(ID).body, 'Ana, caught up'); assert.equal(d.note.by, 'Ana');
  } finally { db.done(); }
});

test('removing a note takes its words out when its writer or an owner removes it; from anyone else it is only hidden', async () => {
  env({ LAND3D_NOTES: '1', LAND3D_BOOK: '1', LAND3D_OWNERS: 'ben@example.org,cy@example.org', LAND3D_PERSON_SECRET: 'person-secret-person-secret-person-0001', LAND3D_HOUSE: 'home', MH_TODO_PEOPLE: 'Ana:ana@example.org,Ben:ben@example.org,Cy:cy@example.org,Di:di@example.org' }); const db = pretend();
  try {
    const ids = [1, 2, 3].map((n) => ID.replace(/5$/, String(n))); for (const id of ids) await putNote(NOTE, { id });   // all three written by Ana
    const later = { ...NOTE, deleted: true, edited: Date.now() + 5000 };
    await putNote(later, { id: ids[0] }); assert.equal(db.rows.get(ids[0]).body, ''); assert.equal(db.rows.get(ids[0]).deleted, true);
    await putNote(later, { id: ids[1], as: 'di@example.org' }); assert.equal(db.rows.get(ids[1]).body, NOTE.text, 'a team member who did not write it'); assert.equal(db.rows.get(ids[1]).deleted, true);
    await putNote(later, { id: ids[2], as: 'ben@example.org' }); assert.equal(db.rows.get(ids[2]).body, '', 'an owner');
  } finally { db.done(); }
});

// --- added after the audit of 2026-12-22

test('a note the database refuses as data is refused by itself (400); a fault that is not about the note stays a 500', async () => {
  env({ LAND3D_NOTES: '1' }); const db = pretend(), hush = console.error; console.error = () => {};
  try {
    db.fault = [400, { code: '23514', message: 'check' }]; let r = await putNote(NOTE); assert.equal(r.status, 400); assert.equal(typeof r.error, 'string'); assert.equal(db.rows.size, 0);
    db.fault = [400, { code: '22P05', message: 'text' }]; assert.equal((await putNote(NOTE)).status, 400);
    for (const said of [[401, { message: 'no' }], [403, { code: '42501', message: 'denied' }], [404, { code: '42P01', message: 'no table' }], [503, { message: 'away' }]]) { db.fault = said; assert.equal((await putNote(NOTE)).status, 500, JSON.stringify(said)); }
    db.fault = null; r = await putNote(NOTE, { id: ID.replace(/5$/, '7') }); assert.equal(r.status, 200, 'the next note is taken');
  } finally { console.error = hush; db.done(); }
});

test('a note that exists in another house: the 404 says so with house: true, on the note and on its photo; no other 404 does', async () => {
  env({ LAND3D_NOTES: '1', LAND3D_NOTE_PHOTOS: '1', LAND3D_HOUSE: 'dev' }); const db = pretend(), jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
  const said = async (path, opts) => { const r = await ask(path, opts); return [r.status, await r.json()]; };
  try {
    assert.equal((await putNote(NOTE)).status, 200); assert.equal((await ask(`api/notes/${ID}/photo`, { method: 'PUT', body: jpeg })).status, 200);
    const other = { error: 'No such note.', house: true }, nowhere = ID.replace(/5$/, '9');
    for (const house of ['practice', undefined]) {   // another named house, and no house set (which is the house "home")
      if (house) process.env.LAND3D_HOUSE = house; else delete process.env.LAND3D_HOUSE;
      assert.deepEqual(await said('api/notes/' + ID, { method: 'PUT', body: { ...NOTE, text: 'white' }, headers: NEW }), [404, other], 'a save');
      assert.deepEqual(await said('api/notes/' + ID, { method: 'PUT', body: { ...NOTE, deleted: true } }), [404, other], 'a removal, from an older page');
      assert.deepEqual(await said(`api/notes/${ID}/photo`, { method: 'PUT', body: jpeg }), [404, other], 'its photo, sent');
      assert.deepEqual(await said(`api/notes/${ID}/photo`), [404, other], 'its photo, read');
      assert.equal(db.rows.get(ID).body, NOTE.text); assert.equal(db.rows.get(ID).house, 'dev', 'the note stays where it was, as it was');
      // a note that exists nowhere is answered as before, with no such field
      for (const [path, opts] of [[`api/notes/${nowhere}/photo`, { method: 'PUT', body: jpeg }], [`api/notes/${nowhere}/photo`, {}], ['api/notes/not-an-id', { method: 'PUT', body: NOTE }], [`api/notes/${ID}/photo/more`, {}]]) {
        const [status, body] = await said(path, opts); assert.equal(status, 404, path); assert.deepEqual(Object.keys(body), ['error'], path);
      }
    }
    process.env.LAND3D_HOUSE = 'dev'; assert.equal((await putNote({ ...NOTE, text: 'grey', edited: Date.now() })).status, 200, 'in its own house it is saved as ever');
    process.env.LAND3D_HOUSE = 'practice'; delete process.env.LAND3D_NOTE_PHOTOS;
    assert.deepEqual(Object.keys((await said(`api/notes/${ID}/photo`))[1]), ['error'], 'photos switched off: the plain answer, the note is not looked up');
    delete process.env.LAND3D_NOTES; assert.deepEqual(Object.keys((await said('api/notes/' + ID, { method: 'PUT', body: NOTE }))[1]), ['error'], 'notes switched off: no such field');
  } finally { db.done(); }
});

test('nothing changed on a note is judged by content: a save with a view, sent again after a lost answer, is not a clash', async () => {
  env({ LAND3D_NOTES: '1' }); const db = pretend();
  try {
    const note = { ...NOTE, point: [1, -0, 2.5], thing: { id: 'item-1', area: 'fx', at: { z: 1, a: 2 } } };
    const a = await putNote(note, { headers: NEW }); assert.equal(a.status, 200); assert.equal(a.kept, undefined);
    assert.notEqual(JSON.stringify(a.note.view), JSON.stringify(note.view), 'the stored view comes back with its keys in another order');
    const again = await putNote({ ...note, edited: 1 }, { as: 'ben@example.org', headers: NEW }); assert.equal(again.kept, undefined, 'the same content, no base: saved, not a clash'); assert.equal(again.note.edited, a.note.edited); assert.equal(db.rows.get(ID).edited_by, 'Ana', 'and nothing was written');
    const turned = await putNote({ ...note, view: { f: 70, q: [0, 0, 0, 1], p: [1, 1.6, -3] }, thing: { at: { a: 2, z: 1 }, area: 'fx', id: 'item-1' } }, { headers: NEW }); assert.equal(turned.kept, undefined, 'keys sent in any order');
    for (const changed of [{ view: { ...NOTE.view, f: 71 } }, { view: { ...NOTE.view, q: [0, 0, 1, 0] } }, { thing: { ...note.thing, at: { z: 1, a: 3 } } }, { view: null }, { point: [2.5, 0, 1] }])
      assert.equal((await putNote({ ...note, ...changed }, { headers: NEW })).kept, 'theirs', 'a real change with no base is still a clash: ' + JSON.stringify(changed));
  } finally { db.done(); }
});
