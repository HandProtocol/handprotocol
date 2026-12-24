-- What people make on the private 3D page (/3dland/): saves of the design, pictures, and renders. Used only by the
-- site's function (mystichearts/netlify/functions/land3d.mjs, lib/land3d-studio.mjs). Every table is closed to
-- everyone, the service role too: it may only call the functions below.
--
-- * Everything belongs to one house (LAND3D_HOUSE), like the notes.
-- * People are kept by email. The function gives out first names only.
-- * A save is never deleted, and never changes after it is kept or discarded, except its name (and a small picture
--   that was still on its way). `land3d_studio_heads` names the kept save each house's design rests on; it moves
--   only from the save the asker knew to the one they are keeping.
-- * A shared link: only the sha256 of its token is kept, and the random id it is worked out from.
-- * Files are in the private bucket `land3d-studio`. A file nothing points at goes on the list land3d_studio_trash;
--   the function deletes it and then takes it off.
-- * A refusal is an answer, { "refused": why }, and changes nothing.
--
-- The same behaviour in memory: mystichearts/netlify/functions/lib/practice/studio.mjs. Limits are in both places.
-- To take it all away: empty and drop the bucket, then the functions named land3d_studio*, then the tables.

create table if not exists command.land3d_studio_saves (
  id       uuid primary key,                                                  -- made on the phone
  n        bigint generated always as identity,
  house    text not null check (char_length(house) between 1 and 24),
  by_email text not null check (char_length(by_email) <= 254),
  parent   uuid,                                                              -- no foreign key: a parent may arrive after its child
  parent2  uuid,
  rev      bigint not null check (rev >= 0),
  device   text not null default '' check (char_length(device) <= 60),
  data     jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 100000),
  count    integer not null default 0 check (count >= 0),
  says     jsonb not null default '[]' check (jsonb_typeof(says) = 'array' and octet_length(says::text) <= 8000),
  state    text not null default 'sitting' check (state in ('sitting', 'previous', 'kept', 'discarded')),
  name     text check (char_length(name) <= 60),
  thumb    boolean not null default false,
  kept_by  text check (char_length(kept_by) <= 254),
  made_at  timestamptz not null default now(),
  touched_at timestamptz not null default now()
);
create index if not exists land3d_studio_saves_house on command.land3d_studio_saves (house, n desc);
create index if not exists land3d_studio_saves_sitting on command.land3d_studio_saves (house, by_email, device, n);
create table if not exists command.land3d_studio_heads (
  house text primary key check (char_length(house) between 1 and 24),
  save  uuid not null references command.land3d_studio_saves (id)
);
create table if not exists command.land3d_studio_shots (
  id       uuid primary key,
  n        bigint generated always as identity,
  house    text not null check (char_length(house) between 1 and 24),
  by_email text not null check (char_length(by_email) <= 254),
  kind     text not null default 'photo' check (kind in ('photo', 'render')),
  label    text not null default '' check (char_length(label) <= 80),
  w        integer not null check (w between 1 and 65535),
  h        integer not null check (h between 1 and 65535),
  save     uuid,
  bytes    integer not null default 0 check (bytes between 0 and 6000000),
  ready    boolean not null default false,                                    -- the file has arrived
  gone     boolean not null default false,                                    -- forgotten; the id stays, so a late copy cannot bring it back
  link     uuid, hash text unique check (char_length(hash) = 64), until_at timestamptz,
  link_by  text check (char_length(link_by) <= 254),                          -- who switched it on: the function opens it only while they are on the team list
  made_at  timestamptz not null default now()
);
create index if not exists land3d_studio_shots_house on command.land3d_studio_shots (house, n desc);
create table if not exists command.land3d_studio_renders (
  id       uuid primary key,                                                  -- the finished picture has the same id
  n        bigint generated always as identity,
  house    text not null check (char_length(house) between 1 and 24),
  by_email text not null check (char_length(by_email) <= 254),
  label    text not null default '' check (char_length(label) <= 80),
  size     text not null check (size in ('hd', '4k')),
  parts    integer not null check (parts between 1 and 16),
  bytes    integer not null check (bytes between 1 and 67108864),
  scene    jsonb not null check (octet_length(scene::text) <= 6000),
  got      jsonb not null default '{}',                                       -- piece number -> its size
  state    text not null default 'sending' check (state in ('sending', 'waiting', 'working', 'done', 'failed', 'cancelled')),
  progress integer not null default 0 check (progress between 0 and 100),
  say      text not null default '' check (char_length(say) <= 200),
  shot     uuid,
  tries    integer not null default 0,
  sent_at  timestamptz,
  made_at  timestamptz not null default now(),
  touched_at timestamptz not null default now()
);
create index if not exists land3d_studio_renders_house on command.land3d_studio_renders (house, n desc);
create unique index if not exists land3d_studio_one_working on command.land3d_studio_renders (house) where state = 'working';
create table if not exists command.land3d_studio_tries (                      -- shared pictures asked for
  id  bigint generated always as identity primary key,
  at  timestamptz not null default now(),
  who text not null check (char_length(who) <= 60)                            -- a keyed hash of the address
);
create index if not exists land3d_studio_tries_who on command.land3d_studio_tries (who, at);
create table if not exists command.land3d_studio_trash (path text primary key, at timestamptz not null default now());

