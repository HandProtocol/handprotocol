# Handoff — Legacy Care LLC · 2026-09-11

Client site for Legacy Care LLC (owner: cryptokoh@gmail.com,emarie12202007@gmail.com). Server-rendered single page
with an owner CMS at `/admin/` (passwordless email link) for all copy and
photos. Built from `clients/_template` with the `hand-client-site` skill on
2026-09-11.

**Status:** LIVE at https://legacycare.llc since 2026-09-11 (provisioned by provision.mjs).

## Empty photo frames and SEO fixes ready on a branch, NOT live (2026-12-22)

Branch `fix/legacy-care-seo-photos`. It holds the engine update below (`campaign/w10-engine-legacy`) and adds the
fixes here. One merge and one deploy publish both; the publish order below is unchanged.

Found on the live site on 2026-12-22:

- **Three photo frames are empty: the hero, the two service photos and the contact panel.** They have been empty since
  2026-10-16. That day the owner signed in, removed the hero, meal and hands photos, and uploaded five flyer images. The
  layout finds each photo by its file name (`image('hero')` in `site/page.mjs`), so a removed photo left a blank frame,
  and her uploads show nowhere on the page (one is the share image, because she marked it featured).
- SEO audit of the live site: 92 of 100, launch gate blocked. `legacy-care-llc.netlify.app` answers as a second copy of
  the site that names itself as the page to index.

What this branch changes:

- A photo place whose photo was removed shows the photo the site shipped with (`config.media.seed`). No frame can be
  empty. Test added in `tests/page.test.mjs`.
- `netlify.siteName` is set, so the generated `netlify.toml` sends `legacy-care-llc.netlify.app` to the domain (301).
- `public/robots.txt` is deleted. The engine's own robots.txt carries the `Sitemap:` line.
- The footer year is the current year. It was the fixed text `2026`.
- Each photo asks for a size that fits its frame, and only the hero photo is fetched first.
- The phone number in the search facts is in `+1` form (the engine writes it).

Checked: 240 tests, 228 pass, 12 skipped, 0 fail. The branch rendered with the live copy and the live photo rows fills
all five frames at 1440 and 390 wide. SEO audit of the local build: 98 of 100, gate passes. Not checked: a draft deploy.

Still open after this ships:

- The city or service area. The page, the title and the search facts name none, and nobody has asked the owner yet.
  Record her answer with `seo.mjs facts legacy-care-llc set locality=… areaServed=…`, then change the title and
  description through the editor (the stored copy wins over the defaults).
- Her five uploads still show nowhere. She needs a way to put a photo in a place; see the plan.
- The contact panel stretches the hero photo into a tall frame, and it is soft at that size.
- Plan for the site and for booking: `docs/closed/PLAN-2026-12-22-legacy-care.md` (not in git).

## Engine update ready on a branch, NOT live (2026-12-16)

Branch `campaign/w10-engine-legacy`: 77 engine items brought up to `clients/_template` with `sync-engine.mjs`. The page
looks the same. What else changes:

- `productionUrl` is now `https://legacycare.llc`. The new engine names this address to search engines instead of the
  one in the request; with the old value it would have sent Google to `legacy-care-llc.netlify.app`.
- Link previews get a 1200 by 630 picture cut from the top of the featured photo (`seo.ogPosition`).
- The business facts for search sit in one `@graph`; `tests/page.test.mjs` reads them there.
- `/admin/` has a side menu and an optional password next to the email link. Customer mail replies to the owner, mail has
  a daily cap, sign-in links no longer reach the logs.

To publish, in this order:
1. Apply `command/supabase/migrations/073_legacy_care_llc_editor_passwords.sql` (adds columns only; the live site keeps
   working with it). Without it nobody can sign in to the new editor.
2. Merge to `main`, then deploy from a clean `main` as in README.
3. Sign in once at `/admin/`. Way back: publish deploy `6adb7ce6715b0ac2efcd6afc` again in Netlify.

