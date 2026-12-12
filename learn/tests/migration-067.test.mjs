// Migration 067 (round 4: review, stuck form, follow-ups, intent) read as
// text. Nothing here touches a database; the local stack applies it twice.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import core from '../lib/core-esm.mjs';

const FILE = path.join(REPO, 'command/supabase/migrations/067_course_round4.sql');
const SQL = fs.readFileSync(FILE, 'utf8');
const code = SQL.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').toLowerCase();
const statements = code.split(';').map((s) => s.trim()).filter(Boolean);

describe('067_course_round4.sql', () => {
  test('is the only 067', () => {
    assert.deepEqual(fs.readdirSync(path.dirname(FILE)).filter((f) => f.startsWith('067_')), ['067_course_round4.sql']);
  });
  test('additive and re-runnable: no drop of a table or column, every create guarded', () => {
    for (const st of statements) {
      assert.doesNotMatch(st, /drop (table|column)|rename|truncate|delete from/, st);
      if (/^create (table|index)/.test(st)) assert.match(st, /if not exists/, st);
      if (/add column/.test(st)) assert.match(st, /add column if not exists/, st);
      if (/add constraint/.test(st)) {
        const name = /add constraint (\w+)/.exec(st)[1];
        assert.ok(statements.some((x) => x.includes(`drop constraint if exists ${name}`)), `${name} is dropped first`);
      }
    }
  });
  test('the intent check matches core.INTENTS and the reason check matches core.STUCK_REASONS', () => {
    const intents = /intent in \(([^)]*)\)/.exec(code)[1].split(',').map((x) => x.trim().replace(/'/g, ''));
    assert.deepEqual(intents, core.INTENTS);
    const reasons = /reason in \(([^)]*)\)/.exec(code)[1].split(',').map((x) => x.trim().replace(/'/g, ''));
    assert.deepEqual(reasons, core.STUCK_REASONS);
    assert.match(code, /char_length\(plan\) <= 80/);
    assert.equal(core.PLAN_MAX, 80);
  });
  test('both new tables: RLS on, nothing for anon or authenticated, service role only', () => {
    for (const t of ['course_stuck', 'course_followups']) {
      assert.ok(statements.includes(`alter table command.${t} enable row level security`), t);
      assert.ok(statements.includes(`revoke all on command.${t} from anon, authenticated`), t);
      assert.ok(statements.includes(`grant select, insert, update, delete on command.${t} to service_role`), t);
      assert.match(code, new RegExp(`create table if not exists command\\.${t} \\(.*learner_id uuid not null references command\\.course_learners\\(id\\) on delete cascade`));
    }
    assert.doesNotMatch(code, /create policy/);
  });
  test('the stuck row keeps the times a coach and the learner acted', () => {
    for (const col of ['first_response_at timestamptz', 'resolved_at timestamptz', "resolved_by text check (resolved_by is null or resolved_by in ('learner', 'coach'))"]) {
      assert.ok(code.includes(col), col);
    }
  });
  test('the local stack applies it', () => {
    assert.match(fs.readFileSync(path.join(REPO, 'learn/dev/stack.sh'), 'utf8'), /"\$num" != 067/);
  });
});
