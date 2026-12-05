# Notes on the Sovereign module draft (2026-12-05)

## What is here

- `sovereign.html`: the module fragment. Five pinned sections, one checkpoint with six
  questions and four checklist items, the Complete button and `data-lesson-done`.
  Section ids: `where-your-words-go`, `what-it-costs`, `legal-exposure`, `local-path`,
  `understand-the-machine` (none collide with an id in `learn/content/`).
- `baseline-question.json`: one entry in the shape of `learn/content/claude-code/baseline.json`
  (id `b5s`, module `sovereign`).
- `achievements.json`: three entries under the key `sovereign`; passes
  `validateAchievements` against a stub course with that module.
- `SOURCES.md`: every policy, legal, cost-structure and hardware claim with its URL and a
  quoted line.

## Checks run on the draft

- `parseFragment` (learn/lib/fragment.mjs): no errors; 5 sections, 6 quiz questions, 4 checks.
- Copy rules: no em dash or double hyphen in prose, no `data-door`, no model name (the course's
  MODEL regex), no price (PRICE regex), the word "client" never appears.
- Not run: the full build and test suite with the module wired in (wiring is out of scope).

## Time estimate

About 4,500 words including tables and the checkpoint: roughly 22 minutes of reading.
Doing: the training setting (3 min), `/usage` and a limit (5 min), the five questions
(5 min), the local model download and offline test (10 to 15 min, depends on the
connection), looking up memory (3 min). Total about 40 to 45 minutes. The intro says
"about 40 minutes".

## Decisions

- Title kept as the working title, "Sovereign: your data, your costs, your machine".
  The checkpoint heading is "In charge of your data". Section 3's heading is "Before
  customer data goes in" (friendlier than "Legal exposure"; the id stays `legal-exposure`).
- A short callout defines "sovereign" as data sovereignty only. No movement is named.
- No watch-along link: the AI LABS tutorial used by the other modules was not checked
  for a matching chapter and most likely has none.
- Section 1's table gives retention in plain words ("up to five years", "about 30 days").
  These are durations, not prices.
- Section 2 names plan types (Pro, Max, Team, Enterprise) because Anthropic's own pages do;
  these are plan names, not model names, and pass the course regex.
- The worked example in section 2 (Rosa and Dev's bakery) is invented and labeled as an
  example; it states no fact about a real business.
- Lawyers are the worked example in the confidentiality part because their bodies have
  published on AI directly. The Texas opinion was added for the Texas audience. Therapists
  and accountants get one sentence: check your own professional body. No source was
  fetched for those professions.
- For the local step, Ollama is the main path (simplest install on all three systems) and
  Jan the no-terminal alternative. LM Studio was left out: it is free but not open source.
  Tools whose names would trip the model-name regex were avoided.
- The offline test (turn Wi-Fi off and get an answer) is the "done when", because it
  proves nothing left the machine and it also catches a cloud model picked by mistake.
- "Can Claude Code use a local model?" says no in a supported way, quoting the gateway
  page, and mentions that some local tools offer a shortcut anyway (Ollama's
  `ollama launch claude`) without naming the command, so the course neither teaches it
  nor pretends it does not exist.

## Unverified or softened (please check before publishing)

1. **Archived copies, not live pages**: hhs.gov (two pages), ftc.gov (two pages) and the
   ABA Opinion 512 PDF returned HTTP 403 (or 404 for one FTC URL) to automated readers
   today. The Internet Archive copies listed in SOURCES.md (snapshots from 2025-12-31 to
   2026-01-01) were read instead. A person should open the live pages in a browser and
   confirm the quoted lines still stand.
2. **Training setting path**: described generically (your name or initials, Settings,
   the privacy section, a switch about improving Claude). Anthropic's pages give the URL
   `claude.ai/settings/data-privacy-controls` and call it "Model Improvement"; the exact
   on-screen labels were not seen (no signed-in browser). Whether Team or Enterprise
   members see the switch at all is not confirmed; the fragment says "you may not see
   this switch".
3. **BAA and personal plans**: Anthropic's BAA article covers commercial products only and
   lists the API and Enterprise; it does not say in so many words "no BAA on personal
   plans". The fragment says the BAA is offered "only for certain business services ...
   not for personal plans", which is the plain reading. Team plans are not mentioned in
   the article either way; the fragment does not claim Team is covered.
4. **Task Manager path**: "right-click Start to find it" is from general knowledge (the
   Start right-click menu lists Task Manager); the Microsoft pages fetched cover the
   Performance tab and the GPU memory terms, not how to open Task Manager.
5. **Local model strengths and limits** (section 4) are an editorial judgement, not a
   sourced claim. Kept general on purpose.
6. **Hardware table** (section 5) is derived from the Hugging Face arithmetic and Jan's
   own guidance, rounded. The gaming PC row (13 or 14 billion on a 12 GB card) is
   arithmetic (14 × 0.5 = 7 GB plus working room), not a quoted figure.
7. **"About 10 GB of free disk space"** for the try-it step is derived: Ollama asks for
   at least 4 GB for the install on Windows, plus a few GB for a small model.
8. **"This area of law is young"** (copyright) is editorial; the Copyright Office's
   report is guidance, not a court ruling.
9. **Retention numbers may change**: Anthropic's privacy policy changed in September 2026
   and the data-usage page lists newer plan names (Ultra). Re-check section 1 before
   each publish.

## Open questions for koH or the wiring agent

- Module key: the draft assumes `sovereign`. If another key is chosen, change it in
  `baseline-question.json` and `achievements.json`.
- Placement is right after `connectors`. When wiring: `claude-code-course.test.mjs` hard
  codes ORDER (add the key) and asserts every module except `start-here` has a `watch`
  link, so either find a chapter or allow `watch: null` for this module in that test.
  `testOut` should be true (six quiz questions).
- `baseline.json`'s intro says "Nine quick questions"; with this one added it becomes ten.
- Does HAND want a HAND-contact line in section 3 (as setup.html does for cost), for
  example "Unsure about the five questions? Ask your HAND contact"? Left out so as not to
  promise legal help HAND does not give.
- Should the course link the Texas Attorney General's page directly for Texas owners?
  The draft names the law but links nothing in section 3, to keep the page calm; links
  are in SOURCES.md.

## Wired in (2026-12-05)

- Key `sovereign`, right after `connectors`: Module 5 of 9 once the welcome lost its number.
  Loops stays the final, graduation module.
- Registry: 45 minutes ("About 40 to 45 minutes"), `testOut: true`, and
  `watchNone` with the reason the video has no chapter for it (the registry check now
  wants `watch` or `watchNone` on every numbered module of a course that follows a video).
- Baseline question `b5s` sits after `b5` (connectors); the intro now counts itself with
  `{{Question_count}}` ("Ten quick questions").
- The three achievements follow `connectors` in `achievements.json`.
- Start here's time line names Sovereign 45 and the course total is about eight hours
  (the home chip says "About 8 hours").
- These notes and `sovereign.sources.md` live beside the fragment; the build skips
  `<module>.sources.md` and `<module>.notes.md` and never serves them.
- Still open from above: the live-page checks (1), the on-screen labels (2), the
  HAND-contact line and the Texas link questions.
