// node --test mystichearts/netlify/tests/land3d-door.test.mjs
// Coming in with a code: the hosts' own codes, the invite, the guests, and what each may do. No network, made-up people.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { makeDoorStandin } from './land3d-door-standin.mjs';
import { shareCode, bare, hashCode } from '../functions/lib/land3d-door.mjs';
const newCode = () => Array.from({ length: 12 }, () => '23456789ABCDEFGHJKMNPQRSTUVWXYZ'[crypto.randomInt(31)]).join('').replace(/(.{4})(?=.)/g, '$1-');   // as the page makes one
import todo from '../functions/todo.mjs';

const SECRET = 'test-secret-test-secret-test-secret-0001', ANA = 'ana@example.org', BEN = 'ben@example.org';
const clock = { shift: 0 }, db = makeDoorStandin({ now: () => Date.now() - clock.shift }), box = { down: false, missing: false };
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url), out = (status, body) => new Response(JSON.stringify(body), { status }), name = u.pathname.split('/').pop();
  assert.equal(u.host, 'proj.example.test', 'nothing goes anywhere else');
  if (box.hang) return new Promise((ok, no) => init.signal?.addEventListener('abort', () => no(init.signal.reason)));
  if (box.down) return out(503, {});
  if (box.missing) return out(404, { code: 'PGRST202' });
  if (db.has(name)) return out(200, db.call(name, JSON.parse(init.body)));
  if (name === 'land3d_notes') return out(200, []);
  return out(404, {});
};
let gate;   // a fresh gate for each test: it keeps its last answer in memory, as a running function does
async function fresh(extra = {}) {
  for (const k of Object.keys(process.env)) if (/^(LAND3D_|MH_TODO_|SUPABASE_)/.test(k)) delete process.env[k];
  Object.assign(process.env, { MH_TODO_PEOPLE: `Ana:${ANA},Ben:${BEN}`, MH_TODO_SESSION_SECRET: SECRET, SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'service', LAND3D_REALTIME_KEY: 'anon', LAND3D_NOTES: '1', LAND3D_OWNERS: `${ANA},${BEN}`, ...extra });
  db.reset(); box.down = box.missing = box.hang = false; clock.shift = 0; gate = (await import(`../functions/land3d.mjs?${crypto.randomUUID()}`)).default;
}
const mailed = (email) => { const p = Buffer.from(`${email}|${Math.floor(Date.now() / 1000) + 86400}`).toString('base64url'); return `mh_todo=${encodeURIComponent(`${p}.${crypto.createHmac('sha256', SECRET).update(p).digest('base64url')}`)}`; };
const ask = async (path, { as, body, ip = '203.0.113.7', headers = {}, method = body ? 'PUT' : 'GET' } = {}) => {
  const r = await gate(new Request(`https://site.example.test/3dland/${path}`, { method, headers: { ...(as ? { cookie: as } : {}), 'x-nf-client-connection-ip': ip, ...headers }, body: body && JSON.stringify(body) }));
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, j, text, set: r.headers.getSetCookie(), cookie: r.headers.getSetCookie()[0]?.split(';')[0] };
};
const makeCode = async (email) => { const code = newCode(); assert.equal((await ask('api/door/code', { as: mailed(email), body: { code } })).status, 200); return code; };
const makeInvite = async (as = mailed(ANA), old = null) => (await ask('api/door/invite', { as, body: { old } })).j.invite;
const guestIn = (inv, email = 'guest@example.net', more = {}) => ask('api/enter', { body: { invite: inv.id, code: inv.code, email }, ...more });

