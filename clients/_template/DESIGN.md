---
version: alpha
name: hand-client-cms-design-system
description: >
  The owner's editor at /admin/ on every HAND client site. Its users are small-business owners on
  a phone between jobs, not operators. Calm, roomy and obvious: one thing to do per card, a button
  for every step, nothing to type that the site already knows. It wears each client's own palette
  and fonts (lib/theme.mjs injects them), so this file fixes the structure, sizes and meanings, not
  the colours. Discipline borrowed from Notion (soft surfaces, 16px reading body, gentle labels,
  restraint) with Cal's booking grammar (clear slots, one action per request). Measured from a
  local harness on 2026-12-02.
colors:
  # Roles only. Values are the template's default theme as measured; each client's theme replaces them.
  canvas: "{theme.bg}"            # #07060b
  surface: "{theme.bg-2}"         # #0d0a16 cards
  surface-raised: "{theme.bg-3}"  # #151024 sheet, menu, save bar
  surface-sunk: "{theme.bg-4}"    # count pills, inactive keys
  ink: "{theme.ink}"              # titles, values the owner typed
  ink-2: "{theme.ink-2}"          # body copy, field labels
  ink-3: "{theme.ink-3}"          # help text, timestamps; must pass 4.5:1 on surface
  hairline: "{theme.line}"        # card edges, dividers
  hairline-strong: "{theme.line-2}"  # inputs, outlined buttons
  primary: "{theme.accent}"       # the one next step on a screen
  primary-text: "{theme.accent-2}"   # links and accent text on the canvas
  on-primary: "{theme.on-accent}"    # must pass 4.5:1 on primary
  ok: "{theme.ok}"                # done, confirmed, live, connected
  bad: "{theme.bad}"              # something failed or needs fixing now
typography:
  # Sizes in px at a 16px root. Body face = theme.fonts body; display face only where noted.
  page-title: { fontFamily: "{fonts.display}", fontSize: 26px, fontWeight: "{admin.display-weight}", lineHeight: 1.15 }
  card-title: { fontFamily: "{fonts.body}", fontSize: 18px, fontWeight: 650, lineHeight: 1.3 }
  body:       { fontFamily: "{fonts.body}", fontSize: 16px, fontWeight: 400, lineHeight: 1.55 }
  body-sm:    { fontFamily: "{fonts.body}", fontSize: 14px, fontWeight: 400, lineHeight: 1.5 }
  label:      { fontFamily: "{fonts.body}", fontSize: 14px, fontWeight: 600, lineHeight: 1.3 }
  help:       { fontFamily: "{fonts.body}", fontSize: 14px, fontWeight: 400, lineHeight: 1.5 }
  meta:       { fontFamily: "{fonts.body}", fontSize: 13px, fontWeight: 500, lineHeight: 1.4 }
  button:     { fontFamily: "{fonts.body}", fontSize: 15px, fontWeight: "{admin.btn-weight}", lineHeight: 1 }
  chip:       { fontFamily: "{fonts.body}", fontSize: 12px, fontWeight: 600, lineHeight: 1 }
rounded:
  # One scale, from the site's own feel tokens (theme.admin). Nothing else.
  sm: "{admin.r} x 0.6"    # chips inside fields, count pills, kbd
  md: "{admin.r}"          # inputs, list rows, small cards
  lg: "{admin.r-lg}"       # cards, sheet, save bar
  button: "{admin.r-btn}"  # every button
  pill: "{admin.r-pill}"   # status chips, badges
spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 48px
components:
  button-primary:   { background: "{admin.btn-primary-bg}", color: "{colors.on-primary}", radius: "{rounded.button}", height: 44px, font: "{typography.button}" }
  button-secondary: { background: transparent, color: "{colors.ink-2}", border: "1px solid {colors.hairline-strong}", radius: "{rounded.button}", height: 44px }
  button-danger:    { background: transparent, color: "{colors.bad}", border: "1px solid {colors.bad} at 30%", radius: "{rounded.button}", height: 44px }
  button-sizes:     { default: 44px, compact: 36px, compact-use: "desktop only, inside dense rows" }
  text-field:       { background: "{colors.surface}", border: "1px solid {colors.hairline-strong}", radius: "{rounded.md}", height: 48px, font: "{typography.body}", label: "{typography.label} above", help: "{typography.help} below", counter: "{typography.meta} right of label" }
  card:             { background: "{colors.surface}", border: "1px solid {colors.hairline}", radius: "{rounded.lg}", padding: "20px", gap: "12px" }
  list-row:         { min-height: 56px, padding: "12px 16px", divider: "1px {colors.hairline}", title: "{typography.body} 600", sub: "{typography.meta} {colors.ink-3}", action: "one button at the right edge" }
  status-chip:      { radius: "{rounded.pill}", height: 24px, padding: "0 10px", font: "{typography.chip}", style: "tinted fill + word, never colour alone" }
  save-bar:         { background: "{colors.surface-raised}", radius: "{rounded.lg}", shows-on: "Words and info", height: 64px, phone: "one row" }
  notice:           { tones: "info | done | problem", border-left: "3px tone", radius: "{rounded.lg}", one sentence + one button }
  dock:             { height: 64px, items: 5, label: 12px, active: "{colors.primary-text}" }
---

# Design system, HAND client-site editor (/admin/)

The editor a client uses to run their own site: words, photos, hours, bookings, payments, who can
edit, and what was published. One engine (`clients/_template`), many sites. The editor wears the
site's palette and fonts, so an owner feels they are inside their own business, not inside HAND.

This file is the design system for that editor. It is **not** an engine file: it is not in
`ENGINE_FILES` and `sync-engine.mjs` will not copy it, and `scaffold.mjs` skips it (next to
HANDOFF and README), so new client sites do not get a copy.

## The owner is the user

The people signing in run a barbershop, a care business, a healing practice, a mobile repair van.
They open the editor on a phone, often once a week, often because an email told them a booking is
waiting. They do not know what Supabase, Netlify, a hash route or a webhook is, and they should
never need to.

koH's owner-UX rule is law here, and every rule below serves it:

1. **Owners never type a URL or hunt for a section.** If a sentence tells them where to go, it is a
   button that takes them there instead.
2. **The button is the step.** Every instruction ends in a button whose label is the verb.
3. **Ticks are automatic.** If the site can tell a step is done, it ticks it.
4. **Saves are instant.** Nothing an owner does is lost by closing the tab. Anything that is not
   live yet says so plainly, in one place, with one button.

## Reference

Notion (getdesign `notion`) for the structure and mood: soft surfaces, a 16px reading body, quiet
labels in sentence case, generous spacing, very few colours doing work. Cal (getdesign `cal`) for
the booking grammar: a day strip, one request per card, one primary action per request. The system
only; the colours, fonts and logo are always the client's.

## Colours

Roles, not hues; the values come from each site's theme (`site.config.mjs theme`, derived by
`lib/theme.mjs`).

- **primary** (`--accent`) is the next step. One primary button per card, one per screen on a phone.
  Never decoration, never a heading colour.
- **primary-text** (`--accent-2`) is for links and the active place in the menu.
- **ok** means done: confirmed booking, connected Stripe, ticked step, live change.
- **bad** means something failed or needs fixing now. Never for a status the owner chose (a declined
  booking is not an error).
- **ink / ink-2 / ink-3** is the whole text ladder. ink-3 is the floor and must pass **4.5:1 on
  `surface`**. The default dark theme passes (5.4:1, measured). The derived ink-3 on light themes
  does not: computed from `lib/theme.mjs` (`mix(ink, bg, 0.48)`), the PrecisionFix light look gives
  3.0:1 on `bg-2`, and typical cream/charcoal pairs give 2.7 to 3.5:1. Since 2026-12-02 the engine
  enforces it: `ensureReadable()` in `lib/theme.mjs` moves any text colour (ink, ink-2, ink-3, links,
  ok, bad) toward ink, then white or black, only as far as 4.5:1 on bg, bg-2 and bg-3 needs; colours
  that pass are left as the pack set them. `tests/theme-contrast.test.mjs` runs it over every client theme.