do $$ declare t text; begin
  foreach t in array array['saves', 'heads', 'shots', 'renders', 'tries', 'trash'] loop
    execute format('alter table command.land3d_studio_%s enable row level security', t);
    execute format('revoke all on command.land3d_studio_%s from public, anon, authenticated, service_role', t);
  end loop;
end $$;

-- One lock for each house: every change waits its turn, so a limit is never passed by two at once and the head never forks.
create or replace function command.land3d_studio_lock(p_house text) returns void
language sql set search_path = command, pg_temp as $$ select pg_advisory_xact_lock(hashtext('land3d-studio:' || p_house)); $$;
create or replace function command.land3d_studio_no(p_why text) returns jsonb
language sql immutable set search_path = command, pg_temp as $$ select jsonb_build_object('refused', p_why); $$;

-- ---- saves --------------------------------------------------------------------------------------------------------
create or replace function command.land3d_studio_save_state(v command.land3d_studio_saves) returns text
language sql stable set search_path = command, pg_temp as $$
  select case when v.state <> 'sitting' then v.state
    when v.touched_at < now() - interval '30 minutes' or exists (select from land3d_studio_saves o where o.house = v.house and o.by_email = v.by_email and o.device = v.device and o.n > v.n) then 'previous'
    else 'open' end;
$$;
create or replace function command.land3d_studio_save_out(v command.land3d_studio_saves) returns jsonb
language sql stable set search_path = command, pg_temp as $$
  select jsonb_build_object('id', v.id, 'parent', v.parent, 'parent2', v.parent2, 'by', v.by_email, 'made', v.made_at, 'at', v.touched_at,
    'state', land3d_studio_save_state(v), 'name', v.name, 'count', v.count, 'says', v.says, 'thumb', v.thumb);
$$;
-- Does p_id lie at or above p_from? A save may not rest on itself.
create or replace function command.land3d_studio_above(p_house text, p_from uuid, p_id uuid) returns boolean
language sql stable set search_path = command, pg_temp as $$
  with recursive up(id) as (
    select p_from
    union
    select x.id from up join land3d_studio_saves s on s.id = up.id and s.house = p_house cross join lateral (values (s.parent), (s.parent2)) x(id) where x.id is not null)
  select exists (select from up where id = p_id);
$$;

