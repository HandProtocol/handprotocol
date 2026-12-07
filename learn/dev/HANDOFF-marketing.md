# Handoff: HAND Learn digital marketing track · 2026-12-07

**Status:** built on branches, nothing merged, deployed or applied. Learn `feat/learn-marketing` at aa91febff (1073 pass, 0 fail, 1 skipped; `--check` clean). Kohsi `feat/learn-invite` at 9c2ff4b (record 0215). **Next: M8 and M9 when koH says go.**

## Start here

1. This file.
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

## Decisions by koH (2026-12-06)

- HAND is public goods: lessons, practice quizzes, sources and review decisions are open. Through the API: identity, the certification exam, certificates, suggestions, what a learner shows an employer, invites.
- Metrics: no gating lessons to count readers. Publish outcome counts (certified, verified, suggestions taken, freshness).
- Reading never locks.
- No referrals, no rewards, no learner-to-friend invites. Invites come from admins and Kohsi only. Never say refer, referral, reward, earn or bonus in Learn copy.
- No postal address in invite mail: it is a free course; HAND's address is handprotocol.org.
- Focus: teach the basics; human help only within the windows operating funds allow (hence the help switch).
- HAND makes its own certification: a certificate of completion, never "accredited" or "licensed". It comes from a separate certification exam (not built), not from course 2's final quiz.

## Next: M8 and M9 (start when koH says go)

Defaults to use unless koH changes them: HAND coaches review suggestions; one reviewer for wording, two for a factual or legal claim; an AI first pass may check that a source says what a suggestion claims, a person always decides.

- **M8, versions and the public counts page.** Each chapter's version and "checked on" date (every course 2 chapter's first line is `<!-- checked: 2026-12-06 -->`), a change list per chapter, a build check that fails when a chapter is older than 6 months, and a public page of plain counts with no names.
- **M9, Suggest a change.** A button on every section; a source is required; a public queue; a named reviewer accepts or declines with a written reason, and both stay public; an accepted change lands as a commit, bumps the version and date and shows in the change list. People who use GitHub may send a pull request to the same queue. Needs a migration (070 or the next free number; check every branch first: `git ls-tree` over branches, as 062 and 068 are taken by other branches).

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
