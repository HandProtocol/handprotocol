// LAND3D_TEST_PG=<the address of a scratch database> node --test --test-concurrency=1 mystichearts/netlify/tests/land3d-studio-sql.test.mjs
// Migration 076 on a scratch Postgres (never the real one: it drops and remakes the schema `command`). The same steps
// run against the stand-in and against the SQL, and every answer must be the same. It makes a database of its own,
// `studio`, beside the one named, because the other SQL tests remake the same schema.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeStudioStandin } from './land3d-studio-standin.mjs';
const GIVEN = process.env.LAND3D_TEST_PG || '', skip = GIVEN ? false : 'set LAND3D_TEST_PG to the address of a scratch Postgres', FILE = fileURLToPath(new URL('../../../command/supabase/migrations/076_land3d_studio.sql', import.meta.url));
const PG = GIVEN && Object.assign(new URL(GIVEN), { pathname: '/studio' }).href;
const args = (sql, at = PG) => [at, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], admin = (sql, at) => execFileSync('psql', args(sql, at), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(), no = (fn) => { try { fn(); return ''; } catch (e) { return String(e.stderr); } };
const lit = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${(typeof v === 'object' ? JSON.stringify(v) : v).replaceAll("'", "''")}'`);
const sqlOf = (name, a = {}) => `set role service_role; select command.${name}(${Object.entries(a).map(([k, v]) => `${k} => ${lit(v)}`).join(', ')})`;
const parse = (out) => (out ? JSON.parse(out) : null), call = (name, a) => parse(admin(sqlOf(name, a))), later = (name, a) => new Promise((ok, bad) => execFile('psql', args(sqlOf(name, a)), { encoding: 'utf8' }, (e, out) => (e ? bad(e) : ok(parse(out.trim())))));
function fresh() {
  if (admin("select count(*) from pg_database where datname = 'studio'", GIVEN) === '0') admin('create database studio', GIVEN);
  admin('drop schema if exists command cascade; create schema command; drop schema if exists storage cascade; create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[])');
  for (const r of ['anon', 'authenticated', 'service_role']) admin(`do $$ begin if not exists (select from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; exception when duplicate_object or unique_violation then null; end $$;`);
  admin('grant usage on schema command to service_role, anon, authenticated;'); apply();
}
const apply = () => execFileSync('psql', [PG, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', FILE], { stdio: ['ignore', 'pipe', 'pipe'] });
const OLDER = (min) => admin(['saves:made_at,touched_at', 'shots:made_at,until_at', 'renders:made_at,touched_at,sent_at', 'tries:at'].map((t) => { const [name, cols] = t.split(':'); return `update command.land3d_studio_${name} set ${cols.split(',').map((c) => `${c} = ${c} - interval '${min} minutes'`).join(', ')}`; }).join(';'));

const H = 'one', ANA = 'ana@example.org', BEN = 'ben@example.org', uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, [A, B, C, D, E] = [1, 2, 3, 4, 5].map(uuid);
// One long run of steps: [function, arguments], or a number of minutes that pass.
function steps() {
  const s = 'land3d_studio_', put = (id, who, rev, more = {}) => [`${s}save_put`, { p_house: H, p_id: id, p_who: who, p_parent: null, p_rev: rev, p_device: 'phone', p_data: { b: 1, 'it\'s': "o'k" }, p_count: 2, p_says: ['x'], ...more }];
  const keep = (id, who, expect, more = {}) => [`${s}save_keep`, { p_house: H, p_id: id, p_who: who, p_expect: expect, p_parent2: null, p_name: null, ...more }], set = (id, who, act, name = null) => [`${s}save_set`, { p_house: H, p_id: id, p_who: who, p_act: act, p_name: name }], list = [`${s}saves`, { p_house: H }];
  const shot = (id, who, more = {}) => [`${s}shot_put`, { p_house: H, p_id: id, p_who: who, p_label: 'L', p_w: 4, p_h: 3, p_save: null, ...more }], file = (id, who, bytes, done) => [`${s}shot_file`, { p_house: H, p_id: id, p_who: who, p_bytes: bytes, p_done: done }], shots = [`${s}shots`, { p_house: H }], trash = [`${s}trash`, {}];
  const link = (id, who, on, days, n, host = false, dead = null) => [`${s}shot_link`, { p_house: H, p_id: id, p_who: who, p_host: host, p_on: on, p_days: days, p_link: uuid(n), p_hash: String(n % 10).repeat(64), p_dead: dead }], forget = (id, who, host = false) => [`${s}shot_forget`, { p_house: H, p_id: id, p_who: who, p_host: host }], shared = (n, who = 'w', max = 6) => [`${s}shared`, { p_house: H, p_hash: String(n % 10).repeat(64), p_who: who, p_max: max }];
  const rput = (id, who, more = {}) => [`${s}render_put`, { p_house: H, p_id: id, p_who: who, p_label: 'R', p_size: 'hd', p_parts: 2, p_bytes: 30, p_scene: { a: 1 }, ...more }], part = (id, who, n, bytes, done = true) => [`${s}render_part`, { p_house: H, p_id: id, p_who: who, p_n: n, p_bytes: bytes, p_done: done }], send = (id, who) => [`${s}render_send`, { p_house: H, p_id: id, p_who: who }], cancel = (id, who, host = false) => [`${s}render_cancel`, { p_house: H, p_id: id, p_who: who, p_host: host }];
  const whole = (id, who) => [rput(id, who), part(id, who, 0, 10), part(id, who, 1, 20), send(id, who)], claim = [`${s}claim`, { p_house: H }], work = (id, act, more = {}) => [`${s}work`, { p_house: H, p_id: id, p_act: act, p_pct: null, p_say: null, p_w: null, p_h: null, p_bytes: null, ...more }], renders = [`${s}renders`, { p_house: H }];
  return [
    list, put(A, ANA, 1), put(A, ANA, 1), put(A, BEN, 2), put(A, ANA, 0), put(A, ANA, 5, { p_data: { c: [1, { d: null }] } }), [`${s}save`, { p_house: H, p_id: A }], [`${s}save`, { p_house: 'two', p_id: A }], [`${s}saves`, { p_house: 'two' }], put(A, ANA, 9, { p_house: 'two' }),
    put(B, ANA, 1, { p_parent: A }), put(A, ANA, 6, { p_parent: B }), put(A, ANA, 6, { p_parent: A }), list, put(C, BEN, 1), keep(C, ANA, null), 31, list, put(C, BEN, 2), list, set(B, ANA, 'thumb'), set(B, ANA, 'thumbed'), set(B, BEN, 'thumb'),
    keep(B, ANA, C), keep(B, ANA, null, { p_name: 'N' }), keep(B, ANA, null), keep(C, BEN, null), keep(C, BEN, B, { p_parent2: C }), keep(C, BEN, B, { p_parent2: B }), keep(B, ANA, null), put(B, ANA, 9), set(B, ANA, 'discard'), set(B, ANA, 'thumbed'), set(C, BEN, 'thumbed'), set(B, BEN, 'name', 'M'), set(B, BEN, 'name', ''), list,
    set(A, BEN, 'discard'), set(A, ANA, 'discard'), set(A, ANA, 'discard'), keep(A, ANA, C), put(A, ANA, 10), set(A, BEN, 'restore'), list, put(A, ANA, 10), list, set(D, ANA, 'name', 'x'), keep(D, ANA, C),
    shot(A, ANA), shot(A, ANA, { p_label: 'M' }), shot(A, BEN), shot(A, ANA, { p_house: 'two' }), shots, link(A, ANA, true, 7, 1), file(A, BEN, 5, false), file(A, ANA, 5, false), file(A, ANA, 5, true), shots, [`${s}shot`, { p_house: H, p_id: A }], [`${s}shot`, { p_house: H, p_id: B }], file(B, ANA, 1, false),
    link(A, BEN, true, 7, 1), link(A, BEN, true, 7, 1, true), link(A, ANA, true, null, 2), shared(1), shared(2), link(A, ANA, false, null, 3), shared(1), link(A, ANA, true, 1, 4), shared(4), link(A, ANA, true, 1, 6, false, uuid(4)), link(A, ANA, true, 1, 7, false, uuid(4)), shared(4), shared(6, 'v'), shots, 1441, shared(4), shots, link(A, ANA, true, 1, 5), shared(5), forget(A, BEN), shot(B, BEN), 1441, shot(C, BEN), trash, shot(B, BEN), file(B, BEN, 9, false), file(B, BEN, 4, false), file(B, BEN, 9, true), trash, forget(A, BEN, true), forget(A, BEN, true), shared(5), shots, shot(A, ANA), file(A, ANA, 1, true), trash, [`${s}swept`, { p_paths: [`${H}/shots/${A}.jpg`] }], trash,
    shared(1), shared(1), shared(1), shared(1), shared(1), shared(1), shared(1, 'other'), 16, shared(1),
    renders, claim, rput(D, ANA), rput(D, ANA, { p_label: 'S' }), rput(D, BEN), rput(C, BEN), part(D, ANA, 2, 1), part(D, ANA, 0, 31), part(D, ANA, 0, 10, false), send(D, ANA), part(D, ANA, 0, 10), part(D, ANA, 1, 21), part(D, ANA, 1, 19), send(D, ANA), part(D, ANA, 1, 20), send(D, ANA), send(D, ANA), part(D, ANA, 1, 20), rput(D, ANA), shot(D, ANA), ...whole(E, BEN), ...whole(uuid(6), ANA), rput(uuid(7), ANA), renders,
    claim, claim, renders, work(D, 'look'), work(E, 'look'), work(D, 'progress', { p_pct: 40 }), renders, work(D, 'result', { p_w: 8, p_h: 6, p_bytes: 99 }), work(D, 'result', { p_w: 8, p_h: 6, p_bytes: 99 }), work(D, 'progress', { p_pct: 41 }), renders, shots, shot(D, ANA, { p_label: 'Z', p_w: 1 }), file(D, ANA, 3, false), trash,
    claim, 46, claim, renders, 46, claim, renders, work(uuid(6), 'failed', { p_say: 'no' }), renders, trash, rput(uuid(6), ANA), send(uuid(6), ANA), cancel(uuid(6), ANA),
    rput(uuid(8), ANA), part(uuid(8), ANA, 0, 3), cancel(uuid(8), BEN), cancel(uuid(8), BEN, true), rput(uuid(9), ANA), part(uuid(9), ANA, 0, 3), 11, rput(uuid(10), ANA), renders, 1441, renders, cancel(uuid(99), ANA), forget(D, ANA), renders, shots, trash,
    ...Array.from({ length: 10 }, (_, i) => [...whole(uuid(20 + i), BEN), cancel(uuid(20 + i), BEN)]).flat(), rput(uuid(40), BEN), rput(uuid(41), ANA), 1441, ...[50, 51].map((n) => rput(uuid(n), ANA, { p_bytes: 67108864 })), ...[52, 53].map((n) => rput(uuid(n), BEN, { p_bytes: 67108864 })), rput(uuid(54), 'sam@example.org'), 61, renders, rput(uuid(54), 'sam@example.org'),
  ];
}
// Times are compared as "is there one", never by the clock.
const plain = (v, k = '') => (['made', 'at', 'until'].includes(k) && typeof v === 'string' ? 'a time' : Array.isArray(v) ? v.map((x) => plain(x)) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((x) => [x, plain(v[x], x)])) : v ?? null);

test('the SQL and the stand-in answer every step alike', { skip }, () => {
  fresh(); let t = Date.now(); const twin = makeStudioStandin({ now: () => (t += 1) }), seen = new Set();
  steps().forEach((step, i) => {
    if (typeof step === 'number') { t += step * 60000; OLDER(step); return; }
    const [name, a] = step, want = plain(twin.call(name, a)); assert.deepEqual(plain(call(name, a)), want, `step ${i}: ${name} ${JSON.stringify(a)}`); seen.add(want?.refused || name);
  });
  for (const why of ['none', 'theirs', 'ended', 'loop', 'open', 'moved', 'gone', 'parts', 'active', 'day', 'queue']) assert.ok(seen.has(why), `${why} was met`);
});
test('applies twice; nobody reads a table; only the service role calls the functions, and not the helpers', { skip }, () => {
  fresh(); apply(); assert.equal(admin("select public::text || file_size_limit from storage.buckets where id = 'land3d-studio'"), 'false6000000');
  for (const t of ['saves', 'heads', 'shots', 'renders', 'tries', 'trash']) for (const r of ['service_role', 'anon', 'authenticated']) assert.match(no(() => admin(`set role ${r}; select * from command.land3d_studio_${t}`)), /permission denied/, `${r} ${t}`);
  const may = JSON.parse(admin("select json_agg(json_build_array(p.proname, p.prosecdef, has_function_privilege('service_role', p.oid, 'execute'), has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'command'")), twin = makeStudioStandin();
  for (const [name, definer, service, others] of may) { assert.equal(others, false, name); assert.equal(service, definer, name); assert.equal(twin.has(name), definer, `${name} is in the stand-in too`); }
});
test('ten people keep at once: one head, nine are told it moved', { skip }, async () => {
  fresh(); const ids = Array.from({ length: 10 }, () => crypto.randomUUID()); for (const id of ids) call('land3d_studio_save_put', { p_house: H, p_id: id, p_who: ANA, p_parent: null, p_rev: 1, p_device: id, p_data: {}, p_count: 0, p_says: [] });
  const got = await Promise.all(ids.map((id) => later('land3d_studio_save_keep', { p_house: H, p_id: id, p_who: ANA, p_expect: null, p_parent2: null, p_name: null }))); const won = got.filter((g) => !g.refused); assert.equal(won.length, 1); assert.ok(got.filter((g) => g.refused === 'moved').every((g) => g.head === won[0].head)); assert.equal(got.filter((g) => g.refused === 'moved').length, 9);
});
test('limits hold when everything comes at once', { skip }, async () => {
  fresh(); admin(`insert into command.land3d_studio_shots (id, house, by_email, w, h, ready) select gen_random_uuid(), 'one', 'p' || (i % 4) || '@example.org', 1, 1, true from generate_series(1, 195) i`);
  const some = (n, name, a) => Promise.all(Array.from({ length: n }, () => later(name, { p_house: H, p_id: crypto.randomUUID(), p_who: ANA, ...a }))); const left = (l) => l.filter((x) => !x.refused).length;
  assert.equal(left(await some(12, 'land3d_studio_shot_put', { p_label: '', p_w: 1, p_h: 1, p_save: null })), 5);
  admin('delete from command.land3d_studio_shots'); assert.equal(left(await some(8, 'land3d_studio_render_put', { p_label: '', p_size: 'hd', p_parts: 1, p_bytes: 20, p_scene: {} })), 2);
  const opened = await Promise.all(Array.from({ length: 20 }, () => later('land3d_studio_shared', { p_house: H, p_hash: 'x', p_who: 'w', p_max: 7 }))); assert.equal(opened.filter((x) => !x?.many).length, 7);
  admin("insert into command.land3d_studio_saves (id, house, by_email, rev, data) select gen_random_uuid(), 'one', 'x@example.org', 1, '{}' from generate_series(1, 2000)"); assert.equal(call('land3d_studio_save_put', { p_house: H, p_id: crypto.randomUUID(), p_who: ANA, p_parent: null, p_rev: 1, p_device: '', p_data: {}, p_count: 0, p_says: [] }).refused, 'full'); assert.equal(call('land3d_studio_saves', { p_house: H }).saves.length, 299);
});