-- The newest 299, and the kept one the design rests on even when it is older.
create or replace function command.land3d_studio_saves(p_house text) returns jsonb
language sql stable security definer set search_path = command, pg_temp as $$
  with top as (select s from land3d_studio_saves s where house = p_house order by n desc limit 299),
  mine as (select s from top union all
    select s from land3d_studio_saves s join land3d_studio_heads h on h.house = p_house and h.save = s.id where not exists (select from top where (top.s).id = s.id))
  select jsonb_build_object('head', (select save from land3d_studio_heads where house = p_house),
    'saves', coalesce((select jsonb_agg(land3d_studio_save_out(s) order by (s).n desc) from mine), '[]'::jsonb));
$$;
create or replace function command.land3d_studio_save(p_house text, p_id uuid) returns jsonb
language sql stable security definer set search_path = command, pg_temp as $$
  select land3d_studio_save_out(s) || jsonb_build_object('data', s.data, 'rev', s.rev) from land3d_studio_saves s where s.house = p_house and s.id = p_id;
$$;

create or replace function command.land3d_studio_save_put(p_house text, p_id uuid, p_who text, p_parent uuid, p_rev bigint, p_device text, p_data jsonb, p_count integer, p_says jsonb) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare v land3d_studio_saves; had boolean;
begin
  perform land3d_studio_lock(p_house);
  select * into v from land3d_studio_saves where id = p_id; had := found;
  if had then
    if v.house <> p_house then return land3d_studio_no('none'); end if;
    if v.by_email <> p_who then return land3d_studio_no('theirs'); end if;
    if v.state in ('kept', 'discarded') then return land3d_studio_no('ended') || jsonb_build_object('state', v.state); end if;
    if p_rev <= v.rev then return jsonb_build_object('ok', true, 'rev', v.rev, 'state', land3d_studio_save_state(v)); end if;
  end if;
  if p_parent is not null and land3d_studio_above(p_house, p_parent, p_id) then return land3d_studio_no('loop'); end if;
  if had then
    update land3d_studio_saves set parent = p_parent, rev = p_rev, device = p_device, data = p_data, count = p_count, says = p_says, state = 'sitting', touched_at = now() where id = p_id returning * into v;
  else
    if (select count(*) from land3d_studio_saves where house = p_house) >= 2000 then return land3d_studio_no('full'); end if;
    if (select count(*) from land3d_studio_saves where house = p_house and by_email = p_who and made_at > now() - interval '1 day') >= 100 then return land3d_studio_no('many'); end if;
    insert into land3d_studio_saves (id, house, by_email, parent, rev, device, data, count, says) values (p_id, p_house, p_who, p_parent, p_rev, p_device, p_data, p_count, p_says) returning * into v;
  end if;
  return jsonb_build_object('ok', true, 'rev', v.rev, 'state', land3d_studio_save_state(v));
end $$;

