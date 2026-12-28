// node --test mystichearts/netlify/tests/land3d-book.test.mjs
// The record of choices and agreements at the private page's gate, against a pretend Supabase (no network).
// The pretend keeps its own lines and answers every read from them, as the database would. Made-up people and ids.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { itemState, outOf, SAY } from '../functions/lib/land3d-rules.mjs';

const SECRET = 'test-secret-test-secret-test-secret-0001';
const BASE = {
  MH_TODO_PEOPLE: 'Ana:ana@example.org,Ben:ben@example.org,Cy:cy@example.org', MH_TODO_SESSION_SECRET: SECRET,
  SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key-never-leaves',
  LAND3D_BOOK: '1', LAND3D_OWNERS: 'ana@example.org, Ben@Example.org', LAND3D_PERSON_SECRET: 'person-secret-person-secret-person-0001', LAND3D_HOUSE: 'dev',
};
const KEYS = [...Object.keys(BASE), 'LAND3D_PV_MIN', 'LAND3D_TZ', 'LAND3D_NOTES', 'LAND3D_REALTIME_KEY'];
function env(extra = {}) { for (const k of KEYS) delete process.env[k]; Object.assign(process.env, BASE, extra); }
env();
const { default: handler, pkOf } = await import('../functions/land3d.mjs');
globalThis.fetch = async () => new Response('{}', { status: 404 });   // a database without migration 075, and never the network

