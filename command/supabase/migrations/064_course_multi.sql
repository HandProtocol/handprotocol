-- HAND Learn: more than one course (Phase 2 of the learn engine).
--
-- Additive and safe to apply days before the code that uses it: nothing here
-- renames or drops a column, and today's learn-api keeps working against it.
-- Apply BEFORE deploying the learn-api that reads course_enrollments (that
-- code fails loudly, with a log line naming this file, when the table is
-- missing).
--
--   course_enrollments   one row per learner per course: which door they took,
--                        their start-of-course baseline, start and graduation
--   course_progress      status may also be 'skipped'; checkpoint capped at 16 KB
--   per-course indexes   progress, pins and events looked up by course_key
--   backfill             every existing learner is enrolled in claude-code-101
--   learn-media          public storage bucket for course video and images
--
-- Written exclusively through the public site's learn-api Netlify function
-- using the service role. RLS is enabled with no policies so anon/authenticated
-- roles cannot touch these rows; the service role bypasses RLS.
-- Idempotent: every statement can run twice.

create table if not exists command.course_enrollments (
  learner_id uuid not null references command.course_learners(id) on delete cascade,
  course_key text not null check (course_key ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  -- the way into the course a learner picked (a key from learn/courses.json), or null
  door text check (door is null or door ~ '^[a-z][a-z0-9-]{0,30}$'),
  -- start-of-course answers: { answers, known, start }
  baseline jsonb check (baseline is null or octet_length(baseline::text) <= 8192),
  baseline_at timestamptz,
  started_at timestamptz not null default now(),
  graduated_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (learner_id, course_key)
);

create index if not exists course_enrollments_course_idx
  on command.course_enrollments (course_key, started_at desc);

-- Status: 'skipped' joins in_progress, complete and stuck. The old check was
-- created inline by 042, so its name is looked up rather than assumed. When
-- course_progress_status_check already allows 'skipped' (this ran before, or
-- a later migration widened it to more statuses) it is left exactly as it
-- is, so a re-run never narrows a newer check. Otherwise every check on
-- course_progress that mentions status is dropped and the named one added.
do $$
declare
  c record;
  current_def text;
begin
  select pg_get_constraintdef(oid) into current_def
  from pg_constraint
  where conrelid = 'command.course_progress'::regclass
    and conname = 'course_progress_status_check';
  if current_def is not null and current_def like '%''skipped''%' then
    return;
  end if;
  for c in
    select conname from pg_constraint
    where conrelid = 'command.course_progress'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table command.course_progress drop constraint %I', c.conname);
  end loop;
  alter table command.course_progress
    add constraint course_progress_status_check
    check (status in ('in_progress', 'complete', 'stuck', 'skipped'));
end $$;

-- The API caps a checkpoint at 8 KB; the table holds twice that so a cap
-- change in code never meets a hard wall first.
alter table command.course_progress drop constraint if exists course_progress_checkpoint_size;
alter table command.course_progress
  add constraint course_progress_checkpoint_size
  check (checkpoint is null or octet_length(checkpoint::text) <= 16384);

-- Per-course lookups (coach view per course, a learner's rows in one course).
create index if not exists course_progress_course_idx
  on command.course_progress (course_key, learner_id);
create index if not exists course_pins_course_idx
  on command.course_pins (course_key, learner_id);
create index if not exists course_events_course_idx
  on command.course_events (course_key, created_at desc);

-- Backfill: everyone who signed up so far took the first course.
insert into command.course_enrollments (learner_id, course_key, started_at, graduated_at)
select id, 'claude-code-101', created_at, graduated_at
from command.course_learners
on conflict (learner_id, course_key) do nothing;

alter table command.course_enrollments enable row level security;

-- Belt and braces: even if a client-side key reaches the API, anon and
-- authenticated get nothing. The service role bypasses RLS.
revoke all on command.course_enrollments from anon, authenticated;
grant select, insert, update, delete on command.course_enrollments to service_role;

-- The four tables from migration 042 get the same explicit revoke (they
-- relied on RLS with no policies alone, which is safe; this is parity).
revoke all on command.course_learners from anon, authenticated;
revoke all on command.course_progress from anon, authenticated;
revoke all on command.course_pins from anon, authenticated;
revoke all on command.course_events from anon, authenticated;

-- A learner's session version, baked into every session token. Signing out
-- everywhere adds one, so every token made before stops working. Tokens
-- from before this column count as version 0.
alter table command.course_learners
  add column if not exists session_version integer not null default 0;

comment on column command.course_learners.course_key is
  'Legacy (before 064): the first course only. Per-course state lives in course_enrollments.';
comment on column command.course_learners.graduated_at is
  'Legacy (before 064): graduation from claude-code-101, still written for that course. Per-course graduation lives in course_enrollments.graduated_at.';

-- Public bucket for course media. Objects are read at
-- /storage/v1/object/public/learn-media/<path>; uploads are done by an
-- operator with the service role, so no storage policies are needed.
insert into storage.buckets (id, name, public)
values ('learn-media', 'learn-media', true)
on conflict (id) do nothing;
