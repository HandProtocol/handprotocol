// Migration 065 (fold claude-code-101 into claude-code) read as text: its maps
// are the registry's legacy block, its status CASE is core.mergeLegacyStatuses
// in the same order, it only ever inserts, and its acceptance file holds the
// same case table as the JS tests. Nothing here touches a database; the
// acceptance file is run by a person (see its header).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';

const FILE = path.join(REPO, 'command/supabase/migrations/065_course_claude_code_remap.sql');
const ACCEPT = path.join(REPO, 'command/supabase/tests/course_remap_acceptance.sql');
const SQL = fs.readFileSync(FILE, 'utf8');
const ACCEPT_SQL = fs.readFileSync(ACCEPT, 'utf8');
const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const reg = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'));
const NEW = reg.courses.find((c) => c.legacy);
const CASES = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/tests/fixtures/legacy-merge-cases.json'), 'utf8')).cases;

const code = SQL.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').toLowerCase();
const statements = code.split(';').map((s) => s.trim()).filter(Boolean);

function block(src, name) {
  const m = new RegExp(`-- ${name} BEGIN\\n([\\s\\S]*?)-- ${name} END`).exec(src);
  assert.ok(m, `block ${name}`);
  return m[1];
}
// Tuples of quoted strings and numbers from a VALUES block.
function tuples(text) {
  return [...text.matchAll(/\(([^()]*)\)[,;]/g)].map((m) =>
    m[1].split(',').map((v) => v.trim()).map((v) => (v === 'null' ? null : /^'.*'$/.test(v) ? v.slice(1, -1) : Number(v))));
}

