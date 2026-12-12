# HAND Protocol: Running TODO

A working list of what's next for the public website. Items added at the bottom; completed items struck through or removed when no longer load-bearing.

## Now

- [ ] **Make Kohsi booking onboarding seamless** for everything built so far (koH, 2026-12-04): one easy rollout of a customer's booking and website, whether they embed Kohsi in their own custom site or use our template. Plan: `docs/plans/2026-12-04-customer-rollout.md` on Kohsi branch `docs/customer-rollout-plan` (slices R1-R7; first R1, R3, R2). Waits on koH's answers to its 9 open questions.
- [ ] **Final impeccable audit pass against the live site**, now that the homepage has its Learn and get-in-touch calls to action (2026-12-12). Includes making the nav button the same on every page: the homepage says "Get in touch", the discovery, governance, sovereign-reciprocates and donate-crypto pages still say "Support". koH picks the wording.
- [ ] **More discovery iteration.** Audit each doc for v0.1-sounding language; fold resolved questions into prose; mark genuinely-open ones with a consistent "Open question →" pattern so they read as deliberately-public unknowns rather than "we don't know what we're doing."
- [ ] **yuhm pickup runs:** screen tests, entry links, then koH's go to apply migration 050 (take a fresh number first) and deploy.

## Waiting on koH (a decision, a dashboard or a key)

- [ ] **Rotate the Resend API key.** The key was sent through chat (twice) and is in conversation logs. After rotating at resend.com/api-keys, update `RESEND_API_KEY` in Netlify (production scope) and redeploy. Nothing on record says this was done.
- [ ] **Register Google Postmaster Tools** for `kohsi.net` and `arvamobility.com` (postmaster.google.com, verify each by a DNS TXT record; both zones are in Netlify). It shows our sending reputation at Gmail. Open since 2026-11-22.
- [ ] **Decide the auth email limit.** Supabase sends yuhm auth mail through Resend at up to 30 per hour, enough to use up Resend's 100-a-day quota on its own. Lowering it protects the quota but can slow real sign-ups.
- [ ] **Verify handprotocol.org in Google Search Console and submit `sitemap.xml`.** The sitemap was refreshed 2026-12-12 (real last-changed dates, `/donate-crypto/` added, the redirected Three Hands Healing path removed).
- [ ] **Pick privacy-respecting analytics** (Plausible or Fathom, hosted or self-hosted), covered in `DEPLOY.md`. Nothing is installed on the main site today; Learn has its own anonymous visit counts.
- [ ] **Act on the internal findings from the docs program** (`docs/closed/HANDOFF.md`, kept out of git on purpose).
- [ ] **yuhm THE MISSION and gatherings:** koH's open decisions at the end of `plans/004` and `plans/005`.
- [ ] **Kohsi: authenticator app (later, koH 2026-12-05)**: the sign-in hardening branch `feat/signin-hardening` (record 0204) is built and tested but waits: it signs everyone out once and makes platform-admin pages need koH's authenticator app (TOTP). When picked up: koH sets up the app under Sign-in steps first; the branch then needs a rebase and a fresh migration number before the deploy.

## Soon

- [ ] **Kohsi: custom booking themes for owners** (koH, 2026-12-05, "later"): on the console Looks page, an owner sets 3 basic colours (background, accent, text) and picks one of the styles we already have (Kohsi glass, Soft steps night/day, Candlelight, Plain), with contrast checked so text stays readable. Builds on the named looks (records 0189, 0190) and Kohsi glass (record 0205, branch `feat/kohsi-glass-look`).
- [ ] Pull a few of the strongest pieces of evidence from discovery INTO campaign sections inline. The research-pointer cross-links land readers in the right doc; consider also lifting 1–2 specific worked examples (Marcus the roofer, Anya the reiki practitioner, named peer orgs) directly into campaign so the proof shows up where funders actually read.
- [ ] Consider scroll-spy `aria-current` on the campaign's anchor-link nav so screen-reader users get the same "you are here" signal that the discovery subnav pills already provide.
- [ ] PrecisionFix: turn on reply-by-email for customer questions once Resend receiving is set up on the shop's domain; delete the old interim Netlify site when koH says; lift the booking email polish into `clients/_template`. (The owner's Stripe connection is done.)
- [ ] Sync the engine's password sign-in (2026-10-23) to Three Hands Healing and Legacy Care: apply `gen-migration.mjs --passwords` on each live site first, then sync. Check first that it still applies to Three Hands Healing, whose booking moved to Kohsi on 2026-11-15.
- [ ] SolarPunk driver portal (plan and seven open questions in `solarpunk/PLAN-driver-portal.md`).

## Later (held: not for this cycle)

- [ ] Cross-repo / legacy folder cleanup. `web/landingpage/`, `sweetspot/`, `projects/spin/` stay where they are because they're tied to existing Vercel deployments koH doesn't have access to. Revisit when ownership of those deploys is resolved or when those projects are formally retired.

## Done (recent)

