-- The shared side of the private 3D page (mysticheartshealing.com/3dland/), on the HAND project like the team
-- to-do list (063). Who may read or write is decided by the site's own sign-in (the allow-list in env
-- MH_TODO_PEOPLE, and LAND3D_OWNERS for the book), not by a table: only the service role touches these, from the
-- site's Netlify function (mystichearts/netlify/functions/land3d.mjs). RLS is on with no policies, so the anon
-- key and any signed-in Supabase user see nothing.
--
-- NOT APPLIED when this file was written (2026-12-22). Before it touches the real project, run it on a scratch
-- database: LAND3D_TEST_PG=<an empty Postgres> node --test mystichearts/netlify/tests/land3d-sql.test.mjs
-- After applying it: LAND3D_NOTES=1 turns shared notes on, LAND3D_BOOK=1 (with its other settings, see the
-- function's header) turns the book on. Until then each browser keeps its own.

-- 1. The book. Lines are added and never changed. The service role may read it and may call the two
--    functions below; it may not insert, update, delete or truncate by itself.
create table if not exists command.land3d_book (
  seq       bigint generated always as identity primary key,   -- the one order everybody agrees on
  house     text not null check (char_length(house) between 1 and 24),
  id        uuid not null,                                      -- made on the phone: the same line sent twice is kept once
  said_at   timestamptz not null default now(),                 -- the database's clock
  pk        text not null check (char_length(pk) between 6 and 24),   -- an opaque key for the person, never an email
  who       text not null check (char_length(who) between 1 and 40),  -- the first name that day
  role      text not null check (role in ('owner', 'member', 'guest')),   -- 'member' is for a team member's note once notes are lines (second wave)
  kind      text not null check (kind ~ '^[a-z]{2,16}$'),       -- the gate's rules file says which kinds exist
  item      text not null default '' check (char_length(item) <= 120),
  idea      text not null default '' check (idea in ('', 'A', 'B')),
  body      jsonb not null default '{}'::jsonb check (pg_column_size(body) <= 16000),
  walk      text not null default '' check (char_length(walk) <= 16),
  phone_at  bigint,
  pv        integer not null default 0,
  build     text not null default '' check (char_length(build) <= 16),
  unique (house, id)
);
create index if not exists land3d_book_item_idx on command.land3d_book (house, item, seq);
create index if not exists land3d_book_who_idx  on command.land3d_book (house, pk, said_at);
alter table command.land3d_book enable row level security;
revoke all on command.land3d_book from public, anon, authenticated, service_role;
grant select on command.land3d_book to service_role;

-- Add one line. One lock per house, so lines commit in seq order and a reader asking "everything after N"
-- can never miss one. The same id again returns the line already kept. With `expect`, refuses when the
-- item's newest line is no longer that one. Refuses a person who writes more than 240 lines a minute or 3000 a day.
create or replace function command.land3d_append(e jsonb, expect bigint default null)
returns jsonb language plpgsql security definer set search_path = command, pg_temp as $$
declare
  h text := e->>'house';
  r command.land3d_book%rowtype;
  newest bigint;
  n integer;
begin
  perform pg_advisory_xact_lock(hashtext('land3d-book:' || h));
  select * into r from command.land3d_book where house = h and id = (e->>'id')::uuid;
  if found then return jsonb_build_object('seq', r.seq, 'at', r.said_at, 'dup', true); end if;
  select count(*) into n from command.land3d_book where house = h and pk = e->>'pk' and said_at > now() - interval '1 minute';
  if n >= 240 then return jsonb_build_object('refused', 'rate'); end if;
  select count(*) into n from command.land3d_book where house = h and pk = e->>'pk' and said_at > now() - interval '1 day';
  if n >= 3000 then return jsonb_build_object('refused', 'rate'); end if;
  if expect is not null then
    select coalesce(max(seq), 0) into newest from command.land3d_book where house = h and item = coalesce(e->>'item', '');
    if newest <> expect then return jsonb_build_object('refused', 'moved', 'newest', newest); end if;
  end if;
  -- The time is taken here, inside the lock, not at the start of the transaction (which is what now() means):
  -- otherwise a line that waited for the lock would carry an earlier time than the line before it.
  insert into command.land3d_book (said_at, house, id, pk, who, role, kind, item, idea, body, walk, phone_at, pv, build)
  values (clock_timestamp(), h, (e->>'id')::uuid, e->>'pk', e->>'who', e->>'role', e->>'kind', coalesce(e->>'item', ''), coalesce(e->>'idea', ''),
          coalesce(e->'body', '{}'::jsonb), coalesce(e->>'walk', ''), (e->>'phone_at')::bigint,
          coalesce((e->>'pv')::integer, 0), coalesce(e->>'build', ''))
  returning * into r;
  return jsonb_build_object('seq', r.seq, 'at', r.said_at);
end $$;

-- Take the typed words out of one line (body.text and body.typed), and add the line that says who did.
-- This is the only way anything in the book changes. Asked again with the same id, it answers as it did the first time.
create or replace function command.land3d_blank(p_house text, p_seq bigint, e jsonb)
returns jsonb language plpgsql security definer set search_path = command, pg_temp as $$
declare
  r command.land3d_book%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext('land3d-book:' || p_house));
  select * into r from command.land3d_book where house = p_house and id = (e->>'id')::uuid;
  if found then return jsonb_build_object('seq', r.seq, 'at', r.said_at, 'dup', true); end if;   -- asked twice: the same answer
  update command.land3d_book set body = (body - 'text' - 'typed') || jsonb_build_object('blanked', true)
   where house = p_house and seq = p_seq and (body ? 'text' or body ? 'typed');
  if not found then return jsonb_build_object('refused', 'nothing'); end if;
  return command.land3d_append(e, null);
