-- HAND Learn: the rebuilt Claude Code course (claude-code) replaces the first
-- one (claude-code-101). Copies each learner's enrollment, progress and pins
-- over to claude-code, folding old lessons into the new modules.
--
-- Insert only: no existing row is changed or removed, rows already under
-- claude-code are never touched (on conflict do nothing), and the old rows
-- stay where they are (a rollback of the site still finds them). Course
-- events are not copied. Re-runnable: run it once before the switch is
-- deployed and once after, to sweep up rows written by tabs in between.
--
-- Needs 064 (course_enrollments, the skipped status, the 16 KB checkpoint check).
--
--   enrollments  started_at, graduated_at and door kept; a graduation from
--                before 064 (course_learners.graduated_at) is kept too
--   progress     old rows grouped by (learner, new module); status by the
--                rule in learn/lib/core.js mergeLegacyStatuses:
--                  stuck if any old row is stuck;
--                  else complete only if every old lesson of the module is complete;
--                  else skipped if every old lesson has a row and each is complete or skipped;
--                  else in_progress.
--                checkpoint = { legacy: { <old lesson>: { status, updated_at, checkpoint } } }
--                plus stuck_note/stuck_at of the latest stuck old row. Old quiz
--                answers stay inside legacy (the questions changed). When the
--                legacy object is large the old checkpoints are left out and
--                only statuses and times are kept, so later saves (the API caps
--                a checkpoint at 8 KB) still fit.
--   pins         lesson_key from the section map when the section moved
--                (fresh-sessions, slash-commands, claude-md went to context),
--                else from the lesson map; everything else unchanged
--
-- The maps below are learn/courses.json's claude-code.legacy block;
-- learn/tests/migration-065.test.mjs fails when the two differ.

drop table if exists pg_temp.learn_remap_lessons;
create temp table learn_remap_lessons (old_key text primary key, new_key text not null);

drop table if exists pg_temp.learn_remap_sources;
create temp table learn_remap_sources (new_key text primary key, source_count integer not null);

drop table if exists pg_temp.learn_remap_anchors;
create temp table learn_remap_anchors (anchor text primary key, new_key text not null);

-- registry:legacy:lessons BEGIN
insert into learn_remap_lessons (old_key, new_key) values
  ('00-welcome', 'start-here'),
  ('01-what-is-claude-code', 'start-here'),
  ('02-set-up', 'setup'),
  ('03-first-conversation', 'prompting'),
  ('04-core-skills', 'prompting'),
  ('05-plan-your-app', 'build-the-app'),
  ('06-build-and-iterate', 'build-the-app'),
  ('07-put-it-online', 'build-the-app'),
  ('08-level-up', 'loop-engineering');
-- registry:legacy:lessons END

-- registry:legacy:sources BEGIN
insert into learn_remap_sources (new_key, source_count) values
  ('start-here', 2),
  ('setup', 1),
  ('prompting', 2),
  ('build-the-app', 3),
  ('loop-engineering', 1);
-- registry:legacy:sources END

-- registry:legacy:anchors BEGIN
insert into learn_remap_anchors (anchor, new_key) values
  ('fresh-sessions', 'context'),
  ('slash-commands', 'context'),
  ('claude-md', 'context');
-- registry:legacy:anchors END

-- Enrollments. Everyone in the old course is in the new one, with the same
-- start, door and graduation.
insert into command.course_enrollments (learner_id, course_key, door, started_at, graduated_at)
select
  e.learner_id,
  'claude-code',
  e.door,
  e.started_at,
  coalesce(e.graduated_at, l.graduated_at)
from command.course_enrollments e
join command.course_learners l on l.id = e.learner_id
where e.course_key = 'claude-code-101'
on conflict (learner_id, course_key) do nothing;

-- Progress.
insert into command.course_progress (learner_id, course_key, lesson_key, status, checkpoint, updated_at)
select
  g.learner_id,
  'claude-code',
  g.new_key,
  g.status,
  (case when octet_length(jsonb_build_object('legacy', g.legacy_full)::text) <= 4096
        then jsonb_build_object('legacy', g.legacy_full)
        else jsonb_build_object('legacy', g.legacy_slim) end)
    || (case when g.status = 'stuck'
             then jsonb_strip_nulls(jsonb_build_object(
                    'stuck_note', g.stuck_checkpoint -> 'stuck_note',
                    'stuck_at', g.stuck_checkpoint -> 'stuck_at'))
             else '{}'::jsonb end),
  g.updated_at
from (
  select
    p.learner_id,
    m.new_key,
    case
      when bool_or(p.status = 'stuck') then 'stuck'
      when count(*) filter (where p.status = 'complete') = s.source_count then 'complete'
      when count(*) = s.source_count and bool_and(p.status in ('complete', 'skipped')) then 'skipped'
      else 'in_progress'
    end as status,
    max(p.updated_at) as updated_at,
    jsonb_object_agg(p.lesson_key, jsonb_build_object(
      'status', p.status, 'updated_at', p.updated_at, 'checkpoint', p.checkpoint)) as legacy_full,
    jsonb_object_agg(p.lesson_key, jsonb_build_object(
      'status', p.status, 'updated_at', p.updated_at)) as legacy_slim,
    (array_agg(p.checkpoint order by p.updated_at desc) filter (where p.status = 'stuck'))[1] as stuck_checkpoint
  from command.course_progress p
  join learn_remap_lessons m on m.old_key = p.lesson_key
  join learn_remap_sources s on s.new_key = m.new_key
  where p.course_key = 'claude-code-101'
  group by p.learner_id, m.new_key, s.source_count
) g
on conflict (learner_id, course_key, lesson_key) do nothing;

-- Pins. Two old pins can land on the same (module, section) only if the
-- same section id was in two old lessons, which the old course never had;
-- the earlier one wins.
insert into command.course_pins (learner_id, course_key, lesson_key, anchor, title, note, created_at, resolved_at)
select distinct on (p.learner_id, coalesce(a.new_key, m.new_key), p.anchor)
  p.learner_id,
  'claude-code',
  coalesce(a.new_key, m.new_key),
  p.anchor,
  p.title,
  p.note,
  p.created_at,
  p.resolved_at
from command.course_pins p
join learn_remap_lessons m on m.old_key = p.lesson_key
left join learn_remap_anchors a on a.anchor = p.anchor
where p.course_key = 'claude-code-101'
order by p.learner_id, coalesce(a.new_key, m.new_key), p.anchor, p.created_at
on conflict (learner_id, course_key, lesson_key, anchor) do nothing;

drop table if exists pg_temp.learn_remap_lessons;
drop table if exists pg_temp.learn_remap_sources;
drop table if exists pg_temp.learn_remap_anchors;