-- Keep: the head moves only if it is still the one the asker knew. A keep asked twice answers with the head as it is
-- now: the save is in it or under it, and nothing goes back.
create or replace function command.land3d_studio_save_keep(p_house text, p_id uuid, p_who text, p_expect uuid, p_parent2 uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare v land3d_studio_saves; h uuid;
begin
  perform land3d_studio_lock(p_house);
  select * into v from land3d_studio_saves where id = p_id and house = p_house; if not found then return land3d_studio_no('none'); end if;
  select save into h from land3d_studio_heads where house = p_house;
  if v.state = 'kept' then return jsonb_build_object('head', h); end if;
  if v.state = 'discarded' then return land3d_studio_no('ended') || jsonb_build_object('state', v.state); end if;
  if v.by_email <> p_who and land3d_studio_save_state(v) = 'open' then return land3d_studio_no('open'); end if;
  if p_expect is distinct from h then return land3d_studio_no('moved') || jsonb_build_object('head', h); end if;
  if p_parent2 is not null and land3d_studio_above(p_house, p_parent2, p_id) then return land3d_studio_no('loop'); end if;
  update land3d_studio_saves set state = 'kept', kept_by = p_who, touched_at = now(), parent2 = coalesce(p_parent2, parent2), name = coalesce(p_name, name) where id = p_id;
  insert into land3d_studio_heads (house, save) values (p_house, p_id) on conflict (house) do update set save = excluded.save;
  return jsonb_build_object('head', p_id);
end $$;

-- name, restore, discard; thumb (may a small picture come?) and thumbed (it has).
create or replace function command.land3d_studio_save_set(p_house text, p_id uuid, p_who text, p_act text, p_name text) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare v land3d_studio_saves; ok jsonb := '{"ok": true}';
begin
  perform land3d_studio_lock(p_house);
  select * into v from land3d_studio_saves where id = p_id and house = p_house; if not found then return land3d_studio_no('none'); end if;
  if p_act = 'name' then update land3d_studio_saves set name = nullif(p_name, '') where id = p_id; return ok; end if;
  if p_act = 'restore' then update land3d_studio_saves set state = 'previous' where id = p_id and state = 'discarded'; return ok; end if;
  if v.by_email <> p_who then return land3d_studio_no('theirs'); end if;
  if p_act = 'discard' then
    if v.state = 'kept' then return land3d_studio_no('ended') || jsonb_build_object('state', v.state); end if;
    update land3d_studio_saves set state = 'discarded' where id = p_id; return ok;
  end if;
  if v.thumb and v.state in ('kept', 'discarded') then return '{"ok": true, "had": true}'; end if;   -- it has one and keeps it: a picture sent twice is no fault, and the one that is there must stay
  if p_act = 'thumbed' then update land3d_studio_saves set thumb = true where id = p_id; end if;
  return ok;
end $$;

-- ---- pictures -----------------------------------------------------------------------------------------------------
create or replace function command.land3d_studio_shot_out(h command.land3d_studio_shots) returns jsonb
language sql stable set search_path = command, pg_temp as $$
  select jsonb_build_object('id', h.id, 'by', h.by_email, 'at', h.made_at, 'label', h.label, 'w', h.w, 'h', h.h, 'kind', h.kind,
    'link', case when h.link is not null and (h.until_at is null or h.until_at > now()) then jsonb_build_object('id', h.link, 'hash', h.hash, 'until', h.until_at, 'by', h.link_by) end);
$$;
create or replace function command.land3d_studio_toss(p_path text) returns void
language sql set search_path = command, pg_temp as $$ insert into land3d_studio_trash (path) values (p_path) on conflict do nothing; $$;

create or replace function command.land3d_studio_shots(p_house text) returns jsonb
language sql stable security definer set search_path = command, pg_temp as $$
  select coalesce(jsonb_agg(land3d_studio_shot_out(pic) order by pic.n desc), '[]'::jsonb) from (select * from land3d_studio_shots where house = p_house and ready and not gone order by n desc limit 200) x join land3d_studio_shots pic on pic.id = x.id;
$$;
create or replace function command.land3d_studio_shot(p_house text, p_id uuid) returns jsonb
language sql stable security definer set search_path = command, pg_temp as $$ select land3d_studio_shot_out(pic) from land3d_studio_shots pic where house = p_house and id = p_id and ready and not gone; $$;

create or replace function command.land3d_studio_shot_put(p_house text, p_id uuid, p_who text, p_label text, p_w integer, p_h integer, p_save uuid) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare s land3d_studio_shots; o record;
begin
  perform land3d_studio_lock(p_house);
  select * into s from land3d_studio_shots where id = p_id;
  if (found and s.house <> p_house) or exists (select from land3d_studio_renders where id = p_id) then return land3d_studio_no('none'); end if;
  if s.gone then return land3d_studio_no('gone'); end if;
  if s.by_email <> p_who then return land3d_studio_no('theirs'); end if;
  for o in delete from land3d_studio_shots where house = p_house and not ready and not gone and id <> p_id and made_at < now() - interval '1 day' returning id loop   -- begun and never finished
    perform land3d_studio_toss(p_house || '/shots/' || o.id || '.jpg');
  end loop;
  if s.id is not null then update land3d_studio_shots set label = p_label, w = p_w, h = p_h, save = p_save where id = p_id; return '{"ok": true}'; end if;
  if (select count(*) from land3d_studio_shots where house = p_house and not gone) >= 200 then return land3d_studio_no('full'); end if;
  if (select count(*) from land3d_studio_shots where house = p_house and not gone and by_email = p_who) >= 120 then return land3d_studio_no('many'); end if;
  insert into land3d_studio_shots (id, house, by_email, label, w, h, save) values (p_id, p_house, p_who, p_label, p_w, p_h, p_save);
  return '{"ok": true}';
end $$;

-- Asked twice for one file: before it is stored (is there room? its size is set aside), and when it has arrived.
create or replace function command.land3d_studio_shot_file(p_house text, p_id uuid, p_who text, p_bytes integer, p_done boolean) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare s land3d_studio_shots; total bigint; mine bigint;
begin
  perform land3d_studio_lock(p_house);
  select * into s from land3d_studio_shots where id = p_id and house = p_house; if not found then return land3d_studio_no('none'); end if;
  if s.gone then return land3d_studio_no('gone'); end if;
  if s.by_email <> p_who or s.kind <> 'photo' then return land3d_studio_no('theirs'); end if;
  delete from land3d_studio_trash where path = p_house || '/shots/' || p_id || '.jpg';   -- begun long ago and given up, and now it comes after all
  if p_done then update land3d_studio_shots set ready = true, bytes = greatest(bytes, p_bytes) where id = p_id; return '{"ok": true}'; end if;   -- greatest: two sizes sent at once count as the larger
  select coalesce(sum(bytes), 0), coalesce(sum(bytes) filter (where by_email = p_who), 0) into total, mine from land3d_studio_shots where house = p_house and not gone and id <> p_id;
  if total + p_bytes > 400000000 then return land3d_studio_no('full'); end if;
  if mine + p_bytes > 240000000 then return land3d_studio_no('many'); end if;
  update land3d_studio_shots set bytes = p_bytes where id = p_id; return '{"ok": true}';
end $$;

-- On: the link it has goes on, with the new end; with none, p_link and p_hash become it. p_dead: a link the function
-- found to open nothing any more; it is replaced too. Off: gone for good.
create or replace function command.land3d_studio_shot_link(p_house text, p_id uuid, p_who text, p_host boolean, p_on boolean, p_days integer, p_link uuid, p_hash text, p_dead uuid) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare s land3d_studio_shots;
begin
  perform land3d_studio_lock(p_house);
  select * into s from land3d_studio_shots where id = p_id and house = p_house and ready and not gone; if not found then return land3d_studio_no('none'); end if;
  if s.by_email <> p_who and not p_host then return land3d_studio_no('theirs'); end if;
  if not p_on then update land3d_studio_shots set link = null, hash = null, until_at = null, link_by = null where id = p_id; return '{"ok": true}'; end if;
  if s.link is null or s.link = p_dead or s.until_at <= now() then s.link := p_link; s.hash := p_hash; end if;
  update land3d_studio_shots set link = s.link, hash = s.hash, until_at = now() + p_days * interval '1 day', link_by = p_who where id = p_id returning * into s;   -- p_days null: no end
  return jsonb_build_object('link', s.link, 'hash', s.hash, 'until', s.until_at);
end $$;

create or replace function command.land3d_studio_shot_forget(p_house text, p_id uuid, p_who text, p_host boolean) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare s land3d_studio_shots;
begin
  perform land3d_studio_lock(p_house);
  select * into s from land3d_studio_shots where id = p_id and house = p_house; if not found then return land3d_studio_no('none'); end if;
  if s.gone then return '{"ok": true}'; end if;
  if s.by_email <> p_who and not p_host then return land3d_studio_no('theirs'); end if;
  perform land3d_studio_toss(p_house || '/shots/' || p_id || '.jpg');
  update land3d_studio_shots set gone = true, ready = false, label = '', bytes = 0, save = null, link = null, hash = null, until_at = null, link_by = null where id = p_id;
  update land3d_studio_renders set shot = null where id = p_id;
  return '{"ok": true}';
end $$;

-- A shared picture is asked for: counted first, right or wrong, under a lock of its own.
create or replace function command.land3d_studio_shared(p_house text, p_hash text, p_who text, p_max integer) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtext('land3d-studio-tries'));
  delete from land3d_studio_tries where at < now() - interval '1 day';
  if (select count(*) from land3d_studio_tries where who = p_who and at > now() - interval '15 minutes') >= p_max then return '{"many": true}'; end if;
  insert into land3d_studio_tries (who) values (p_who);
  return (select jsonb_build_object('id', id, 'link', link, 'by', link_by) from land3d_studio_shots where house = p_house and hash = p_hash and ready and not gone and (until_at is null or until_at > now()));
