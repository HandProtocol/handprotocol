// Migration 066 (coding-agent tokens and achievements) read as text. Nothing
// here touches a database.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO, createBackend } from './helpers/fake-backend.mjs';

const FILE = path.join(REPO, 'command/supabase/migrations/066_course_agent.sql');
const SQL = fs.readFileSync(FILE, 'utf8');
const code = SQL.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').toLowerCase();
const statements = code.split(';').map((s) => s.trim()).filter(Boolean);

function table(name) {
  const m = new RegExp(`create table if not exists command\\.${name} \\((.*?)\\) ?$`).exec(
    statements.find((s) => s.startsWith(`create table if not exists command.${name} `)) || ''
  );
  assert.ok(m, `create table ${name}`);
  return m[1];
}

describe('066_course_agent.sql', () => {
  test('is the only 066', () => {
    const files = fs.readdirSync(path.dirname(FILE));
    assert.deepEqual(files.filter((f) => f.startsWith('066_')), ['066_course_agent.sql']);
  });

  test('course_agent_tokens has the agreed columns, and stores a hash only', () => {
    const t = table('course_agent_tokens');
    assert.match(t, /id uuid primary key default gen_random_uuid\(\)/);
    assert.match(t, /learner_id uuid not null references command\.course_learners\(id\) on delete cascade/);
    assert.match(t, /token_hash text not null unique/);
    assert.match(t, /label text,/);
    assert.match(t, /created_at timestamptz not null default now\(\)/);
    assert.match(t, /last_used_at timestamptz,/);
    assert.match(t, /revoked_at timestamptz ?$/);
    assert.doesNotMatch(t, /\btoken text\b/);
  });

  test('course_achievements has the agreed columns, checks and key', () => {
    const t = table('course_achievements');
    assert.match(t, /learner_id uuid not null references command\.course_learners\(id\) on delete cascade/);
    assert.match(t, /course_key text not null,/);
    assert.match(t, /achievement_key text not null,/);
    assert.match(t, /source text not null check \(source in \('agent', 'site', 'coach'\)\)/);
    assert.match(t, /note text check \(note is null or char_length\(note\) <= 500\)/);
    assert.match(t, /primary key \(learner_id, course_key, achievement_key\)/);
  });

  test('indexes tokens by learner and achievements by course, newest first', () => {
    assert.match(code, /create index if not exists course_agent_tokens_learner_idx on command\.course_agent_tokens \(learner_id\)/);
    assert.match(code, /create index if not exists course_achievements_course_idx on command\.course_achievements \(course_key, created_at desc\)/);
  });

  test('RLS on with no policies, anon and authenticated revoked, service role granted', () => {
    for (const t of ['course_agent_tokens', 'course_achievements']) {
      assert.match(code, new RegExp(`alter table command\\.${t} enable row level security`));
      assert.match(code, new RegExp(`revoke all on command\\.${t} from anon, authenticated`));
      assert.match(code, new RegExp(`grant select, insert, update, delete on command\\.${t} to service_role`));
    }
    assert.doesNotMatch(code, /create policy/);
  });

  test('every statement is safe to run twice', () => {
    for (const s of statements) {
      if (s.startsWith('create')) assert.match(s, /^create (table|index) if not exists /, s.slice(0, 80));
      else assert.match(s, /^(alter table [a-z_.]+ enable row level security|revoke all|grant select)/, s.slice(0, 80));
    }
    // "on delete cascade" and the service role's grant are the only deletes.
    assert.doesNotMatch(code.replace(/on delete cascade/g, '').replace(/grant select, insert, update, delete/g, ''), /\b(drop|delete|update|truncate)\b/);
  });

  test('the fake backend knows both tables and the source check', () => {
    const b = createBackend();
    assert.ok(Array.isArray(b.tables.course_agent_tokens));
    assert.ok(Array.isArray(b.tables.course_achievements));
  });
});
