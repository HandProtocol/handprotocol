# Mystic Hearts site: handoff

*Updated 2026-12-14. Read the top section, then `CLAUDE.md` (Current state), before touching the site.*

**State in one line:** the site is live at https://mysticheartshealing.com. Booking is at
https://book.mysticheartshealing.com/ and the collective's admin at
https://admin.mysticheartshealing.com. Payments are being set up in Stripe, and the offerings
board is built in Kohsi but not landed.

## 2026-12-28: phone speed, a real Visit link, the Fairy Ball out of search lists (branch `fix/mh-seo-speed`, on top of PR #109, NOT deployed)

- **The headline is in the first paint.** The entrance was drawn by script, so the words stayed invisible until it ran
  (largest paint 4.7 to 6.7 s on a phone in Lighthouse). It is CSS now (`.rise` in `globals.css`), with the same timing.
  Up to 60rem wide the headline does not fade in at all; on a desktop it still does. Without scripts the page now shows.
- **The film waits for the page.** `HeroVideo` adds its sources after `load`; until then the poster shows. With reduced
  motion the film is never downloaded. The poster is preloaded, in a narrow cut for tall screens
  (`hero-pergola-poster-tall.webp`, the middle of the same still: re-cut it if the poster changes).
- **Lighter first screen:** WebP logos in two sizes (the PNG stays for the structured data and the waiver page), and only
  the headline font is preloaded.
- **"Visit the land"** in the hero is a link to book.mysticheartshealing.com. A click still opens the sheet; a new-tab
  click, a crawler or a browser without scripts goes to the booking page.
- **Fairy Ball** (Nov 11) left `sitemap.xml` and `llms.txt`. Its page stays up.
- The home description is 155 characters.
- **Measured** (Lighthouse on local builds, same laptop, same hour): phone 82 before, 98 after; largest paint 4.8 s to 2.2 s.
  Desktop 97 and 97. Not tried on a real phone, Safari or Firefox.

## 2026-12-20: one H1 per page, and search tags (PR #109, NOT deployed)