end $$;

-- ---- renders ------------------------------------------------------------------------------------------------------
-- A job ends: its pieces go on the list of files to delete.
create or replace function command.land3d_studio_render_end(p_id uuid, p_state text, p_say text) returns void
language plpgsql set search_path = command, pg_temp as $$
begin
  perform land3d_studio_toss(r.house || '/renders/' || r.id || '/' || k) from land3d_studio_renders r, jsonb_object_keys(r.got) k where r.id = p_id;
  update land3d_studio_renders set state = p_state, say = p_say, got = '{}', touched_at = now() where id = p_id;
end $$;
create or replace function command.land3d_studio_render_tidy(p_house text) returns void
language sql set search_path = command, pg_temp as $$ select land3d_studio_render_end(id, 'cancelled', '') from land3d_studio_renders where house = p_house and state = 'sending' and touched_at < now() - interval '1 hour'; $$;

create or replace function command.land3d_studio_renders(p_house text) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
begin
  perform land3d_studio_lock(p_house); perform land3d_studio_render_tidy(p_house);
  return (with q as (select id, row_number() over (order by state = 'working' desc, sent_at, n) - 1 as ahead from land3d_studio_renders where house = p_house and state in ('waiting', 'working')),
    l as (select * from land3d_studio_renders where house = p_house order by n desc limit 100)
    select jsonb_build_object('ahead', (select count(*) from q), 'renders', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'by', l.by_email, 'at', l.made_at, 'label', l.label, 'size', l.size,
      'state', l.state, 'ahead', coalesce(q.ahead, 0), 'progress', l.progress, 'say', l.say, 'shot', l.shot) order by l.n desc) from l left join q using (id)), '[]'::jsonb)));
