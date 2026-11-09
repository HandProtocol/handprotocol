-- 062: Claude Code hours ledger + usage, HAND projection. Admin read only.
--
-- Source of truth is the operator's local ledger (claude-hours, algorithm
-- claude-hours/2). This schema receives a PROJECTION of it:
--   hours_ledger    every ledger entry (public part: commitments + hash chain).
--                   Holds no project names; needed to re-verify the chain.
--   hours_openings  the opened commitments for HAND labels only, with the
--                   evidence file (gzip JSONL, event timings + transcript-line
--                   hashes, no message text) so Command can re-prove the totals.
--   usage_*         per-day token use and API list-price value, HAND projects.
--   usage_day_totals  the day's value across ALL projects (one number, no
--                   names), so HAND's share of the subscription can be shown.
-- Writes come only from the operator's publish job (service role / mgmt API).
-- Idempotent: safe to re-run.

create table if not exists command.hours_ledger (
  seq                  integer primary key check (seq >= 0),
  date                 date not null,
  kind                 text not null check (kind in ('day', 'restate')),
  algo                 text not null,
  tz                   text not null,
  recorded_at          timestamptz not null,
  prev                 text not null,
  hash                 text not null unique,
  commitments          text[] not null,
  reason               text,
  possibly_incomplete  boolean not null default false,
  entry                jsonb not null, -- the exact public entry, for re-hashing
  uploaded_at          timestamptz not null default now()
);
create index if not exists hours_ledger_date_idx on command.hours_ledger (date);

create table if not exists command.hours_openings (
  seq              integer not null references command.hours_ledger (seq) on delete restrict,
  label            text not null,
  client_name      text,
  seconds          integer not null check (seconds >= 0),
  sessions         integer not null check (sessions >= 0),
  prompts          integer not null check (prompts >= 0),
  salt             text not null,
  evidence_sha256  text not null,
  opening          jsonb not null, -- the exact opening, for re-hashing to its commitment
  evidence_gz      bytea not null,
  uploaded_at      timestamptz not null default now(),
  primary key (seq, label)
);

create table if not exists command.usage_daily (
  date                   date not null,
  project                text not null,
  model                  text not null,
  msgs                   integer not null default 0,
  input_tokens           bigint not null default 0,
  output_tokens          bigint not null default 0,
  cache_read_tokens      bigint not null default 0,
  cache_write_5m_tokens  bigint not null default 0,
  cache_write_1h_tokens  bigint not null default 0,
  web_searches           integer not null default 0,
  usd                    numeric(12, 4) not null default 0,
  subagent_usd           numeric(12, 4) not null default 0,
  prices_as_of           date not null,
  primary key (date, project, model)
);

create table if not exists command.usage_hourly (
  date     date not null,
  project  text not null,
  hour     smallint not null check (hour between 0 and 23),
  usd      numeric(12, 4) not null default 0,
  primary key (date, project, hour)
);

create table if not exists command.usage_effort (
  date     date not null,
  project  text not null,
  effort   text not null,
  msgs     integer not null default 0,
  primary key (date, project, effort)
);

create table if not exists command.usage_day_totals (
  date     date primary key,
  all_usd  numeric(12, 4) not null
);

create table if not exists command.usage_plan (
  id           boolean primary key default true check (id),
  name         text not null,
  monthly_usd  numeric(10, 2) not null,
  since        date,
  updated_at   timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['hours_ledger', 'hours_openings', 'usage_daily', 'usage_hourly',
                           'usage_effort', 'usage_day_totals', 'usage_plan'] loop
    execute format('alter table command.%I enable row level security', t);
    execute format('revoke all on command.%I from anon, authenticated', t);
    execute format('grant select on command.%I to authenticated', t);
    execute format('drop policy if exists %I on command.%I', t || '_admin_read', t);
    execute format('create policy %I on command.%I for select using (command.current_role() = ''admin'')',
                   t || '_admin_read', t);
  end loop;
end $$;

comment on table command.hours_ledger is 'claude-hours ledger entries (public part). Admin read; written by the operator publish job.';
comment on table command.hours_openings is 'Opened HAND-label commitments + evidence. Admin read; written by the operator publish job.';
