# Search Console data: what it is, what it means, how we use it

Facts checked against Google's pages and the live API on 2026-12-27. The code is in `scripts/lib/gsc/`.

## What it can and cannot tell you

It is Google's own record of how **one site** did in Google Search. It covers only properties our account can open. It has no competitor data, no search volumes, no backlink database and no map-pack positions. Never call it a replacement for a paid competitor tool. Say: "this is what Google shows for your site".

| Number | Means | Does not mean |
|---|---|---|
| Clicks | Visits from Google Search | All visits, calls or bookings |
| Impressions | Times a page was shown in results | People reached |
| Click rate (CTR) | Clicks divided by impressions | Page quality |
| Position | Average place when shown; 1 is the top | A fixed rank. It shifts by place, device and person |
| AI answers | Clicks and impressions from AI Overviews and AI Mode | Extra visits. They are already inside the totals |

## Limits to know before reading a report

- **Late:** final numbers come 2 to 3 days later. We stop the window 3 days back. Dates are Pacific time.
- **16 months** of history, then it is gone. Our saved pulls are the only longer record.
- **Hidden searches:** Google counts rare searches in the totals but never lists them. The listed rows always add up to less. The report shows the gap.
- **AI answers** (`scope: generativeAi`): from 2026-05-18; by date, page, country and device only. No searches and no position, so we never show either. Many small sites have no rows. That means "no data", not a fault.
- **Branded split:** only for sites with enough traffic. Small sites get no rows.
- **Page rows** can add up to more than the site totals, because one search can show two pages. The report folds `#part`, `www` and `utm_…` copies into one page, so its impressions can read a little high.
- **Quotas:** 1,200 search-data requests a minute per site; URL Inspection 2,000 a day and 600 a minute per property. URL Inspection reads Google's stored copy. It is not a live test.

## Signing in

Order the tool tries: `GSC_ACCESS_TOKEN`, then HAND's own sign-in (`gsc connect`, stored in `~/.config/hand-seo`), then the gcloud application-default file. `gsc doctor` says which one is in use and never prints it.

- HAND's own sign-in needs a Google Cloud project with the Search Console API on and an OAuth client of type **Desktop app**. Publish the consent screen to **In production**: in "Testing" the sign-in dies after 7 days.
- Read-only is the default. `connect --write` is needed only to submit a sitemap.
- The account must be an owner or full user of the client's property.
- **Which property is used:** for a site in a folder, the property of exactly that folder; else the Domain property; else the closest URL-prefix with the same `http` or `https`; last, a parent domain. When it also counts other pages, the report says so.
- **REST is the default door.** Google's MCP door (`--via=mcp`) works today but is unofficial: Google's John Mueller said on 2026-12-24 that it will be taken down. Build nothing on it. `gsc mcp` prints how to add it to Claude Code for one-off questions: either with the sign-in this tool already uses (Claude Code runs `gsc mcp-headers` each time it connects, so no token is saved in its settings) or with HAND's own OAuth client. `gsc mcp-headers` is the one command that prints a live token, for Claude Code only; it refuses to print one to a terminal.

## Where the data lives

`~/.local/share/hand-seo/gsc/<client>/<date>/` (or `HAND_SEO_DATA_DIR`; a site that is not a client is filed under its host and path): `snapshot.json` and the reports made from it. This repo is public and `clients/<slug>/seo/` is tracked, so no search data, report or account email ever goes in the repo. Only the property name, the permission level and the last pull date go in `state.json`.

## How the report decides things

All limits are in `LIMITS` and `BENCHMARK_CTR` at the top of `lib/gsc/analyze.mjs`.

- **Too little data:** under 30 clicks or under 200 impressions in both windows. The report then gives counts and no percentages or trends.
- **Nothing fair to compare with:** the earlier window holds under 10 clicks or under 100 impressions, or Google first showed the site partway through it. The report then says there is not enough to compare and gives counts only: no percentages, trend, new or lost searches, or movers.
- **Quick wins:** position 4 to 20; or a click rate under half the usual for that position, when about three clicks were due; or shown with no clicks at position 20 or better. A search needs 10 impressions, or a place in the site's top quarter, and never fewer than 3.
- **The "rough guess"** of extra clicks assumes a move of about five places, no higher than third, and uses rounded click rates in the range of public third-party studies. It sorts the list. Never quote it as a forecast.
- **Movers:** at least 3 clicks and more than ordinary noise, or at least 2 places with 10 impressions in both windows.
- **Pages that compete:** two or more pages with 20% or more of a search's impressions each. Searches for the business name are left out, because several pages showing there is normal. Two pages on one search is a prompt to look, not proof of harm.
- **Local searches** use only the confirmed facts (`locality`, `region`, `areaServed`). Without them only "near me" is counted.

## House rules for reading it with an owner

1. **Visits dropped?** Check the Business Profile, calls and bookings before rewriting any page. Website results and the map can move apart.
2. **Ranking updates:** the report reads Google's public list and names any update that overlaps either window. It leaves out updates that are only announced and those for Discover. Do not credit or blame our work for a change in those dates.
3. **`impact` shows before and after, not cause.** Season and other sites move the numbers too. Wait several weeks. It refuses dates older than the 16 months Google keeps.
4. **`llms.txt` is not a ranking fix.** Google says it does not need one. If a site has one, check that it does not list services the business dropped.
5. Improve a page that already shows before writing a new one. Never make many near-copies of a page with the town swapped.
6. Never promise a position, a number of visits or a place in AI answers.

## Sources

- API: https://developers.google.com/webmaster-tools/v1/searchanalytics/query
- Limits: https://developers.google.com/webmaster-tools/limits
- AI numbers: https://support.google.com/webmasters/answer/16984139
- Hidden searches: https://developers.google.com/search/blog/2022/10/performance-data-deep-dive
- Google on AI search and `llms.txt`: https://developers.google.com/search/docs/fundamentals/ai-optimization-guide
- Ranking updates: https://status.search.google.com/incidents.json