- **Homepage calls to action, confirmation emails, a free account for lessons** (2026-12-12, PR #49). The keep-in-touch and intake forms email the person a confirmation (one per mailbox per form per day); the homepage links to Learn and takes a note; lessons after the welcome ask for a free account. A live note was sent and its confirmation arrived.
- **Mailing list plumbing finished**: the Resend audience and `RESEND_AUDIENCE_ID` are set and the live form works (checked 2026-12-12 with a note; a plain signup was not re-checked in the audience that day). `hand@handprotocol.org` is forwarded and read, with a daily mail-routes check.
- **GoFundMe fundraiser is live** at gofundme.handprotocol.org (redirects to the campaign).
- **Copy: "operating for over a year" now says since August 2024** on the homepage and discovery pages (2026-12-12).
- **GitHub repo Website field** points at https://handprotocol.org (2026-12-12).
- **Form abuse limits on `main`** (26c87d484, 2026-10-24); migration 057 applied.
- **Form abuse limits built** (2026-10-23): durable counter (migration 057, applied), per-visitor and site-wide limits on feedback, daily caps on feedback emails and on all site email. Code waiting on its push (see Now).
- **Legacy Care: babysitting and childcare live** (2026-10-23) at legacycare.llc.
- **PrecisionFix**: moved to the owner's own Netlify, domain and auto-deploying public repo (2026-10-14); admin portal and Payments screen (2026-10-15, migration 054); shop-domain email, customer questions (migration 056) and editor passwords (migration 055) (2026-10-23).
- **FlowB switched off** (2026-10-13); Kohsi (then koordi) replaces it.
- **Kohsi (then koordi) running in staging** at koordi.handprotocol.org (2026-10-13); now kohsi.net.
- **Three Hands Healing live at 3handshealing.com** (2026-10-06).
- **yuhm sign-in fixed; auth email through Resend** (2026-10-06).
- **SolarPunk Summit driver sign-up live** at sps.handprotocol.org (2026-10-06).
- **Mystic Hearts site source in the repo; two-slide landing live** (2026-10-06).
- **Client SEO tool** `hand-client-seo` (2026-09-30 to 10-01); Three Hands Healing scored 96.
- **(Sub)culture Audio three-theme portfolio** (2026-09-17).
- **Booking calendar phase 1 and phase 2 part 1 live on PrecisionFix** (2026-09-16 to 17, migrations 047 and 048).
- **Demoted crypto donation from full campaign section to dedicated `/donate-crypto/` page** (2026-05-12). Campaign no longer reads as crypto-focused. Two small inline references remain: a one-line "send crypto directly" link in the tiers note, and a one-line "Crypto-native? Send directly to our wallets" line below the Final CTA buttons. Footer Support col + `/crypto` redirect point at the new page.
- **Built `#stay-close` mailing-list section + `netlify/functions/subscribe.js`** (2026-05-12). Asymmetric 2-col at ≥768px, email + name + audience radio pills, honeypot, all five states (default / submitting / success / error / already-subscribed). Server-side validation + Resend Audiences API integration. Single opt-in. Needs `RESEND_AUDIENCE_ID` env var set before live use.
- **Custom domain `handprotocol.org` live on Netlify** (2026-05-12). Nameservers on Netlify DNS, A records `98.84.224.111` / `18.208.88.157`, all 17 routes 200, OG image and sitemap resolving at the canonical domain. The OG meta tags now work everywhere.
- **`RESEND_API_KEY` set in Netlify production env vars** (2026-05-12). Available to future Netlify Functions via `process.env.RESEND_API_KEY`. Initial key needs rotation; see Now list.
- **Deployed to Netlify** (2026-05-12). Auto-deploy on `main`. Security headers + cache control applied. Site is officially live.
- Unified main nav: discovery surfaces now show the same campaign anchor links at ≥1024px; breadcrumbs handle 768–1023px; subnav pills + Foundation back-link handle mobile.
- Unified footer: discovery footer now matches the campaign's 3-column "Navigate / Discovery / Connect" structure; per-page Last updated stamp preserved.
- Reframed "v0.1" / "Discovery doc # of #" → "Working draft" / "Living document".
- Added inline "Discovery →" cross-links from Problem, Solution, and Backstory sections to the relevant discovery doc.
- Made `.qf-link` visibly amber at rest (was inheriting parent text color, looked like black text with a faint dotted underline).
- Fixed `.callout-card strong`/`em`, were inheriting global dark-text strong color and rendering as near-black on the dark "Why Healers First?" callout. Now light text on dark, dark text on the outline variant.
- Foundation campaign impeccable audit pass: dropped gradient text on hero h1, replaced hero-metric stats grid + Year 1 success grid with non-grid layouts, broke Problem section out of card-grid monoculture, added ARIA to Reciprocates tabs, fixed Indiegogo CTAs to point at working Giveth flow, tokenized hard-coded hex values, fixed touch targets, added `.sr-only` cues to external links.
- Corrected "First push: February 2025" → "August 2024" in legacy archive.
