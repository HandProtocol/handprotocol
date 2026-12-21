-- Learn with HAND: sign in from a learner's own AI app (OAuth 2.1 for learn-mcp).
--
-- Additive: two new tables and new columns on course_agent_tokens, nothing
-- renamed or dropped. Needs 066 (course_agent_tokens).
--
-- THIS MIGRATION IS THE SWITCH. The code that uses it is already deployed and
-- says "not open yet" until these tables exist; within a minute of applying
-- it, sign-in from a learner's own app is open. Apply it in one transaction
-- (psql -1, or the SQL editor), so the door never sees half of it.
--
--   course_agent_tokens   (066) one row per connection. A pasted code is kind
--                         'code' (as before); an app that signed in is kind
--                         'oauth', with its access token's hash in token_hash
--                         and its refresh token's hash in refresh_hash. Both
--                         kinds share the five-live cap (066's trigger), the
--                         90-day idle end, the course home's list and the
--                         "sign out everywhere" that revokes every row.
--   course_oauth_clients  apps that registered (RFC 7591) or whose client
--                         document was read (CIMD, kept for its cache time)
--   course_oauth_codes    authorization codes: 60 seconds, used once, only
--                         their SHA-256 hex stored
--
-- Written only by the learn-oauth and learn-mcp Netlify functions with the
-- service role. RLS on with no policies, so anon/authenticated cannot touch
-- these rows. Idempotent: every statement can run twice.

alter table command.course_agent_tokens
  add column if not exists kind text not null default 'code',
  add column if not exists client_id text,
  add column if not exists resource text,
  add column if not exists access_expires_at timestamptz,
  add column if not exists refresh_hash text,
  add column if not exists prev_refresh_hash text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'course_agent_tokens_kind_check') then
    alter table command.course_agent_tokens
      add constraint course_agent_tokens_kind_check check (kind in ('code', 'oauth'));
  end if;
  -- An app that signed in always has its client, its resource, its access
  -- token's end and a refresh token; a pasted code has none of them.
  if not exists (select 1 from pg_constraint where conname = 'course_agent_tokens_oauth_shape') then
    alter table command.course_agent_tokens
      add constraint course_agent_tokens_oauth_shape check (
        (kind = 'code' and client_id is null and refresh_hash is null and access_expires_at is null)
        or (kind = 'oauth' and client_id is not null and resource is not null
            and access_expires_at is not null and refresh_hash is not null)
      );
  end if;
end
$$;

create unique index if not exists course_agent_tokens_refresh_idx
  on command.course_agent_tokens (refresh_hash) where refresh_hash is not null;
create index if not exists course_agent_tokens_prev_refresh_idx
  on command.course_agent_tokens (prev_refresh_hash) where prev_refresh_hash is not null;

create table if not exists command.course_oauth_clients (
  client_id text primary key check (char_length(client_id) <= 512),
  kind text not null check (kind in ('dcr', 'cimd')),
  name text not null default '' check (char_length(name) <= 60),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
  -- a client document is read again after this; null for a registered app
  cached_until timestamptz,
  -- sha256 of the network that registered it (never the address itself)
  ip_hash text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists course_oauth_clients_created_idx
  on command.course_oauth_clients (created_at);

create table if not exists command.course_oauth_codes (
  -- sha256 hex of the code; the code itself goes only to the app's redirect
  code_hash text primary key,
  client_id text not null,
  learner_id uuid not null references command.course_learners(id) on delete cascade,
  redirect_uri text not null check (char_length(redirect_uri) <= 512),
  code_challenge text not null check (char_length(code_challenge) = 43),
  resource text not null,
  label text check (label is null or char_length(label) <= 60),
  expires_at timestamptz not null,
  used_at timestamptz,
  -- the connection the code's one exchange made; a second use ends it
  grant_id uuid references command.course_agent_tokens(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists course_oauth_codes_expires_idx
  on command.course_oauth_codes (expires_at);

alter table command.course_oauth_clients enable row level security;
alter table command.course_oauth_codes enable row level security;

revoke all on command.course_oauth_clients from anon, authenticated;
revoke all on command.course_oauth_codes from anon, authenticated;
grant select, insert, update, delete on command.course_oauth_clients to service_role;
grant select, insert, update, delete on command.course_oauth_codes to service_role;
