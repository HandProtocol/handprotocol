# Sources checked for marketing-pro chapters 0 to 6 (checked 2026-12-06)

Format: chapter | claim | status | URL

- start-here | HAND certificate of completion, not licensed or accredited | per brief | no external source
- strategy | marketing plan parts (target market, competitive advantage, goals, action plan, budget); update at least yearly | confirmed | https://www.sba.gov/business-guide/manage-your-business/marketing-sales
- strategy | budget: include breakdown of costs, track costs, compare costs with revenue | confirmed | same
- strategy | any percent-of-sales budget figure | dropped (SBA page gives none); chapter says there is no single right figure | same
- strategy | existing sources vs direct research; competitor analysis steps | confirmed | https://www.sba.gov/business-guide/plan-your-business/market-research-competitive-analysis
- strategy | funnel stages, worked barber example, four customer questions, five offer questions | teaching devices, no source | none
- brand-message | contrast 4.5:1 normal, 3:1 large text (18pt, or 14pt bold) | confirmed | https://www.w3.org/WAI/WCAG22/quickref/
- brand-message | text alternative for meaningful images (1.1.1) | confirmed | same
- brand-message | claims must be truthful, not deceptive or unfair, evidence-based | confirmed (quote on FTC page) | https://www.ftc.gov/business-guidance/advertising-marketing
- brand-message | USPTO free Trademark Search system and clearance-search resources | confirmed (exists only); that a domain or business name gives no trademark rights NOT stated on page, so not claimed | https://www.uspto.gov/trademarks/search
- brand-message | message house, voice rules, kit | teaching devices | none
- websites | Core Web Vitals LCP 2.5 s, INP 200 ms, CLS 0.1, 75th percentile, split mobile and desktop | confirmed | https://web.dev/articles/vitals
- websites | contrast, alt text (A), captions prerecorded (A) | confirmed | https://www.w3.org/WAI/WCAG22/quickref/
- websites | target size 24 by 24 CSS px, level AA, exceptions incl. inline links | confirmed | https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- websites | labels or instructions on forms (3.3.2) | named only; level not confirmed, level not stated in chapter | WCAG quickref (page text truncated)
- websites | visible focus and keyboard use | described as good practice; level of 2.4.7 not confirmed, not stated | same
- websites | tap-to-call links, input types, image sizing, "cheap crowded host", page speed tools in general | common practice, not checked against a primary source; wording kept general | none
- local-search | relevance, distance, prominence; "no way to request or pay for a better local ranking" | confirmed | https://support.google.com/business/answer/7091
- local-search | name, categories, address, hours, service area, virtual office, suspension | confirmed | https://support.google.com/business/answer/3038177
- local-search | verification options, postcard 14 days / 30 day expiry, up to 5 business days | confirmed | https://support.google.com/business/answer/7107242
- local-search | claim steps ("Claim this business", "Manage now"; business.google.com/add "Add your business to Google") | confirmed | https://support.google.com/business/answer/2911778
- local-search | asking by link or QR, incentives (free or discounted goods or services) strictly prohibited, Google Account needed | confirmed | https://support.google.com/business/answer/7035772
- local-search | Performance metrics, verified profile, phone number for calls, how to open | confirmed | https://support.google.com/business/answer/9918094
- local-search | hide address with service area, attributes such as accessibility, real photos without heavy filters, special hours, Bing and Apple listings | carried from earlier local-audit SOURCES (2026-12-05) or general; not re-fetched today; wording kept general | https://support.google.com/business/answer/2853879 ; https://support.google.com/business/answer/6103862
- local-search | replying to every review as advice | opinion, no source | none
- seo | pages found by following links, site: check, timing hours to months, wait a few weeks, no technique ranks first | confirmed | https://developers.google.com/search/docs/fundamentals/seo-starter-guide
- seo | Search Essentials three parts, no guarantee | confirmed | https://developers.google.com/search/docs/essentials
- seo | title advice | confirmed | https://developers.google.com/search/docs/appearance/title-link
- seo | description, headings do not affect ranking, anchor text, alt text | confirmed | SEO starter guide
- seo | sitemap about 500 pages, small sites may not need | confirmed | https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview
- seo | robots.txt is not a way to keep pages out of Google; use noindex or password | confirmed | https://developers.google.com/search/docs/crawling-indexing/robots/intro
- seo | LocalBusiness: required name and address; no guarantee; JSON-LD examples; Rich Results Test and URL Inspection | confirmed | https://developers.google.com/search/docs/appearance/structured-data/local-business
- seo | fake or invented structured data details break guidelines | NOT checked on a page; chapter wording is general ("fake or invented details"), soften or drop on review | none
- seo | link spam, buying links, keyword stuffing, scaled content | confirmed | https://developers.google.com/search/docs/essentials/spam-policies
- seo | rel sponsored / ugc / nofollow | confirmed | https://developers.google.com/search/docs/crawling-indexing/qualify-outbound-links
- seo | Search Console free; shows queries, clicks, indexing, links; Google account | confirmed | https://support.google.com/webmasters/answer/9128668
- seo | "People also ask", suggestions as keyword sources; schema.org name; duplicate address advice | common practice, not checked | none
- content | helpful content questions, warning signs, trust most important, automation as low effort, fake creator profiles, changed dates | confirmed | https://developers.google.com/search/docs/fundamentals/creating-helpful-content
- content | captions on prerecorded audio (1.2.2, A) | confirmed | WCAG quickref
- content | Google Business Profile posts as a place to reshare | NOT checked on a page; named in a worked example only; verify or drop | none
- content | pillars, cornerstone, batching, calendar method | teaching devices | none