end $$;

create or replace function command.land3d_studio_render_put(p_house text, p_id uuid, p_who text, p_label text, p_size text, p_parts integer, p_bytes integer, p_scene jsonb) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare r land3d_studio_renders;
begin
  perform land3d_studio_lock(p_house);
  select * into r from land3d_studio_renders where id = p_id;
  if (found and r.house <> p_house) or (r.id is null and exists (select from land3d_studio_shots where id = p_id)) then return land3d_studio_no('none'); end if;
  if r.by_email <> p_who then return land3d_studio_no('theirs'); end if;
  if r.state in ('waiting', 'working', 'done') then return '{"ok": true}'; end if;
  if r.state <> 'sending' then return land3d_studio_no('ended') || jsonb_build_object('state', r.state); end if;
  if r.id is null then
    perform land3d_studio_render_tidy(p_house);
    if (select count(*) from land3d_studio_shots where house = p_house and not gone) >= 200 then return land3d_studio_no('full'); end if;
    perform land3d_studio_render_end(id, 'cancelled', '') from land3d_studio_renders where house = p_house and by_email = p_who and state = 'sending' and touched_at < now() - interval '10 minutes';   -- begun and left: it makes room
    if (select count(*) from land3d_studio_renders where house = p_house and by_email = p_who and state in ('sending', 'waiting', 'working')) >= 2 then return land3d_studio_no('active'); end if;
    if (select count(*) from land3d_studio_renders where house = p_house and by_email = p_who and made_at > now() - interval '1 day') >= 10 then return land3d_studio_no('day'); end if;
    if (select count(*) from land3d_studio_renders where house = p_house and state in ('waiting', 'working')) >= 12 then return land3d_studio_no('queue'); end if;
  end if;
  -- the pieces of all the jobs under way: 256 MB together
  if (select coalesce(sum(bytes), 0) from land3d_studio_renders where house = p_house and state in ('sending', 'waiting', 'working') and id <> p_id) + p_bytes > 268435456 then return land3d_studio_no('queue'); end if;
  if r.id is null then
    insert into land3d_studio_renders (id, house, by_email, label, size, parts, bytes, scene) values (p_id, p_house, p_who, p_label, p_size, p_parts, p_bytes, p_scene);
  else
    update land3d_studio_renders set label = p_label, size = p_size, parts = p_parts, bytes = p_bytes, scene = p_scene, touched_at = now() where id = p_id;
  end if;
  return '{"ok": true}';
