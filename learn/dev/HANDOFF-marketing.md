# Handoff: Learn with HAND digital marketing track · 2026-12-07

**Status (2026-12-07):** built on branches. Nothing is merged or deployed, and no migration is applied. Learn `feat/learn-marketing` at 49eea27ea (M8 done, 1098 pass, 0 fail; `--check` clean). Kohsi `feat/learn-invite` at 9c2ff4b (record 0215). koH said go on M8 and M9 on 2026-12-07. **Next: build M9. The design is settled (see "M9: settled design"). No M9 code is written yet.**

## Start here

1. This file. The M9 design below is settled: build it, do not re-plan it.
2. The plan: `~/.claude/plans/hand-learn-digital-marketing-invites-2026-12-06.md`. The "Direction, revised" section overrides older text below it.
3. What each phase built: `learn/dev/REPORT-marketing-m1-m2.md` (covers M1, M2, M2b, M4).
4. The engine underneath: `learn/dev/README.md`, and the engine plan `~/.claude/plans/lets-work-our-learning-resilient-melody-of-df28c21d-93e5-4cd1-a213-2263335b8d58.md`.

## Where things are

| What | Where |
|---|---|
| Learn worktree | `~/Documents/handprotocol-learn-marketing`, branch `feat/learn-marketing`, cut from `feat/learn-engine` at efcf94599 |
| Kohsi worktree | `~/Documents/handprotocol/kohsi/.claude/worktrees/learn-invite`, branch `feat/learn-invite` |
| Course 1 | `learn/content/marketing-basics/` (9 modules, ~90 min), drafts and sources in `learn/drafts/marketing-basics/` |
| Course 2 | `learn/content/marketing-pro/` (15 chapters, ~12 h, `requires: marketing-basics`), brief, reports and sources in `learn/drafts/marketing-pro/` |
| Migration | `command/supabase/migrations/069_course_access_invites.sql`: clearances, invites, invite blocks, `email_verified_at`, `cert_id`, `course_help`. Ran twice on local `postgres:17` after 042/057/064/066/067. Not applied anywhere real |
| Invites | `netlify/functions/_learn-invites.js` (`createInvite`, `publicReason`); pages `/learn/join/`, `/learn/join/stop/` |
| Kohsi door | `kohsi_invite` in `learn-api.js`; Kohsi tool `src/learn/kohsi.mjs` (`learn_invite`) |

## Built

| Phase | What | Commit |
|---|---|---|
| M1 | A course may require another; clearances; the coach's Give clearance / Take back. Reading never locks: only enrolment, saved progress, baseline, quiz grading and graduation are gated | 402bb96ea |
| M2 | Admin invites: one address, one single-use link, 14 days, renew not duplicate, 15 emails a day, one per address per 30 days, permanent stop link, footer "HAND Protocol · handprotocol.org · a free course" | 091bd425f |
| M2b | Help switch: open or paused on the coach page; every promise of human help has two versions; unknown shows paused; one digest on reopen; a build guard | 828eb8a9f |
| M4 | "Invite Tom" through Kohsi: asks for the address, reads it back, a tap sends it through Learn's door | Learn 32f43887b, Kohsi 9c2ff4b |
| M5 | Course 1 written, wired as a draft course | 76cbdc19d, fa6ebac95 |
| M6 (content) | Course 2 written by two writers, fact-checked by a reviewer (27 confirmed, 5 softened, 4 fixed), wired as a draft course | aa91febff |
| M8 | Chapter versions, change lists, the six-month freshness guard and the open numbers page (details below) | 49eea27ea |

### M8 as built

