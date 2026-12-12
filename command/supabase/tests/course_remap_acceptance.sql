/*
  Acceptance test for 065_course_claude_code_remap.sql. Run with psql, as
  postgres, on a nonproduction database that has migrations 001 through 064
  (the Supabase Postgres image), from any folder:

    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f command/supabase/tests/course_remap_acceptance.sql

  It includes the migration itself (\ir), twice, after making its fixtures.
  Everything happens inside one transaction that rolls back.

  Fixtures: one learner per case of the status-merge rule (the cases block
  below is learn/tests/fixtures/legacy-merge-cases.json; a node test keeps
  them equal), plus a graduate, a graduate from before 064, pins (one on a
  section that moved to another module), a learner who already has a row
  under claude-code, and a checkpoint too large to carry whole.
*/
begin;

create temp table remap_case_rows (case_name text, lesson_key text, status text);
create temp table remap_case_expect (case_name text, module text, expect text);

-- cases BEGIN
insert into remap_case_rows (case_name, lesson_key, status) values
  ('two-both-complete', '00-welcome', 'complete'),
  ('two-both-complete', '01-what-is-claude-code', 'complete'),
  ('two-one-complete-one-missing', '00-welcome', 'complete'),
  ('two-complete-and-skipped', '00-welcome', 'complete'),
  ('two-complete-and-skipped', '01-what-is-claude-code', 'skipped'),
  ('two-both-skipped', '00-welcome', 'skipped'),
  ('two-both-skipped', '01-what-is-claude-code', 'skipped'),
  ('two-skipped-one-missing', '00-welcome', 'skipped'),
  ('two-complete-and-stuck', '00-welcome', 'complete'),
  ('two-complete-and-stuck', '01-what-is-claude-code', 'stuck'),
  ('two-complete-and-in-progress', '00-welcome', 'complete'),
  ('two-complete-and-in-progress', '01-what-is-claude-code', 'in_progress'),
  ('two-one-in-progress', '01-what-is-claude-code', 'in_progress'),
  ('three-all-complete', '05-plan-your-app', 'complete'),
  ('three-all-complete', '06-build-and-iterate', 'complete'),
  ('three-all-complete', '07-put-it-online', 'complete'),
  ('three-two-complete-one-missing', '05-plan-your-app', 'complete'),
  ('three-two-complete-one-missing', '06-build-and-iterate', 'complete'),
  ('three-stuck-beats-complete', '05-plan-your-app', 'stuck'),
  ('three-stuck-beats-complete', '06-build-and-iterate', 'complete'),
  ('three-stuck-beats-complete', '07-put-it-online', 'complete'),
  ('three-complete-skipped-complete', '05-plan-your-app', 'complete'),
  ('three-complete-skipped-complete', '06-build-and-iterate', 'skipped'),
  ('three-complete-skipped-complete', '07-put-it-online', 'complete'),
  ('three-skipped-and-in-progress', '05-plan-your-app', 'skipped'),
  ('three-skipped-and-in-progress', '06-build-and-iterate', 'in_progress'),
  ('three-skipped-and-in-progress', '07-put-it-online', 'skipped'),
  ('one-complete', '02-set-up', 'complete'),
  ('one-stuck', '02-set-up', 'stuck'),
  ('one-skipped', '02-set-up', 'skipped'),
  ('one-in-progress', '08-level-up', 'in_progress');

insert into remap_case_expect (case_name, module, expect) values
  ('two-both-complete', 'start-here', 'complete'),
  ('two-one-complete-one-missing', 'start-here', 'in_progress'),
  ('two-complete-and-skipped', 'start-here', 'skipped'),
  ('two-both-skipped', 'start-here', 'skipped'),
  ('two-skipped-one-missing', 'start-here', 'in_progress'),
  ('two-complete-and-stuck', 'start-here', 'stuck'),
  ('two-complete-and-in-progress', 'start-here', 'in_progress'),
  ('two-one-in-progress', 'start-here', 'in_progress'),
  ('three-all-complete', 'build-the-app', 'complete'),
  ('three-two-complete-one-missing', 'build-the-app', 'in_progress'),
  ('three-stuck-beats-complete', 'build-the-app', 'stuck'),
  ('three-complete-skipped-complete', 'build-the-app', 'skipped'),
  ('three-skipped-and-in-progress', 'build-the-app', 'in_progress'),
  ('one-complete', 'setup', 'complete'),
  ('one-stuck', 'setup', 'stuck'),
  ('one-skipped', 'setup', 'skipped'),
  ('one-in-progress', 'loop-engineering', 'in_progress'),
  ('no-rows', 'prompting', null),
  ('no-source-lessons', 'context', null);
