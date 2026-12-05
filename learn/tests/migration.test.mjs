// Migration 064 read as text: it creates every object Phase 2 needs, every
// statement can run twice, and its status list is the one core.js (and the
// fake backend) use. Nothing here touches a database.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO, STATUS_CHECK } from './helpers/fake-backend.mjs';
// After the switch, the first course as it was.
import { preSwitchRegistry } from './helpers/pre-switch.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';

const FILE = path.join(REPO, 'command/supabase/migrations/064_course_multi.sql');
const SQL = fs.readFileSync(FILE, 'utf8');
const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const reg = preSwitchRegistry();

// SQL without comments, whitespace collapsed, lower case.
const code = SQL.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').toLowerCase();
const statements = code.split(/;(?![^$]*\$\$)/).map((s) => s.trim()).filter(Boolean);

describe('064_course_multi.sql', () => {
  test('is the only 064 and no other file claims 062 on this branch', () => {
    const files = fs.readdirSync(path.dirname(FILE));
    assert.deepEqual(files.filter((f) => f.startsWith('064_')), ['064_course_multi.sql']);
    assert.deepEqual(files.filter((f) => f.startsWith('062_')), []);
  });

  test('creates course_enrollments with the agreed columns and checks', () => {
    const m = /create table if not exists command\.course_enrollments \((.*?)\) ?;/.exec(code + ';');
    assert.ok(m, 'create table if not exists command.course_enrollments');
    const body = m[1];
    for (const part of [
      'learner_id uuid not null references command.course_learners(id) on delete cascade',
      "course_key text not null check (course_key ~ '^[a-z0-9][a-z0-9-]{0,40}$')",
      "door text check (door is null or door ~ '^[a-z][a-z0-9-]{0,30}$')",
      'baseline jsonb check (baseline is null or octet_length(baseline::text) <= 8192)',
      'baseline_at timestamptz',
      'started_at timestamptz not null default now()',
      'graduated_at timestamptz',
      'updated_at timestamptz not null default now()',
      'primary key (learner_id, course_key)',
    ]) assert.ok(body.includes(part), part);
  });

  test('indexes: enrollments by course, and progress, pins, events per course', () => {
    for (const [table, cols] of [
      ['course_enrollments', '(course_key, started_at desc)'],
      ['course_progress', '(course_key, learner_id)'],
      ['course_pins', '(course_key, learner_id)'],
      ['course_events', '(course_key, created_at desc)'],
    ]) {
      const re = new RegExp(`create index if not exists [a-z_]+ on command\\.${table} ${cols.replace(/[()]/g, '\\$&')}`);
      assert.match(code, re, `${table} ${cols}`);
    }
  });

  test('replaces the status check by looking it up in pg_constraint', () => {
    assert.match(code, /from pg_constraint where conrelid = 'command\.course_progress'::regclass and contype = 'c' and pg_get_constraintdef\(oid\) ilike '%status%'/);
    assert.match(code, /drop constraint %i/);
    assert.match(code, /add constraint course_progress_status_check check \(status in \(/);
  });

  test('its status list equals core.STATUSES and the fake backend check', () => {
    const m = /course_progress_status_check check \(status in \(([^)]*)\)\)/.exec(code);
    const list = m[1].split(',').map((s) => s.trim().replace(/'/g, ''));
    assert.deepEqual(list, core.STATUSES);
    assert.deepEqual(list, STATUS_CHECK);
  });

  test('caps checkpoint at 16 KB', () => {
    assert.match(code, /drop constraint if exists course_progress_checkpoint_size/);
    assert.match(code, /check \(checkpoint is null or octet_length\(checkpoint::text\) <= 16384\)/);
    assert.ok(core.CHECKPOINT_MAX_BYTES <= 16384, 'the API cap fits under the table cap');
  });

  test('backfills one claude-code-101 enrollment per learner, without duplicates', () => {
    assert.match(code, /insert into command\.course_enrollments \(learner_id, course_key, started_at, graduated_at\) select id, 'claude-code-101', created_at, graduated_at from command\.course_learners on conflict \(learner_id, course_key\) do nothing/);
    assert.equal(reg.defaultCourse, 'claude-code-101', 'the backfilled key is the course live today');
  });

  test('RLS on, anon and authenticated revoked, service role granted', () => {
    assert.match(code, /alter table command\.course_enrollments enable row level security/);
    assert.match(code, /revoke all on command\.course_enrollments from anon, authenticated/);
    assert.match(code, /grant [a-z, ]+ on command\.course_enrollments to service_role/);
    assert.doesNotMatch(code, /create policy/);
  });

  test('the four 042 tables get the explicit revoke too', () => {
    for (const t of ['course_learners', 'course_progress', 'course_pins', 'course_events']) {
      assert.match(code, new RegExp(`revoke all on command\\.${t} from anon, authenticated`), t);
    }
  });

  test('adds the per-learner session version, defaulting to 0 for every learner and old token', () => {
    assert.match(code, /alter table command\.course_learners add column if not exists session_version integer not null default 0/);
  });

  test('marks the legacy learner columns', () => {
    assert.match(code, /comment on column command\.course_learners\.course_key is '[^']*legacy/);
    assert.match(code, /comment on column command\.course_learners\.graduated_at is '[^']*legacy/);
  });

  test('adds the public learn-media bucket', () => {
    assert.match(code, /insert into storage\.buckets \(id, name, public\) values \('learn-media', 'learn-media', true\) on conflict \(id\) do nothing/);
  });

  test('every statement is safe to run twice', () => {
    for (const s of statements) {
      if (s.startsWith('create table')) assert.match(s, /^create table if not exists /, s);
      else if (s.startsWith('create index')) assert.match(s, /^create index if not exists /, s);
      else if (s.startsWith('insert into')) assert.match(s, / on conflict /, s);
      else if (/^alter table [a-z_.]+ add constraint/.test(s)) {
        const name = /add constraint ([a-z_]+)/.exec(s)[1];
        const dropped = statements.slice(0, statements.indexOf(s)).some((p) =>
          p.includes(`drop constraint if exists ${name}`) || (name === 'course_progress_status_check' && p.includes('pg_constraint')));
        assert.ok(dropped, `${name} is dropped before it is added`);
      } else {
        assert.match(s, /^(do \$\$|alter table [a-z_.]+ (enable row level security|drop constraint if exists|add column if not exists )|revoke |grant |comment on )/, s);
      }
    }
    assert.doesNotMatch(code, /\bdrop table\b|\bdrop column\b|\btruncate\b|\bdelete from\b/);
  });
});