## Reviewer pass (2026-12-06)

Format: file | claim | confirmed/softened/removed | source

- websites.html | WCAG 3.3.2 Labels or Instructions is level A | confirmed; level now stated | https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html
- websites.html | WCAG 2.4.7 Focus Visible is level AA | confirmed; level now stated | https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html
- websites.html | phone field brings up a number pad | softened to "lets most phones show a number pad" (MDN says browsers "may") | https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/tel
- websites.html | reserve space for images and ads so text does not jump | confirmed | https://web.dev/articles/optimize-cls
- websites.html | tap-to-call links, resizing big images, crowded host | kept as general practice, no specific claim | none
- seo.html | fake or invented structured data breaks Google's guidelines | confirmed and reworded: do not mark up misleading content such as fake reviews; markup must truly represent the page; breaking it can cost rich results | https://developers.google.com/search/docs/appearance/structured-data/sd-policies
- seo.html | "People also ask" boxes | softened to "any related questions Google shows on the results page" (no Google page documents the feature by name) | none
- content.html | Google Business Profile posts (updates, offers, events) | confirmed; source added | https://support.google.com/business/answer/7342169
- local-search.html | hide your home address and keep the service area | corrected: Google's help says to remove the address if you do not serve customers there | https://support.google.com/business/answer/9157481
- local-search.html | attributes: accessibility, payment methods, languages | languages removed (not on the page); accessibility, payments, amenities confirmed | https://support.google.com/business/answer/9049526
- local-search.html | real photos without heavy filters | confirmed ("no significant alterations or excessive use of filters", "represent reality") | https://support.google.com/business/answer/6103862
- local-search.html | verification options, postcard 14 days, code expires 30 days, review up to 5 business days | spot-checked, confirmed | https://support.google.com/business/answer/7107242
- local-search.html | Bing and Apple listings | kept general (no rule stated), not re-checked | none
- strategy.html | quiz 5 explanation "The SBA gives no standard percentage" | narrowed to "The SBA marketing page" | https://www.sba.gov/business-guide/manage-your-business/marketing-sales
- brand-message.html | contrast 4.5:1 and 3:1, large text 18pt or 14pt bold | spot-checked against WCAG quick reference, kept | https://www.w3.org/WAI/WCAG22/quickref/
- home.html, start-here.html, registry-entry.json | certificate wording | rewritten per koH's decision: the final quiz completes the class; finishing the short course opens the certification track; the certificate of completion comes from a separate certification exam, which is coming; not a license or accreditation; no job or result promised. start-here quiz question 1 rewritten to match | decision, no external source
- all chapters | typed "Chapter N" references | replaced with {{module:key}} tokens; "Chapter {{module:x}}" doubled labels removed | registry-entry.json keys