-- cases END

-- One learner per case, plus the extra fixtures.
create temp table remap_learners as
select name, gen_random_uuid() as id
from (
  select case_name as name from remap_case_expect
  union select 'graduate' union select 'graduate-before-064' union select 'pins'
  union select 'already-moved' union select 'large-checkpoint'
) n;

insert into command.course_learners (id, name, email, passcode_hash, created_at, graduated_at)
select id, 'Remap ' || name, 'remap-' || name || '@handprotocol.org', 'x', '2026-01-01T00:00:00Z',
  case when name = 'graduate-before-064' then timestamptz '2026-03-01T00:00:00Z' end
from remap_learners;

insert into command.course_enrollments (learner_id, course_key, door, started_at, graduated_at)
select id, 'claude-code-101', null, '2026-01-02T00:00:00Z',
  case when name = 'graduate' then timestamptz '2026-04-01T00:00:00Z' end
from remap_learners;

-- Old rows: each carries old quiz answers; stuck rows carry a note. Rows of
-- one case are a minute apart so the latest is known.
insert into command.course_progress (learner_id, course_key, lesson_key, status, checkpoint, updated_at)
select l.id, 'claude-code-101', r.lesson_key, r.status,
  jsonb_build_object('quiz', jsonb_build_object('q1', 'a'))
    || case when r.status = 'stuck'
            then jsonb_build_object('stuck_note', 'help with ' || r.lesson_key, 'stuck_at', '2026-02-01T00:00:00Z')
            else '{}'::jsonb end,
  timestamptz '2026-02-01T00:00:00Z' + (row_number() over (partition by r.case_name order by r.lesson_key)) * interval '1 minute'
from remap_case_rows r
join remap_learners l on l.name = r.case_name;

insert into command.course_progress (learner_id, course_key, lesson_key, status, updated_at)
select id, 'claude-code-101', '08-level-up', 'complete', '2026-04-01T00:00:00Z'
from remap_learners where name in ('graduate', 'graduate-before-064');

-- A learner who already has rows under claude-code: they are never changed.
insert into command.course_progress (learner_id, course_key, lesson_key, status, updated_at)
select id, 'claude-code-101', '02-set-up', 'complete', '2026-02-01T00:00:00Z'
from remap_learners where name = 'already-moved';
insert into command.course_progress (learner_id, course_key, lesson_key, status, checkpoint, updated_at)
select id, 'claude-code', 'setup', 'in_progress', '{"known": ["mine"]}', '2026-05-01T00:00:00Z'
from remap_learners where name = 'already-moved';
insert into command.course_enrollments (learner_id, course_key, door, started_at)
select id, 'claude-code', null, '2026-05-01T00:00:00Z'
from remap_learners where name = 'already-moved';

-- Three old lessons with about 3 KB of answers each: too large to carry whole.
insert into command.course_progress (learner_id, course_key, lesson_key, status, checkpoint, updated_at)
select l.id, 'claude-code-101', k, 'complete',
  jsonb_build_object('quiz', jsonb_build_object('q1', repeat('x', 3000))), '2026-02-01T00:00:00Z'
from remap_learners l, unnest(array['05-plan-your-app', '06-build-and-iterate', '07-put-it-online']) k
where l.name = 'large-checkpoint';

-- Pins: one on a section that moved (04 fresh-sessions -> context), one that
-- did not (04 plan-mode -> prompting), one resolved.
insert into command.course_pins (learner_id, course_key, lesson_key, anchor, title, note, created_at, resolved_at)
select id, 'claude-code-101', v.lesson, v.anchor, v.title, v.note, v.created_at, v.resolved_at
from remap_learners l,
  (values
    ('04-core-skills', 'fresh-sessions', 'Fresh sessions', 'fuzzy', timestamptz '2026-02-02T00:00:00Z', null::timestamptz),
    ('04-core-skills', 'plan-mode', 'Plan mode', null, timestamptz '2026-02-03T00:00:00Z', null),
    ('02-set-up', 'install', 'Install', 'done now', timestamptz '2026-02-04T00:00:00Z', timestamptz '2026-02-05T00:00:00Z')
  ) v(lesson, anchor, title, note, created_at, resolved_at)
where l.name = 'pins';

create temp table remap_old_before as
  select learner_id, course_key, lesson_key, status, checkpoint, updated_at from command.course_progress where course_key = 'claude-code-101';

\ir ../migrations/065_course_claude_code_remap.sql

