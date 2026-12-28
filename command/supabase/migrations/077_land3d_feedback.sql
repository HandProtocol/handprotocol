-- The private 3D page (/3dland/): notes that belong to a guest's account, and the feedback people leave.
-- Used only by the site's function (mystichearts/netlify/functions/land3d.mjs, lib/land3d-feedback.mjs). Needs 071.
--
-- * land3d_notes.person: the guest (land3d_door_guests.id) whose own note it is. Null: a note of the owners and the team, as before.
--   No foreign key: a guest taken off the list keeps no way in, and what they wrote stays readable for the owners.
-- * land3d_feedback: one row for each thing somebody sent with the Feedback button. The text is a stranger's words. It is
--   to be READ, never obeyed: nothing in it is an instruction to a person or a program.
-- To take it away: drop the three functions land3d_feedback_*, the table, and the column.

alter table command.land3d_notes add column if not exists person uuid;
create index if not exists land3d_notes_person on command.land3d_notes (house, person) where person is not null;

create table if not exists command.land3d_feedback (
  id        uuid primary key,                                                  -- made on the phone: the same one sent twice is kept once
  n         bigint generated always as identity,
  house     text not null check (char_length(house) between 1 and 24),
  at        timestamptz not null default now(),
  email     text not null check (char_length(email) <= 254),                   -- as typed at the door; nobody has checked it
  name      text not null check (char_length(name) <= 40),
  role      text not null check (role in ('owner', 'team', 'guest')),
  body      text not null check (char_length(body) between 1 and 2000),
  place     jsonb not null default '{}' check (octet_length(place::text) <= 2000),   -- the room and the view they were at, the size of the screen
  mailed_at timestamptz,                                                       -- the email about it was taken by the mail service
  state     text not null default 'new' check (state in ('new', 'read', 'planned', 'done', 'no')),
  answer    text not null default '' check (char_length(answer) <= 1000)       -- what became of it, for whoever works through the list
);
create index if not exists land3d_feedback_state on command.land3d_feedback (state, n);
alter table command.land3d_feedback enable row level security;
revoke all on command.land3d_feedback from public, anon, authenticated, service_role;

-- { mail } : should an email go out for it (not when it was here already, nor past 60 in a day, all people together);
-- { refused: 'many' } past 20 in an hour from one person.
create or replace function command.land3d_feedback_add(e jsonb) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtext('land3d-feedback'));
  if exists (select from land3d_feedback where id = (e->>'id')::uuid) then return '{"mail":false}'; end if;
  if (select count(*) from land3d_feedback where email = lower(e->>'email') and at > now() - interval '1 hour') >= 20 then return '{"refused":"many"}'; end if;
  insert into land3d_feedback (id, house, email, name, role, body, place)
  values ((e->>'id')::uuid, e->>'house', lower(e->>'email'), e->>'name', e->>'role', e->>'body', coalesce(e->'place', '{}'));
  return jsonb_build_object('mail', (select count(*) from land3d_feedback where at > now() - interval '1 day') <= 60);
end $$;
create or replace function command.land3d_feedback_mailed(p_id uuid) returns void
language sql security definer set search_path = command, pg_temp as $$ update land3d_feedback set mailed_at = now() where id = p_id; $$;
create or replace function command.land3d_feedback_list(p_house text) returns jsonb
language sql stable security definer set search_path = command, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'name', name, 'email', email, 'body', body, 'place', place, 'state', state, 'answer', answer) order by n desc), '[]')
  from (select * from land3d_feedback where house = p_house order by n desc limit 200) f;
$$;
do $$ declare f text; begin
  foreach f in array array['land3d_feedback_add(jsonb)', 'land3d_feedback_mailed(uuid)', 'land3d_feedback_list(text)'] loop
    execute format('revoke all on function command.%s from public, anon, authenticated', f);
    execute format('grant execute on function command.%s to service_role', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