## Babysitting & childcare (2026-10-23, LIVE)

New `#babysitting` section between Senior care and About, styled from the
owner's "Compassionate Care for Every Generation" flyer: service strip
(Senior care / Babysitting & childcare / In-home services), brush-stroke
script titles, pill rate rows, blue ribbons, and the flyer's watercolor heart
(`public/img/children-heart.webp`, cropped from the flyer, decorative). Rates
are the flyer's: 1 child $18–20, 2 children $22–25, 3 children $25–30,
date night $20–25, weekend $20–25 per hour, 3-hour minimum. No licensing or
age claims. All copy EN/ES and owner-editable under **Babysitting &
childcare** (rates and reasons are lists; empty rates list hides the card).
Nav gains a Babysitting link; nav links now hide below 1100px (was 900) so
five links never wrap. Removed a duplicate hard-coded meta description.
Asset version `20261023b`.

**Deployed 2026-10-23** (deploy `6adb7c76…`; rollback point = previous deploy
`6aaa398b6aa71bbdcfd84090`). This deploy also shipped the 2026-09-16 engine
sync that was sitting undeployed in this folder (booking code is present but
dormant: no `config.booking`). The stored content doc was updated for the
changed defaults (hero eyebrow + lead, services eyebrow, SEO title +
description, EN/ES) as revision 13 under hand@handprotocol.org; the owner can
restore revision 12 from History to undo the copy change.

## Display fixes (2026-09-11)

CMS tokens now render as live values in call buttons and the footer. The page
shows `© 2026 Legacy Care LLC.`, and the Made by HAND credit sits inside the
footer with the owner sign-in. Service text is constrained to its grid track
and wraps within the card on mobile. Asset version: `20260911d`.

## Social links (2026-09-11)

Facebook, Instagram, and the Google review link appear after the direct contact
options and in the footer. The owner can edit or hide them under **Social &
reviews** in the admin. Missing fields in older stored content receive the
schema defaults; no database migration is needed. Facebook and Instagram also
populate LocalBusiness `sameAs` metadata. The Instagram URL uses the clean
profile address without QR tracking parameters. Asset version: `20260911c`.

Validation: 32 tests pass; English and Spanish layouts checked at 360, 390,
768, and 1440px with no horizontal overflow and at least 44px link targets.

## Start here (cold session)

1. Read this file, then `README.md` (architecture, deploy, env vars).
2. Site pack = `site.config.mjs`, `site/schema.mjs`, `site/page.mjs`,
   `public/assets/site.css|site.js`. Everything else is engine — do not edit
   it here; fix in `clients/_template` and run `sync-engine.mjs legacy-care-llc`.
3. `npm test` runs with no DB. `npm run preview` renders `dist-preview/`.

## Who can sign in (all `owner` role)

| Email | Who |
|---|---|
| cryptokoh@gmail.com | Legacy Care owner |
| emarie12202007@gmail.com | Legacy Care owner |
| hand@handprotocol.org | HAND operator inbox, seeded by migration |

## Where things are

- **Code:** `clients/legacy-care-llc/`
- **Database:** HAND's shared Supabase project `vconmgerblqbworcqkvr`, tables
  `command.legacy_care_llc_editors / login_tokens / content / media / revisions`;
  migration `command/supabase/migrations/045_legacy_care_llc.sql` — applied: **yes** (2026-09-11).
- **Storage:** public bucket `legacy-care-llc`.
- **Netlify:** project `legacy-care-llc`, site id `5a3d778d-9067-470c-82fa-330fbefe5d15`, account **cryptokoh**.
  Env vars per README.
- **Custom domain:** `legacycare.llc`.

## Next steps

1. Design pass on the site pack (theme, copy, layout) → `npm test` + preview.
2. `node .claude/skills/hand-client-site/scripts/provision.mjs legacy-care-llc` (creates
   the Netlify site, sets env, applies the migration, deploys, verifies).
3. Owner signs in at `/admin/`, replaces placeholders, publishes.