end $$;

revoke all on function command.land3d_append(jsonb, bigint) from public, anon, authenticated;
revoke all on function command.land3d_blank(text, bigint, jsonb) from public, anon, authenticated;
grant execute on function command.land3d_append(jsonb, bigint) to service_role;
grant execute on function command.land3d_blank(text, bigint, jsonb) to service_role;

-- 2. Notes on places: as first written for 071, plus the house, and a place for fields the gate does not know.
create table if not exists command.land3d_notes (
  id          uuid primary key,
  house       text not null default 'home' check (char_length(house) between 1 and 24),
  created_at  timestamptz not null default now(),
  edited_at   timestamptz not null default now(),
  body        text not null check (char_length(body) <= 2000),
  kind        text not null default 'Question'
              check (kind in ('Plumbing', 'Electrical', 'Cabinets', 'Appliances', 'Finish', 'Question', 'Idea', 'Fix on site')),
  status      text not null default 'open' check (status in ('open', 'decided', 'done')),
  room_id     text not null default '' check (char_length(room_id) <= 60),
  room_name   text not null default '' check (char_length(room_name) <= 80),
  point       jsonb,
  surface     text not null default '' check (char_length(surface) <= 40),
  view        jsonb,
  created_by  text not null check (char_length(created_by) <= 60),
  edited_by   text not null check (char_length(edited_by) <= 60),
  has_photo   boolean not null default false,
  deleted     boolean not null default false,
  extra       jsonb not null default '{}'::jsonb check (pg_column_size(extra) <= 4000)   -- thing, decided, and fields of later pages
);
create index if not exists land3d_notes_room_idx on command.land3d_notes (house, room_id, created_at);
alter table command.land3d_notes enable row level security;
revoke all on command.land3d_notes from public, anon, authenticated;
grant select, insert, update, delete on command.land3d_notes to service_role;

-- 3. Guest passes (second wave; made now so that wave needs no migration). The truth of "made" and "ended"
--    is also a line in the book; this table is what the gate checks on every guest request.
create table if not exists command.land3d_passes (
  id           uuid primary key,
  house        text not null check (char_length(house) between 1 and 24),
  secret_hash  text not null,                       -- sha-256 of the link's secret; the secret is never stored
  name         text not null check (char_length(name) between 1 and 40),   -- a first name
  trade        text not null check (trade in ('plumber', 'cabinet maker', 'electrician', 'tile setter', 'painter', 'other')),
  sheet        uuid,                                -- the book line id of the trade sheet this pass shows
  made_at      timestamptz not null default now(),
  made_pk      text not null,
  ends_at      timestamptz not null,
  ended_at     timestamptz,
  claims       integer not null default 0,
  first_claim  timestamptz
);
alter table command.land3d_passes enable row level security;
revoke all on command.land3d_passes from public, anon, authenticated;
grant select, insert, update on command.land3d_passes to service_role;

-- ---------------------------------------------------------------------------------------------
-- OPTIONAL, each part on its own. Leave commented unless the matching env is being set.
--
-- 1. Note photos (env LAND3D_NOTE_PHOTOS=1): a PRIVATE bucket. No storage policy is added, so only
--    the service role (the site's function) can read or write it; there is never a public link.
--
-- insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
-- values ('land3d-notes', 'land3d-notes', false, 1500000, array['image/jpeg'])
-- on conflict (id) do nothing;
--
-- 2. A private realtime channel for walking together (env LAND3D_REALTIME_JWT_SECRET). Without
--    this the walk uses a channel whose name changes daily and is only handed to signed-in people.
--    With it, the realtime server also refuses anyone without a 10-minute token signed by the
--    site's function for that day's room. Weigh it first: such a token carries the `authenticated`
--    role on the whole shared project for those ten minutes. Not yet tried against the live service.
--
-- drop policy if exists land3d_walk_read on realtime.messages;
-- create policy land3d_walk_read on realtime.messages for select to authenticated
--   using (realtime.topic() = (auth.jwt() ->> 'land3d_room'));
-- drop policy if exists land3d_walk_write on realtime.messages;
-- create policy land3d_walk_write on realtime.messages for insert to authenticated
--   with check (realtime.topic() = (auth.jwt() ->> 'land3d_room'));
