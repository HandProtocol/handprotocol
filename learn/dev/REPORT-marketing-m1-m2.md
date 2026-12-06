# Marketing track, phases M1 and M2 (2026-12-06)

Branch `feat/learn-marketing`, cut from `feat/learn-engine` at efcf94599. Nothing merged, deployed or applied.

| Commit | What |
|---|---|
| 402bb96ea | M1: a course may require another; clearances; the coach's Give clearance; migration 069 |
| 091bd425f | M2: invites from HAND; `/learn/join/` and `/learn/join/stop/`; the coach's Invite panel |
| 76cbdc19d | Drafts of the `marketing-basics` lessons (`learn/drafts/marketing-basics/`) |
| fa6ebac95 | `marketing-basics` in the registry as a draft course, built |

Tests: 964 pass before, 1019 pass after (0 fail, 1 skipped). `node learn/build.mjs --check` clean.

## Migration 069

`069_course_access_invites.sql`: `course_clearances`, `course_invites`, `course_invite_blocks`, `course_learners.email_verified_at`, `course_enrollments.cert_id`. Run twice (seeded and empty) on a throwaway `postgres:17` podman container after 042, 057, 064, 066, 067. `learn/dev/stack.sh` was not used: its Supabase image is not on this machine. Not run through PostgREST.

## Decisions by koH (2026-12-06)

- Reading never locks. Only the certification track of a gated course does: enrolment, saved progress, baseline, quiz grading, graduation.
- Invite mail needs no postal address. Footer: "HAND Protocol · handprotocol.org · a free course", then the stop link. `LEARN_POSTAL_ADDRESS` adds a line only if set.
- No referrals, no rewards, no learner invites. `invited_by` is `admin` or `kohsi`; clearance `source` is `admin` or `invite`.

## Choices made while building

- Pins and "I'm stuck" stay open on a locked course. A locked learner who signs up gets an account, no enrolment. A signed-in learner without access saves on the device only; it syncs when access opens.
- Clearances can be given only for a course that has a requirement. The coach page has no note field; the API takes one.
- A row that could not be sent keeps its token, so a link already mailed keeps working. A new token is made only when an email goes out.
- `googlemail.com` counts as `gmail.com`. Existing accounts are matched by exact lowercase email, not the normalised form.
- An admin invite with clearances to an existing account grants them at once and stores a "joined" row (it carries the stop link). The 30-day rule does not apply to that access note. With no clearances, nothing is made or sent.
- A blocked address still gets a row, shown to the coach as "not sent" with no reason.

## Not verified

- No browser or local-stack journeys. No client tests for the coach Invite panel or the clearance buttons. No test for a locked check-off on the agent endpoint.

## For M4 (Kohsi)

`createInvite({ email, courseKey, clears, invitedBy: 'kohsi', inviterLabel, inviteeName })` in `netlify/functions/_learn-invites.js` returns `{ status: sent | not_sent | already_learner | invalid, reason }`. Pass `reason` through `publicReason()` before showing it: it hides a block. Also: `lockedRefusal(learner, course)` and `accessFor` in `_learn-shared.js`; `core.courseAccess`.

## Copy note

Older lessons use "earned", "earns" and "Bonus check" in their ordinary sense (claude-code-101 02 and 07, claude-code build-the-app, local-audit reviews). Left alone: the no-referral rule is about invites.

## M2b: the help switch (828eb8a9f)

`command.course_help` (in 069, single-row guard, no starting row). Coach panel "Help is open / Help is paused" with back-on date and note; `coach_help`; public `help`; the state inside `me`. Every promise of human help has an open and a paused version; unknown state shows the paused wording, but only a coach's "paused" holds stuck alerts. One digest on reopen. A build test fails on any promise outside the switch. "Send to a human" now reads "Send my note". 069 (with `course_help`) re-run twice on local `postgres:17` after 042/057/064/066/067, clean; the single-row guard refuses a second row. Not checked in a browser.

## M4: invites from Kohsi (Learn 32f43887b; Kohsi 9c2ff4b on `feat/learn-invite`, record 0215)

Learn: `kohsi_invite`, server to server, header `x-learn-kohsi-key` against `LEARN_KOHSI_KEY`; 5 wrong keys an hour per network, 30 invites an hour site-wide, any `Origin` refused. Kohsi: `learn_invite` tool, team side only, behind `settings.features.learn`; it asks for the address, reads it back, stores a proposal, and a tap sends it through Learn. Kohsi migration 0129 widens the proposal action check (another branch also holds a 0129: recheck at merge). Env: `LEARN_KOHSI_KEY` on Netlify and on the box, optional `LEARN_API_URL`. Tested against fakes only; Kohsi's full `npm test` was not run to the end.