- `versioned: true` in the registry (marketing-basics and marketing-pro). Every chapter's first line is `<!-- checked: YYYY-MM-DD -->` (course 1 got 2026-12-06, the date in its REPORT). `learn/content/<course>/changes.json` holds `{ <module>: [{ version, date, what, suggestion? }] }`, oldest first. Rules are in `learn/lib/versions.mjs` (`validateChanges`).
- The build (`buildOutputs(root, reg, { today })`) fails when a chapter was checked more than 6 months ago (`freshUntil`), and the error says what to do. **First failure: 2027-06-07.** No page output depends on the day the build runs.
- Each chapter page shows a line under its title (Version N · Checked against its sources on … · What changed) and a `#chapter-changes` list before the lesson nav, linking to the file's GitHub history. The checked comment is taken out of the page.
- `/learn/numbers/` (the slug `numbers` is reserved) lists live courses only. The course home footer links to it. Counts come from the `numbers` action in `netlify/functions/_learn-numbers.js`: accounts, and started/finished for each live course. They are HEAD counts (`sb(path, { count: true })`), cached 5 minutes, 120 per network every 10 minutes (fail open). A count that cannot be read shows "not available". A freshness table appears only for live versioned courses, so it stays empty until the marketing courses go live.
- The fake PostgREST now answers HEAD + `count=exact` with `Content-Range`. Tests: `learn/tests/versions.test.mjs` (23), plus 2 in `client.test.mjs`.
- Seen in a browser at 1280 and 390 (served `web/` by hand, not the full stack).

### Analytics, terms and about (branch `feat/learn-analytics-site`, 2026-12-11)

- Time per lesson section (IntersectionObserver, paused when hidden) plus view, goal_done and stuck go by `sendBeacon` to `netlify/functions/learn-beacon.js`, which forwards to Kohsi `POST {KOHSI_HAND_URL}/v1/hand/events` (Bearer `HAND_SIGNUP_KEY`) and stores nothing. Either env unset: 204, logged once.
- Readers are anonymous totals (no cookie, no id). A signed-in learner's email goes along only after they tick the unticked box (sign-up, join, signed-in card, review list). The choice lives in the device store (`store.shareTime`, per account) and goes to Kohsi as `optIn` when it changes; no migration.
- `/learn/terms/` (a draft: a lawyer must read it) and `/learn/about/` (sources, versions and change log built from the chapters, live versioned courses only). Every footer links both. A build check fails if either names an AI model; `about-terms.test.mjs` checks every other page outside the coding-tool courses.

### Using AI, the basics (branch `feat/ai-basics`, 2026-12-11)

- koH: the core course is tool-agnostic and certifies basic use of AI; a Claude route, then a ChatGPT route, come after it. It never names a product or model (the deny list in `lib/about.mjs` applies in full, every mode, source titles too).
- Written as nuggets: `learn/content/ai-basics/<module>/<n>-<slug>.md`, one idea, 2 to 3 minutes, one Try it and one check each, 5 to 8 per module. Format and rules are in the header of `learn/lib/nuggets.mjs`. Registry flag `nuggets: true` (needs `versioned: true`).
- The build makes the chapter fragment `learn/content/ai-basics/<module>.html` from the nuggets (Standard text only; committed, on `outputs.made`, checked by `--check`, never edit it by hand) and `web/learn/ai-basics/nuggets.json` (Standard, Simple, Advanced; a missing mode is null and the reader falls back to Standard).
- Each nugget may carry an optional `::: takeaway` (one line). In nuggets.json it is a `takeaway` string, present only when written (still `"v": 1`); the chapter page shows it as "To remember:". The Kohsi player does not show it yet.
- The build checks the answer key across a module: no position holds over half the right answers, and the right choice is the strictly longest in no more than a third (`answerKeyProblems`).
- Module 1 `start-talking` (7 nuggets) is written and sourced; the course is `draft`. v7 (2026-12-11) took in a fact-check, a teaching review, simulated learners and a UI review; keep-private is part 3, before any part asks you to paste real text. The HTML pages show Standard only: no mode switch in the pages yet.
- Tests: `learn/tests/ai-basics.test.mjs`.

## Decisions by koH (2026-12-06)

- HAND is public goods: lessons, practice quizzes, sources and review decisions are open. Through the API: identity, the certification exam, certificates, suggestions, what a learner shows an employer, invites.
- Metrics: no gating lessons to count readers. Publish outcome counts (certified, verified, suggestions taken, freshness).
- Reading never locks.
- No referrals, no rewards, no learner-to-friend invites. Invites come from admins and Kohsi only. Never say refer, referral, reward, earn or bonus in Learn copy.
- No postal address in invite mail: it is a free course; HAND's address is handprotocol.org.
- Focus: teach the basics; human help only within the windows operating funds allow (hence the help switch).
- HAND makes its own certification: a certificate of completion, never "accredited" or "licensed". It comes from a separate certification exam (not built), not from course 2's final quiz.

