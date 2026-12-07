# apply.handprotocol.org: website-round funnel

A landing page and a four-step application for this round's free and
discounted websites. Files:

- `web/apply/index.html`: landing, offer, the deal, FAQ and the form
- `web/apply/style.css`, `web/apply/apply.js`: look and step logic
- `web/apply/thanks/index.html`: thank-you and what happens next
- `netlify/functions/apply.js`: receives the form, checks it, records it
- Host rules: `netlify.toml` and `web/_redirects` serve `/apply/index.html`
  at the root of `apply.handprotocol.org` (same pattern as `fund.`).

## Where applications go

Every application becomes a row in the Command Center inbox
(`command.inbox_items`, source `api`, status `needs_triage`), titled
`Website application (free|discounted): <business>, <place>`. The full
answers are in the row body; the applicant's link is the row URL.
"free" means they picked "Can't pay right now"; any budget means "discounted".

On the live site (handprotocol.org and its subdomains) the function also:

- posts a short note to the Telegram "Alerts" topic, and
- emails `EMAIL_TO_OPS` with Reply-To set to the applicant, so a reply goes
  straight to them (counts against the site-wide daily email cap).

The applicant gets no automatic email. On a deploy preview only the inbox row
is written, and its title starts with `[preview]`: delete those.

No JS? The form still posts as a plain page and lands on `/apply/thanks/`.

Spam rails: hidden honeypot field, a "finished too fast" check, every field
checked again on the server, at most 3 links in free text, 5 per IP per hour,
30 per hour site-wide (`APPLY_HOURLY_CAP` to change), and the same email twice
in a day is accepted quietly without a second row.

## Reviewing

1. Open the Command Center inbox (`/inbox`), filter "Needs triage", look for
   "Website application".
2. Reply by email (from the ops email, or write to the address in the row)
   within the promised window, yes or not this round.
3. A yes becomes a Develop lead (see the `hand-biz-pitch` skill):
   - `prospect`: register it. From `command/`, run `npx tsx scripts/build-lead.mts "<maps-url>"` with
     their Google Maps link (or write `biz/<slug>/lead.md` and run
     `scripts/register-lead.mts <slug>`). Keep personal contact details (their email and
     phone) out of `biz/`: this repo is public. They stay in the inbox row.
   - `built`: demo at `/demos/<slug>/` (premium path: `/impeccable`).
   - `contacted`: the short call. Log results on the pitch page form.
   - `interested`: agreed scope (free or discounted, and the fee).
   - `closed`: launched; `hand-biz-finalize` brands it and moves it to their
     domain. Ask for the testimonial here.
   - `passed`: not this round.
4. Close the inbox row: "Discarded" with a note like `became lead <slug>` or
   `not this round`. (The inbox statuses were made for grants, so "discarded"
   is the catch-all until there is a Develop status.)

## Changing the offer

All the words live in `web/apply/index.html` (and the reply window in
`web/apply/thanks/index.html`). Placeholders are `<mark class="ph">[...]</mark>`
and show highlighted on the page. Before going live, replace every one:

    grep -n 'class="ph"' web/apply/index.html web/apply/thanks/index.html

- `[N]` spots: free and discounted counts (hero and the two tiers)
- `[DEADLINE]`: when applications close
- `[CONFIRM: ...]`: what each tier includes, the discounted fee, help after
  launch, and who pays for domain and hosting
- `[5 business days]`: the reply window (landing and thank-you)

To close the round, change the hero eyebrow and replace the form section with
a short "this round is full" note and a link to the newsletter. Budget bands
and form choices are listed in both `apply.js` (front) and
`netlify/functions/apply.js` (allowed values); change both together.

Never promise tax-deductibility: HAND is working toward 501(c)(3).
