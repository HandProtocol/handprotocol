-- HAND Learn round 4: review, a better "I'm stuck", follow-up and intent.
--
-- Additive and safe to apply days before the code that uses it: three new
-- columns on course_enrollments and two new tables, nothing renamed or
-- dropped. The learn-api function degrades without it (the new fields are
-- not saved, nothing fails), so the order does not matter, but apply it
-- first to keep every answer.
--
--   course_enrollments.intent   what the learner said at the start: plan to
--                               finish, looking around, or need one part
--   course_enrollments.plan     "When will you do this?" in their words
--   course_enrollments.review   spaced review rounds per module (core.js
--                               normalizeReview shape), at most 8 KB
--   course_stuck                one row per "I'm stuck": reason, what they
--                               tried, where they were, when a coach first
--                               acted and when it was resolved
--   course_followups            "I reached out" notes on the coach view, so
--                               two coaches never both write
--
-- Written exclusively through the public site's learn-api Netlify function
-- using the service role. RLS is enabled with no policies so anon and
-- authenticated roles cannot touch these rows; the service role bypasses RLS.
-- Idempotent: every statement can run twice.

alter table command.course_enrollments add column if not exists intent text;
alter table command.course_enrollments add column if not exists plan text;
alter table command.course_enrollments add column if not exists review jsonb;

alter table command.course_enrollments drop constraint if exists course_enrollments_intent_check;
alter table command.course_enrollments
  add constraint course_enrollments_intent_check
  check (intent is null or intent in ('finish', 'looking', 'one_part'));
alter table command.course_enrollments drop constraint if exists course_enrollments_plan_check;
alter table command.course_enrollments
  add constraint course_enrollments_plan_check
  check (plan is null or char_length(plan) <= 80);
alter table command.course_enrollments drop constraint if exists course_enrollments_review_size;
alter table command.course_enrollments
  add constraint course_enrollments_review_size
  check (review is null or octet_length(review::text) <= 8192);

create table if not exists command.course_stuck (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references command.course_learners(id) on delete cascade,
  course_key text not null,
  lesson_key text not null,
  section text check (section is null or char_length(section) <= 121),
  reason text check (reason is null or reason in ('setup', 'account', 'lesson', 'agent', 'other')),
  doing text check (doing is null or char_length(doing) <= 1000),
  happened text check (happened is null or char_length(happened) <= 2000),
  tried text check (tried is null or char_length(tried) <= 1000),
  last_answer text check (last_answer is null or char_length(last_answer) <= 200),
  created_at timestamptz not null default now(),
  first_response_at timestamptz,
  resolved_at timestamptz,
  resolved_by text check (resolved_by is null or resolved_by in ('learner', 'coach'))
);

create index if not exists course_stuck_learner_idx
  on command.course_stuck (learner_id, created_at desc);
create index if not exists course_stuck_course_idx
  on command.course_stuck (course_key, created_at desc);

create table if not exists command.course_followups (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references command.course_learners(id) on delete cascade,
  course_key text not null,
  kind text not null default 'reached_out' check (kind in ('reached_out')),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);

create index if not exists course_followups_course_idx
  on command.course_followups (course_key, created_at desc);

alter table command.course_stuck enable row level security;
alter table command.course_followups enable row level security;

revoke all on command.course_stuck from anon, authenticated;
revoke all on command.course_followups from anon, authenticated;
grant select, insert, update, delete on command.course_stuck to service_role;
grant select, insert, update, delete on command.course_followups to service_role;
