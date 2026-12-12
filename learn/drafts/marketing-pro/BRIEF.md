# Brief: "Digital marketing, the full class" (key `marketing-pro`)

Learn with HAND course 2 of 2. HAND Protocol is a nonprofit; its courses are an open-source public good. Course 1, "Digital marketing, the short version" (`marketing-basics`, in `learn/content/marketing-basics/`), is a 90-minute overview. Course 2 is the deep class people dive into and keep using as a reference, and it carries a HAND certificate of completion (never "accredited" or "licensed"). Readers: small business owners, people who help them, and people building a marketing skill for work. Assume course 1 is done; do not repeat its basics, go deeper.

## Chapters
| # | key | title |
|---|---|---|
| 0 | start-here | Start here: how to use this class as a reference, baseline, the certificate |
| 1 | strategy | Strategy: customer, offer, positioning, the funnel, budget |
| 2 | brand-message | Brand and message |
| 3 | websites | Websites that convert: pages, calls to action, forms, speed, accessibility |
| 4 | local-search | Local search and Google Business Profile, in depth (point to the "Get found" course, key `local-audit`, for the hands-on audit) |
| 5 | seo | SEO in depth: keywords and intent, on-page, technical, structured data, links |
| 6 | content | Content marketing: planning, formats, repurposing, a sustainable calendar |
| 7 | social | Social media: choosing platforms, organic, community, creators, measuring |
| 8 | email-texting | Email and texting: lists, consent, deliverability (SPF, DKIM, DMARC), sequences |
| 9 | paid-ads | Paid ads: search, social, local service ads, budgets, tracking, testing, stopping |
| 10 | reputation | Reviews, reputation and word of mouth |
| 11 | analytics | Analytics: what to measure, setting up tracking, reading reports, privacy |
| 12 | ai-marketing | AI in marketing, with the sovereignty lens: privacy, cost, your own data, checking AI output |
| 13 | law-ethics | Law and ethics: ad and endorsement disclosure, email and text rules, privacy, accessibility, honesty |
| 14 | the-plan | Build the plan: a 90-day marketing plan for a real business; the course's final quiz |

## Each chapter
- 2,500 to 4,000 words, 6 to 10 pinnable sections (`<section data-pin id="...">`), each section able to stand alone when someone lands on it from search or a pin.
- A "Try it" task on one real business (one verb per step, button names in bold, a "Done when" line), and where useful a worked example with a made-up business (a taco truck, a barber, a yoga teacher, a plumber, a bakery; never a real named business).
- A "Sources" section at the end listing every source the chapter relies on, with links, and an HTML comment on the first line of the file: `<!-- checked: 2026-12-06 -->`.
- A checkpoint quiz of 5 questions (the-plan: 8), each answerable from the chapter text. Copy the quiz and checkpoint markup exactly from `learn/content/marketing-basics/what-works.html` (the server grades the final chapter's quiz from it).
- 1 or 2 achievements (something done for real) for the chapter.

## Format
Fragment format exactly as `learn/content/marketing-basics/*.html` and `learn/content/local-audit/*.html` (read two of each fully). Same-course links: `{{module:key}}`. Links to another course: plain text plus `<!-- LINK: <course>/<module> -->`.

## Content rules
- Plain English. Short sentences. Define every term the first time in one plain line. Sentence case headings. No em dashes and no ` -- ` in prose. Read the style guide `/home/koh/Documents/handprotocol-learn/learn/content/GRAMMAR.md` (read only) and `learn/tests/copy-lint.test.mjs`.
- Truth first. Every number, platform rule, technical standard or law is checked today against a primary source (the platform's own help pages, the FTC, the FCC, W3C, Google Search Central, the standard's RFC, a named survey with its year). If you cannot confirm it, soften it to words or drop it, and log that. Never write facts from memory. Log every claim in your SOURCES file.
- No real prices (the build blocks `$`, `£`, `€` amounts). Made-up amounts in a clearly labelled worked example are allowed: list each such phrase in your REPORT so it can be allowed in the test.
- No hype, no growth hacks, never promise results. Prefer free and low-cost methods. Name a tool only when a step needs it, never as an endorsement, no affiliate links.
- Law: state the rule, name the source, say "check the current rules where you and your customers are". No legal advice beyond that.
- Never the words refer, referral, reward, earn, bonus (HAND rule). Say "word of mouth" or "tell others".
- Never promise that a person at HAND will reach out or help.
- Never name a specific AI model or AI company. AI is a general tool; chapter 12 teaches keeping customer data out of tools you do not control, checking every AI draft, and owning your own lists and content.
- Inclusive and warm, never condescending.
