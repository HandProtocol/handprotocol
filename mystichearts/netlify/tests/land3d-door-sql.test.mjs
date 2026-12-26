// LAND3D_TEST_PG=<an empty scratch Postgres> node --test --test-concurrency=1 mystichearts/netlify/tests/land3d-door-sql.test.mjs
// Migration 075 on a scratch Postgres (never the real one: it drops and remakes the schema `command`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const PG = process.env.LAND3D_TEST_PG || '', skip = PG ? false : 'set LAND3D_TEST_PG to the address of a scratch Postgres', FILE = fileURLToPath(new URL('../../../command/supabase/migrations/075_land3d_door.sql', import.meta.url));
const args = (sql) => [PG, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], admin = (sql) => execFileSync('psql', args(sql), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const as = (sql, role = 'service_role') => admin(`set role ${role}; select command.${sql}`), no = (fn) => { try { fn(); return ''; } catch (e) { return String(e.stderr); } };
const apply = () => execFileSync('psql', [PG, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', FILE], { stdio: ['ignore', 'pipe', 'pipe'] });
function fresh() {
  admin('drop schema if exists command cascade; create schema command;');
  for (const r of ['anon', 'authenticated', 'service_role']) admin(`do $$ begin if not exists (select from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$;`);
  admin('alter role service_role bypassrls; grant usage on schema command to service_role, anon, authenticated;'); apply();
}
test('applies twice; nobody reads a table, only the service role calls the functions', { skip }, () => {
  fresh(); apply();
  for (const t of ['codes', 'invites', 'guests', 'tries', 'visits']) for (const r of ['service_role', 'anon', 'authenticated']) assert.match(no(() => admin(`set role ${r}; select * from command.land3d_door_${t}`)), /permission denied/, `${r} ${t}`);
  for (const f of ['land3d_door()', "land3d_door_code('a@b.co', 'xxxxxxxxxxxxxxxxxxxxxxxx')", "land3d_door_try('a','b',1,1)", "land3d_door_add('a@b.co','x')", "land3d_door_visit('a@b.co','x','guest','w')"]) for (const r of ['anon', 'authenticated']) assert.match(no(() => as(f, r)), /permission denied/, `${r} ${f}`);
  assert.deepEqual(JSON.parse(as('land3d_door()')), { codes: [], invite: null, guests: [] });
});
test('codes, invites and guests behave as the stand-in does', { skip }, () => {
  fresh(); const v = as("land3d_door_code('Ana@Example.org', 'xxxxxxxxxxxxxxxxxxxxxxxx')"); assert.notEqual(as("land3d_door_code('ana@example.org', 'yyyyyyyyyyyyyyyyyyyyyyyy')"), v); assert.equal(JSON.parse(as('land3d_door()')).codes.length, 1);
  const i = as("land3d_door_invite('ana', null)"); assert.equal(as("land3d_door_invite('ben', null)"), i, 'one was made meanwhile: it stands'); const join = (inv, email, who = 'w') => { const r = JSON.parse(as(`land3d_door_join('${inv}', '${email}', '${who}')`)); return r.id || r.no; }, g = join(i, 'G@example.net'); assert.equal(join(i, 'g@example.net'), g);
  const j = as(`land3d_door_invite('ben', '${i}')`); assert.notEqual(j, i); assert.equal(join(i, 'h@example.net'), 'ended'); assert.equal(as("land3d_door_add('H@example.net', 'ana')"), 't'); assert.equal(as("land3d_door_add('h@example.net', 'ana')"), 't');
  let d = JSON.parse(as('land3d_door()')); assert.equal(d.invite.id, j); assert.deepEqual(d.guests.map((x) => [x.n, x.email, x.by, x.invite]), [[1, 'g@example.net', null, i], [2, 'h@example.net', 'ana', null]]);
  as(`land3d_door_forget('${g}')`); d = JSON.parse(as('land3d_door()')); assert.equal(d.guests.length, 1);
  admin("insert into command.land3d_door_guests (email) select 'x' || i || '@example.net' from generate_series(1, 1999) i"); assert.equal(as("land3d_door_add('late@example.net', 'ana')"), 'f'); assert.equal(join(j, 'late@example.net'), 'full');
  admin("delete from command.land3d_door_guests; insert into command.land3d_door_tries (door, who) select 'join', 'busy' from generate_series(1, 40)"); assert.equal(join(j, 'a@example.net', 'busy'), 'many'); assert.match(join(j, 'a@example.net', 'calm'), /-/);
});
test('forty tries sent at once: ten are taken; a right one is given back; old ones are swept', { skip }, async () => {
  fresh(); const one = () => new Promise((ok, bad) => execFile('psql', args("set role service_role; select command.land3d_door_try('d', 'w', 10, 60)"), { encoding: 'utf8' }, (e, out) => (e ? bad(e) : ok(out.trim()))));
  const got = (await Promise.all(Array.from({ length: 40 }, one))).filter(Boolean); assert.equal(got.length, 10); as(`land3d_door_right(${got[0]})`); assert.ok(await one()); assert.equal(await one(), '');
  admin("update command.land3d_door_tries set at = now() - interval '2 days'"); assert.ok(await one()); assert.equal(admin('select count(*) from command.land3d_door_tries'), '1'); assert.equal(as("land3d_door_try('d', 'other', 10, 1)"), '', 'the door\'s own count'); assert.ok(as("land3d_door_try('host', 'w', 1, null)"), 'another door is counted apart');
});
test('an invite ends by itself after 30 days, and a new one can be made with nothing named', { skip }, () => {
  fresh(); const i = as("land3d_door_invite('ana', null)"); admin("update command.land3d_door_invites set until_at = until_at - interval '30 days 1 second'"); assert.equal(JSON.parse(as('land3d_door()')).invite, null); assert.equal(JSON.parse(as(`land3d_door_join('${i}', 'g@example.net', 'w')`)).no, 'ended');
  const j = as("land3d_door_invite('ana', null)"); assert.notEqual(j, i); assert.ok(Date.parse(JSON.parse(as('land3d_door()')).invite.until) > Date.now() + 29 * 86400000);
});
test('a visit by the vault door: a new email is asked for a name, then it is one account; the owners are only written down', { skip }, () => {
  fresh(); const visit = (email, name, role = 'guest', who = 'w') => JSON.parse(as(`land3d_door_visit('${email}', ${name === null ? 'null' : `'${name}'`}, '${role}', '${who}')`)); assert.deepEqual(visit('G@example.net', null), { no: 'name' }); const g = visit('G@example.net', 'Gia'); assert.equal(g.name, 'Gia'); assert.deepEqual(visit('g@example.net', null), g); assert.deepEqual(visit('g@example.net', 'Else'), g, 'the first name stays');
  as("land3d_door_add('h@example.net', 'ana')"); assert.deepEqual(visit('h@example.net', null), { no: 'name' }); assert.equal(visit('h@example.net', 'Hal').name, 'Hal'); assert.deepEqual(visit('Ana@example.org', 'Ana', 'owner'), {});
  assert.deepEqual(JSON.parse(as('land3d_door()')).guests.map((x) => [x.email, x.name, x.visits, !!x.last]), [['g@example.net', 'Gia', 3, true], ['h@example.net', 'Hal', 1, true]]); assert.equal(admin("select string_agg(email || ' ' || role, ',' order by id) from command.land3d_door_visits"), 'g@example.net guest,g@example.net guest,g@example.net guest,h@example.net guest,ana@example.org owner');
  admin("insert into command.land3d_door_tries (door, who) select 'join', 'busy' from generate_series(1, 40)"); assert.deepEqual(visit('new@example.net', 'New', 'guest', 'busy'), { no: 'many' }); assert.equal(visit('g@example.net', null, 'guest', 'busy').name, 'Gia', 'somebody known is not held up');
});
