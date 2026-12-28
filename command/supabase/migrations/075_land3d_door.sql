-- The door of the private 3D page (/3dland/): sign-in codes for its hosts, one invite with a share code, and the
-- list of guests. Used only by the site's function (mystichearts/netlify/functions/land3d.mjs, lib/land3d-door.mjs).
-- Every table is closed to everyone, the service role too: it may only call the functions below.
--
-- What is kept: a host's code only as a salted scrypt hash. The share code is not kept at all; the function works it
-- out from the invite's id and a server secret. A guest's email is what they typed. NOBODY HAS CHECKED IT, and
-- nothing may ever be decided from it.
--
-- To take it all away: drop the nine functions named land3d_door*, then the five tables named land3d_door_*.

create table if not exists command.land3d_door_codes (
  email    text primary key check (char_length(email) between 3 and 254),   -- a host on the site's own list
  hash     text not null check (char_length(hash) between 20 and 200),
  ver      uuid not null default gen_random_uuid(),                          -- a new code is a new version: sign-ins of the old one end
  made_at  timestamptz not null default now()
);
create table if not exists command.land3d_door_invites (
  id        uuid primary key default gen_random_uuid(),
  made_at   timestamptz not null default now(),
  made_by   text not null check (char_length(made_by) <= 254),
  until_at  timestamptz not null default now() + interval '30 days',         -- it ends by itself, so a code passed around does not work for ever
  ended_at  timestamptz
);
create unique index if not exists land3d_door_one_invite on command.land3d_door_invites ((true)) where ended_at is null;
create table if not exists command.land3d_door_guests (
  id         uuid primary key default gen_random_uuid(),
  n          integer generated always as identity,                           -- "Guest 3": the only name a guest has on the page
  email      text not null unique check (char_length(email) between 3 and 254),
  added_by   text check (char_length(added_by) <= 254),                      -- the host who put it on the list; null: typed at the door
  made_at    timestamptz not null default now(),
  invite     uuid references command.land3d_door_invites (id),               -- the invite last used
  joined_at  timestamptz,
  name       text check (char_length(name) between 1 and 40),                -- given at the vault door: from then on this row is an account
  last_at    timestamptz,                                                    -- the last time they came in by the vault door
  visits     integer not null default 0
);
-- Who came in by the vault door, and when: the owners too. A log and nothing else.
create table if not exists command.land3d_door_visits (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  email  text not null check (char_length(email) between 3 and 254),
  name   text not null default '' check (char_length(name) <= 40),
  role   text not null check (role in ('owner', 'guest'))
);
create table if not exists command.land3d_door_tries (
  id    bigint generated always as identity primary key,
  at    timestamptz not null default now(),
  door  text not null check (char_length(door) <= 60),
  who   text not null check (char_length(who) <= 60)                         -- a keyed hash of the address it came from
);
create index if not exists land3d_door_tries_at on command.land3d_door_tries (at);

alter table command.land3d_door_codes   enable row level security;
alter table command.land3d_door_invites enable row level security;
alter table command.land3d_door_guests  enable row level security;
alter table command.land3d_door_tries   enable row level security;
alter table command.land3d_door_visits  enable row level security;
revoke all on command.land3d_door_codes, command.land3d_door_invites, command.land3d_door_guests, command.land3d_door_tries, command.land3d_door_visits
  from public, anon, authenticated, service_role;

-- Everything the function needs to judge a sign-in, in one read.
create or replace function command.land3d_door() returns jsonb
language sql stable security definer set search_path = command, pg_temp as $$
  select jsonb_build_object(
    'codes',  coalesce((select jsonb_agg(jsonb_build_object('email', email, 'hash', hash, 'ver', ver, 'at', made_at)) from land3d_door_codes), '[]'::jsonb),
    'invite', (select jsonb_build_object('id', id, 'at', made_at, 'by', made_by, 'until', until_at) from land3d_door_invites where ended_at is null and until_at > now()),
    'guests', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'n', n, 'email', email, 'by', added_by, 'at', made_at, 'invite', invite, 'joined', joined_at, 'name', name, 'last', last_at, 'visits', visits) order by n) from land3d_door_guests), '[]'::jsonb));
$$;

-- Ask to try a code. Counted BEFORE the code is looked at, under a lock, so many tries sent at once cannot slip past.
-- Counted apart for hosts and for each invite, so guests who mistype on the house wifi do not shut a host out.
-- Returns the try's number, or null for "too many". A right code takes its own try away again (land3d_door_right).
create or replace function command.land3d_door_try(p_door text, p_who text, p_who_max integer, p_door_max integer) returns bigint
language plpgsql security definer set search_path = command, pg_temp as $$
declare r bigint;
begin
  perform pg_advisory_xact_lock(hashtext('land3d-door-try'));
  delete from land3d_door_tries where at < now() - interval '1 day';
  if (select count(*) from land3d_door_tries where who = p_who and door = p_door and at > now() - interval '15 minutes') >= p_who_max then return null; end if;
  if p_door_max is not null and (select count(*) from land3d_door_tries where door = p_door and at > now() - interval '1 hour') >= p_door_max then return null; end if;
  insert into land3d_door_tries (door, who) values (p_door, p_who) returning id into r;
  return r;