function cookie(email, days = 1) {
  const payload = Buffer.from(`${email}|${Math.floor(Date.now() / 1000) + days * 86400}`).toString('base64url');
  return `mh_todo=${encodeURIComponent(`${payload}.${crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')}`)}`;
}
const ask = (path, { as = 'ana@example.org', method = 'GET', body, headers = {} } = {}) => handler(new Request(`https://site.example.test/3dland/${path}`, {
  method, headers: { ...(as ? { cookie: cookie(as) } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
  body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
}));

// The pretend database: the one table and the two functions of migration 071, behaving as the SQL does.
function pretend() {
  const db = { lines: [], calls: [], seq: 0, rate: false, beforeAppend: null, fault: null, clock: Date.parse('2026-01-01T00:00:00Z') };
  const real = globalThis.fetch;
  const append = (e, expect) => {
    const dup = db.lines.find((r) => r.house === e.house && r.id === e.id); if (dup) return { seq: dup.seq, at: dup.said_at, dup: true };
    if (db.rate) return { refused: 'rate' };
    if (expect !== null && expect !== undefined) { const newest = db.lines.filter((r) => r.house === e.house && r.item === (e.item || '')).reduce((m, r) => Math.max(m, r.seq), 0); if (newest !== expect) return { refused: 'moved', newest }; }
    const row = { seq: ++db.seq, house: e.house, id: e.id, said_at: new Date(db.clock += 1000).toISOString(), pk: e.pk, who: e.who, role: e.role, kind: e.kind, item: e.item || '', idea: e.idea || '', body: e.body || {}, walk: e.walk || '', phone_at: e.phone_at ?? null, pv: e.pv || 0, build: e.build || '' };
    db.lines.push(row); return { seq: row.seq, at: row.said_at };
  };
  db.add = (e) => append({ house: 'dev', role: 'owner', who: 'X', ...e }, null);
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method || 'GET'; db.calls.push({ method, path: u.pathname + u.search });
    const out = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (u.host !== 'proj.example.test' || init.headers?.Authorization !== 'Bearer service-key-never-leaves') return out(401, { message: 'no' });
    if (u.pathname === '/rest/v1/land3d_book') {
      if (method !== 'GET') return out(403, { message: 'permission denied for table land3d_book' });   // the service role may only read
      let rows = [...db.lines]; const P = u.searchParams;
      for (const [k, v] of P) {
        if (['select', 'order', 'limit'].includes(k)) continue;
        const [op, ...r] = v.split('.'), val = r.join('.'), get = (row) => (k === 'body->>key' ? String(row.body?.key) : String(row[k]));
        if (op === 'eq') rows = rows.filter((row) => get(row) === val); else if (op === 'neq') rows = rows.filter((row) => get(row) !== val);
        else if (op === 'gt') rows = rows.filter((row) => Number(get(row)) > Number(val)); else if (op === 'in') { const set = val.replace(/^\(|\)$/g, '').split(','); rows = rows.filter((row) => set.includes(get(row))); }
        else return out(400, { message: `unknown filter ${k}=${v}` });
      }
      rows.sort((a, b) => (P.get('order') === 'seq.desc' ? b.seq - a.seq : a.seq - b.seq));
      rows = rows.slice(0, Math.min(Number(P.get('limit') || Infinity), 1000));   // like the database, never more than 1000 rows to one read
      return out(200, rows.map((r) => structuredClone(r)));
    }
    if (u.pathname === '/rest/v1/rpc/land3d_append' && method === 'POST') {
      const { e, expect } = JSON.parse(init.body); if (db.beforeAppend) db.beforeAppend(e, expect);
      const said = db.fault && db.fault(e); if (said) return out(said[0], said[1]);   // a test's own refusal: [status, body]
      // the table's own checks (migration 071), answered as the REST layer answers a broken check or unreadable text
      if ([...(e.item || '')].length > 120 || Buffer.byteLength(JSON.stringify(e.body || {})) > 16000) return out(400, { code: '23514', details: null, hint: null, message: 'new row violates a check constraint' });
      if (/\\ud[89a-f][0-9a-f]{2}/i.test(init.body.replace(/\\ud[89ab][0-9a-f]{2}\\ud[c-f][0-9a-f]{2}/gi, ''))) return out(400, { code: '22P02', details: null, hint: null, message: 'invalid input syntax for type json' });
      return out(200, append(e, expect));
    }
    if (u.pathname === '/rest/v1/rpc/land3d_blank' && method === 'POST') {
      const { p_house, p_seq, e } = JSON.parse(init.body), dup = db.lines.find((r) => r.house === p_house && r.id === e.id); if (dup) return out(200, { seq: dup.seq, at: dup.said_at, dup: true });
      const row = db.lines.find((r) => r.house === p_house && r.seq === p_seq && ('text' in r.body || 'typed' in r.body)); if (!row) return out(200, { refused: 'nothing' });
      delete row.body.text; delete row.body.typed; row.body.blanked = true; return out(200, append(e, null));
    }
    return out(404, { message: 'not here' });
  };
  db.stop = () => { globalThis.fetch = real; };
  db.reads = (re) => db.calls.filter((c) => c.method === 'GET' && re.test(decodeURIComponent(c.path))).length;
  return db;
}

let n = 0; const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const T = 'fx:t1:wall', view = { p: [1, 2, 3], q: [0, 0, 0, 1], f: 50, idea: 'A' };
const choice = (key, v, more = {}, item = T, idea = 'A') => ({ id: uid(), kind: 'choice', item, idea, body: { key, v, ...more } });
const frozenOf = (item, values = { tap: 'bridge' }) => { const f = { label: 'Thing one', room: 'r1', roomName: 'Room one', trade: 'plumber', stage: 1, values, lines: ['Tap: Bridge'], nums: [], rests: [], out: '', build: 'b1', pv: 1 }; f.out = outOf(item, f); return f; };
const propose = (item = T, values, text) => ({ id: uid(), kind: 'propose', item, idea: 'A', body: { frozen: frozenOf(item, values), view, ...(text ? { text } : {}) } });
const yes = (p) => ({ id: uid(), kind: 'yes', item: p.item, idea: '', body: { d: p.id, basis: p.body.frozen.out } });
const put = async (lines, opts = {}) => { const r = await ask(`api/book/${opts.batch || uid()}`, { method: 'PUT', body: { house: opts.house || 'dev', lines }, ...opts }); return { status: r.status, ...(await r.json()) }; };
const ANA = pkOf('ana@example.org'), BEN = pkOf('ben@example.org');

test('a person is an opaque key: the same for an address in upper and lower case, and no answer holds an email', async () => {
  env(); const db = pretend();
  try {
    assert.match(ANA, /^[0-9a-f]{12}$/); assert.equal(pkOf('ANA@Example.ORG'), ANA); assert.notEqual(ANA, BEN);
    const t = await (await ask('api/together')).text(), j = JSON.parse(t);
    assert.deepEqual(j.me, { name: 'Ana', pk: ANA, role: 'owner' }); assert.deepEqual(j.owners, [{ pk: ANA, name: 'Ana' }, { pk: BEN, name: 'Ben' }]);
    assert.deepEqual([j.house, j.tz, j.book, j.pv], ['dev', 'America/Chicago', { on: true }, { min: 0 }]);
    assert.equal(JSON.parse(await (await ask('api/together', { as: 'cy@example.org' })).text()).me.role, 'member');
    await put([choice('tap', 'bridge')]); const b = await (await ask('api/book?since=0')).text();
    for (const body of [t, b]) assert.ok(!body.includes('@'), 'no email in an answer');
  } finally { db.stop(); }
});

test('the record is off unless every setting is sound; a member is refused; a signed-out page gets 401', async () => {
  const db = pretend();
  try {
    for (const off of [{ LAND3D_BOOK: '' }, { LAND3D_OWNERS: 'ana@example.org' }, { LAND3D_OWNERS: 'ana@example.org,nobody@example.org' }, { LAND3D_PERSON_SECRET: 'short' }, { LAND3D_HOUSE: 'two words' }, { LAND3D_HOUSE: '' }]) {
      env(off); assert.equal((await (await ask('api/together')).json()).book.on, false, JSON.stringify(off));
      assert.equal((await ask('api/book?since=0')).status, 404); assert.equal((await put([choice('tap', 'x')])).status, 404);
    }
    env(); assert.equal((await ask('api/book?since=0', { as: 'cy@example.org' })).status, 403);
    const m = await put([choice('tap', 'x')], { as: 'cy@example.org' }); assert.equal(m.status, 403); assert.equal(m.error, SAY.role);
    assert.equal((await ask('api/book?since=0', { as: null })).status, 401); assert.equal(db.lines.length, 0);
  } finally { db.stop(); }
});

test('a line is stamped by the gate: the page cannot set who is speaking, the house or the owners', async () => {
  env(); const db = pretend();
  try {
    const sly = { ...choice('tap', 'bridge'), pk: BEN, who: 'Ben', role: 'guest', house: 'other', pv: 99 };
    let r = await put([sly]); assert.deepEqual(r.refused.map((x) => x.code), ['shape']); assert.equal(db.lines.length, 0);
    const p = propose(); p.body.owners = [ANA]; r = await put([p]); assert.deepEqual(r.refused.map((x) => x.code), ['shape']);
    const good = propose(); r = await put([good], { headers: { 'x-land3d-pv': '3' } }); assert.equal(r.saved.length, 1);
    const row = db.lines[0]; assert.deepEqual([row.house, row.pk, row.who, row.role, row.pv], ['dev', ANA, 'Ana', 'owner', 3]); assert.deepEqual(row.body.owners, [ANA, BEN], 'the gate writes who must agree');
  } finally { db.stop(); }
});

test('every shape refusal is told with its words, and a refused line does not stop the ones after it', async () => {
  env(); const db = pretend();
  try {
    const ok = choice('tap', 'bridge'), p = propose(); p.body.frozen.out = '0'.repeat(16);
    const r = await put([choice('size', '1"><img src=x onerror=1>'), { ...choice('tap', 'x'), item: 'fx:t 1' }, p, { id: uid(), kind: 'blank', item: T, idea: '', body: { seq: 1 } }, { id: uid(), kind: 'answer', item: T, idea: '', body: {} }, ok]);
    assert.equal(r.status, 200); assert.deepEqual(r.refused.map((x) => x.code), ['shape', 'shape', 'shape', 'shape', 'shape']); assert.equal(r.refused[0].say, SAY.shape);
    assert.deepEqual(r.saved.map((s) => s.id), [ok.id]); assert.equal(db.lines.length, 1); assert.equal(r.head, 1);
    assert.equal((await put([])).status, 400); assert.equal((await put(Array.from({ length: 21 }, () => choice('tap', 'x')))).status, 400);
    assert.equal((await ask(`api/book/${uid()}`, { method: 'PUT', body: '{"house":"dev","lines":[' })).status, 400);
    assert.equal((await ask(`api/book/${uid()}`, { method: 'PUT', body: JSON.stringify({ house: 'dev', lines: [], pad: 'x'.repeat(70000) }) })).status, 413);
    assert.equal((await ask('api/book/not-a-batch', { method: 'PUT', body: { house: 'dev', lines: [ok] } })).status, 404);
    assert.equal((await ask(`api/book/${uid()}`, { method: 'PUT', body: { house: 'dev', lines: [ok] }, headers: { origin: 'https://elsewhere.example.test' } })).status, 403);
  } finally { db.stop(); }
});

test('the wrong house: every line is told it is kept for the other house, and nothing is written', async () => {
  env(); const db = pretend();
  try { const r = await put([choice('tap', 'a'), choice('tap', 'b', { was: 'a' })], { house: 'practice' }); assert.deepEqual(r.refused.map((x) => x.code), ['house', 'house']); assert.equal(r.refused[0].say, SAY.house); assert.equal(db.lines.length, 0); } finally { db.stop(); }
});

test('an old page is refused with 409 and told to reload; nothing is written', async () => {
  env({ LAND3D_PV_MIN: '3' }); const db = pretend();
  try {
    const old = await ask(`api/book/${uid()}`, { method: 'PUT', body: { house: 'dev', lines: [choice('tap', 'a')] }, headers: { 'x-land3d-pv': '2' } });
    assert.equal(old.status, 409); assert.deepEqual(await old.json(), { error: SAY.old, reload: true, pv: { min: 3 } }); assert.equal(db.lines.length, 0);
    assert.equal((await put([choice('tap', 'a')], { headers: { 'x-land3d-pv': '3' } })).saved.length, 1); assert.deepEqual((await (await ask('api/book?since=0')).json()).pv, { min: 3 });
  } finally { db.stop(); }
});

test('a second and a third choice on one thing, by the same person and by the other, are all saved', async () => {
  env(); const db = pretend();
  try {
    assert.equal((await put([choice('tap', 'a')])).saved.length, 1);
    assert.equal((await put([choice('tap', 'b', { was: 'a' })])).saved.length, 1);
    assert.equal((await put([choice('tap', 'c')], { as: 'ben@example.org' })).saved.length, 1);
    assert.equal((await put([choice('spout', 'high')])).saved.length, 1);
    assert.equal((await put([choice('tap', 'd', { was: 'b' })])).saved.length, 1);
    assert.deepEqual(db.lines.map((r) => [r.pk === ANA ? 'ana' : 'ben', r.body.key, r.body.v]), [['ana', 'tap', 'a'], ['ana', 'tap', 'b'], ['ben', 'tap', 'c'], ['ana', 'spout', 'high'], ['ana', 'tap', 'd']]);
  } finally { db.stop(); }
});

test('a stale choice (its writer changed the spot somewhere else since) is refused and replaces nothing', async () => {
  env(); const db = pretend();
  try {
    await put([choice('tap', 'a')]); await put([choice('tap', 'b', { was: 'a' })]);
    const r = await put([choice('tap', 'late', { was: 'a' })]); assert.deepEqual(r.refused.map((x) => [x.code, x.say]), [['stale', SAY.stale]]);
    const first = await put([choice('tap', 'again')]); assert.deepEqual(first.refused.map((x) => x.code), ['stale'], 'says it had no pick, but it has one'); assert.equal(db.lines.length, 2);
  } finally { db.stop(); }
});

test('propose, then the other says yes: agreed, marked on the completing line, and a choice after it is refused', async () => {
  env(); const db = pretend();
  try {
    const p = propose(T, undefined, 'Because of the window'); let r = await put([p]); assert.equal(r.saved.length, 1); assert.equal(r.saved[0].agreed, undefined);
    r = await put([yes(p)]); assert.deepEqual(r.refused.map((x) => x.code), ['own'], 'the asker cannot be both yeses');
    await put([choice('tap', 'mine')], { as: 'ben@example.org' });   // the answerer's own choice is now the thing's newest line
    r = await put([yes(p)], { as: 'ben@example.org' }); assert.equal(r.saved.length, 1, JSON.stringify(r.refused)); assert.equal(r.saved[0].agreed, true);
    r = await put([choice('tap', 'pull', { was: 'bridge' })]); assert.deepEqual(r.refused.map((x) => [x.code, x.say]), [['agreed', SAY.agreed]]);
    r = await put([propose(T, { tap: 'pull' })], { as: 'ben@example.org' }); assert.deepEqual(r.refused.map((x) => x.code), ['agreed']);
  } finally { db.stop(); }
});

test('a yes to something that changed, to nothing, or with the wrong basis is refused with its own words', async () => {
  env(); const db = pretend();
  try {
    const p = propose(); await put([p]);
    let r = await put([{ ...yes(p), body: { d: p.id, basis: '0'.repeat(16) } }], { as: 'ben@example.org' }); assert.deepEqual(r.refused.map((x) => x.code), ['basis']);
    await put([choice('tap', 'pull')]);   // the asker changes their own mind: the proposal no longer stands
    r = await put([yes(p)], { as: 'ben@example.org' }); assert.deepEqual(r.refused.map((x) => [x.code, x.say]), [['noask', SAY.noask]]);
    r = await put([{ id: uid(), kind: 'withdraw', item: T, idea: '', body: { d: p.id } }]); assert.deepEqual(r.refused.map((x) => x.code), ['noask']);
    r = await put([{ id: uid(), kind: 'reopen', item: T, idea: '', body: { d: p.id, text: 'again' } }]); assert.deepEqual(r.refused.map((x) => x.code), ['moved']);
  } finally { db.stop(); }
});

test('a line that lands in between: read again and saved on the second try; three in a row and it is refused as moved', async () => {
  env(); const db = pretend();
  try {
    await put([choice('tap', 'a')]); let cuts = 1;
    db.beforeAppend = (e) => { if (e.pk === ANA && cuts-- > 0) db.add({ id: uid(), pk: BEN, kind: 'choice', item: T, idea: 'A', body: { key: 'tap', v: 'theirs' } }); };
    let r = await put([choice('tap', 'b', { was: 'a' })]); assert.equal(r.saved.length, 1, JSON.stringify(r)); assert.equal(db.lines.at(-1).body.v, 'b');
    cuts = 99; r = await put([choice('tap', 'c', { was: 'b' })]); assert.deepEqual(r.refused.map((x) => [x.code, x.say]), [['moved', SAY.moved]]);
    assert.equal(db.lines.filter((l) => l.body.v === 'c').length, 0);
  } finally { db.stop(); }
});

test('a yes that lands a moment after the asker changed their mind is refused, not counted', async () => {
  env(); const db = pretend();
  try {
    const p = propose(); await put([p]); let once = true;
    db.beforeAppend = (e) => { if (e.kind === 'yes' && once) { once = false; db.add({ id: uid(), pk: ANA, kind: 'choice', item: T, idea: 'A', body: { key: 'tap', v: 'pull' } }); } };
    const r = await put([yes(p)], { as: 'ben@example.org' }); assert.deepEqual(r.refused.map((x) => x.code), ['noask']); assert.equal(db.lines.filter((l) => l.kind === 'yes').length, 0);
  } finally { db.stop(); }
});

test('sent again after the answer was lost: saved with the same seq, never refused (a yes, a reopen, a choice after agreement)', async () => {
  env(); const db = pretend();
  try {
    const c = choice('tap', 'bridge'), p = propose(), y = yes(p), batch = uid();
    const c1 = await put([c]); await put([p]); const y1 = await put([y], { as: 'ben@example.org', batch });
    const y2 = await put([y], { as: 'ben@example.org', batch }); assert.deepEqual(y2.refused, []); assert.equal(y2.saved[0].seq, y1.saved[0].seq); assert.equal(y2.saved[0].at, y1.saved[0].at);
    const c2 = await put([c]); assert.deepEqual(c2.refused, []); assert.equal(c2.saved[0].seq, c1.saved[0].seq, 'a choice sent again after the thing was agreed in between');
    const r = { id: uid(), kind: 'reopen', item: T, idea: '', body: { d: p.id, text: 'The window moved' } }, r1 = await put([r]), r2 = await put([r]);
    assert.deepEqual(r2.refused, []); assert.equal(r2.saved[0].seq, r1.saved[0].seq); assert.equal(db.lines.length, 4);
  } finally { db.stop(); }
});

test('twenty choices on one thing in one batch read that thing once', async () => {
  env(); const db = pretend();
  try {
    const lines = Array.from({ length: 20 }, (_, i) => choice('k' + i, i));
    const r = await put(lines); assert.equal(r.saved.length, 20); assert.deepEqual(r.saved.map((s) => s.seq), Array.from({ length: 20 }, (_, i) => i + 1)); assert.equal(r.head, 20);
    assert.equal(db.reads(/select=seq&item=eq\.fx:t1:wall&order=seq\.desc/), 1, 'the newest line of the thing is read once'); assert.equal(db.reads(/select=\*&item=eq\.fx:t1:wall&seq=gt\.0&order=seq\.asc/), 1, 'and its lines once');
    const two = await put([choice('k0', 'x', { was: 0 }), choice('k0', 'y', { was: 'x' })]); assert.equal(two.saved.length, 2, 'two unsent changes to one spot, sent in order, both pass');
  } finally { db.stop(); }
});

test('the rate limit of the database is passed on with its words', async () => {
  env(); const db = pretend();
  try { db.rate = true; const r = await put([choice('tap', 'a')]); assert.deepEqual(r.refused.map((x) => [x.code, x.say]), [['rate', SAY.rate]]); } finally { db.stop(); }
});

test('a batch that runs past its time answers what is done and leaves the rest in neither list', async () => {
  env(); const db = pretend(); const realNow = Date.now; let t = realNow();
  try {
    Date.now = () => t; db.beforeAppend = () => { t += 4000; };
    const lines = [choice('a', 1), choice('b', 2), choice('c', 3), choice('d', 4)], r = await put(lines);
    assert.equal(r.saved.length, 2); assert.deepEqual(r.refused, []); assert.equal(db.lines.length, 2);
  } finally { Date.now = realNow; db.stop(); }
});

test('reading the record: lines in order from a number on, 500 at a time, with who is who', async () => {
  env(); const db = pretend();
  try {
    for (let i = 0; i < 503; i++) db.add({ id: uid(), pk: ANA, kind: 'choice', item: T, idea: 'A', body: { key: 'k', v: i } });
    db.add({ id: uid(), house: 'practice', pk: ANA, kind: 'choice', item: T, idea: 'A', body: { key: 'k', v: 'elsewhere' } });
    let j = await (await ask('api/book?since=0', { as: 'ben@example.org' })).json(); assert.equal(j.lines.length, 500); assert.equal(j.more, true); assert.equal(j.head, 500); assert.deepEqual(j.me, { name: 'Ben', pk: BEN, role: 'owner' });
    assert.deepEqual(Object.keys(j.lines[0]).sort(), ['at', 'body', 'build', 'by', 'id', 'idea', 'item', 'kind', 'phoneAt', 'pk', 'pv', 'role', 'seq', 'walk']); assert.equal(typeof j.lines[0].at, 'number');
    j = await (await ask('api/book?since=500')).json(); assert.equal(j.lines.length, 3, 'only this house'); assert.equal(j.more, false); assert.equal(j.head, 503);
    j = await (await ask('api/book?since=503')).json(); assert.deepEqual([j.lines.length, j.head, j.house], [0, 503, 'dev']);
    assert.equal((await ask('api/book?since=abc')).status, 400);
  } finally { db.stop(); }
});

test('taking the typed words out of a line: on the record, the same answer when asked twice, nothing where there are no words', async () => {
  env(); const db = pretend();
  try {
    const p = propose(T, undefined, 'A reason to remove'); await put([p]); const id = uid();
    const b = (seq, body, as) => ask(`api/book/blank/${seq}`, { method: 'PUT', body, as });
    const one = await (await b(1, { id }, 'ben@example.org')).json(); assert.deepEqual(one, { ok: true, seq: 2 });
    assert.equal(db.lines[0].body.text, undefined); assert.equal(db.lines[0].body.blanked, true); assert.ok(db.lines[0].body.frozen, 'only the words are gone');
    assert.deepEqual([db.lines[1].kind, db.lines[1].pk, db.lines[1].item, db.lines[1].body], ['blank', BEN, T, { seq: 1 }]);
    assert.deepEqual(await (await b(1, { id }, 'ben@example.org')).json(), { ok: true, seq: 2 }); assert.equal(db.lines.length, 2);
    assert.deepEqual(await (await b(1, { id: uid() })).json(), { refused: 'nothing' }); assert.deepEqual(await (await b(77, { id: uid() })).json(), { refused: 'nothing' });
    assert.equal((await b(1, { id: 'x' })).status, 400); assert.equal((await b(1, { id: uid() }, 'cy@example.org')).status, 403);
  } finally { db.stop(); }
});

// --- added after the audit of 2026-12-22: the gate reads every line of a thing in order, as the shared rules do

const WHITE = { wall: 'white' }, BEN_AT = { as: 'ben@example.org' };
// What the page would draw from the lines the database holds: the same rules file, every line, in order.
const drawn = (db, item = T) => itemState(db.lines.filter((r) => r.house === 'dev' && r.item === item).map((r) => ({ seq: r.seq, id: r.id, at: Date.parse(r.said_at), pk: r.pk, kind: r.kind, item: r.item, idea: r.idea, body: r.body })));
const codes = (r) => r.refused.map((x) => x.code);

test('one owner asks, picks something else, then the other asks for the same: asked by the other only, and the thing goes on', async () => {
  env(); const db = pretend();
  try {
    const p1 = propose(T, WHITE); assert.equal((await put([p1])).saved.length, 1);
    assert.equal((await put([choice('wall', 'grey')])).saved.length, 1);                      // the asker changes their own mind
    const p3 = propose(T, WHITE); let r = await put([p3], BEN_AT); assert.equal(r.saved.length, 1); assert.equal(r.saved[0].agreed, undefined);
    const st = drawn(db); assert.deepEqual([st.state, st.ask.d, st.ask.by, st.ask.yes, st.agreed.length], ['asked', p3.id, BEN, [BEN], 0]);
    r = await put([yes(p1)]); assert.deepEqual(codes(r), ['noask'], 'the first ask is over');
    r = await put([choice('wall', 'white', { was: 'grey' })]); assert.deepEqual(codes(r), [], 'a new choice is not told "agreed"'); assert.equal(r.saved.length, 1);
    r = await put([yes(p3)]); assert.deepEqual(codes(r), []); assert.equal(r.saved[0].agreed, true, 'the first owner says yes to the second ask: now it is agreed');
    assert.deepEqual([drawn(db).state, drawn(db).agreed.at(-1).d], ['agreed', p3.id]);
    r = await put([choice('wall', 'grey', { was: 'white' })]); assert.deepEqual(codes(r), ['agreed']);
    r = await put([{ id: uid(), kind: 'reopen', item: T, idea: '', body: { d: p3.id, text: 'again' } }]); assert.deepEqual(codes(r), []); assert.equal(drawn(db).state, 'open');
  } finally { db.stop(); }
});

test('after that same sequence the second asker can take the ask back, and a new ask starts over', async () => {
  env(); const db = pretend();
  try {
    const p1 = propose(T, WHITE); await put([p1]); await put([choice('wall', 'grey')]); const p3 = propose(T, WHITE); await put([p3], BEN_AT);
    let r = await put([{ id: uid(), kind: 'withdraw', item: T, idea: '', body: { d: p3.id } }], BEN_AT); assert.deepEqual(codes(r), []); assert.equal(r.saved.length, 1);
    r = await put([yes(p3)]); assert.deepEqual(codes(r), ['noask']);
    const p5 = propose(T, { wall: 'grey' }); r = await put([p5]); assert.equal(r.saved.length, 1); assert.equal(r.saved[0].agreed, undefined);
    const st = drawn(db); assert.deepEqual([st.state, st.ask.d, st.ask.by, st.ask.yes], ['asked', p5.id, ANA, [ANA]]);
    r = await put([yes(p5)], BEN_AT); assert.equal(r.saved[0].agreed, true);
  } finally { db.stop(); }
});

test('the neighbours where the first ask still stands: the other asking for the same is the second yes', async () => {
  const before = async () => { await put([choice('wall', 'grey')]); const p1 = propose(T, WHITE); await put([p1]); };                  // picked before asking
  const otherIdea = async () => { await put([propose(T, WHITE)]); await put([choice('wall', 'grey', {}, T, 'B')]); };                  // picked in the other idea
  const theirs = async () => { await put([propose(T, WHITE)]); await put([choice('wall', 'grey')], BEN_AT); };                         // the other one picked, not the asker
  for (const [name, lead] of Object.entries({ before, otherIdea, theirs })) {
    env(); const db = pretend();
    try {
      await lead(); const r = await put([propose(T, WHITE)], BEN_AT); assert.deepEqual(codes(r), [], name); assert.equal(r.saved[0].agreed, true, name);
      const st = drawn(db); assert.deepEqual([st.state, st.agreed.at(-1).by], ['agreed', [ANA, BEN]], name);
      assert.deepEqual(codes(await put([choice('wall', 'blue', { was: name === 'theirs' ? undefined : 'white' })])), ['agreed'], name);
    } finally { db.stop(); }
  }
});

test('the asker asks again for the same after changing their mind: the new ask is the one a yes answers', async () => {
  env(); const db = pretend();
  try {
    const p1 = propose(T, WHITE); await put([p1]); await put([choice('wall', 'grey')]); const p3 = propose(T, WHITE); await put([p3]);
    const st = drawn(db); assert.deepEqual([st.state, st.ask.d, st.ask.by, st.ask.yes], ['asked', p3.id, ANA, [ANA]]);
    assert.deepEqual(codes(await put([yes(p1)], BEN_AT)), ['noask']);
    const r = await put([yes(p3)], BEN_AT); assert.deepEqual(codes(r), []); assert.equal(r.saved[0].agreed, true);
  } finally { db.stop(); }
});

test('the same sequence when the ask and the change of mind come in one batch, and the yes comes with a choice before it', async () => {
  env(); const db = pretend();
  try {
    const p1 = propose(T, WHITE); let r = await put([p1, choice('wall', 'grey')]); assert.equal(r.saved.length, 2);
    const p3 = propose(T, WHITE); r = await put([p3], BEN_AT); assert.equal(r.saved[0].agreed, undefined); assert.deepEqual([drawn(db).state, drawn(db).ask.by], ['asked', BEN]);
    r = await put([choice('wall', 'white', { was: 'grey' }), yes(p3)]); assert.deepEqual(codes(r), []); assert.deepEqual(r.saved.map((s) => s.agreed), [undefined, true]);
  } finally { db.stop(); }
});

test('a thing with more lines than one read carries is still read whole, in order', async () => {
  env(); const db = pretend();
  try {
    const p1 = propose(T, WHITE); await put([p1]);
    for (let i = 0; i < 1100; i++) db.add({ id: uid(), pk: BEN, kind: 'choice', item: T, idea: 'B', body: { key: 'k', v: i } });
    await put([choice('wall', 'grey')]);                                                        // line 1102, past what one read gives back: the asker changes their mind
    const p3 = propose(T, WHITE), r = await put([p3], BEN_AT); assert.equal(r.saved.length, 1); assert.equal(r.saved[0].agreed, undefined);
    assert.deepEqual(codes(await put([yes(p1)])), ['noask']); assert.equal((await put([yes(p3)])).saved[0].agreed, true);
  } finally { db.stop(); }
});

// --- one thing the database cannot hold must not stop the rest (same audit)

const LONG = (n) => `sheet:${'a'.repeat(40)}:${'b'.repeat(40)}:${'c'.repeat(n - 88)}`;                  // a thing id the rules allow, n characters long
const bigAsk = (item = T) => { const p = propose(item, WHITE), f = p.body.frozen; f.lines = Array.from({ length: 40 }, () => 'x'.repeat(200)); f.nums = Array.from({ length: 45 }, (_, i) => ({ id: 'n' + i, what: 'y'.repeat(200), v: 1, unit: 'in', src: 'drawn' })); f.out = outOf(item, f); return p; };
const cutAsk = (item = T) => propose(item, WHITE, 'a'.repeat(139) + '\ud83d');                            // the words end in half of a two-part character
const appends = (db) => db.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/land3d_append')).length;

test('a line the table cannot hold is refused as shape before the database is asked, and the rest of the batch is kept', async () => {
  env(); const db = pretend();
  try {
    assert.equal(LONG(121).length, 121); assert.ok(Buffer.byteLength(JSON.stringify(bigAsk().body)) > 16000);
    const long = choice('wall', 'white', {}, LONG(121)), big = bigAsk(), cut = cutAsk(), ok = choice('wall', 'white'), fits = choice('wall', 'white', {}, LONG(120));
    const r = await put([long, big, cut, ok, fits]); assert.equal(r.status, 200);
    assert.deepEqual(r.refused.map((x) => [x.id, x.code, x.say]), [long, big, cut].map((l) => [l.id, 'shape', SAY.shape]));
    assert.deepEqual(r.saved.map((s) => s.id), [ok.id, fits.id]); assert.equal(appends(db), 2, 'the three were never sent to the database');
    assert.deepEqual(db.lines.map((l) => l.id), [ok.id, fits.id]);
    const whole = propose('fx:t2', WHITE, 'a'.repeat(138) + '\ud83d\ude00'); assert.equal((await put([whole])).saved.length, 1, 'a whole two-part character is fine');
  } finally { db.stop(); }
});

test('a line the database itself refuses as data is a refusal of that line only: the batch and later sends go on', async () => {
  env(); const db = pretend();
  try {
    const a = choice('k1', 'white'), bad = choice('k2', 'white'), c = choice('k3', 'white');
    for (const said of [[400, { code: '23514', message: 'check' }], [400, { code: '22P05', message: 'text' }], [413, { code: '54000', message: 'limit' }], [400, { code: 'PGRST102', message: 'body' }]]) {
      db.fault = (e) => (e.id === bad.id ? said : null); db.lines.length = 0; db.seq = 0;
      const r = await put([a, bad, c]); assert.equal(r.status, 200, said[1].code); assert.deepEqual(r.refused.map((x) => [x.id, x.code]), [[bad.id, 'shape']], said[1].code);
      assert.deepEqual(r.saved.map((s) => s.id), [a.id, c.id], said[1].code);
    }
    assert.equal((await put([choice('k4', 'white')])).saved.length, 1, 'the next send is taken');
  } finally { db.stop(); }
});

test('a fault that is not about the line (the key, a missing function, the database away) stays a 500: the phone keeps the line', async () => {
  env(); const db = pretend(), hush = console.error; console.error = () => {};
  try {
    for (const said of [[401, { message: 'no' }], [403, { code: '42501', message: 'permission denied' }], [404, { code: 'PGRST202', message: 'no such function' }], [400, { code: '42703', message: 'no such column' }], [429, { message: 'slow down' }], [503, { message: 'away' }]]) {
      db.fault = () => said; const r = await put([choice('wall', 'white')]); assert.equal(r.status, 500, JSON.stringify(said)); assert.equal(r.refused, undefined); assert.equal(db.lines.length, 0);
    }
  } finally { console.error = hush; db.stop(); }
});

// --- a setting that keeps the record off is named (same audit)

test('together names the setting that keeps the record off, by name only, to a signed-in person; never a value', async () => {
  const db = pretend();
  try {
    const bookOf = async (extra, as) => { env(extra); const r = await ask('api/together', as ? { as } : {}), raw = await r.text(); return { status: r.status, raw, book: r.status === 200 ? JSON.parse(raw).book : null }; };
    assert.deepEqual((await bookOf({})).book, { on: true }, 'all sound: on, and nothing named');
    assert.deepEqual((await bookOf({ LAND3D_BOOK: '' })).book, { on: false }, 'not asked for: off, and nothing named');
    const cases = [
      [{ LAND3D_BOOK: 'yes' }, ['LAND3D_BOOK']],
      [{ LAND3D_OWNERS: '' }, ['LAND3D_OWNERS']], [{ LAND3D_OWNERS: 'ana@example.org' }, ['LAND3D_OWNERS']],
      [{ LAND3D_OWNERS: 'ana@example.org,nobody@example.org' }, ['LAND3D_OWNERS']], [{ LAND3D_OWNERS: 'Ana:ana@example.org,Ben:ben@example.org' }, ['LAND3D_OWNERS']],
      [{ MH_TODO_PEOPLE: 'Ana:ana@example.org,ben@example.org,Cy:cy@example.org' }, ['MH_TODO_PEOPLE']],   // an owner on the list with no name
      [{ LAND3D_PERSON_SECRET: 'short-value' }, ['LAND3D_PERSON_SECRET']], [{ LAND3D_PERSON_SECRET: '' }, ['LAND3D_PERSON_SECRET']],
      [{ LAND3D_HOUSE: 'two words' }, ['LAND3D_HOUSE']], [{ LAND3D_HOUSE: '' }, ['LAND3D_HOUSE']],
      [{ SUPABASE_URL: '' }, ['SUPABASE_URL']], [{ SUPABASE_SERVICE_ROLE_KEY: '' }, ['SUPABASE_SERVICE_ROLE_KEY']],
      [{ LAND3D_HOUSE: 'two words', LAND3D_PERSON_SECRET: 'short-value', LAND3D_OWNERS: 'ana@example.org' }, ['LAND3D_OWNERS', 'LAND3D_PERSON_SECRET', 'LAND3D_HOUSE']],
    ];
    for (const [extra, wrong] of cases) {
      const got = await bookOf(extra); assert.deepEqual(got.book, { on: false, wrong }, JSON.stringify(extra));
      for (const value of [...Object.values(extra).filter(Boolean), BASE.LAND3D_PERSON_SECRET, BASE.SUPABASE_SERVICE_ROLE_KEY, SECRET, '@']) assert.ok(!got.raw.includes(value), `no value in the answer: ${JSON.stringify(extra)}`);
    }
    assert.deepEqual((await bookOf({ LAND3D_HOUSE: '' }, 'cy@example.org')).book, { on: false, wrong: ['LAND3D_HOUSE'] }, 'anyone signed in is told');
    env({ LAND3D_HOUSE: '' }); const out = await ask('api/together', { as: null }); assert.equal(out.status, 401); assert.ok(!(await out.text()).includes('LAND3D'), 'nobody signed out is told anything');
    assert.equal((await ask('api/book?since=0')).status, 404, 'and the record itself is still off');
  } finally { db.stop(); }
});
