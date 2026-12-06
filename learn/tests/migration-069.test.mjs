// Migration 069 (clearances and invites) read as text. Nothing here touches
// a database; the local stack applies it.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';

const FILE = path.join(REPO, 'command/supabase/migrations/069_course_access_invites.sql');
const SQL = fs.readFileSync(FILE, 'utf8');
const code = SQL.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').toLowerCase();
const statements = code.split(';').map((s) => s.trim()).filter(Boolean);
const TABLES = ['course_clearances', 'course_invites', 'course_invite_blocks', 'course_help'];

describe('069_course_access_invites.sql', () => {
  test('is the only 069', () => {
    assert.deepEqual(fs.readdirSync(path.dirname(FILE)).filter((f) => f.startsWith('069_')), ['069_course_access_invites.sql']);
  });
  test('additive and re-runnable: no drop of a table or column, every create guarded', () => {
    for (const st of statements) {
      assert.doesNotMatch(st, /drop (table|column)|rename|truncate|delete from/, st);
      if (/^create (unique )?(table|index)/.test(st)) assert.match(st, /if not exists/, st);
      if (/add column/.test(st)) assert.match(st, /add column if not exists/, st);
      if (/add constraint/.test(st)) {
        const name = /add constraint (\w+)/.exec(st)[1];
        assert.ok(statements.some((x) => x.includes(`drop constraint if exists ${name}`)), `${name} is dropped first`);
      }
    }
  });
  test('every new table: RLS on, nothing for anon or authenticated, service role only, no policy', () => {
    for (const t of TABLES) {
      assert.ok(statements.includes(`alter table command.${t} enable row level security`), t);
      assert.ok(statements.includes(`revoke all on command.${t} from anon, authenticated`), t);
      assert.ok(statements.includes(`grant select, insert, update, delete on command.${t} to service_role`), t);
    }
    assert.doesNotMatch(code, /create policy/);
  });
  test('clearances: learner fk cascades, sources admin and invite only, a 300 note, one live per learner and course', () => {
    assert.match(code, /create table if not exists command\.course_clearances \(.*learner_id uuid not null references command\.course_learners\(id\) on delete cascade/);
    assert.match(code, /source text not null check \(source in \('admin', 'invite'\)\)/);
    assert.match(code, /char_length\(note\) <= 300/);
    assert.match(code, /create unique index if not exists course_clearances_live_key on command\.course_clearances \(learner_id, course_key\) where revoked_at is null/);
  });
  test('invites: hash only, lower-case email, admin or Kohsi only, one open per email_norm, no referral columns', () => {
    assert.match(code, /token_hash text not null unique check \(token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    assert.doesNotMatch(code, /\btoken text\b/);
    assert.match(code, /email = lower\(email\)/);
    assert.match(code, /invited_by text not null check \(invited_by in \('admin', 'kohsi'\)\)/);
    assert.match(code, /expires_at timestamptz not null default \(now\(\) \+ interval '14 days'\)/);
    assert.match(code, /char_length\(invitee_name\) <= 60/);
    assert.match(code, /create unique index if not exists course_invites_open_key on command\.course_invites \(email_norm\) where joined_at is null and revoked_at is null/);
    for (const gone of ['inviter_learner_id', 'counted_at', 'held_reason', 'dismissed_at', "'learner'", "'reward'"]) {
      assert.ok(!code.includes(gone), `${gone} is not in 069 (koH, 2026-12-06: no referrals)`);
    }
  });
  test('blocks keep a hash only; the two new columns', () => {
    assert.match(code, /create table if not exists command\.course_invite_blocks \( address_hash text primary key check \(address_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    assert.match(code, /alter table command\.course_learners add column if not exists email_verified_at timestamptz/);
    assert.match(code, /alter table command\.course_enrollments add column if not exists cert_id text/);
    assert.match(code, /create unique index if not exists course_enrollments_cert_id_key on command\.course_enrollments \(cert_id\)/);
  });
  test('help: one row only, open or paused, an optional date, a 200 note, who and when', () => {
    assert.match(code, /create table if not exists command\.course_help \( id boolean primary key default true check \(id\),/);
    assert.match(code, /state text not null check \(state in \('open', 'paused'\)\)/);
    assert.match(code, /back_on date,/);
    assert.match(code, /note text check \(note is null or char_length\(note\) <= 200\)/);
    assert.match(code, /changed_by text check \(changed_by is null or char_length\(changed_by\) <= 80\)/);
    assert.match(code, /changed_at timestamptz not null default now\(\)/);
    // No seeded row: an empty table reads as unknown, and the pages say paused.
    assert.doesNotMatch(code, /insert into command\.course_help/);
  });
  test('the local stack applies it', () => {
    assert.match(fs.readFileSync(path.join(REPO, 'learn/dev/stack.sh'), 'utf8'), /"\$num" != 069/);
  });
});