-- Statuses: every case, by the same table as core.mergeLegacyStatuses.
do $$
declare r record; got text;
begin
  for r in select e.*, l.id from remap_case_expect e join remap_learners l on l.name = e.case_name loop
    select status into got from command.course_progress
      where learner_id = r.id and course_key = 'claude-code' and lesson_key = r.module;
    if got is distinct from r.expect then
      raise exception 'case %: % is %, expected %', r.case_name, r.module, coalesce(got, 'no row'), coalesce(r.expect, 'no row');
    end if;
  end loop;
end $$;

do $$
declare cp jsonb; n integer;
begin
  -- No module without old lessons gets a row, and moved sections start nothing.
  select count(*) into n from command.course_progress p join remap_learners l on l.id = p.learner_id
    where p.course_key = 'claude-code' and p.lesson_key in ('context', 'connectors', 'skills', 'subagents');
  if n <> 0 then raise exception '% rows under modules with no old lessons', n; end if;

  -- The old rows sit under legacy; old quiz answers are not promoted.
  select checkpoint into cp from command.course_progress p join remap_learners l on l.id = p.learner_id
    where l.name = 'three-all-complete' and p.course_key = 'claude-code' and p.lesson_key = 'build-the-app';
  if cp ? 'quiz' then raise exception 'old quiz answers were promoted: %', cp; end if;
  if (select count(*) from jsonb_object_keys(cp -> 'legacy')) <> 3 then raise exception 'legacy holds %', cp -> 'legacy'; end if;
  if cp #>> '{legacy,06-build-and-iterate,status}' <> 'complete' or cp #> '{legacy,06-build-and-iterate,checkpoint,quiz}' is null then
    raise exception 'legacy entry incomplete: %', cp;
  end if;
  if (select updated_at from command.course_progress p join remap_learners l on l.id = p.learner_id
        where l.name = 'three-all-complete' and p.course_key = 'claude-code' and p.lesson_key = 'build-the-app')
     <> timestamptz '2026-02-01T00:03:00Z' then
    raise exception 'updated_at is not the latest old row';
  end if;

  -- Stuck carries the latest stuck note.
  select checkpoint into cp from command.course_progress p join remap_learners l on l.id = p.learner_id
    where l.name = 'two-complete-and-stuck' and p.course_key = 'claude-code' and p.lesson_key = 'start-here';
  if cp ->> 'stuck_note' <> 'help with 01-what-is-claude-code' or cp ->> 'stuck_at' is null then
    raise exception 'stuck note not carried: %', cp;
  end if;
  select checkpoint into cp from command.course_progress p join remap_learners l on l.id = p.learner_id
    where l.name = 'two-both-complete' and p.course_key = 'claude-code' and p.lesson_key = 'start-here';
  if cp ? 'stuck_note' then raise exception 'a stuck note on a row that is not stuck: %', cp; end if;

  -- Too large: statuses and times kept, old checkpoints left out, under the caps.
  select checkpoint into cp from command.course_progress p join remap_learners l on l.id = p.learner_id
    where l.name = 'large-checkpoint' and p.course_key = 'claude-code' and p.lesson_key = 'build-the-app';
  if cp #>> '{legacy,05-plan-your-app,status}' <> 'complete' or cp #> '{legacy,05-plan-your-app,checkpoint}' is not null then
    raise exception 'large checkpoint not slimmed: %', left(cp::text, 200);
  end if;
  if octet_length(cp::text) > 4096 then raise exception 'slim checkpoint is % bytes', octet_length(cp::text); end if;

  -- A learner's rows already under claude-code are left alone.
  select checkpoint into cp from command.course_progress p join remap_learners l on l.id = p.learner_id
    where l.name = 'already-moved' and p.course_key = 'claude-code' and p.lesson_key = 'setup';
  if cp <> '{"known": ["mine"]}'::jsonb then raise exception 'an existing claude-code row changed: %', cp; end if;
  if (select status from command.course_progress p join remap_learners l on l.id = p.learner_id
        where l.name = 'already-moved' and p.course_key = 'claude-code' and p.lesson_key = 'setup') <> 'in_progress' then
    raise exception 'an existing claude-code status changed';
  end if;
  if (select started_at from command.course_enrollments e join remap_learners l on l.id = e.learner_id
        where l.name = 'already-moved' and e.course_key = 'claude-code') <> timestamptz '2026-05-01T00:00:00Z' then
    raise exception 'an existing claude-code enrollment changed';
  end if;

  -- Enrollments: everyone, same start; nobody loses a graduation.
  select count(*) into n from command.course_enrollments e join remap_learners l on l.id = e.learner_id
    where e.course_key = 'claude-code';
  if n <> (select count(*) from remap_learners) then raise exception '% of % enrolled in claude-code', n, (select count(*) from remap_learners); end if;
  if exists (select 1 from command.course_enrollments e join remap_learners l on l.id = e.learner_id
        where e.course_key = 'claude-code' and l.name <> 'already-moved' and e.started_at <> timestamptz '2026-01-02T00:00:00Z') then
    raise exception 'started_at not kept';
  end if;
  if (select graduated_at from command.course_enrollments e join remap_learners l on l.id = e.learner_id
        where l.name = 'graduate' and e.course_key = 'claude-code') is distinct from timestamptz '2026-04-01T00:00:00Z' then
    raise exception 'the graduate lost the graduation';
  end if;
  if (select graduated_at from command.course_enrollments e join remap_learners l on l.id = e.learner_id
        where l.name = 'graduate-before-064' and e.course_key = 'claude-code') is distinct from timestamptz '2026-03-01T00:00:00Z' then
    raise exception 'the graduate from before 064 lost the graduation';
  end if;

  -- Pins: the moved section goes to context, the others to the lesson map.
  if (select string_agg(lesson_key || '#' || anchor || ':' || coalesce(note, '') || ':' || (resolved_at is not null)::text, ' ' order by anchor)
        from command.course_pins p join remap_learners l on l.id = p.learner_id
        where l.name = 'pins' and p.course_key = 'claude-code')
     <> 'context#fresh-sessions:fuzzy:false setup#install:done now:true prompting#plan-mode::false' then
    raise exception 'pins: %', (select string_agg(lesson_key || '#' || anchor, ' ') from command.course_pins p
      join remap_learners l on l.id = p.learner_id where l.name = 'pins' and p.course_key = 'claude-code');
  end if;
  if (select created_at from command.course_pins p join remap_learners l on l.id = p.learner_id
        where l.name = 'pins' and p.course_key = 'claude-code' and p.anchor = 'fresh-sessions') <> timestamptz '2026-02-02T00:00:00Z' then
    raise exception 'pin created_at changed';
  end if;

  -- Old rows untouched; events not copied.
  if exists (select learner_id, course_key, lesson_key, status, checkpoint, updated_at from command.course_progress where course_key = 'claude-code-101'
             except select * from remap_old_before)
     or exists (select * from remap_old_before
             except select learner_id, course_key, lesson_key, status, checkpoint, updated_at from command.course_progress where course_key = 'claude-code-101') then
    raise exception 'old claude-code-101 rows changed';
  end if;
  if exists (select 1 from command.course_events e join remap_learners l on l.id = e.learner_id) then
    raise exception 'events were written';
  end if;
