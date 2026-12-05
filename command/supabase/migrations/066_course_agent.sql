-- HAND Learn: the coding-agent companion (Phase 6a of the learn engine).
--
-- Additive and safe to apply days before the code that uses it: two new
-- tables, nothing renamed or dropped. Apply BEFORE deploying the learn-api and
-- learn-mcp functions that read them.
--
--   course_agent_tokens   one row per token a learner made for a coding agent;
--                         only the SHA-256 hex of the token is stored, never the
--                         token itself
--   course_achievements   things a learner did for real (reported by their
--                         coding agent, the site or a coach), one row per
--                         learner, course and achievement
--
-- Written exclusively through the public site's learn-api and learn-mcp Netlify
-- functions using the service role. RLS is enabled with no policies so
-- anon/authenticated roles cannot touch these rows; the service role bypasses RLS.
-- Idempotent: every statement can run twice.

create table if not exists command.course_agent_tokens (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references command.course_learners(id) on delete cascade,
  -- sha256 hex of the token; the token is shown to the learner once and never stored
  token_hash text not null unique,
  label text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists course_agent_tokens_learner_idx
  on command.course_agent_tokens (learner_id);

create table if not exists command.course_achievements (
  learner_id uuid not null references command.course_learners(id) on delete cascade,
  course_key text not null,
  achievement_key text not null,
  source text not null check (source in ('agent', 'site', 'coach')),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  primary key (learner_id, course_key, achievement_key)
);

create index if not exists course_achievements_course_idx
  on command.course_achievements (course_key, created_at desc);

alter table command.course_agent_tokens enable row level security;
alter table command.course_achievements enable row level security;

revoke all on command.course_agent_tokens from anon, authenticated;
revoke all on command.course_achievements from anon, authenticated;
grant select, insert, update, delete on command.course_agent_tokens to service_role;
grant select, insert, update, delete on command.course_achievements to service_role;

-- At most 5 live (not revoked) tokens per learner, held by the database so
-- two requests at once cannot both pass a count made in the app. The lock is
-- per learner and lasts until the inserting transaction ends, so a second
-- insert for the same learner waits, then counts the first one. The app's
-- own check (AGENT_TOKENS_MAX_LIVE in _learn-shared.js, the same 5) answers
-- first; this is the backstop, and its message names it so the app can tell.
create or replace function command.course_agent_tokens_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('course_agent_tokens:' || new.learner_id::text));
  if (select count(*) from command.course_agent_tokens t
      where t.learner_id = new.learner_id and t.revoked_at is null) >= 5 then
    raise exception 'course_agent_tokens_cap: at most 5 live tokens per learner';
  end if;
  return new;
end
$$;

revoke all on function command.course_agent_tokens_cap() from public, anon, authenticated;

create or replace trigger course_agent_tokens_cap
  before insert on command.course_agent_tokens
  for each row execute function command.course_agent_tokens_cap();

-- How many hits (bucket, key) holds in the last p_window_seconds, without
-- recording one (command.rate_take, migration 057, always records). HAND
-- Learn's sign-in counts only WRONG passcodes against an email, so it must
-- look at the count before it knows whether this try is wrong. Read-only;
-- service role only, like rate_take.
create or replace function command.rate_count(
  p_bucket text,
  p_key text,
  p_window_seconds integer
) returns integer
language sql
stable
security definer
set search_path = command, pg_temp
as $$
  select count(*)::integer
  from command.rate_hits
  where bucket = p_bucket
    and key = p_key
    and created_at > now() - make_interval(secs => p_window_seconds);
$$;

revoke all on function command.rate_count(text, text, integer) from public, anon, authenticated;
grant execute on function command.rate_count(text, text, integer) to service_role;