- Each chapter address has its own H1 (the open chapter's title). The stage headline is the H1 only
  when no chapter is open (`Headline` in `components/mystic-hearts-page.tsx`, `FocusTitle as="h1"`).
- The spaces moved from the Organization to a `location` Place in the JSON-LD; Three Hands
  Healing's entry gained email, photo and Texas. No phone: nobody has confirmed one.
- No Event markup: Kohsi lists no gathering ahead. Add it on /gatherings/ when a real date exists.
- Share image size and alt text on every page (`components/share-image.ts`), three shorter titles,
  alt text on the coming-soon logo.
- `SKIP_INDEXNOW=1 ./scripts/publish-mhh.sh "..."` publishes without pinging Bing.

## 2026-12-18: visitor notices to HAND

koH asked for the visitor notices the other sites have. `public/assets/visit.js` (loaded by
`app/layout.tsx`) posts once per page per browser session to HAND's visit function
(`../netlify/functions/visit.js`, `SITES`), which posts "Visit · Mystic Hearts · <page>" to HAND's
Activity topic and keeps a row in `command.public_visits` (page, city, country, outside referrer; no
IP, no browser line). `/todo` never pings, and a browser that asks not to be tracked sends nothing.
`/privacy` says so ("When you open a page"). The security header already allowed `handprotocol.org`.

## 2026-12-13: the calendar and visit pages, the sky over the land, more ways to write (LIVE 2026-12-14)

On `feat/mh-book-landing`, after the landing work below. koH asked to make "come out to the land" and
the calendar more beautiful, "add some mystics", and offer more than emailing Maria.

- **The sky over the land** (`components/almanac/sky.ts`, `sky-plate.tsx`): tonight's moon drawn at its
  real phase, the next full and new moon, and the next turn of the year on a small wheel (solstices and
  equinoxes computed, Imbolc, Beltane, Lammas and Samhain on their customary days), all on the land's
  clock (America/Chicago). Worked out in the browser from the date (Meeus); checked against six known
  eclipses and full moons, all within a minute. It sits at the foot of the calendar's left page.
- **Moon marks on both calendars:** a gilt dot on a full moon, a ring on a new moon, a rubric star on a
  turn of the year, on Kohsi's breathing calendar and on the visit's day picker, added as a stylesheet
  inside each widget's shadow root (no Kohsi change). A key under each names the marks.
- **The visit has its own page:** "A day of your own / Walk the land with us." and "How a visit goes"
  in three numbered steps (choose a day, we write back, come walk the land) in place of the calendar's
  words. On a phone the steps follow the day picker.
- **Two more routes** under both the calendar and the visit: "Send us a note" (opens Say hello; from
  the visit it starts "I would like to come out to the land.") and "Email Maria" (a mailto with a
  subject). Say hello also names Maria's address under the form. The old "Something else in mind?"
  line under the calendar is gone (the routes replace it).
- **Checked** in headless Chromium at 1440x900, 1280x720 and 390x844 against a local Kohsi with the demo
  gatherings: no page errors, reduced motion stops the halo, both routes reachable by Tab, the note
  route opens Say hello with the right first line. Lint, typecheck and the build pass.
- **Published 2026-12-14** from main (PR #60) on koH's word; deploy `6b20c56f0a174cec1720da60`, the one before it
  `6b19a339628fa7f5b1ed124f`. Checked live at 1440x900 and 390x844: calendar, moon and visit days load, no errors.
- **Not checked:** a real phone, Safari, Firefox, sending a real visit request or note.
- **Words waiting on a read:** `WHATS_ON.visit`, `WHATS_ON.routes` and `SKY` in `components/copy.ts`,
  and the Wheel of the Year names (the newsletter already says "Follow the Wheel of the Year").

## 2026-12-12: the landing page as three stops, ending on the almanac (LIVE 2026-12-14)

Merged in PR #60 and published 2026-12-14.
koH asked for a landing page that feels like "coming soon" and leads into reading the book: scroll
twice and the almanac opens.
- **What it is:** the page is three screens tall and the stage stays pinned. Stop 0 is the hero as it
  was. Stop 1 is coming soon: the opening date (the line `GATHERINGS.note` already gives) and the
  newsletter as one line (same list, same consent words as Maria's box, shown in full). Stop 2 is the
  closed almanac, drawn in CSS, beside its contents; arriving there lifts the cover and opens the sheet at
  Our vision. Closing leaves the closed book on stage.
- **Code:** `components/book-stage.tsx` (the scroll hook `useBeats`, the rail, the two new stops, the
  book) and `components/book-stage.css`; `mystic-hearts-page.tsx` wraps the stage in `.run`. The scroll
  writes one number, `--p` (0 to 2), and CSS moves everything from it. A wheel or trackpad moves one stop
  per gesture (the browser's own snapping sprang back on a single notch); touch and keys use scroll snap.
- **Kept safe:** reduced motion never opens the book by itself; the stops that are not on show are inert;
  without scripts, or on a screen under 480px tall, the page is the one plain screen it was.
- **Second round, same day (koH's notes):** (1) closing the book left koH on the almanac stop with no
  visible way home, so that stop now has a "Back to the top" button beside "Open the almanac", the mark in
  the header glides home instead of loading the page again, the rail names all three stops on a wide
  screen, and its cue reads "Top" at the last stop. Closing still lands on the closed book, on purpose (koH
  likes that screen); throwing the visitor back to the top was the other option. (2) More to see while
  scrolling: the film pushes in a little with each stop, the headlines rise in word by word, the contents
  come in row by row, and the coming-soon stop has the mark stamped on and koH's words "Land under
  development. Come see us soon!" (the builder's drawing in gold line that sat under them was taken out
  on 2026-12-18 at koH's word). (3) The almanac's own bottom nav, also wrong on the live site: from 960px to about
  1170px wide the four ribbons did not fit the right half and the first was cut off at the spine. Fixed
  in `components/almanac/almanac.css` (ribbons, gaps and the door band give way; unchanged from about
  1300px up).
- **New words, waiting on a read:** `COMING_SOON` and `THE_BOOK` in `components/copy.ts`, the cover
  ("The Almanac", "Ten acres in East Austin"), the rail names (Welcome, Coming soon, The almanac), "Back
  to the top", and the names on the drawing (Main House, Gathering Yurt, The pergola, Stay yurts).
  "Almanac" was never a public word before. "First gatherings open fall 2027" sits under the headline,
  and the Fairy Ball has already happened: Maria may want that line reworded.
- **Checked** in headless Chromium at 1440x900, 1280x720, 820x1180, 390x844, 375x667 and 844x390, with
  and without reduced motion: no console errors; lint, typecheck and `next build` pass. **Not checked:** a
  real phone (touch snapping, the address bar collapsing), Safari, Firefox, and a real newsletter sign-up
  from the new field (local dev has no Kohsi key).

## 2026-12-22: /3dland/ can walk together and keep notes (branch `feat/3dland-together`, NOT live)

- `netlify/functions/land3d.mjs` gains routes under `/3dland/api/` for signed-in people only:
  `together` (who you are, and today's room for the shared walk), `notes` and note photos. Tests:
  `node --test mystichearts/netlify/tests/land3d.test.mjs` (10, run by hand; no CI job covers this folder).
- Everything is off until its env is set on the mysticheartshealing Netlify project:
  - `LAND3D_REALTIME_KEY` = the HAND Supabase project's anon key. Turns the walk on and adds the realtime
    host (WebSocket only) to the page's `connect-src`. The room name changes daily and is an HMAC of the
    session secret; the service key never reaches a browser.
  - `LAND3D_NOTES=1` after applying `command/supabase/migrations/071_land3d_notes.sql` (not applied).
  - `LAND3D_NOTE_PHOTOS=1` after making the private bucket (commented at the foot of 071).
- The page side lives in the private 3D repo (branch `feat/together`); its notes say what travels.

## 2026-12-18: a private page at /3dland/

- https://mysticheartshealing.com/3dland/ is private: the same sign-in as /todo (emailed one-time link,
  the `mh_todo` cookie, the allow-list in env `MH_TODO_PEOPLE`). Anyone else sees only a sign-in page.
  To let someone else in, add `Name:email` to `MH_TODO_PEOPLE` and republish; that also lets them into /todo.
- `netlify/functions/land3d.mjs` serves it. The page's files are **not in git and not in the public site
  folder**: `scripts/publish-mhh.sh` copies them from `LAND3D_DIR` (default
  `~/Documents/handprotocol/mystichearts/barndo/viewer`, a git-ignored folder) into the deploy as
  `land3d-files/`, bundled with that one function. Nothing under `/land3d-files/` is reachable.
- **Every publish must carry the files**, or the page goes down. The script stops when the folder is
  missing; `LAND3D_SKIP=1` publishes without the page on purpose. Publishing from a scratch worktree works
  because the default path is absolute.
- Not in the sitemap, `Disallow` in robots.txt, `X-Robots-Tag: noindex` on every answer, no link to it
  from any page. The sign-in mail for it says "private page" (`next: '3dland'` on `/api/todo/auth/request`).
- `DRAFT=name ./scripts/publish-mhh.sh` makes a test deploy at `name--mysticheartshealing.netlify.app`
  and leaves the live site alone.

## 2026-12-09: a Content-Security-Policy header; publishes now name their commit (LIVE)

Kohsi HQ warned that the site had no Content-Security-Policy and that live was a deploy with no commit.
- **Republished from a clean main** with `publish-mhh.sh` (deploy `6b19a26f1baa990f7f0e6eca`, `main@7a60e08d3`).
  Before it went out, every built page was compared with live: same visible text, same asset names; only the
  sitemap's dates differed.
- **The header** is in `public/_headers`, commit `39e802a74`, deploy `6b19a339628fa7f5b1ed124f`. It allows the
  site itself, `book.mysticheartshealing.com` (widget.js and its API), `handprotocol.org` (the Say hello
  function) and `link.waterwealthtribe.com` (the waiver form's script and frame). Checked in a browser on a
  draft and then on live: every page, the booking sheet through its day step, the calendar, the contact form
  and the waiver embed, with no blocked request.
- **Trap:** a new outside address (a script, a frame, an API the browser calls, a font or stylesheet from
  elsewhere) is blocked until it is added to that header. Change `.env.production` and `_headers` together,
  and watch the browser console for "Content Security Policy" after a publish. Images from any https address
  are allowed. **Not tested:** sending a form for real (the contact form, feedback, a booking request).

## 2026-12-04: the sheet at phone width (LIVE)

koH found three faults at about 500px. All in `components/almanac/almanac.css`, phone only except the
scroll padding; commit `e050054c5`, Netlify deploy `6b12d0727ac84226f35dbfa6`.
- **Close over the "Come out to the land" way:** the window the words scroll in started at the leaf's top,
  so scrolled words slid under Close. Below 960px it now starts 56px down, under Close.
- **"Pick a time" cut off:** the booking widget scrolls its step to the window's very top (under the fade).
  `.al-scroll` and `.al-page` carry `scroll-padding-top: 48px`.
- **A stray "x" by "IV. Gatherings":** the calendar leaf's folio (page x), alone on the one-page phone view.
  Folios no longer show below 960px; the open book on a wide screen keeps them.

## 2026-12-03: holes check; live work committed; privacy line held back (LIVE)

- **Committed:** the edits that were live but uncommitted since 2026-11-30 (the h1, the quiet open day,
  the Fairy Ball after-the-night state, /privacy Open Graph, `public/_redirects`) are now on `main`, and
  `fix/mh-single-h1`, `fix/mh-calendar-quiet-day` are merged. A publish from `main` now matches the live site.
- **/privacy** no longer says reflections and sign-ups are copied to a spreadsheet: the Google Sheet
  mirror is not connected yet. The sentence is kept as a comment in `components/feedback-copy.ts`; put it
  back when `kohsi sheet connect` has run. Published 2026-12-03 (deploy `6b11be60cc450e31e3e60548`).
- **handprotocol.org/threehandshealing/styles/** looped (a 301 to itself) since the THH rename. The rename's
  redirects (`netlify.toml`, `web/_redirects`: old paths to 3handshealing.com, the gallery to
  `/3handshealing/styles/`) are committed with this.
- **Already done, the notes below were stale:** the first publishable keys (`koordi_pk_*`) were all
  revoked 2026-11-06; the test visit request `bkg_01M82G9HYHZDMV5RX0VNFX1EP0` expired on its own.
- **Contact flow confirmed (koH):** booking and letter replies go to Maria; no hello@ inbox needed.
- **Still open, needs people:** no upcoming gatherings are listed in Kohsi (the calendar is empty); the
  Fairy Ball letter (61) waits on koH's word; Workspace DKIM is off (no `google._domainkey` TXT; Admin
  console, Gmail, Authenticate email, then add the TXT to the Netlify zone); the Google Sheet mirror.

## 2026-12-02: one h1 in the hero; an open day answers quietly (LIVE)

Published 2026-12-02 (Netlify deploy `6b103d06e0af548c65351209`), from a clean copy of this checkout's
state: local `main` (`eba8d3016`, the optional visit date, live for the first time) plus the uncommitted
edits already live since 2026-11-30, plus two fixes:

- **The hero `<h1>` holds the headline once.** The glint copy sat inside the heading, so search engines read
  the words twice on all five pages. Now a `motion.div.headline` wraps the real `<h1 className="headline-text">`
  and the glint beside it; looks the same. Branch `fix/mh-single-h1` (`19ebc8253`), pushed.
- **An open day on the calendar no longer raises a card over the month** (koH: too eager, it took away the
  feeling of checking the calendar). A day with no gathering adds one line under the month (date, open, hours,
  a link to come out to the land); a day that holds a gathering still rises as the card. Site-side styles in
  `DAY_OVERLAY_CSS`, `components/kohsi-calendar.tsx`. Branch `fix/mh-calendar-quiet-day` (`844f068d7`), pushed.

Both fixes are also in this working tree, uncommitted like the rest, so a publish from here keeps them.
Neither branch is merged to `main` yet: merge them when the uncommitted edits here are committed.
koH decided the landing page stays as it is; the scroll world and the three hero concepts in `design/`
are kept as ideas only (`design/index.html`).

## 2026-11-30: feedback page, newsletter, letters and the Fairy Ball thank-you (RESUME HERE)

**Live.** Site main `104e90795`, published 2026-11-30. Kohsi main `573ba4e`, deployed the same
day (backup taken first; migrations 0106 list unsubscribe, 0107 feedback, 0108 letters; HQ 70 pass).

- **https://mysticheartshealing.com/feedback/**: Maria's copy word for word (her 2026-11-24
  draft). Hearts are a radio group; name and email optional; checkboxes start unticked.
  `?from=fairy-ball` preselects the gathering and November 2026. Posts to Kohsi
  `POST /v1/feedback` only, never to HAND. Code: `app/feedback/`, `components/feedback/`,
  `components/feedback-copy.ts` (`SUPPORT_EMAIL` = maria@mysticheartshealing.com).
- **Newsletter boxes**: on /feedback (anchor `#newsletter`) and in the Say hello leaf, through
  `joinList` in `components/kohsi-list.ts` (double opt-in, `source` site or say_hello). Say hello
  links to /feedback. **/privacy** is a plain page; it says reflections and sign-ups are copied to
  the collective's Google Sheet, which is only true once the Sheet is connected (below).
- **Kohsi side** (records 0169 to 0172, proposed): the admin's Feedback page (CSV; staff see no
  names), the Newsletter page (roster, CSV, unsubscribe button, imports kept as known), Letters
  (write once, test to yourself, send to the list or a known batch; refuses without a postal
  address; branded with `settings.letters.brand`; block markup: image, `^^` eyebrow, `#` heading,
  `>` quote, `---` ornament, a lone link = button). One-click unsubscribe with List-Unsubscribe
  headers on every letter.
- **Mystic Hearts settings applied on the box**: `feedback` (Maria's eight kinds),
  `letters.brand`, `postalAddress` (kept on the box only, never in this public repo).
- **Checked live 2026-11-30**: a reflection (201, team emailed, stored), a newsletter sign-up
  (202), the Say hello link and box, /privacy, phone layout, no console errors; the real letter
  path to a one-person "HAND live check" batch (sent, Resend accepted), its unsubscribe page (200)
  and one-click POST (200, then "You are off the list"). The test reflection is named "HAND test,
  please ignore"; the test addresses are `test-*-live@handprotocol.org`.

**Waiting:**
1. **The Fairy Ball send**: guests imported as the known batch "Fairy Ball 2026" (61; the list
   lives only in `../docs/closed/mystichearts-fairy-ball/`, git-ignored) and the letter is a
   draft (`ltr_01M8Q12HAWFNMPW9364R9JG2HG`) ready to send to 61 with no problems. koH approved
   test copy 2 (the branded look: pergola photo, eyebrow, headline, quote, button, ornament);
   **send only on koH's word**. Either the owner presses Send in admin → Newsletter → Letters, or
   on the box a one-off node script in the `kohsi` container: `withSystemDb` + `db.asSystem`,
   `sendCheck(q, tenantId, id)` then `sendLetter(q, tenantId, id, { expect: 61 }, { now })`
   (imports from `/app/src/operator/db.mjs`, `/app/src/usecases/letters.mjs`). The worker sends
   8 a tick; check `kohsi.letter_recipients` for sent/skipped/failed afterwards.
2. **Google Sheet**: someone signed in as the collective's Google account follows
   `../kohsi/deploy/google-sheet-mirror/README.md` (five steps) and sends the web-app address;
   then `kohsi sheet connect` and `kohsi sheet backfill` on the box.
3. **Contact address = maria@mysticheartshealing.com everywhere** (koH, 2026-11-30; contact@
   was dropped, the gmail address removed from the whole site, the parked waiver texts included).
   Kohsi's `publicEmail` (Reply-To on letters and booking mail) is Maria's too. The admin's owner
   login is still mysticheartshealing@gmail.com: that is a sign-in, not a contact line; leave it.
4. **Small**: the unsubscribe page for a known batch says "Leave the list?" while the letter's
   footer says "No more emails from us" (Kohsi words, next deploy).

## 2026-11-30: sitemap + Search Console (LIVE)

- `app/sitemap.ts` writes `/sitemap.xml` at build (8 pages; /waiver/ and /todo/ stay out). `public/robots.txt`
  names it. Add any new public page to the list in `app/sitemap.ts`.
- **The chapters have their own addresses:** /vision/, /how-we-live/, /the-land/, /gatherings/ are the home
  page built with that chapter open (`app/<path>/page.tsx`, titles and descriptions in `CHAPTERS` in
  `components/copy.ts`). Before this, crawlers read 73 words. The chapter row is real links and the address
  follows the open chapter (replaceState).
- **Structured data** (Organization + WebSite JSON-LD, `app/layout.tsx`) and **`/llms.txt`**
  (`app/llms.txt/route.ts`) are both built from `components/copy.ts`. No street address. **Three Hands Healing is
  named as a business in the collective run by Maria** (koH, 2026-11-30: say it that way in public, not as a
  DBA): JSON-LD `member` pointing at THH's own `@id` (https://3handshealing.com/#business), plus a line in
  llms.txt. More member businesses go in `MEMBERS` in `components/copy.ts`.
- **Search Console:** domain property `sc-domain:mysticheartshealing.com`, owners mysticheartshealing@gmail.com
  (verified 2026-11-30 by its own `google-site-verification=4Q0Afvs...` TXT in the Netlify zone) and
  maria@3handshealing.com (the older Workspace TXT). Keep both TXT records. Sitemap submitted 2026-11-30.
- **API from this laptop:** gcloud at `~/google-cloud-sdk`, signed in as mysticheartshealing@gmail.com, Cloud project
  `mystic-hearts` (Search Console + Site Verification APIs on). Calls use ADC plus the header
  `x-goog-user-project: mystic-hearts`:
  `T=$(~/google-cloud-sdk/bin/gcloud auth application-default print-access-token)` then
  `https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Amysticheartshealing.com/...`
- **Bing:** imported from GSC by koH 2026-11-30 (the sitemap did not come across). **IndexNow** is set up:
  key file `public/baa06258ce696aecd3987f6773091be9.txt`, `scripts/indexnow.mjs` sends every sitemap URL, and
  `publish-mhh.sh` runs it after each deploy (first ping 202 Accepted, 8 pages).
- **Bing was not verified** after the GSC import (so it showed no sitemap). Verified 2026-11-30 with
  `public/BingSiteAuth.xml` (keep it; deleting it un-verifies the site), then the sitemap was submitted through
  the Bing Webmaster API. API key (mysticheartshealing@gmail.com's Bing account) is local only:
  `~/.config/bing-webmaster/api.key`. Calls: `https://ssl.bing.com/webmaster/api.svc/json/<Method>?apikey=$K`
  (GetUserSites, GetFeeds, SubmitFeed, GetUrlInfo, GetQueryStats).
- **3handshealing.com links back** (JSON-LD `memberOf` + footer line), live 2026-11-30; see its HANDOFF.

## 2026-11-28: Stripe payments and the prices form

**Stripe notes are private.** They live in `../docs/closed/stripe-mhhc/HANDOFF.md`:
account, catalog ids and links, keys, next steps. `docs/closed/` is git-ignored, so the file
exists only on this laptop. This repo is public: never write key paths, account ids or prices
under consideration into this file.

**What's live:**
- **Prices form:** https://mysticheartshealing.com/todo/prices/ (main `91368f16b`, published
  2026-11-28). A gold "Check prices and names" button sits at the top of /todo.
  - Sign-in only. Without a session the API answers 401.
  - Maria picks keep, change or take it off for each offer, and adds the healing house rental
    and when people pay.
  - Sending the form puts one task on /todo, owned by koH.
  - Code: `app/todo/prices/page.tsx`, `components/todo/prices-form.tsx`,
    `components/todo/offers.ts`, and `POST /api/todo/prices` in `netlify/functions/todo.mjs`.
- **Maria's task:** "Check prices and names for every offer" is on /todo, owned by her
  (added 2026-11-28).
- **Stripe catalog:** one Stripe account (the LLC) covers both brands, split by
  `metadata.brand` = `thh` | `mhhc`.
  - THH: 10 sessions, each with a placeholder price and a payment link. EFT stays at its real $150.
  - MHHC: a one-time gift link and monthly support at $10, $25 and $50, each asking for a
    thank-you name.
  - Both: no angel-number amounts (Maria's wish).
  - MHHC: not a charity yet, so never say "tax-deductible".

**Keys:** two restricted keys exist and are tested: `kohsi-console` (read) and
`kohsi-catalog` (write products, prices, links).
- **Old key:** the full secret key was rolled 2026-11-28 with a one-hour expiry. A background
  check deletes its local copy once Stripe refuses it. If the copy is still there next session,
  test it and delete it by hand.
- **Rules:** never ask for or use a full key again. Stripe has no API to make keys; the owner
  makes them in the Dashboard.

**Next, in order:**
1. **When Maria sends the form:** her answers arrive as a task for koH.
   - Make a new price for each changed offer, and move the lookup key with
     `transfer_lookup_key`.
   - Make new payment links for the changed offers.
   - Update `components/todo/offers.ts` to match, then publish with `./scripts/publish-mhh.sh`.
   - Price and set up the healing house rental once she names the terms.
2. **Kohsi payments:** the iOS-laptop session builds this (GitHub user `mystichearts`, write on
   HandProtocol/kohsi). Its brief is on Kohsi branch `docs/thh-stripe-bridge`, file
   `docs/bridges/2026-11-28-thh-mhhc-stripe.md`.
   - A decision record for THH/MHHC payments, like 0091. Under record 0004, money stays in the
     LLC's own account.
   - Console Payments and Offers pages.
   - A webhook that marks bookings paid.
   - The restricted keys go into the box's `/opt/kohsi` env, never into a repo.
   - Nothing goes to the box without koH's OK.
3. **The offerings board:** land it or add the two extra switches (section below, still open).
4. **Newsletter:** sign-up and confirm work (Kohsi 0040). List-Unsubscribe isn't built yet.
   Monthly supporters' thank-you names feed the supporter newsletter.

**Private repo copies:** HandProtocol/mystichearts and HandProtocol/3handshealing match what's
live as of 2026-11-28.
- They're copies: the working folders and publishing still live in this public repo, so a push
  to a private copy changes nothing live.
- Making them the real home needs koH's OK. Mystic Hearts would need to publish on its own,
  and both folders would come out of hand main.

**Left alone on purpose:**
- **Untracked:** `Mystic Hearts Voice Review.pdf`, the Fairy Ball outreach `.docx`, and
  `mystichearts-siteplan.png`. The site plan stays out because it could show where the land is.
- **Fixed 2026-12-03:** `/threehandshealing/styles/*` now forwards to `/3handshealing/styles/`.

## 2026-11-26: the collective's offerings board, built with switches (still open)

**Where it is.** The board lives in Kohsi, at admin.mysticheartshealing.com → Board, and is private (no public board). Nothing is live.

- **Branch:** Kohsi `feat/collective-board` (tip `e749c78`, pushed). Worktree: `../kohsi-b1`.
- **The old branch is stale:** `feat/board-b1` (2026-11-18) is superseded. Its rebased commit lives on the new branch.
- **Write-up:** `../kohsi/docs/reports/2026-11-26-board-settings.md` (in the worktree until the branch merges).

**What the new branch holds:**
- **B1, rebased onto main:** the Board page, approvals, and the CLI that seeds the cards. Its migration was renumbered 0082 → **0106**.
- **Board settings:** koH asked for features "we can turn off or change". Maria and admins flip them; each starts off and loses nothing when turned off.
  - Sessions stay in sync: Maria's card reads her own booking live.
  - Word check: flags "massage" and health claims, editable list, never blocks.
  - Practices list: the collective's practices in EN/ES; cards tick from it.
- **Always on:**
  - Looks right per card.
  - Still to write.
  - "Book with Three Hands Healing".
  - Approve buttons aligned.
  - Board hidden from staff in the menu.
- **Tests:** board 88/88 and console/theme/team 400/400 pass. 5 MCP snapshot tests fail, but they fail on plain main too, so they're not from this work.

**Next step (koH's call):** either (a) the two more switches, a healer suggestion on Say hello messages and seasonal check-ins; or (b) land it.

To land it (needs koH's OK for the production deploy):
1. Back up, merge the branch to Kohsi main, then deploy (`deploy.sh` migrates 0106).
2. Merge `features.board=true` into mystichearts' existing `settings.features`. Don't replace the key: `mergeTenantSettings` replaces whole top-level keys.
3. On the box: `board card --tenant mystichearts --from-tenant threehandshealing` and `board card --tenant mystichearts --file deploy/board/mystichearts-water-wealth-tribe.json`.
4. Leave all three switches off and let Maria turn them on.

After that: B2 (member invites, Your card), then B6 (reminders). Plan: `../kohsi/docs/plans/2026-11-17-collective-offerings-board.md`.

**Local preview (gone after a reboot):**
- Kohsi ran from `../kohsi-b1` on :4790. Its data was in this session's scratchpad.
- A small proxy on :4791 rewrote Origin to `https://admin.mh.localhost`, because the console only accepts forms from the business's own https admin address.
- To rebuild: `tenant apply` THH and `tenant new` mystichearts with `--admin https://admin.mh.localhost`, the theme, `features.board`, then the two `board card` commands.

**Also this session:**
- **Live site work committed:** this site's live work (almanac sheet, /todo, Say hello limits) was committed and pushed to hand main as `2008a3550`.
- **Rename swept in by mistake:** that commit also took in another session's staged threehandshealing → 3handshealing rename. handprotocol.org deployed fine.
- **Old gallery links broken:** `/threehandshealing/styles/*` links now 404 (the splat redirect in `netlify.toml`/`web/_redirects` doesn't fire). Not fixed yet; waits on koH.
- **Left untracked on purpose:** `Temple_Sacred_Heart_Fairy_Ball_Food_Donation_Outreach.docx` and `mystichearts-siteplan.png` (public repo; the site plan could locate the land).

## 2026-11-17: almanac reading + page turns (LIVE, published 2026-11-17, deploy 6afcb028, uncommitted)

- Words no longer slip past the frame: the leaves sit in a window inside the inner rule
  (`.al-leaves { inset: var(--f2) }`); the paper caps are gone.
- Scroll cues: the words fade where a page goes on, a "Read on" catchword sits at the foot while
  there is more, and a gilt bead between the two rules shows how far down you are. Native
  scrollbars are hidden. `useScrollCues` in `components/sheet.tsx` marks `data-cue-*` on the leaf.
- One book: `components/almanac-sheet.tsx` replaces the two sheets (StorySheet + ContactModal). The
  order is I to IV, then the calendar, then Say hello (folios i to xii). `ChapterLeaf` and `DoorLeaf`
  are the leaf contents only.
- Page turns: on a wide screen the right page lifts over the spine and the next left page lands,
  and back mirrors it. On a phone the page swings away from its left edge. Ways to turn:
  - the curled bottom corners;
  - "Turn the page" at the foot;
  - a sideways swipe on a phone;
  - the arrow keys (not while typing or inside a Kohsi widget).

  With reduced motion it is a fade. The leaving leaf is kept by `usePresence` (no remount).
- Ink reveal (B3's, ported; `components/almanac/ink.ts`, CSS "Laying a leaf down in ink").
  Each leaf lays itself down as it opens or lands after a turn:
  - running heads and kickers are stamped;
  - the headline is written left to right;
  - the wheel, the compass and the seasons are drawn stroke by stroke;
  - the illuminated M is gilded with one sheen;
  - the words ink in.

  Parts below the fold ink in as they are scrolled to. It only adds classes, a delay and
  `pathLength` (no React text is touched) and is safe under React's double effects. Reduced
  motion shows everything at once.
- Not checked: the calendar's raised day card against a running Kohsi. The leaf only takes a
  layer during a turn, so the card should still rise over the frame.

## 2026-11-17: the admin wears Mystic Hearts (LIVE)

koH: "our admin backend is horrendous ... we want mystic hearts to be themed and stylized close to
the website." Kohsi `7634822`, deployed 2026-11-17: on a business's own admin address the console
wears its theme through `kohsi/src/web/console-theme.mjs` (plum night, double gold frame like the
almanac leaves, Cormorant headings under a "Mystic Hearts Healing Collective" running head, nav as
one framed band with the current page lit raspberry, gold buttons, narrow sign-in leaf). Booking-
only consoles no longer show the mechanic's Job card (car, VIN, parts) on a booking. Three Hands
Healing's admin got the same treatment in its own teal theme. The colours come from the tenant
theme (`kohsi tenant theme`), so a theme change shows on both booking and admin. Still mechanic
wording: the Requests list says "That day: 1 job".

## 2026-11-17: NEXT SESSION = healers offering board (starter notes, nothing built)

**Changed later the same day (koH):** no public board. The board is the collective's own, inside
the console at admin.mysticheartshealing.com: slices B1, B2 and B6 of the plan. B3, B4 and B5
(the public leaf, `/v1/board`, the counting) are dropped, so nothing below about a public leaf,
sitemap or structured data applies now. **Maria (maria@3handshealing.com) is on the team as
admin** since 2026-11-17, with request emails on.

**Plan written 2026-11-17:** `../kohsi/docs/plans/2026-11-17-collective-offerings-board.md`. It
covers invites by email, member onboarding and self-editing, the board leaf "V. The healers",
Insights and GA4, the monthly admin check, the member "is your card right?" mail and the link
watch. Slices B0 to B6, nothing built, six open questions with defaults.

koH: the next session builds **an offering board of the healers on the land, and partners**.
Facts to start from:

- **Three Hands Healing is a DBA of Mystic Hearts Healing Collective** (koH, 2026-11-17). Maria is
  the first healer card. Her practice:
  - site https://3handshealing.com
  - booking https://book.3handshealing.com (Kohsi tenant `threehandshealing`), one link per session
    with `?service=<key>`
  - 11 sessions with words in EN/ES, in `kohsi/deploy/tenants/threehandshealing.json`
  - state in `clients/3handshealing/HANDOFF.md`
- **The card links back to 3handshealing.com.** Mystic Hearts gets `Organization` structured data
  naming Three Hands Healing as a sub-organization, plus a sitemap and an llms.txt (the site has none
  of the three today). See `clients/3handshealing/SEO-PLAN.md` Phase 4.
- **The model already sketched in `BRIEF.md`:** a public practitioner directory filterable by modality
  (1.0), the Practitioner role (1.2), and Admin invites (1.3). The board is likely v1 of that
  directory, with no accounts yet.
- **Existing copy to fit:** "a diverse community of healers", the Healing House ("Private sessions,
  bodywork, and small group offerings"), and "Gatherings and offerings" in `components/copy.ts`.
  Booking for the collective is book.mysticheartshealing.com (its own Kohsi tenant).
- **Rules:**
  - Lead with the land and gatherings, never platform-speak (`/mystichearts` skill).
  - Never "massage".
  - Name only healers and partners koH or Maria confirm. Mesquitos is never named.
  - Publishing goes through `scripts/publish-mhh.sh`.
- **Open for koH at the start:**
  - which healers and partners are in, and what each card shows (photo, modalities, one line, link,
    book button);
  - who edits the board: a file, the /todo-style sign-in, or Kohsi;
  - whether partners sit on the same board or in their own row.

## 2026-11-15: the sheet is now the almanac (B3, nav style 1), LIVE

- koH asked for the popup in the almanac style, "number one" = nav style 1 of
  `design/sheet-styles/b3-almanac-nav.html` (ribbon bookmarks + a foot band of doors), with the
  calendar and the booking funnel in the same style. Published 2026-11-15.
- Every sheet (the four chapters and the three doors) is a framed leaf of paper: two pages on a
  wide screen, one scrolling page on a phone (each part's `order` sets the phone sequence). Our
  vision is the purple vellum leaf. Below the leaf: the four chapters as ribbons (the open one in
  raspberry) and the doors Calendar / Visit the land / Say hello (Visit is the stamped door; the
  open door gets a gold foot rule). Close sits on the leaf's top-right corner.
- Code: `components/sheet.tsx` (Sheet + Leaf), `components/site-nav.tsx` (ribbons and doors),
  `components/almanac/ornaments.tsx` (the drawn symbols, ids `al-*`), `components/almanac/almanac.css`
  (all of it scoped to `.al-veil`; the old `.modal` rules in globals.css are now unused).
  `app/layout.tsx` loads Alegreya Sans SC as `--font-sc`.
- The Kohsi calendar and booking sit on paper through the `--kohsi-*` tokens in almanac.css; the
  calendar's raised day is a paper card (`DAY_OVERLAY_CSS` in `components/kohsi-calendar.tsx`),
  absolute over the calendar itself (`.kc`), never fixed to the book: the recto's scroll-cue mask clips every descendant, fixed ones too, and hid the card's left half (fixed 2026-11-22).
- Left out on purpose: B3's site-plan plate on The land (a public plan of the property could
  locate it; the address is only given with a visit). The land's left page shows the compass rose
  instead. Add the plate only if koH says the plan may be public. Also not ported: the 3D page
  turn and the ink-laying reveal (leaves fade in).
- Tested in Playwright at 1440x900 and 390x844 against the real Kohsi (the build served under
  the live origin), then on the live site: every chapter, calendar (35 days), a day card, the
  visit funnel's first step, Say hello. No console errors, no sideways scroll. No booking or
  note was submitted.

## 2026-11-15: team to-do list at /todo

- https://mysticheartshealing.com/todo/ is a private team list (noindex, robots-disallowed). Sign in by
  an emailed one-time link (20 min); session cookie 30 days. Who may sign in = env `MH_TODO_PEOPLE` on
  the mysticheartshealing Netlify project (`Maria:maria@3handshealing.com,koH:cryptokoh@gmail.com`);
  to add someone, add `Name:email` there and republish. Removing someone signs them out.
- Backend: `netlify/functions/todo.mjs` (zero dependencies, `/api/todo/*`), now shipped by
  `publish-mhh.sh` (`--functions`). Data: HAND Supabase, `command.mh_todo_tasks` +
  `command.mh_todo_login_tokens`, migration `command/supabase/migrations/063_mh_todo.sql` (applied,
  recorded as 063; 062 was already taken by claude_hours_usage). Page: `app/todo/page.tsx`,
  `components/todo/`.
- Sign-in mail comes from `Mystic Hearts Team List <hello@mysticheartshealing.com>`. The site's
  `RESEND_API_KEY` is the same mysticheartshealing.com key Kohsi sends with (`RESEND_API_KEY` in
  `/opt/kohsi/.env` on kohlabs-ovh). If that key is rotated, update both.
- Seeded with 25 starter tasks in five areas: outreach from the list, social media cleanup, social
  outreach, newsletter, organization.

## 2026-11-10: Fairy Ball page, waiver, calendar popup

- `/fairy-ball/`: the event page for The 1111 Immaculate Fairy Ball (Nov 11). Ticket button goes to
  Partiful (`NEXT_PUBLIC_FAIRY_BALL_PARTIFUL_URL` in `.env.production`); poster at
  `public/assets/images/fairy-ball-poster.jpg` (a drawn card stands in until it exists). Gatherings
  named in `components/events.ts` open their page from the calendar and Happening soon.
- `/waiver/`: frames the collective's GoHighLevel waiver (`NEXT_PUBLIC_WAIVER_EMBED_URL`). koH chose
  the embed for now (2026-11-10). The Kohsi-backed waiver is parked: texts in `waivers/forms.mjs`
  (six documents, Texas express-negligence and conspicuousness rules, not lawyer-reviewed), the
  site flow in `components/waiver/waiver-page.tsx`, the API on Kohsi branch `feat/waivers`
  (`b5a8a90`, migration 0061, which clashes with the Arva session's unpushed 0061 to 0068).
- Calendar: `components/kohsi-calendar.tsx` adds a stylesheet to Kohsi's element: compact month,
  and a chosen day rises as a padded card over the whole sheet. Belongs in Kohsi as an option.
- Production Kohsi has no Fairy Ball listed yet (needs the real start and end time).

## The addresses (2026-11-04, koordi record 0083)

- **Booking:** https://book.mysticheartshealing.com/ is the hosted page at the root, with
  `/privacy`, `/terms` and `/assistant` beside it. Old links (`/book/mystichearts`, and
  koordi.handprotocol.org/book/mystichearts) forward there with a 301. Its logo goes back to
  https://mysticheartshealing.com (`--home`).
- **Admin:** https://admin.mysticheartshealing.com opens the console (its root and `/admin` go to
  `/console`). It serves only the console and nothing of the customers' side.
  book.mysticheartshealing.com/admin forwards to it. The nav is the short booking set
  (`--pages booking`): Requests, Messages, Gatherings, Hours, Add a booking, Team, Notifications.
  - Infra: A record `admin` → 15.204.242.96 in the Netlify zone, nginx site
    `/etc/nginx/sites-available/koordi-admin-mystichearts` (pattern in koordi
    `deploy/nginx-koordi-admin-mystichearts.conf`), its own Let's Encrypt certificate.
- **Team:** the owner is **mysticheartshealing@gmail.com** (request emails on). Owners and admins
  add people on the Team page by name and email, turn request emails on or off, and remove
  anyone but the owner. Five seats; when full the page shows "Ask for more seats", which mails
  handprotocol@gmail.com (once a day). Raise it on the box:
  `docker exec koordi node src/cli.mjs tenant page --tenant mystichearts --seats 7`.
  - **handprotocol@gmail.com** and **cryptokoh@gmail.com** are on the team as "HAND support":
    they can sign in, take no seat, and their request emails are off (record 0004). A platform
    admin is not let into a business's console by that alone: sign-in links go only to team
    members, so each HAND address must be on the team (added 2026-11-04 by a one-off script).
  - hand@handprotocol.org (the placeholder owner) was removed.
- **Say hello** now posts to koordi's `POST /v1/notes` with the publishable key. The note lands in
  the admin under Messages and is mailed to everyone on the team with request emails on (Reply-To
  is the sender). If koordi refuses or is unreachable the form falls back to HAND's feedback
  function as before.
- The page's contact email is mysticheartshealing@gmail.com (it was koH's personal address).
- `public/_headers` sets nosniff, SAMEORIGIN framing, a strict referrer policy and (since 2026-12-09) a
  Content-Security-Policy on every path.
- Published 2026-11-04. koordi side: `80088a2` and `40fe0ae` on koordi main, deployed; HQ 53 pass.
- **Not sent on purpose:** no real note or visit request was sent, so the collective's inbox got
  nothing from the checks. Send one of each yourself to see the mail arrive.

## Where it lives now

- **Live at https://mysticheartshealing.com** since 2026-11-01. `www` and plain http redirect to
  it, and https://mhh.handprotocol.org serves the same site as an alias.
- **Hosting:** its own Netlify project, `mysticheartshealing` (account cryptokoh, site id
  `42024948-6847-476f-9878-ef1dd6601261`). It is not part of the handprotocol.org site and does
  not deploy from git.
- **DNS** is Netlify DNS: zone `6ae7a47204d00ea8f7726dbe`, nameservers `dns1-4.p05.nsone.net`,
  switched at Namecheap by koH. Let's Encrypt covers the apex and `*.mysticheartshealing.com`.
- **Publish:** `./scripts/publish-mhh.sh "what changed"`, from a clean checkout of main only.
  It first runs the repo's `scripts/publish-guard.sh`, which refuses on uncommitted changes in
  `mystichearts/`, on any branch but `main` (so a parked feature worktree can never go live),
  or when HEAD is not `origin/main` after a fetch. `PUBLISH_ANYWAY=1` overrides it for an
  emergency (loud warning); merge the published state to main right after. Then it builds at the root path with
  `.env.production` and the site address https://mysticheartshealing.com. It refuses an export
  that points at a local koordi, copies `out/` outside the repo and runs
  `netlify deploy --prod --no-build --site <id>` from there.
  - Never deploy from inside the repo. There the CLI reads the hand repo's `netlify.toml`,
    rebuilds handprotocol.org and bundles HAND's functions into this site.
  - Use the cryptokoh token. The CLI's active user on this machine is a client's account.
- The handprotocol.org copies (`/mystichearts/demo/`, `/mystichearts/wireframe/`) were retired on
  2026-11-06 and now 301 to mysticheartshealing.com; `scripts/publish-demo.sh` is gone.

## Mail (live since 2026-11-01 evening)

- **Resend:** mysticheartshealing.com is verified in **HAND's** Resend account, with click and
  open tracking off. Its records are in the Netlify zone: `resend._domainkey`, `send` (MX and SPF),
  `rsend` (CNAME) and `_dmarc` (p=none).
- **koordi is in production mode.** It sends every booking and sign-in mail from
  `"Mystic Hearts Healing Collective" <hello@mysticheartshealing.com>`, through a send-only key restricted to this
  domain. Replies go to the tenant's public email, mysticheartshealing@gmail.com since 2026-11-04. The bounce
  webhook is live. The first real mail, an owner sign-in link, was delivered.
- **Gatherings:** the What's on board is live, since migration 0035 was applied in the same deploy.
- **Inbox: Google Workspace (2026-11-24).** maria@mysticheartshealing.com is the first live
  mailbox. The zone now has MX `smtp.google.com` (priority 1), SPF `v=spf1 include:_spf.google.com ~all`
  and the `google-site-verification` TXT. The five Namecheap `eforward` MX records and their SPF
  were removed. Resend's records (`send`, `rsend`, `resend._domainkey`) are untouched.
  - Still to do: turn on Workspace DKIM (Admin console, Gmail, Authenticate email) and add its
    `google._domainkey` TXT to the zone.
  - There is no hello@ inbox yet. When there is one (a mailbox or a group/alias in Workspace):
    point the booking Reply-To at it:
    `koordi tenant page --tenant mystichearts --email hello@mysticheartshealing.com`
    (the public email, used as Reply-To; today it is mysticheartshealing@gmail.com).
- **Mystic Hearts' own Resend account** (koH's plan) needs koordi to learn a per-tenant sender and
  key first. Today koordi has one sender for every business. When it lands:
  - move the domain to the new account (DKIM changes);
  - swap the key on the box.
- **Display name:** mail shows the tenant's name, renamed on 2026-11-01 (koH) to "Mystic Hearts
  Healing Collective". koordi has no rename command, so it was a one-row update of `koordi.tenants`.

## What changed for the move

- **koordi key.** A new publishable key for the `mystichearts` tenant (label "mhh +
  mysticheartshealing.com").
  - It accepts https://mhh.handprotocol.org, https://mysticheartshealing.com,
    https://www.mysticheartshealing.com, https://handprotocol.org and
    https://mystichearts.handprotocol.org.
  - It is in `.env.production` (public by design). On the box it is `MH_PK2` in
    `/opt/koordi/mh-keys.env` (root only).
  - The first key (`MH_PK`) still works for the handprotocol.org origins. Revoke it once
    nothing uses it.
  - Checked live: koordi answers this key from the mhh origin and refuses it from any
    other origin.
- **Say hello** now posts to `NEXT_PUBLIC_HELLO_URL`, which is HAND's feedback function at
  handprotocol.org. Its CORS is open, so the form works from any domain. In dev the variable
  is unset and the form falls back to a mailto.
- **Page details.** `metadataBase`, the canonical link and Open Graph tags come from
  `NEXT_PUBLIC_SITE_URL` (default https://mysticheartshealing.com). The poster image is the
  share image.
- **New static files.** `public/robots.txt` (allow all) and `public/_headers` (a week of
  caching for `/assets`, immutable caching for `/_next/static`).

## Still open (unchanged by the move)

- **Owner sign-in.** The owner signs in at https://admin.mysticheartshealing.com with
  mysticheartshealing@gmail.com and sets the visit hours. They are weekdays 09:00 to 17:00 until
  changed.
- **Not built yet:** the newsletter (record 0040 C1 and C2), gathering calendar invites (M3)
  and the subscribable calendar (M5). Full scope:
  `../kohsi/docs/plans/2026-11-01-mystic-hearts-mail.md`.
- **Commits.**
  - `4758d4661` (the move to its own domain) is pushed on `agent/yuhm-network`.
  - `afe3e1ca8` (the What's on breathing calendar, by another session) is committed and already
    published to the live site, but **not pushed**: the branch is one ahead of origin.
  - koordi side: `82eea6c` and `d841390` are pushed on koordi main. koordi's own `HANDOFF.md` has an
    uncommitted "PRODUCTION MODE IS ON" paragraph mixed in with another session's edits.
  - Untracked on purpose: the three source clips, the four jpegs, and `design/`.
- **Known red test in koordi:** `tests/console.test.mjs` "a customer's change request is accepted
  or declined by a button" fails since the calendar reached November (date-dependent, not caused
  by this work).

## Next: the complete booking and the funnel (2026-11-05)

**RESUME HERE.** Read `../kohsi/docs/plans/2026-11-05-mystic-hearts-complete-booking.md`: slice A
(the tenant profile with services `visit`, `host`, `stay` and their questions) first, then B to E in
Akosi with reviewers, then S1 here (`components/book.tsx` replaces `story-sheet.tsx` and
`contact-modal.tsx`), then F. The two inventories behind it are in `../kohsi/docs/reports/`
(`2026-11-05-booking-inventory-akosi.md`, `-engine.md`). The shared Akosi slices (mail that prepares, one-tap owner, request card, the nudge ladder) are sequenced in `../kohsi/docs/plans/2026-11-05-booking-experience-spec.md`. Earlier design notes follow.


koH (2026-11-01): any of the four chapters should lead people to the calendar, then suggest coming
out to the land and signing up, in as few steps as possible. The design flow is in `FUNNEL.md`
(and as a page koH can open). Revised the same night after koH's note: one book of five pages
that closes in a circle, slips for the actions, chapter cards at every finish, and a leaf page
turn (working sketch in the artifact), and a refined calendar (six changes, mostly koordi options).
Nothing is built; eight decisions wait on koH there.

## Checkpoint 2026-11-23 (forms + booking session)
- LIVE from this working tree (uncommitted on main, snapshot on branch `wip/mystichearts-live-2026-11-23`): almanac sheet, Say hello honest limit/refusal messages + HAND fallback only when Kohsi is unreachable (`contact-modal.tsx`), `data-email` on Kohsi elements, calendar day card absolute (not fixed). Kohsi side: notes cap 20/person/day (eb1793b), limit notices name the email (260bc5e), change/cancel in place (2d0f70d), all deployed.
- 3handshealing.com: Book opens the booking in an in-page sheet, asks before leaving a booking under way; LIVE, branch `feat/thh-booking-sheet` (59fad80a7), not merged (conflicts expected with the uncommitted threehandshealing→3handshealing rename).
- Waiting on koH: decline test visit request bkg_01M82G9HYHZDMV5RX0VNFX1EP0 (Nov 30)?; merge both branches when the rename lands.