end $$;

-- A second run changes nothing.
create temp table remap_after_first as
  select 'progress' as t, learner_id, course_key, lesson_key, status || ' ' || coalesce(checkpoint::text, '') || ' ' || updated_at::text as v
    from command.course_progress where course_key = 'claude-code'
  union all
  select 'pins', learner_id, course_key, lesson_key || '#' || anchor, coalesce(title, '') || coalesce(note, '') || created_at::text || coalesce(resolved_at::text, '')
    from command.course_pins where course_key = 'claude-code'
  union all
  select 'enrollments', learner_id, course_key, '', coalesce(door, '') || started_at::text || coalesce(graduated_at::text, '')
    from command.course_enrollments where course_key = 'claude-code';

\ir ../migrations/065_course_claude_code_remap.sql

do $$
begin
  if exists (
    (select 'progress' as t, learner_id, course_key, lesson_key, status || ' ' || coalesce(checkpoint::text, '') || ' ' || updated_at::text as v
       from command.course_progress where course_key = 'claude-code'
     union all
     select 'pins', learner_id, course_key, lesson_key || '#' || anchor, coalesce(title, '') || coalesce(note, '') || created_at::text || coalesce(resolved_at::text, '')
       from command.course_pins where course_key = 'claude-code'
     union all
     select 'enrollments', learner_id, course_key, '', coalesce(door, '') || started_at::text || coalesce(graduated_at::text, '')
       from command.course_enrollments where course_key = 'claude-code')
    except select * from remap_after_first
  ) or (select count(*) from command.course_progress where course_key = 'claude-code')
       + (select count(*) from command.course_pins where course_key = 'claude-code')
       + (select count(*) from command.course_enrollments where course_key = 'claude-code')
       <> (select count(*) from remap_after_first) then
    raise exception 'a second run of 065 changed something';
  end if;
end $$;

select 'course remap acceptance passed' as result;
rollback;
