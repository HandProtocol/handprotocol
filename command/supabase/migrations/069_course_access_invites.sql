-- HAND Learn: the certification-track gate, clearances and invites
-- (the digital marketing track, phases M1 and M2). Invites come from HAND
-- only (an admin on the coach page, or a HAND team member through Kohsi).
-- There are no learner-to-friend invites and no referrals (koH, 2026-12-06).
--
-- Additive and safe to apply days before the code that uses it: four new
-- tables and two new columns, nothing renamed or dropped. The learn-api
-- function degrades without it: the existing actions work as before (no
-- clearances, no invites, help reads as unknown), and the new actions answer
-- 503 with code needs_069 and a log line naming this file.
--
--   course_clearances          a learner may enter a course's certification
--                              track without finishing the course it
--                              requires: given by a coach or by an invite;
--                              taken back by setting
--                              revoked_at. One live clearance per learner
--                              and course.
--   course_invites             one invite is one email address and one
--                              single-use link. Only the SHA-256 hex of the
--                              link's token is stored, never the token.
--                              email_norm is the address used for matching
--                              (lowercased, +tag removed, Gmail dots
--                              removed); at most one open invite per
--                              email_norm, so inviting again renews it.
--   course_invite_blocks       "do not email me again": the SHA-256 hex of
--                              an email_norm, kept for good.
--   course_learners.email_verified_at   set when the learner joined through
--                              an invite link (the link was only ever mailed
--                              to that address)
--   course_enrollments.cert_id a short public certificate id, set later
--   course_help                the help switch (M2b): one row, open or
--                              paused, with an optional back-on date and
--                              note, who changed it and when. HAND offers
--                              human help only in the windows its funds
--                              allow; the pages say which is true now. No
--                              row (or no table) reads as unknown, and the
--                              pages then show the paused wording.
--
-- Written exclusively through the public site's learn-api Netlify function
-- using the service role. RLS is enabled with no policies so anon and
-- authenticated roles cannot touch these rows; the service role bypasses RLS.
-- Idempotent: every statement can run twice.

alter table command.course_learners add column if not exists email_verified_at timestamptz;
alter table command.course_enrollments add column if not exists cert_id text;
create unique index if not exists course_enrollments_cert_id_key
  on command.course_enrollments (cert_id) where cert_id is not null;

create table if not exists command.course_clearances (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references command.course_learners(id) on delete cascade,
  course_key text not null check (course_key ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  source text not null check (source in ('admin', 'invite')),
  given_by text check (given_by is null or char_length(given_by) <= 80),
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create unique index if not exists course_clearances_live_key
  on command.course_clearances (learner_id, course_key) where revoked_at is null;
create index if not exists course_clearances_course_idx
  on command.course_clearances (course_key, created_at desc);

create table if not exists command.course_invites (
  id uuid primary key default gen_random_uuid(),
  -- sha256 hex of the link's token; the token is mailed once and never stored
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  email text not null check (char_length(email) <= 160 and email = lower(email)),
  email_norm text not null check (char_length(email_norm) <= 160),
  course_key text not null check (course_key ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  clears text[] not null default '{}',
  invited_by text not null check (invited_by in ('admin', 'kohsi')),
  inviter_label text check (inviter_label is null or char_length(inviter_label) <= 80),
  invitee_name text check (invitee_name is null or char_length(invitee_name) <= 60),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  expires_at timestamptz not null default (now() + interval '14 days'),
  joined_at timestamptz,
  joined_learner_id uuid references command.course_learners(id) on delete set null,
  revoked_at timestamptz
);

alter table command.course_invites drop constraint if exists course_invites_clears_check;
alter table command.course_invites
  add constraint course_invites_clears_check
  check (cardinality(clears) <= 10);

create unique index if not exists course_invites_open_key
  on command.course_invites (email_norm) where joined_at is null and revoked_at is null;
create index if not exists course_invites_email_norm_idx
  on command.course_invites (email_norm, sent_at desc);
create index if not exists course_invites_created_idx
  on command.course_invites (created_at desc);

create table if not exists command.course_invite_blocks (
  address_hash text primary key check (address_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

-- One row only: id is always true.
create table if not exists command.course_help (
  id boolean primary key default true check (id),
  state text not null check (state in ('open', 'paused')),
  back_on date,
  note text check (note is null or char_length(note) <= 200),
  changed_by text check (changed_by is null or char_length(changed_by) <= 80),
  changed_at timestamptz not null default now()
);

alter table command.course_clearances enable row level security;
alter table command.course_invites enable row level security;
alter table command.course_invite_blocks enable row level security;
alter table command.course_help enable row level security;

revoke all on command.course_clearances from anon, authenticated;
revoke all on command.course_invites from anon, authenticated;
revoke all on command.course_invite_blocks from anon, authenticated;
revoke all on command.course_help from anon, authenticated;
grant select, insert, update, delete on command.course_clearances to service_role;
grant select, insert, update, delete on command.course_invites to service_role;
grant select, insert, update, delete on command.course_invite_blocks to service_role;
grant select, insert, update, delete on command.course_help to service_role;
