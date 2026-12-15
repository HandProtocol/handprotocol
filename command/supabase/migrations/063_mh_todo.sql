-- Mystic Hearts team to-do list (mysticheartshealing.com/todo), on the HAND project like the
-- client sites. The people who may sign in are an allow-list in the site's env
-- (MH_TODO_PEOPLE), not a table. Only the service role reads or writes these tables (the
-- site's Netlify function); RLS is on with no policies, so the anon key sees nothing.

create table if not exists command.mh_todo_tasks (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  title       text not null check (char_length(title) between 1 and 200),
  notes       text not null default '' check (char_length(notes) <= 4000),
  area        text not null default 'other'
              check (area in ('outreach', 'cleanup', 'social', 'newsletter', 'organization', 'other')),
  status      text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  owner       text check (owner is null or char_length(owner) <= 254),  -- an allow-listed email, or nobody yet
  due         date,
  sort        integer not null default 0,
  created_by  text not null,
  updated_by  text not null,
  done_at     timestamptz
);
create index if not exists mh_todo_tasks_area_idx on command.mh_todo_tasks (area, status, sort);

create table if not exists command.mh_todo_login_tokens (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  email       text not null,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  request_ip  text
);
create index if not exists mh_todo_login_tokens_email_idx on command.mh_todo_login_tokens (email, created_at);

alter table command.mh_todo_tasks enable row level security;
alter table command.mh_todo_login_tokens enable row level security;
revoke all on command.mh_todo_tasks, command.mh_todo_login_tokens from anon, authenticated;
grant select, insert, update, delete on command.mh_todo_tasks, command.mh_todo_login_tokens to service_role;