- `on-accent` must pass 4.5:1 on `accent`. White on PrecisionFix's orange `#ff5a1f` is 3.1:1. The
  engine now picks the label by contrast and nudges each colour the primary button is painted with
  away from the label until it reads.

### Status, one meaning per colour

| Status | Colour | Word on the chip | Where |
|---|---|---|---|
| Waiting for you | primary (tinted) | "Waiting for you" (today: "Requested") | booking requests, setup steps left, unpublished changes |
| Done | ok | "Confirmed", "Connected", "Done", "Live" | bookings, Stripe, setup, publish |
| Finished, no action | ink-3 on surface-sunk | "Declined", "Cancelled", "Past" | bookings |
| Problem | bad | "Not sent", "Didn't load" ("Not connected yet" is waiting, not a problem) | failed save, failed load, email not configured |
| Placeholder | ink-3 outline | "Placeholder" | photos and copy still on the template's defaults |

A chip always carries its word. Count badges (menu, dock) use primary for "needs you" counts only
(requests waiting, setup left); plain counts (15 photos) are ink-3 text, not a badge.

## Typography

The site's body face for everything the owner reads and types. The site's display face only for the
page title on each place and the business name: never for card titles, section names or list headings
(the measured template uses its wide display face, Syne at 800, for card titles, which truncates on a
phone: "Words and i…", "Publish hist…", "Who can e…").

Sizes: page title 26, card title 18, body 16, labels/help 14, meta 13, chips 12. **Nothing under 12px.**
Inputs are 16px so phones do not zoom. Measured today: 29 distinct rendered sizes, 400 of 2,236 text
nodes at 11px or less, the smallest 9.9px (`.62rem`).

Labels are sentence case and plain ("Business name"), even when the site's `label-transform` is
uppercase for its own pages: owners read labels, they do not scan them.

## Layout and density

This is not a console. Roomy beats dense.

- Phone first (390 wide): one column, 16px page padding, cards stacked with 12px gaps, a 64px dock
  (Home · Bookings or Setup · Edit · Photos · Menu). Desktop at ≥900px adds the left rail; at ≥1200px
  Words and info shows the form beside its section list.
- Tap targets 44px minimum; list rows 56px; text fields 48px.
- One card, one job. A card has a title, one or two lines, and at most one primary plus one secondary button.
- No tables. Anything list-shaped (bookings, editors, publish history, photos) is a list of rows or
  cards with one action at the right edge; on a phone the action wraps under the text, never beside
  cramped text (the measured "Who can edit" row overflows by 6px at 390).

## Shapes

One radius scale, from the site's own feel tokens: `sm` (r × 0.6), `md` (r), `lg` (r-lg), `button`
(r-btn), `pill` (r-pill). Measured today: 8 radii (12, 999, 8.4, 9.6, 16, 6, 7.2, 4); the 8.4/9.6/7.2
values are `calc(var(--r) * .7/.8/.6)` one-offs. Collapse them to `sm`.

## Components

- **Buttons**: primary, secondary, danger. 44px tall (36px allowed on desktop inside dense rows).
  Labels are verbs the owner would say: "Add photos", "Confirm", "Connect Stripe", "Publish changes".
  Measured: 13 distinct button looks, already close; the gap is sizes (31 to 58px).
- **Text field**: label above, counter at the right of the label ("33/70"), help below in plain words,
  error below in `bad` with what to do. Help never names another place; it carries a button instead
  ("Open Photos" not "managed in the Media tab").
- **Card**: the Home cards are the model (Bookings, Setup, Payments, Your site): what is true now,
  then the one next step.