end $$;

-- One piece: asked before it is stored and again when it has arrived.
create or replace function command.land3d_studio_render_part(p_house text, p_id uuid, p_who text, p_n integer, p_bytes integer, p_done boolean) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare r land3d_studio_renders;
begin
  perform land3d_studio_lock(p_house);
  select * into r from land3d_studio_renders where id = p_id and house = p_house; if not found then return land3d_studio_no('none'); end if;
  if r.by_email <> p_who then return land3d_studio_no('theirs'); end if;
  if r.state in ('waiting', 'working', 'done') then return '{"ok": true, "had": true}'; end if;
  if r.state <> 'sending' then return land3d_studio_no('ended') || jsonb_build_object('state', r.state); end if;
  if p_n >= r.parts or p_bytes + coalesce((select sum(value::bigint) from jsonb_each_text(r.got) where key <> p_n::text), 0) > r.bytes then return land3d_studio_no('parts'); end if;
  update land3d_studio_renders set touched_at = now(), got = case when p_done then got || jsonb_build_object(p_n::text, p_bytes) else got end where id = p_id;
  return jsonb_build_object('ok', true, 'bytes', r.bytes);
end $$;

create or replace function command.land3d_studio_render_send(p_house text, p_id uuid, p_who text) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare r land3d_studio_renders;
begin
  perform land3d_studio_lock(p_house);
  select * into r from land3d_studio_renders where id = p_id and house = p_house; if not found then return land3d_studio_no('none'); end if;
  if r.by_email <> p_who then return land3d_studio_no('theirs'); end if;
  if r.state in ('waiting', 'working', 'done') then return '{"ok": true}'; end if;
  if r.state <> 'sending' then return land3d_studio_no('ended') || jsonb_build_object('state', r.state); end if;
  if (select count(*) <> r.parts or coalesce(sum(value::bigint), 0) <> r.bytes from jsonb_each_text(r.got)) then return land3d_studio_no('parts'); end if;
  if (select count(*) from land3d_studio_renders where house = p_house and by_email = p_who and state in ('waiting', 'working')) >= 2 then return land3d_studio_no('active'); end if;
  if (select count(*) from land3d_studio_renders where house = p_house and state in ('waiting', 'working')) >= 12 then return land3d_studio_no('queue'); end if;
  update land3d_studio_renders set state = 'waiting', sent_at = clock_timestamp(), touched_at = now() where id = p_id;
  return '{"ok": true}';
end $$;

create or replace function command.land3d_studio_render_cancel(p_house text, p_id uuid, p_who text, p_host boolean) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare r land3d_studio_renders;
begin
  perform land3d_studio_lock(p_house);
  select * into r from land3d_studio_renders where id = p_id and house = p_house; if not found then return land3d_studio_no('none'); end if;
  if r.by_email <> p_who and not p_host then return land3d_studio_no('theirs'); end if;
  if r.state in ('sending', 'waiting', 'working') then perform land3d_studio_render_end(p_id, 'cancelled', ''); end if;
  return '{"ok": true}';
