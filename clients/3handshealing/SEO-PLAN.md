# Three Hands Healing: search and AI visibility plan

Written 2026-11-17. Goal: when someone searches Google or Bing, or asks ChatGPT, Claude,
Gemini or Perplexity about EFT / Tapping, energy healing, bodywork or pet distance healing
in Texas, they find Maria and can book her.

Three Hands Healing is a DBA of **Mystic Hearts Healing Collective** (koH, 2026-11-17).
Search engines and AI models should see one business with two names, not two strangers.

House rules for every step: never say "massage" (bodywork only). Say "EFT / Tapping
sessions", never "EFT therapy". Never invent a phone, address, city, hours, price,
credential or review. An unknown fact goes to Maria's list, not into the page.

## Where it stands (audit 2026-11-17, `seo/audits/20261117-091802/`)

Score **98/100 (A)**, launch gate **pass**, 0 fail, 5 warn.

| Area | State |
|---|---|
| Crawling | robots.txt allows everything but /admin/ and /api/, with a Sitemap line. Sitemap lists the 4 pages. |
| Duplicates | netlify.app, www, http and /index.html all 301 to https://3handshealing.com/. The old handprotocol.org/3handshealing/ copy is gone (404). |
| Pages | Each page has its own title, description, canonical and share image. |
| Structured data | `WebSite` + `HealthAndBeautyBusiness` (name, url, email, areaServed Texas). The same block is on every page. No person, no services, no phone, address, hours, prices, social links, or link to Mystic Hearts. |
| AI files | No `/llms.txt`. No AI-crawler rules (all allowed by default). |
| Booking page (book.3handshealing.com, Kohsi) | Set to be indexed. No canonical, no meta description, no robots.txt (404). Its title is "Ask Three Hands Healing for a time". Its structured data describes a **second** business (`@id` book.3handshealing.com#business) instead of pointing at the main site's. It has a "Book with Claude, ChatGPT, or Gemini" page at /assistant. |
| Google / Bing accounts | No Search Console, no Business Profile, no Bing Webmaster. Not done. |
| Mystic Hearts site | No structured data, no sitemap (404), no llms.txt, no link to 3handshealing.com. |
| Language | Main site English only; the booking page has English and Spanish. |

## Phase 1: what HAND can do now, no owner input

1. **llms.txt.** Add `/llms.txt` on 3handshealing.com: a short plain-text page saying who Maria is, each
   session in one or two lines with its page link and its booking link (`book.3handshealing.com/?service=<key>`),
   online or in person, how to book (including the /assistant page), and the Mystic Hearts relationship.
   Build it as an engine route in `clients/_template` that reads the published content, like `robots.mjs`
   and `sitemap.mjs`, so it never goes stale. Then sync the engine to THH. Add `/llms.txt` to robots.txt as a comment.
2. **Structured data, from facts we already have.**
   - Business node: add `legalName: "Mystic Hearts Healing Collective"` and
     `parentOrganization` → `{ "@type": "Organization", "name": "Mystic Hearts Healing Collective", "url": "https://mysticheartshealing.com/" }`
     (decision D1).
   - A `Person` node for Maria (`founder` of the business), with `knowsAbout`: the practices she lists, in her own words.
   - One `Service` per session, each with its booking link, and the business's `hasOfferCatalog`
     listing them. `/body`, `/mind` and `/pets` carry only their own sessions.
   - A `potentialAction: ReserveAction` pointing at book.3handshealing.com.
   - All through `config.seo` and the engine's `jsonLd()` overrides. Test, preview, deploy, re-audit.
3. **robots.txt: name the AI crawlers.** A group that explicitly allows the search and answer bots:
   OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, Bingbot,
   Googlebot. Training bots (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot) are decision D2.
4. **Shorter titles.** Three titles are 63 to 70 characters and get cut off. Bring each under 60. The live copy
   is in the database: change it through the admin content API (`.claude/skills/hand-client-seo/reference/research/skill-conventions.md` 3.5).
5. **Booking page, in Kohsi** (fixes every Kohsi business, not just Maria's):
   - a canonical tag, with `?service=` pages pointing to the bare page so they don't count as duplicates;
   - a meta description from the funnel intro;
   - a title like "Book a session with Maria | Three Hands Healing" (from the funnel headline);
   - structured data that uses the main site's business `@id` and `url` when the business has a `homeUrl`,
     instead of a second business;
   - a robots.txt and an llms.txt on each business's own booking address.
6. **Bing Webmaster Tools and IndexNow.** Bing's index feeds ChatGPT search and Copilot, so this matters
   as much as Google for AI answers. Once Search Console exists (Phase 2), import the site into Bing in
   one click. Then ping IndexNow on every publish (small engine hook).
7. **Re-run the audit** after each step: `node .claude/skills/hand-client-seo/scripts/seo.mjs audit 3handshealing --url=https://3handshealing.com/`.

## Phase 2: Maria's list (one standup, about 45 minutes)

Use the standup tool: `seo.mjs standup 3handshealing --when=<date> --tz=America/Chicago`. It drafts the
agenda, her page and an invite; send nothing without koH.

1. **Google Search Console.** Use a domain property, verified with one TXT record that HAND adds in Netlify DNS.
   HAND's account owns it and adds Maria as an owner. Submit the sitemap.
2. **Google Business Profile.** Set it up as a service-area business with the address hidden, unless she
   wants a public address. Pick categories with her; nothing with "massage" in it. Verification is usually
   a short video. Once live, add its link and the review link to the site.
3. **Facts only she can give:**
   - Phone: does she take calls or texts? If not, we leave it out on purpose.
   - The city or area for in-person sessions, and whether those happen on the Mystic Hearts land.
   - Hours: the booking calendar uses Tue to Sat, 10 to 6. Is that her real availability?
   - Prices, or a price range.
   - Her training and lineage, in her own words: Candace Silvers, EFT, Qi Gong, Systemic Constellations.
     Only what she states; never "certified" unless she says so.
   - Her social profiles.
4. **Apple Business Connect and Bing Places.** Both import from the Business Profile. Apple feeds Maps and Siri.
5. **Practitioner directories she belongs to.** For example a Silvers Energy Healing practitioner list,
   or an EFT association directory. Each listing links back to 3handshealing.com. AI models weigh these
   as independent proof she is real.

## Phase 3: content that ranks and gets quoted

1. **A short FAQ on each page,** written with Maria: what happens in a session, online vs in person,
   how distance healing for pets works, what to wear, how long it takes. AI answers lift plain
   question-and-answer text. Mark it up as `FAQPage`; Google no longer shows FAQ rich results for most
   sites, but AI crawlers still read it.
2. **An "About Maria" section with real detail:** her story, training, years of practice. This is what
   search engines call experience and trust.
3. **Reviews.** After the Business Profile exists, the booking thank-you mail can carry the review link
   (Kohsi follow-up). Real reviews are the strongest local signal there is.
4. **Spanish pages** (later). Texas has a large Spanish-speaking audience and the booking page already
   speaks Spanish. Needs her copy and a translation pass; then `hreflang` between the two.

## Phase 4: tie it to Mystic Hearts

The next Mystic Hearts session builds the healers offering board, so do this there:

- Give mysticheartshealing.com `Organization` structured data with `subOrganization` (or `brand`) → Three Hands Healing.
- Give Maria a card on the offering board that links to 3handshealing.com and her booking page.
- Add a sitemap and an llms.txt to mysticheartshealing.com.
- Optional footer line on 3handshealing.com: "A practice of Mystic Hearts Healing Collective" (decision D1).

Links both ways between the two sites tell search engines and AI models they are one family.

## How we'll know it works

- Search Console and Bing: impressions and clicks for "EFT tapping Texas", "energy healing Austin" (once
  the city is confirmed), and "distance healing for pets", checked monthly.
- An AI spot check, monthly: ask ChatGPT, Claude, Perplexity and Gemini the same five questions (for example
  "who offers EFT tapping sessions online in Texas") and log whether Maria shows up in `seo/ai-checks.md`.
- Bookings in Kohsi: count the requests that arrive.

## Decisions for koH

- **D1. Settled 2026-11-30 (koH):** in public, Three Hands Healing is a business in the Mystic Hearts collective run by Maria. mysticheartshealing.com names it as a `member` (live). Still open: a `memberOf` link back on 3handshealing.com and the optional footer line. Original question: **Say the DBA in public?** Recommended: yes in structured data (`legalName`, `parentOrganization`),
  plus an optional footer line. A DBA is public record anyway, and the link helps both sites. Check with Maria first.
- **D2. AI training crawlers?** Recommended: allow them. For a small practice, being known to the models
  outweighs the cost. Search and answer bots are allowed either way. If HAND's sovereignty stance says
  otherwise, block only the training group.
- **D3. Kohsi booking-page SEO changes** (Phase 1 step 5) touch every Kohsi business. Recommended: yes, as
  one Kohsi slice with tests.

## Order of work

1. Phase 1 steps 1 to 4 on the site (one session).
2. Phase 1 step 5 in Kohsi (one slice).
3. Standup with Maria (Phase 2), then fill in her facts and redo the structured data.
4. Phase 4 during the Mystic Hearts offering-board session.
5. Phase 3 content as Maria writes it.