- **Save bar**: appears only on the place whose edits wait for Publish: Words and info (photos,
  Look, hours and ticks all save on tap). It says what is waiting ("2 changes not on your site yet"),
  with Publish as primary and Discard as secondary, on one row on a phone. It never covers the last
  field: the page pads for it. Home's site card offers "Review and publish" while changes wait.
  (Before 2026-12-02 it followed the owner into Payments, Keys, Who can edit and Publish history and
  took 110px of an 844px phone.)
- **Status chip**: see the status table.
- **Notice**: one sentence and one button, toned info / done / problem. "Requests are emailed to
  nobody yet. Ask HAND to set the booking email" is the right content in the wrong shape: make it a
  problem notice with a "Tell HAND" button.
- **Setup task**: verb title, a `done` line, a button per step, auto-tick when the site can tell.
  Already built this way (`lib/checklist.mjs`); keep it.

## Saving: what "instant" means here

- Ticks, bookings actions, Look, Payments, editors, Restore, photos: saved on tap, toast "Saved", no Publish.
- Hours and days off (the `calendar` section): a setting, not copy. Saved on their own a moment after
  each change through `PATCH /api/admin/content` (publishes just those fields, leaves the draft
  alone), with a quiet line under the section title: "Saves on its own", "Saving…", "Saved", or
  "Not saved" with Try again.
- Words: every keystroke is kept on the spot (the draft is held in `localStorage`), so closing the
  tab loses nothing. Going live is one tap on Publish. The save bar is the only place that says
  "not on your site yet".

## Empty, loading and error states

Every place has all three, designed:

- **Empty** says what will appear here and gives the button that makes the first one: "No requests
  yet. Customers book from your site. [Open your booking page]". Publish history empty: "Nothing
  published yet. [Edit your words]".
- **Loading**: the card or row shapes in `surface-sunk`, no spinner, nothing that looks like a final
  answer. Home must not print "0 requests waiting. All caught up." before the bookings have loaded.
- **Error**: a problem notice in the place, not a 3-second toast: what did not load, that nothing is
  lost, a "Try again" button, and "Tell HAND" if it fails twice. **A failed load is never shown as
  empty.** Measured today with the bookings table down: Home said "0 requests waiting. All caught
  up." and the Bookings place showed empty sections plus a passing "Something went wrong" toast. An
  owner would believe they have no requests.
- **Signed out / bad link**: the sign-in card with the problem in one line and the magic-link button
  ready. Already right.

## Words

- Places are named the way the owner says them and the name is the same everywhere: menu, dock,
  Home tiles, Setup buttons, help text. Help that names a place carries the button that goes there
  (schema `go: { to, label }`). (Until 2026-12-02 "Photos" was also "Media" in help and setup.)
- No infrastructure words in owner screens: Supabase, Netlify, webhook, database key, hash, token.
  The Keys place (owner-only) has to name Resend, Supabase and Netlify, because the owner gets the new
  key there. So it is off unless a site asks (`config.keys`), and the database part asks by itself.
- HAND-written help follows the grant voice: no em dashes. The template schema has three.

## Do and don't

- Do give every step a button. Don't describe where something is.
- Do keep one primary per card. Don't make a card with three equal buttons.
- Do show the owner's real data first (their photos, their bookings). Don't show HAND's machinery.
- Do keep the site's palette. Don't add colours the site does not have.
- Do design the empty and broken versions of every place. Don't let a failure look like "all clear".

## Known gaps (2026-12-02)

- Measured in a local harness: the real engine handlers and admin files with an in-memory stand-in for
  the database, signed in with a locally minted session (no production data, no mail). Booking and
  payments were switched on in a scratch copy of the template; the Looks picker was not (the template
  ships no themes). Not exercised: a real database, real Stripe, file upload, a light theme on screen
  (light-theme contrast above is computed from `lib/theme.mjs`, not captured).
- Evidence (outside the repo): `~/design-library/_hand/client-cms/2026-12-02/` (`full/`, `empty/`,
  `error/`, `plain/` shots and `census.json`).