describe('065_course_claude_code_remap.sql', () => {
  test('is the only 065', () => {
    const files = fs.readdirSync(path.dirname(FILE));
    assert.deepEqual(files.filter((f) => f.startsWith('065_')), ['065_course_claude_code_remap.sql']);
  });

  test('its maps are the registry legacy block', () => {
    assert.equal(NEW.key, 'claude-code');
    assert.equal(NEW.legacy.course, 'claude-code-101');
    assert.deepEqual(Object.fromEntries(tuples(block(SQL, 'registry:legacy:lessons'))), NEW.legacy.lessons);
    assert.deepEqual(Object.fromEntries(tuples(block(SQL, 'registry:legacy:sources'))), core.legacySourceCounts(NEW.legacy));
    assert.deepEqual(Object.fromEntries(tuples(block(SQL, 'registry:legacy:anchors'))), NEW.legacy.anchors || {});
  });

  test('course keys in the SQL are the registry ones', () => {
    const keys = new Set([...code.matchAll(/'(claude-code[a-z0-9-]*)'/g)].map((m) => m[1]));
    assert.deepEqual([...keys].sort(), [NEW.key, NEW.legacy.course].sort());
  });

  test('the status CASE has the four outcomes in the order of mergeLegacyStatuses', () => {
    const m = /case (when bool_or\(.*?) end as status/.exec(code);
    assert.ok(m, 'case ... end as status');
    const arms = m[1].split(/ (?=when |else )/).map((s) => s.trim());
    assert.deepEqual(arms, [
      "when bool_or(p.status = 'stuck') then 'stuck'",
      "when count(*) filter (where p.status = 'complete') = s.source_count then 'complete'",
      "when count(*) = s.source_count and bool_and(p.status in ('complete', 'skipped')) then 'skipped'",
      "else 'in_progress'",
    ]);
    // The same precedence in JS: stuck beats complete, complete beats skipped.
    assert.equal(core.mergeLegacyStatuses(['complete', 'stuck'], 2), 'stuck');
    assert.equal(core.mergeLegacyStatuses(['complete', 'complete'], 2), 'complete');
    assert.equal(core.mergeLegacyStatuses(['complete', 'skipped'], 2), 'skipped');
    assert.equal(core.mergeLegacyStatuses(['complete'], 2), 'in_progress');
  });

  test('groups old rows by learner and new module, from the old course only', () => {
    assert.match(code, /group by p\.learner_id, m\.new_key, s\.source_count/);
    assert.match(code, /from command\.course_progress p join learn_remap_lessons m on m\.old_key = p\.lesson_key join learn_remap_sources s on s\.new_key = m\.new_key where p\.course_key = 'claude-code-101'/);
    assert.match(code, /max\(p\.updated_at\) as updated_at/);
  });

  test('never updates, deletes or alters; drops only its own temp tables', () => {
    for (const s of statements) {
      assert.doesNotMatch(s, /^(update|delete|truncate|alter|grant|revoke|create (?!temp table))/, s.slice(0, 80));
      if (s.startsWith('drop')) assert.match(s, /^drop table if exists pg_temp\.learn_remap_[a-z]+$/);
    }
    assert.doesNotMatch(code, /\bupdate\b/);
    assert.doesNotMatch(code, /\bdelete\b/);
  });

  test('every insert into a command table is "on conflict do nothing" and writes claude-code', () => {
    const inserts = statements.filter((s) => s.startsWith('insert into command.'));
    assert.deepEqual(inserts.map((s) => /^insert into command\.([a-z_]+)/.exec(s)[1]),
      ['course_enrollments', 'course_progress', 'course_pins']);
    for (const s of inserts) {
      assert.match(s, /on conflict \([a-z_, ]+\) do nothing$/, s.slice(0, 60));
      assert.match(s, /select (distinct on \(.+?\) )?[a-z._]+, 'claude-code',/, s.slice(0, 60));
    }
    assert.doesNotMatch(code, /course_events/);
  });

  test('old quiz answers stay under legacy, and the checkpoint stays well inside both caps', () => {
    assert.match(code, /jsonb_build_object\('legacy', g\.legacy_full\)/);
    assert.match(code, /'status', p\.status, 'updated_at', p\.updated_at, 'checkpoint', p\.checkpoint/);
    const cap = Number(/octet_length\(jsonb_build_object\('legacy', g\.legacy_full\)::text\) <= (\d+)/.exec(code)[1]);
    assert.ok(cap <= 16384 && cap <= core.CHECKPOINT_MAX_BYTES / 2, `${cap}: half the API cap leaves room for later saves`);
    assert.doesNotMatch(code, /'quiz'/);
  });

  test('pins take the section map first, then the lesson map', () => {
    assert.match(code, /coalesce\(a\.new_key, m\.new_key\)/);
    assert.match(code, /left join learn_remap_anchors a on a\.anchor = p\.anchor/);
  });

  test('enrollments keep start, door and graduation', () => {
    assert.match(code, /insert into command\.course_enrollments \(learner_id, course_key, door, started_at, graduated_at\) select e\.learner_id, 'claude-code', e\.door, e\.started_at, coalesce\(e\.graduated_at, l\.graduated_at\)/);
  });
});

describe('course_remap_acceptance.sql', () => {
  test('holds the same case table as the JS tests', () => {
    const cases = block(ACCEPT_SQL, 'cases');
    const [rowsText, expectText] = cases.split(/insert into remap_case_expect/);
    const rows = tuples(rowsText);
    const expect = tuples(expectText);
    const fromJson = CASES.flatMap((c) => Object.entries(c.rows).map(([k, s]) => [c.name, k, s]));
    assert.deepEqual(rows, fromJson);
    assert.deepEqual(expect, CASES.map((c) => [c.name, c.module, c.expect]));
  });

  test('runs the migration twice inside a transaction that rolls back', () => {
    const body = ACCEPT_SQL.replace(/\/\*[\s\S]*?\*\//, '').trim();
    assert.match(body, /^begin;/);
    assert.match(body, /rollback;$/);
    assert.equal(body.match(/^\\ir \.\.\/migrations\/065_course_claude_code_remap\.sql$/gm).length, 2);
    assert.doesNotMatch(body, /^commit;?$/m);
  });

  test('covers a moved-section pin, graduates and a second run', () => {
    assert.match(ACCEPT_SQL, /'fresh-sessions'/);
    assert.match(ACCEPT_SQL, /context#fresh-sessions/);
    assert.match(ACCEPT_SQL, /the graduate lost the graduation/);
    assert.match(ACCEPT_SQL, /the graduate from before 064 lost the graduation/);
    assert.match(ACCEPT_SQL, /a second run of 065 changed something/);
  });
});