end $$;

-- The render machine takes the next job: one at a time. A job it has said nothing about for 45 minutes is given back
-- once; the second time it has failed.
create or replace function command.land3d_studio_claim(p_house text) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare r land3d_studio_renders;
begin
  perform land3d_studio_lock(p_house); perform land3d_studio_render_tidy(p_house);
  for r in select * from land3d_studio_renders where house = p_house and state = 'working' and touched_at < now() - interval '45 minutes' loop
    if r.tries < 2 then update land3d_studio_renders set state = 'waiting', progress = 0 where id = r.id;
    else perform land3d_studio_render_end(r.id, 'failed', 'It stopped twice. Try again, or pick the smaller size.'); end if;
  end loop;
  if exists (select from land3d_studio_renders where house = p_house and state = 'working') then return null; end if;
  update land3d_studio_renders set state = 'working', tries = tries + 1, progress = 0, touched_at = now()
    where id = (select id from land3d_studio_renders where house = p_house and state = 'waiting' order by sent_at, n limit 1) returning * into r;
  if not found then return null; end if;
  return jsonb_build_object('id', r.id, 'size', r.size, 'scene', r.scene, 'parts', r.parts);
end $$;

-- What the machine says about a job: look, progress, result, failed.
create or replace function command.land3d_studio_work(p_house text, p_id uuid, p_act text, p_pct integer, p_say text, p_w integer, p_h integer, p_bytes integer) returns jsonb
language plpgsql security definer set search_path = command, pg_temp as $$
declare r land3d_studio_renders;
begin
  perform land3d_studio_lock(p_house);
  select * into r from land3d_studio_renders where id = p_id and house = p_house; if not found then return land3d_studio_no('none'); end if;
  if p_act in ('look', 'result') and r.state = 'done' then return '{"ok": true, "had": true}'; end if;
  if r.state <> 'working' then return land3d_studio_no('ended') || jsonb_build_object('state', r.state); end if;
  if p_act = 'progress' then update land3d_studio_renders set progress = p_pct, touched_at = now() where id = p_id; end if;
  if p_act = 'failed' then perform land3d_studio_render_end(p_id, 'failed', p_say); end if;
  if p_act = 'result' then
    insert into land3d_studio_shots (id, house, by_email, kind, label, w, h, bytes, ready) values (p_id, p_house, r.by_email, 'render', r.label, p_w, p_h, p_bytes, true);
    perform land3d_studio_render_end(p_id, 'done', ''); update land3d_studio_renders set progress = 100, shot = p_id where id = p_id;
  end if;
  return jsonb_build_object('ok', true, 'parts', r.parts);
end $$;

-- ---- files to delete ----------------------------------------------------------------------------------------------
create or replace function command.land3d_studio_trash() returns jsonb
language sql stable security definer set search_path = command, pg_temp as $$ select coalesce(jsonb_agg(path order by at, path), '[]'::jsonb) from (select * from land3d_studio_trash order by at, path limit 40) x; $$;
create or replace function command.land3d_studio_swept(p_paths jsonb) returns void
language sql security definer set search_path = command, pg_temp as $$ delete from land3d_studio_trash where path in (select jsonb_array_elements_text(p_paths)); $$;

-- Only the service role calls these, and none of the small helpers.
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'command' and p.proname like 'land3d\_studio\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'command' and p.proname like 'land3d\_studio\_%' and p.prosecdef loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- The bucket is private and has no policy: only the service role reads or writes it, and there is never a public address.
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('land3d-studio', 'land3d-studio', false, 6000000, array['image/jpeg', 'application/octet-stream']) on conflict (id) do nothing;
  end if;
end $$;
notify pgrst, 'reload schema';