## Next: M9 (koH said go 2026-12-07)

Defaults to use unless koH changes them: HAND coaches review suggestions; one reviewer for wording, two for a factual or legal claim; an AI first pass may check that a source says what a suggestion claims, a person always decides.

- **M8, versions and the public counts page.** Each chapter's version and "checked on" date (every course 2 chapter's first line is `<!-- checked: 2026-12-06 -->`), a change list per chapter, a build check that fails when a chapter is older than 6 months, and a public page of plain counts with no names.
- **M9, Suggest a change.** A button on every section; a source is required; a public queue; a named reviewer accepts or declines with a written reason, and both stay public; an accepted change lands as a commit, bumps the version and date and shows in the change list. People who use GitHub may send a pull request to the same queue. Needs a migration (070 or the next free number; check every branch first: `git ls-tree` over branches, as 062 and 068 are taken by other branches).

### M9: settled design (build this)

- **Migration `070_course_suggestions.sql`.** The number is free: checked `git ls-tree` over every branch and the migration folders of every worktree on 2026-12-07. Follow 069's style and `migration-069.test.mjs`: additive, `if not exists`, RLS on with no policy, revoke from anon/authenticated, grant to service_role.
  - `course_suggestions`: `id bigint generated always as identity` (the public number), `course_key`, `lesson_key`, `section_id` (null ok), `section_title` (≤200), `kind` in (`wording`, `fact`), `current_text` (≤2000, null ok), `proposed` (1–4000), `reason` (1–2000), `source_url` (required, `^https?://`, ≤500), `source_note` (≤500), `learner_id` (fk, on delete set null, never shown publicly), `status` in (`open`, `accepted`, `declined`) default open, `created_at`, `decided_at`. Index on (status, created_at desc) and (learner_id, created_at).
  - `course_suggestion_reviews`: `suggestion_id` (fk, cascade), `reviewer` (1–80), `verdict` in (`accept`, `decline`), `reason` (1–1000, required), `created_at`. Unique on (suggestion_id, lower(reviewer)).
- **Rule.** Wording needs 1 accept and a fact or legal claim needs 2 accepts from different reviewer names. One decline (with its reason) closes it. Reviews only go on open suggestions (409 otherwise). Set status with a PATCH filtered `status=eq.open`. Reviewer names are typed by hand on the coach page (the coach page has one shared password, so "two reviewers" is honour-based for now; say so in the report). No AI first pass (credits are low).
- **Actions** (new `netlify/functions/_learn-suggestions.js`, wired in `learn-api.js`):
  - `suggest` needs a session and works only on versioned courses. It checks that the lesson and section exist (`_learn-lessons.json` has the sections). Limits: 5 a day per learner, and a site-wide daily cap that fails closed. A best-effort Telegram line to the activity topic through `alertSlot`/`deliverAlert`.
  - `suggestions` is public and needs no session. It returns the newest 200 (optional course/status filter) with their reviews. No learner id, name or email. Memo about 60 s; per-network limit that fails open.
  - `coach_review` uses `coachAuth`. Add it to `CROSS_SITE_CHECKED`.
  - Add 069-style degradation (`needs070`), with a log line naming the file.
- **Pages.**
  - `addSectionTools` adds a "Suggest a change" button (`data-suggest`) on sections of versioned courses only.
  - A `<dialog>` suggest modal on those chapter pages, modelled on `stuckModal`/`initStuck`. Signed out, it offers "Create a free account". Fields: kind radio, what it says now, what it should say, why, source link (required), and which part of the source.
  - The `#chapter-changes` note links to the queue.
  - A new public page `/learn/suggestions/` (reserve the slug `suggestions`, and update registry.test plus the page counts in build.test/build-multi.test). It lists open, accepted and declined suggestions with reviews and reasons, and says that a GitHub pull request is reviewed by the same rules.
  - `registry.js` gets `landed: { <n>: { course, module, version, date } }` from changes.json entries that carry `suggestion`, so the queue can show "Landed in version N".
  - The coach page gets a Suggestions panel: open items, with Accept/Decline, a reason and a reviewer name (remembered in localStorage).
  - The numbers action and page add suggestion counts (open, accepted, declined) and the landed count.