end $$;
create or replace function command.land3d_door_right(p_id bigint) returns void
language sql security definer set search_path = command, pg_temp as $$ delete from land3d_door_tries where id = p_id; $$;

create or replace function command.land3d_door_code(p_email text, p_hash text) returns uuid
language sql security definer set search_path = command, pg_temp as $$
  insert into land3d_door_codes (email, hash) values (lower(p_email), p_hash)
  on conflict (email) do update set hash = excluded.hash, ver = gen_random_uuid(), made_at = now() returning ver;
$$;

-- A new invite ends the one before it. `p_old` is the invite the host was looking at (null: there was none): when the
-- other host has just replaced it, theirs stands and is returned, so two taps never end each other's new invite.
create or replace function command.land3d_door_invite(p_by text, p_old uuid) returns uuid
language plpgsql security definer set search_path = command, pg_temp as $$
declare r uuid;
begin
  perform pg_advisory_xact_lock(hashtext('land3d-door-invite'));
  select id into r from land3d_door_invites where ended_at is null and until_at > now();
  if r is distinct from p_old then
    if r is not null then return r; end if;
  end if;
  update land3d_door_invites set ended_at = now() where ended_at is null;
  insert into land3d_door_invites (made_by) values (p_by) returning id into r;
  return r;
end $$;

-- A guest comes in: { id }, or { no } = 'ended' (the invite, meanwhile), 'full' (2000 on the list), or 'many' (one address
-- has put 40 new emails on the list in a day: a person with a share code must not be able to fill it).
create or replace function command.land3d_door_join(p_invite uuid, p_email text, p_who text) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare r uuid;
begin
  perform pg_advisory_xact_lock(hashtext('land3d-door-invite'));
  if not exists (select from land3d_door_invites where id = p_invite and ended_at is null and until_at > now()) then return '{"no":"ended"}'; end if;
  update land3d_door_guests set invite = p_invite, joined_at = now() where email = lower(p_email) returning id into r;
  if r is not null then return jsonb_build_object('id', r); end if;
  if (select count(*) from land3d_door_guests) >= 2000 then return '{"no":"full"}'; end if;
  if (select count(*) from land3d_door_tries where door = 'join' and who = p_who and at > now() - interval '1 day') >= 40 then return '{"no":"many"}'; end if;
  insert into land3d_door_tries (door, who) values ('join', p_who);
  insert into land3d_door_guests (email, invite, joined_at) values (lower(p_email), p_invite, now()) returning id into r;
  return jsonb_build_object('id', r);
end $$;

-- In by the vault door, the number being right (the site's function has looked). An owner is only written down. Anybody else:
-- { id, name }, their account, made now when the email is new; or { no } = 'name' (a new email: ask what to call them), 'full', 'many'.
-- The email is what they typed. NOBODY HAS CHECKED IT: whoever has the number and types the same email is in the same account.
create or replace function command.land3d_door_visit(p_email text, p_name text, p_role text, p_who text) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare g land3d_door_guests%rowtype;
begin
  if p_role = 'owner' then insert into land3d_door_visits (email, name, role) values (lower(p_email), coalesce(p_name, ''), 'owner'); return '{}'; end if;
  perform pg_advisory_xact_lock(hashtext('land3d-door-invite'));
  select * into g from land3d_door_guests where email = lower(p_email);
  if g.name is null and p_name is null then return '{"no":"name"}'; end if;
  if g.id is null then
    if (select count(*) from land3d_door_guests) >= 2000 then return '{"no":"full"}'; end if;
    if (select count(*) from land3d_door_tries where door = 'join' and who = p_who and at > now() - interval '1 day') >= 40 then return '{"no":"many"}'; end if;
    insert into land3d_door_tries (door, who) values ('join', p_who);
    insert into land3d_door_guests (email) values (lower(p_email)) returning * into g;
  end if;
  update land3d_door_guests set name = coalesce(name, p_name), last_at = now(), visits = visits + 1 where id = g.id returning * into g;
  insert into land3d_door_visits (email, name, role) values (g.email, g.name, 'guest');
  return jsonb_build_object('id', g.id, 'name', g.name);
end $$;

create or replace function command.land3d_door_add(p_email text, p_by text) returns boolean
language plpgsql security definer set search_path = command, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtext('land3d-door-invite'));
  if exists (select from land3d_door_guests where email = lower(p_email)) then return true; end if;
  if (select count(*) from land3d_door_guests) >= 2000 then return false; end if;
  insert into land3d_door_guests (email, added_by) values (lower(p_email), p_by); return true;
end $$;
create or replace function command.land3d_door_forget(p_id uuid) returns void
language sql security definer set search_path = command, pg_temp as $$ delete from land3d_door_guests where id = p_id; $$;

do $$ declare f text; begin
  foreach f in array array['land3d_door()', 'land3d_door_try(text, text, integer, integer)', 'land3d_door_right(bigint)', 'land3d_door_code(text, text)',
    'land3d_door_invite(text, uuid)', 'land3d_door_join(uuid, text, text)', 'land3d_door_add(text, text)', 'land3d_door_forget(uuid)', 'land3d_door_visit(text, text, text, text)'] loop
    execute format('revoke all on function command.%s from public, anon, authenticated', f);
    execute format('grant execute on function command.%s to service_role', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
