-- Notes pinned to places in the private 3D page (mysticheartshealing.com/3dland/), on the HAND
-- project like the team to-do list (063). Who may read or write is decided by the site's own
-- sign-in (the allow-list in env MH_TODO_PEOPLE), not by a table: only the service role touches
-- this table, from the site's Netlify function (mystichearts/netlify/functions/land3d.mjs).
-- RLS is on with no policies, so the anon key and any signed-in Supabase user see nothing.
--
-- NOT APPLIED when this file was written (2026-12-22). After applying it, set LAND3D_NOTES=1 on
-- the mysticheartshealing Netlify project and republish; until then each browser keeps its own notes.

create table if not exists command.land3d_notes (
  id          uuid primary key,                       -- made in the browser, so a note written offline keeps its id
  created_at  timestamptz not null default now(),
  edited_at   timestamptz not null default now(),     -- the newer edit wins when two people change one note
  body        text not null check (char_length(body) <= 2000),
  kind        text not null default 'Question'
              check (kind in ('Plumbing', 'Electrical', 'Cabinets', 'Appliances', 'Finish', 'Question', 'Idea', 'Fix on site')),
  status      text not null default 'open' check (status in ('open', 'decided', 'done')),
  room_id     text not null default '' check (char_length(room_id) <= 60),
  room_name   text not null default '' check (char_length(room_name) <= 80),
  point       jsonb,                                  -- [x, y, z] in the model's inches, or null for a whole room
  surface     text not null default '' check (char_length(surface) <= 40),   -- what was tapped: wall, floor, window
  view        jsonb,                                  -- { p, q, f }: the camera when the note was written
  created_by  text not null check (char_length(created_by) <= 60),           -- a first name from the allow-list, never an email
  edited_by   text not null check (char_length(edited_by) <= 60),
  has_photo   boolean not null default false,
  deleted     boolean not null default false          -- kept as a marker so a delete reaches every device
);
create index if not exists land3d_notes_room_idx on command.land3d_notes (room_id, created_at);

alter table command.land3d_notes enable row level security;
revoke all on command.land3d_notes from anon, authenticated;
grant select, insert, update, delete on command.land3d_notes to service_role;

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