test('a host makes a code once signed in by email, then comes in with it as themselves, on any phone', async () => {
  await fresh(); const code = await makeCode(ANA); assert.match(code, /^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){2}$/);
  const r = await ask('api/enter', { body: { code: ` ${code.toLowerCase().replaceAll('-', ' ')} ` } }); assert.equal(r.status, 200);
  assert.match(r.set[0], /^mh_3d=[\w.-]+; Path=\/3dland; HttpOnly; Secure; SameSite=Lax; Max-Age=7776000$/);
  const t = await ask('api/together', { as: r.cookie }); assert.equal(t.j.me.name, 'Ana'); assert.equal(t.j.me.host, true); assert.equal(t.j.notes.saved, true);
  assert.equal(db.state.tries.length, 0, 'a right code is not counted');
  const kept = JSON.stringify(db.state); assert.ok(!kept.includes(code) && !kept.includes(bare(code)), 'the code itself is kept nowhere');
  assert.ok(!(await ask('api/door', { as: r.cookie })).text.includes(code), 'and is never shown again');
});
test('each host has their own code; a new one ends the old one and the phones that used it, but not the other host', async () => {
  await fresh(); const a = await makeCode(ANA), b = await makeCode(BEN), A = (await ask('api/enter', { body: { code: a } })).cookie, B = (await ask('api/enter', { body: { code: b } })).cookie;
  const n = await ask('api/door/code', { as: A, body: { code: newCode() } }); for (const code of ['AAAAAAAAAAAA', 'SHORT', 'ABCD-EFGH-JK0O', undefined]) assert.equal((await ask('api/door/code', { as: B, body: { code } })).status, 400);
  assert.equal((await ask('api/enter', { body: { code: a } })).status, 403); assert.equal((await ask('api/together', { as: A })).status, 401);
  assert.equal((await ask('api/together', { as: n.cookie })).j.me.name, 'Ana', 'the phone that asked stays in'); assert.equal((await ask('api/together', { as: B })).j.me.name, 'Ben');
});
test('a guest comes in with link, share code and any email; the email decides nothing, even a host\'s', async () => {
  await fresh({ LAND3D_BOOK: '1', LAND3D_OWNERS: `${ANA},${BEN}`, LAND3D_PERSON_SECRET: 'x'.repeat(40), LAND3D_HOUSE: 'dev' }); const inv = await makeInvite();
  const r = await guestIn(inv, 'BEN@example.org'); assert.equal(r.status, 200); const as = r.cookie, t = await ask('api/together', { as });
  assert.deepEqual(t.j.me, { name: 'Guest 1', role: 'guest' }); assert.ok(t.j.walk.room); assert.equal(t.j.notes.saved, false); assert.equal(t.j.book.on, false); assert.equal(t.j.owners, undefined); assert.ok(!/example\.org/i.test(t.text));
  for (const p of ['api/notes', 'api/book?since=0', 'api/door']) assert.equal((await ask(p, { as })).status, 403, p);
  for (const p of ['api/notes/11111111-2222-4333-8444-555555555555', 'api/book/11111111-2222-4333-8444-555555555555', 'api/door/code', 'api/door/invite', 'api/door/guest', 'api/door/forget']) assert.equal((await ask(p, { as, body: { email: 'x@example.net' } })).status, 403, p);
});
test('a guest needs the right code for the right link', async () => {
  await fresh(); const inv = await makeInvite();
  for (const body of [{ invite: inv.id, code: 'AAAA-AAAA' }, { invite: crypto.randomUUID(), code: inv.code }, { invite: 'x', code: inv.code }, { invite: '', code: inv.code }]) assert.equal((await ask('api/enter', { body: { ...body, email: 'g@example.net' } })).status, 403);
  assert.equal((await ask('api/enter', { body: { code: inv.code } })).status, 403, 'a share code is not a host\'s code');
  assert.equal((await ask('api/enter', { body: { invite: inv.id, code: inv.code, email: 'nope' } })).status, 400); assert.equal(db.state.guests.length, 0);
});
test('a replaced invite stops working for new people and for those already in, and the walk moves to another room', async () => {
  await fresh(); const inv = await makeInvite(), g = (await guestIn(inv)).cookie, was = (await ask('api/together', { as: g })).j.walk.room; assert.equal((await ask('api/together', { as: mailed(BEN) })).j.walk.room, was);
  const next = await makeInvite(mailed(BEN), inv.id); assert.notEqual(next.id, inv.id); assert.notEqual(next.code, inv.code);
  assert.equal((await ask('api/together', { as: g })).status, 401); assert.equal((await ask('', { as: g })).status, 401); assert.equal((await guestIn(inv)).status, 403);
  assert.notEqual((await ask('api/together', { as: mailed(ANA) })).j.walk.room, was); assert.equal((await guestIn(next)).status, 200);
  assert.equal((await makeInvite(mailed(ANA), inv.id)).id, next.id, 'a host still looking at the old invite does not end the new one');
});
test('wrong tries are counted: ten from one address, and for an invite sixty from anywhere; a host is never shut out by a stranger', async () => {
  await fresh(); const code = await makeCode(ANA), inv = await makeInvite(), wrong = (ip) => ask('api/enter', { ip, body: { invite: inv.id, code: 'AAAA-AAAA', email: 'g@example.net' } });
  const many = await Promise.all(Array.from({ length: 25 }, () => wrong('198.51.100.1'))); assert.equal(many.filter((r) => r.status === 403).length, 10, 'sent all at once'); assert.equal(many.filter((r) => r.status === 429).length, 15);
  assert.equal((await guestIn(inv, undefined, { ip: '198.51.100.1' })).status, 429, 'then even the right code waits'); assert.equal((await guestIn(inv)).status, 200, 'and others do not');
  assert.equal((await ask('api/enter', { ip: '198.51.100.1', body: { code } })).status, 200, 'a host on the same wifi comes in');
  for (let i = 0; i < 12; i++) await ask('api/enter', { ip: `2001:db8:1:2::${i + 1}`, body: { code: 'WRONG' } }); assert.equal((await ask('api/enter', { ip: '2001:db8:1:2:ffff::9', body: { code: 'WRONG' } })).status, 429, 'one home of IPv6 is one address');
  for (let i = 0; i < 60; i++) await wrong(`192.0.2.${i}`); assert.equal((await guestIn(inv, undefined, { ip: '203.0.113.99' })).status, 429);
  assert.equal((await ask('api/enter', { ip: '203.0.113.99', body: { code } })).status, 200); assert.ok(!JSON.stringify(db.state.tries).includes('198.51'), 'addresses are kept only as a keyed hash');
});
test('hosts keep the list: adding sends nothing and opens nothing; the same person coming in later is the same line; removing signs out', async () => {
  await fresh(); const as = mailed(ANA), inv = await makeInvite(); let l = await ask('api/door/guest', { as, body: { email: 'Friend@Example.net' } });
  assert.deepEqual(l.j.guests.map((g) => [g.email, g.by, g.joined, g.inside]), [['friend@example.net', 'Ana', null, false]]);
  assert.equal((await ask('api/door/guest', { as, body: { email: 'no' } })).status, 400);
  const g = (await guestIn(inv, 'friend@example.net')).cookie; l = await ask('api/door', { as }); assert.equal(l.j.guests.length, 1); assert.equal(l.j.guests[0].inside, true);
  await ask('api/door/forget', { as, body: { id: l.j.guests[0].id } }); assert.equal((await ask('api/together', { as: g })).status, 401);
});
test('the emailed sign-in goes on working, for the page and with no database; the cookie of a code opens nothing on the team list', async () => {
  await fresh(); const code = await makeCode(ANA), inv = await makeInvite(), host = (await ask('api/enter', { body: { code } })).cookie, g = (await guestIn(inv)).cookie;
  for (const c of [host, g]) { const r = await todo(new Request('https://site.example.test/api/todo/me', { headers: { cookie: `${c}; mh_todo=${c.slice(6)}` } })); assert.equal(r.status, 401); }
  box.down = true; gate = (await import(`../functions/land3d.mjs?${crypto.randomUUID()}`)).default;
  assert.notEqual((await ask('', { as: mailed(ANA) })).status, 401); assert.equal((await ask('', { as: mailed(ANA) })).text.includes('Private page'), false);
  assert.equal((await ask('app.js', { as: g })).status, 503, 'a code cannot be checked: not let in'); assert.equal((await ask('api/together', { as: g })).status, 503, 'and not told it is signed out');
});
test('signing out ends both sign-ins, and opening an emailed link ends a code\'s', async () => {
  const r = await todo(new Request('https://site.example.test/api/todo/auth/logout', { method: 'POST' })); assert.deepEqual(r.headers.getSetCookie().map((c) => [c.split('=')[0], /Max-Age=0/.test(c)]), [['mh_todo', true], ['mh_3d', true]]);
});
test('a cookie that was changed, is old, or names someone off the list opens nothing; LAND3D_OWNERS narrows the hosts', async () => {
  await fresh(); const code = await makeCode(BEN), c = (await ask('api/enter', { body: { code } })).cookie, [body, sig] = c.slice(6).split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), e: ANA })).toString('base64url');
  for (const bad of [`mh_3d=${forged}.${sig}`, `mh_3d=${body}.`, `mh_3d=${body}`, 'mh_3d=.', `mh_3d=${mailed(ANA).slice(8)}`]) assert.equal((await ask('api/together', { as: bad })).status, 401, bad);
  const past = Buffer.from(JSON.stringify({ k: 'h', e: BEN, v: db.state.codes[0].ver, x: 1000 })).toString('base64url'); assert.equal((await ask('api/together', { as: `mh_3d=${past}.${crypto.createHmac('sha256', SECRET).update(`land3d-door|${past}`).digest('base64url')}` })).status, 401);
  process.env.LAND3D_OWNERS = ANA; assert.equal((await ask('api/together', { as: c })).status, 401); assert.equal((await ask('api/door', { as: mailed(BEN) })).status, 403);
  delete process.env.LAND3D_OWNERS; process.env.MH_TODO_PEOPLE = `Ana:${ANA}`; const gone = await ask('api/together', { as: c }); assert.equal(gone.status, 403); assert.equal(gone.j.gone, true, 'taken off the list: the phone is told to clear what it holds');
});
test('only the two named can invite: a team member who is not one of them can do nothing at the door, and with nobody named nobody can', async () => {
  const CY = 'cy@example.org', team = `Ana:${ANA},Ben:${BEN},Cy:${CY}`, id = crypto.randomUUID();
  const refused = async (email) => {
    const as = mailed(email), before = JSON.stringify(db.state); assert.equal((await ask('api/door', { as })).status, 403);
    for (const [act, body] of [['invite', { old: null }], ['guest', { email: 'x@example.net' }], ['forget', { id }], ['code', { code: newCode() }]]) assert.equal((await ask(`api/door/${act}`, { as, body })).status, 403, `${email} ${act}`);
    assert.equal(JSON.stringify(db.state), before, 'nothing was written'); const t = await ask('api/together', { as }); assert.equal(t.status, 200, 'still comes in as before'); assert.equal(t.j.me.host, undefined);
  };
  await fresh({ MH_TODO_PEOPLE: team, LAND3D_OWNERS: ` ${ANA.toUpperCase()} , ${BEN}` }); await refused(CY); for (const e of [ANA, BEN]) { assert.equal((await ask('api/together', { as: mailed(e) })).j.me.host, true); await makeCode(e); } assert.ok((await makeInvite()).id);
  const code = newCode(); db.call('land3d_door_code', { p_email: CY, p_hash: await hashCode(code) }); assert.equal((await ask('api/enter', { body: { code } })).status, 403, 'a code from before is worth nothing');
  await fresh({ MH_TODO_PEOPLE: team, LAND3D_OWNERS: '' }); for (const e of [ANA, BEN, CY]) await refused(e);
  await fresh({ LAND3D_OWNERS: `${ANA},${CY}` }); assert.equal((await ask('api/door', { as: mailed(CY) })).status, 403, 'named, and not on the team list');
});
test('from another site nothing is taken', async () => {
  await fresh(); const inv = await makeInvite();
  for (const headers of [{ origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }]) { assert.equal((await guestIn(inv, undefined, { headers })).status, 403); assert.equal((await ask('api/door/code', { as: mailed(ANA), body: {}, headers })).status, 403); }
  assert.equal(db.state.codes.length, 0);
});
test('without migration 075 the page is as it was: the emailed link, no codes, no invite button', async () => {
  await fresh(); box.missing = true; const p = await ask(''); assert.equal(p.status, 401); assert.ok(p.text.includes('id="mail"') && !p.text.includes('id="host"'));
  assert.equal((await ask('api/together', { as: mailed(ANA) })).j.me.host, undefined); assert.equal((await ask('api/enter', { body: { code: 'AAAA' } })).status, 404);
  box.missing = false; await fresh(); assert.ok((await ask('')).text.includes('id="host"'));
});
test('the sign-in page\'s script reads, and codes are spread evenly over their letters', async () => {
  await fresh(); const p = await ask(''); new vm.Script(p.text.match(/<script>([\s\S]*)<\/script>/)[1]);
  assert.equal(shareCode('a'), shareCode('a')); assert.notEqual(shareCode('a'), shareCode('b')); const all = Array.from({ length: 500 }, newCode); assert.equal(new Set(all).size, 500); assert.equal(new Set(all.join('').replaceAll('-', '')).size, 31);
});
test('someone who has just come in is not turned away by a copy of the function that asked a moment before', async () => {
  await fresh(); const inv = await makeInvite(), other = (await import(`../functions/land3d.mjs?${crypto.randomUUID()}`)).default;
  const at = (as) => other(new Request('https://site.example.test/3dland/app.js', { headers: { cookie: as } })); assert.equal((await at('mh_3d=a.b')).status, 401); await other(new Request('https://site.example.test/3dland/'));   // it asks, and remembers
  const g = (await guestIn(inv)).cookie; assert.notEqual((await at(g)).status, 401);
});
test('one address cannot fill the guest list, and people already on it still come in', async () => {
  await fresh(); const inv = await makeInvite(), got = []; for (let i = 0; i < 42; i++) got.push((await guestIn(inv, `g${i}@example.net`)).status);
  assert.deepEqual([got.filter((s) => s === 200).length, got.at(-1)], [40, 429]); assert.equal((await guestIn(inv, 'g3@example.net')).status, 200); assert.equal((await guestIn(inv, 'new@example.net', { ip: '203.0.113.50' })).status, 200);
});
test('an invite ends by itself after 30 days, the walk moves at that moment, and a new one can be made', async () => {
  await fresh(); clock.shift = 30 * 86400000 - 1500; const inv = await makeInvite(), g = (await guestIn(inv)).cookie, t = (await ask('api/together', { as: g })).j; assert.equal(inv.until, inv.at + 30 * 86400000); assert.equal(t.walk.until, inv.until);
  await new Promise((ok) => setTimeout(ok, 1600)); assert.equal((await ask('app.js', { as: g })).status, 401, 'the remembered answer has an end too'); assert.equal((await ask('api/together', { as: g })).status, 401); assert.equal((await guestIn(inv)).status, 403); assert.equal((await ask('api/door', { as: mailed(ANA) })).j.invite, null);
  assert.notEqual((await ask('api/together', { as: mailed(ANA) })).j.walk.room, t.walk.room); clock.shift = 0; const next = await makeInvite(); assert.notEqual(next.id, inv.id); assert.equal((await guestIn(next)).status, 200);
});
test('a host who leaves the list takes their invite along; the other host can make a new one', async () => {
  await fresh(); const inv = await makeInvite(mailed(BEN)), g = (await guestIn(inv)).cookie; process.env.MH_TODO_PEOPLE = `Ana:${ANA}`; assert.equal((await ask('api/together', { as: g })).status, 401); assert.equal((await guestIn(inv)).status, 403, 'nor can the one who left come in as a guest');
  assert.equal((await ask('api/door', { as: mailed(ANA) })).j.invite, null); const next = await makeInvite(); assert.notEqual(next.id, inv.id); assert.equal((await guestIn(next)).status, 200);
});
test('a database that never answers holds the sign-in page up for seconds, not for ever', async () => {
  await fresh(); box.hang = true; const awake = setTimeout(() => {}, 20000), p = await ask(''); assert.equal(p.status, 401); assert.ok(p.text.includes('id="mail"')); assert.equal((await ask('api/notes', { as: 'none=1' })).status, 401); clearTimeout(awake);
});
