// LAND3D_TEST_PG=<an empty scratch Postgres> node --test --test-concurrency=1 mystichearts/netlify/tests/land3d-feedback-sql.test.mjs
// Migration 077 (on 071) on a scratch Postgres (never the real one: it drops and remakes the schema `command`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const PG = process.env.LAND3D_TEST_PG || '', skip = PG ? false : 'set LAND3D_TEST_PG to the address of a scratch Postgres', FILE = fileURLToPath(new URL('../../../command/supabase/migrations/077_land3d_feedback.sql', import.meta.url));
const args = (sql) => [PG, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], admin = (sql) => execFileSync('psql', args(sql), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const as = (sql, role = 'service_role') => admin(`set role ${role}; select command.${sql}`), no = (fn) => { try { fn(); return ''; } catch (e) { return String(e.stderr); } };
const apply = () => execFileSync('psql', [PG, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', FILE], { stdio: ['ignore', 'pipe', 'pipe'] });
function fresh() {
  admin('drop schema if exists command cascade; create schema command;');
  for (const r of ['anon', 'authenticated', 'service_role']) admin(`do $$ begin if not exists (select from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$;`);
  admin('alter role service_role bypassrls; grant usage on schema command to service_role, anon, authenticated;'); execFileSync('psql', [PG, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', FILE.replace('077_land3d_feedback', '071_land3d_notes')], { stdio: ['ignore', 'pipe', 'pipe'] }); apply();
}
test('applies twice; nobody reads the table; the functions behave as the stand-in does', { skip }, () => {
  fresh(); apply(); for (const r of ['service_role', 'anon', 'authenticated']) assert.match(no(() => admin(`set role ${r}; select * from command.land3d_feedback`)), /permission denied/); for (const r of ['anon', 'authenticated']) assert.match(no(() => as("land3d_feedback_list('home')", r)), /permission denied/);
  const uid = (i) => `11111111-2222-4333-8444-${String(i).padStart(12, '0')}`, add = (i, email = 'G@example.net', body = 'It is fine') => JSON.parse(as(`land3d_feedback_add('${JSON.stringify({ id: uid(i), house: 'home', email, name: 'Gia', role: 'guest', body, place: { room: 'Den' } })}')`));
  assert.deepEqual(add(1), { mail: true }); assert.deepEqual(add(1), { mail: false }); as(`land3d_feedback_mailed('${uid(1)}')`); assert.equal(admin('select count(*) from command.land3d_feedback where mailed_at is not null'), '1');
  const [f] = JSON.parse(as("land3d_feedback_list('home')")); assert.equal(f.email, 'g@example.net'); assert.equal(f.state, 'new'); assert.deepEqual(f.place, { room: 'Den' }); assert.deepEqual(JSON.parse(as("land3d_feedback_list('other')")), []);
  for (let i = 2; i <= 20; i++) assert.deepEqual(add(i), { mail: true }); assert.deepEqual(add(21), { refused: 'many' }); assert.deepEqual(add(22, 'h@example.net'), { mail: true });
  admin("insert into command.land3d_feedback (id, house, email, name, role, body) select gen_random_uuid(), 'home', 'x' || i, 'X', 'guest', 'x' from generate_series(1, 60) i"); assert.deepEqual(add(23, 'h@example.net'), { mail: false }, 'kept, not mailed');
  admin("insert into command.land3d_notes (id, house, body, created_by, edited_by, person) select gen_random_uuid(), 'home', 'x', 'Gia', 'Gia', gen_random_uuid()"); assert.equal(admin("set role service_role; select count(*) from command.land3d_notes where person is not null"), '1');
});