- **Landing an accepted change** stays a person's commit. Add `learn/scripts/add-change.mjs <course> <module> "<what>" [--suggestion N]`: it appends the next version to changes.json and sets the chapter's checked line to today.
- **Copy.** No reply times, nothing from `HELP_PROMISES` (do not use "someone at HAND" or "gets back to you"; say "a reviewer decides in the open, with a written reason"), no refer/reward/earn/bonus, no em dashes.
- **Fake backend.** Add defaults for both tables (an incrementing id) and their checks in `checkRow`.

Later, each waiting on koH: M10 private exam (bank in the database, never in git; random draw, timed, wait between tries; human review of the 90-day plan optional, only while help is open), M11 certificate v2 (knowledge versions on it, current or behind, Open Badges 3.0 / Verifiable Credential export, a learner-made share link), M12 employer cohorts and role profiles (lawyer's read first).

## To go live (all koH)

1. The engine first: read the two older draft courses, OK migrations 064, 066, 067, merge `feat/learn-engine`, run the switch, deploy (see the engine plan and `learn/dev/README.md`).
2. Then merge `feat/learn-marketing` and apply 069 before its code deploys.
3. `LEARN_KOHSI_KEY`: the same value on the handprotocol.org Netlify site and in `/opt/kohsi/.env`; optional `LEARN_API_URL` on the box.
4. Merge Kohsi `feat/learn-invite` (renumber its migration 0129 if `feat/app-api-payments-2` lands first), deploy by Kohsi's runbook, then turn on `settings.features.learn` for HAND's own business.

## Not verified

- No browser or local-stack journeys for any of it: coach Invite panel, clearance buttons, help panel, join pages.
- Kohsi: tested against fakes only; its full `npm test` was stopped at 20 minutes (its failures were docs lint already failing on main, links from a worktree, and one path-dependent server test).
- Still soft in course 2: carrier registration for business texting, Meta's restricted ad categories, EU and Canadian law for customers abroad, Bing and Apple listings, the "24 states" privacy count (one tracker). Course 1: texting consent wording (the FCC page was blocked).

## Traps

- Stage by path. Other sessions work in `~/Documents/handprotocol` and `~/Documents/handprotocol-learn`; never touch them from here.
- The style guide `learn/content/GRAMMAR.md` exists only uncommitted in `~/Documents/handprotocol-learn` (another session's). Read it there; do not copy it in.
- Subagents cannot write report files (the harness refuses); have them return the report as text and write it yourself.
- Tests hard-code the list of real courses: adding a course means updating api-multi, build-multi, claude-code-course, switch and access tests (see fa6ebac95 and aa91febff).
- Section ids are unique per course (a Sources section is `sources-<key>`).
- Lessons must not promise human help: the help-switch build guard fails on it. Made-up prices in examples go in `QUOTED_PRICES` in `claude-code-course.test.mjs`.
- One invite test failed once and passed every run after: possibly flaky.
- Agents: at most 2 at a time, each under 300k tokens; Opus builds, Sonnet writes lessons; no Workflow runs; offline tests only, no paid API calls (credits are low). Commit lines end `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Verify

```bash
cd ~/Documents/handprotocol-learn-marketing
git status --short; git log --oneline -1          # clean, aa91febff (or this handoff's commit)
node --test learn/tests/*.test.mjs 2>&1 | grep -E "^# (pass|fail)"   # 1073 / 0
node learn/build.mjs --check
cd ~/Documents/handprotocol/kohsi/.claude/worktrees/learn-invite && node --test tests/learn-invite.test.mjs 2>&1 | grep -E "^# (pass|fail)"   # 18 / 0
```
