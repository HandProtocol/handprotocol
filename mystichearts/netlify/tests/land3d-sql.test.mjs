// LAND3D_TEST_PG=postgresql://user:pass@host:port/db node --test mystichearts/netlify/tests/land3d-sql.test.mjs
// Migration 071 on a scratch Postgres: THE ONLY PLACE ITS SQL RUNS before a person applies it. Without LAND3D_TEST_PG
// every test says "skipped". It needs `psql` on the path and an empty database it may write to (never the real one:
// it drops and remakes the schema `command`). Made-up ids.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PG = process.env.LAND3D_TEST_PG || '', skip = PG ? false : 'set LAND3D_TEST_PG to the address of a scratch Postgres';
const here = (p) => fileURLToPath(new URL(p, import.meta.url)), MIGRATION = here('../../../command/supabase/migrations/071_land3d_notes.sql');
const args = (sql) => [PG, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql];
const admin = (sql) => execFileSync('psql', args(sql), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const asRole = (sql) => admin(`set role service_role; ${sql}`);                       // what the site's function is
const refusedFor = (sql) => { try { asRole(sql); return null; } catch (e) { return String(e.stderr || e.message); } };
const lit = (v) => `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
const append = (e, expect = null) => JSON.parse(asRole(`select command.land3d_append(${lit(e)}, ${expect === null ? 'null' : expect})`));
const appendLater = (e, expect = null) => new Promise((ok, no) => execFile('psql', args(`set role service_role; select command.land3d_append(${lit(e)}, ${expect === null ? 'null' : expect})`), { encoding: 'utf8' }, (err, out) => (err ? no(err) : ok(JSON.parse(out.trim())))));
let n = 0; const uid = () => `20000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const line = (over = {}) => ({ house: 'h', id: uid(), pk: 'aaaaaaaaaaaa', who: 'Ana', role: 'owner', kind: 'choice', item: 'fx:t1:wall', idea: 'A', body: { key: 'tap', v: 'a' }, ...over });

function fresh() {   // what an empty Postgres lacks and 071 needs, then 071 itself
  admin('drop schema if exists command cascade; create schema command;');
  for (const role of ['anon', 'authenticated', 'service_role']) admin(`do $$ begin if not exists (select from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$;`);
  admin('alter role service_role bypassrls;');   // as on the real project: row security is for everyone else, the grants are what hold this role
  admin('grant usage on schema command to service_role, anon, authenticated;');
  execFileSync('psql', [PG, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', MIGRATION], { stdio: ['ignore', 'pipe', 'pipe'] });
}

test('071 applies to an empty database, and applies a second time without complaint', { skip }, () => {
  fresh(); execFileSync('psql', [PG, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', MIGRATION], { stdio: ['ignore', 'pipe', 'pipe'] });
  assert.equal(asRole('select count(*) from command.land3d_book'), '0'); assert.equal(asRole('select count(*) from command.land3d_notes'), '0'); assert.equal(asRole('select count(*) from command.land3d_passes'), '0');
});

test('the service role may read the book and call the two functions, and nothing else: no insert, update, delete or truncate', { skip }, () => {
  fresh(); const first = append(line()); assert.equal(first.seq, 1);
  for (const sql of [`insert into command.land3d_book (house, id, pk, who, role, kind) values ('h', '${uid()}', 'aaaaaaaaaaaa', 'Ana', 'owner', 'choice')`, `update command.land3d_book set who = 'Other'`, 'delete from command.land3d_book', 'truncate command.land3d_book'])
    assert.match(refusedFor(sql) || '', /permission denied/, sql);
  assert.equal(asRole('select who from command.land3d_book'), 'Ana');
  for (const role of ['anon', 'authenticated']) { assert.match((() => { try { admin(`set role ${role}; select count(*) from command.land3d_book`); return ''; } catch (e) { return String(e.stderr); } })(), /permission denied/, role); assert.match((() => { try { admin(`set role ${role}; select command.land3d_append(${lit(line())}, null)`); return ''; } catch (e) { return String(e.stderr); } })(), /permission denied/, role); }
});

test('every case of the shared list gets its answer (the page\'s stand-in is run against the same list)', { skip }, () => {
  fresh(); const { cases } = JSON.parse(fs.readFileSync(here('./land3d-append-cases.json'), 'utf8'));
  for (const c of cases) { const got = append(c.e, c.expect); for (const [k, v] of Object.entries(c.answer)) assert.deepEqual(got[k], v, `${c.say}: ${JSON.stringify(got)}`); if (!c.answer.refused) assert.ok(got.at, c.say); }
  assert.equal(asRole(`select body->>'v' from command.land3d_book where house = 't' and seq = 1`), 'a', 'the same id again changed nothing');
});

test('one line per id, and a stale `expect` is refused', { skip }, () => {
  fresh(); const l = line(), a = append(l, 0), b = append(l, 0); assert.equal(b.seq, a.seq); assert.equal(b.dup, true); assert.equal(asRole('select count(*) from command.land3d_book'), '1');
  assert.deepEqual(append(line(), 0), { refused: 'moved', newest: 1 }); assert.equal(append(line(), 1).seq, 2); assert.equal(append(line({ pk: 'bbbbbbbbbbbb', who: 'Ben' }), 2).seq, 3);
});

test('twenty appends at once commit in seq order, and a reader asking "everything after N" never misses one', { skip }, async () => {
  fresh(); const seen = []; let last = 0, busy = true;
  const reader = (async () => { while (busy) { const got = await new Promise((ok) => execFile('psql', args(`set role service_role; select seq from command.land3d_book where house = 'h' and seq > ${last} order by seq`), { encoding: 'utf8' }, (_e, out) => ok(String(out || '').trim().split('\n').filter(Boolean).map(Number)))); for (const s of got) { seen.push(s); last = s; } } })();
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => appendLater(line({ item: `fx:t${i % 3}`, body: { key: 'k', v: i } }))));
  busy = false; await reader;
  for (const s of asRole(`select seq from command.land3d_book where house = 'h' and seq > ${last} order by seq`).split('\n').filter(Boolean).map(Number)) seen.push(s);
  const all = answers.map((a) => a.seq).sort((a, b) => a - b); assert.equal(new Set(all).size, 20); assert.deepEqual(seen, all, 'the reader saw every line, in order, each once');
  assert.equal(asRole('select count(*) from command.land3d_book a join command.land3d_book b on b.seq > a.seq and b.said_at < a.said_at'), '0', 'a later seq never has an earlier time');
});

test('the 241st line of one person in a minute is refused; another person is not', { skip }, () => {
  fresh();
  admin(`insert into command.land3d_book (house, id, pk, who, role, kind) select 'h', gen_random_uuid(), 'aaaaaaaaaaaa', 'Ana', 'owner', 'choice' from generate_series(1, 240)`);
  assert.deepEqual(append(line()), { refused: 'rate' }); assert.equal(append(line({ pk: 'bbbbbbbbbbbb', who: 'Ben' })).seq, 241);
  admin(`update command.land3d_book set said_at = now() - interval '2 minutes' where pk = 'aaaaaaaaaaaa'`); assert.ok(append(line()).seq, 'a minute later it is taken again');
});

test('taking the words out removes only text and typed, adds its line, and asked again gives the first answer', { skip }, () => {
  fresh(); const p = append(line({ kind: 'propose', body: { text: 'A reason', typed: { maker: 'x' }, frozen: { values: { tap: 'a' } } } })), plain = append(line({ body: { key: 'tap', v: 'b' } }), 1);
  const b = line({ kind: 'blank', body: { seq: p.seq } }), blank = (seq, e) => JSON.parse(asRole(`select command.land3d_blank('h', ${seq}, ${lit(e)})`));
  const one = blank(p.seq, b); assert.equal(one.seq, 3); assert.deepEqual(JSON.parse(asRole(`select body from command.land3d_book where seq = ${p.seq}`)), { frozen: { values: { tap: 'a' } }, blanked: true });
  const two = blank(p.seq, b); assert.equal(two.seq, 3); assert.equal(two.dup, true); assert.equal(asRole('select count(*) from command.land3d_book'), '3');
  assert.deepEqual(blank(plain.seq, line({ kind: 'blank', body: { seq: plain.seq } })), { refused: 'nothing' }); assert.deepEqual(blank(p.seq, line({ kind: 'blank', body: { seq: p.seq } })), { refused: 'nothing' }, 'already blank');
  assert.deepEqual(blank(999, line({ kind: 'blank', body: { seq: 999 } })), { refused: 'nothing' }); assert.equal(asRole('select count(*) from command.land3d_book'), '3');
});

test('the table refuses what the gate should never send: a long house, an unknown role, an odd kind, a huge body', { skip }, () => {
  fresh();
  for (const bad of [line({ house: 'x'.repeat(25) }), line({ role: 'boss' }), line({ kind: 'Not A Kind' }), line({ idea: 'C' }), line({ pk: 'abc' }), line({ body: { text: Array.from({ length: 4000 }, (_, i) => `word${i * 7919}`).join(' ') } })])
    assert.match(refusedFor(`select command.land3d_append(${lit(bad)}, null)`) || '', /violates check constraint/, JSON.stringify(bad).slice(0, 80));
  assert.equal(asRole('select count(*) from command.land3d_book'), '0');
});

test('notes keep their house and the fields the gate does not know; the anon key sees nothing', { skip }, () => {
  fresh(); asRole(`insert into command.land3d_notes (id, body, created_by, edited_by, extra) values ('${uid()}', 'words', 'Ana', 'Ana', '{"thing":{"id":"t1"}}')`);
  assert.equal(asRole(`select house || '|' || (extra->'thing'->>'id') from command.land3d_notes`), 'home|t1');
  assert.match((() => { try { admin('set role anon; select count(*) from command.land3d_notes'); return ''; } catch (e) { return String(e.stderr); } })(), /permission denied/);
});

// --- added after the audit of 2026-12-22: what the rules file allows and the table does not. The gate refuses these by
// itself before it asks (a thing's id over 120 characters, a body over 16,000 bytes as JSON, text that is not whole), and
// answers any other refusal of class 22 or 23 as a refusal of that one line. This is where those classes are seen for real.
const codeOf = (sql) => { try { execFileSync('psql', [PG, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-c', `set role service_role; ${sql}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); return null; } catch (e) { return (String(e.stderr || e.message).match(/ERROR:\s+([0-9A-Z]{5}):/) || [])[1] || 'unknown'; } };
const appendCode = (e) => codeOf(`select command.land3d_append(${lit(e)}, null)`);
const jsonBytes = (v) => Buffer.byteLength(JSON.stringify(v));

test('the table refuses a long thing id, a large body and text that is not whole, each with an error of class 22 or 23', { skip }, () => {
  fresh();
  assert.equal(append(line({ item: 'a'.repeat(120) })).seq, 1); assert.equal(appendCode(line({ item: 'a'.repeat(121) })), '23514');
  const words = (bytes) => ({ t: Array.from({ length: 2400 }, (_, i) => `w${i * 7919}`).join(' ').slice(0, bytes) });
  assert.ok(jsonBytes(words(15800)) < 16000); assert.ok(append(line({ body: words(15800) })).seq, 'words just under the limit are kept');
  assert.ok(jsonBytes(words(16100)) > 16000); assert.equal(appendCode(line({ body: words(16100) })), '23514');
  assert.equal(appendCode(line({ body: { t: 'x'.repeat(20000) } })), '23514', 'the size is counted before any squeezing: one letter 20,000 times is refused too');
  const numbers = { a: Array.from({ length: 1500 }, () => 1) }; assert.ok(jsonBytes(numbers) < 4000);
  assert.equal(appendCode(line({ body: numbers })), '23514', 'many small numbers take far more room in the table than as JSON: the gate\'s own count lets this by, its catch does not');
  assert.equal(appendCode(line({ body: { key: 'k', v: 'a', t: 'abc\ud83d' } })), '22P02', 'half of a two-part character');
  assert.equal(appendCode(line({ body: { key: 'k', v: 'a', t: 'abc\u0000' } })), '22P05', 'a zero character');
  assert.equal(asRole('select count(*) from command.land3d_book'), '2');
  const extra = { big: words(4040).t }; assert.ok(jsonBytes(extra) < 4096, 'the gate\'s own limit for a note\'s other fields is a little over the table\'s');
  assert.equal(codeOf(`insert into command.land3d_notes (id, body, created_by, edited_by, extra) values ('${uid()}', 'words', 'Ana', 'Ana', ${lit(extra)})`), '23514');
});
