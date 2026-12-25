# The Healing Vortex Mystery Box: jury score

Estimate, not affiliated with Awwwards. Independent critic (a fresh agent that saw only screenshots and measurements, never the code or the brief), from 2 pages (home and the 404) on 2026-12-25. Scored on the first full build, before the fix pass.

**The idea, as the critic read it:** a South Austin crystal shop's sealed monthly mystery box, dated 1.11, bursting out of a colour "vortex" that you reserve before it ships.

**Critic overall: 7.0** (0.4 Design + 0.3 Usability + 0.2 Creativity + 0.1 Content, on the critic's strict scale)
**Jury estimate: about 8.1** (critic + 1.1, an offset measured on only two recent Sites of the Day; the gap on other sites is not measured, so treat this as rough)
**Band, from the estimate:** Site of the Day range (7.2 and up)

| Criterion | Score | Evidence |
|---|---|---|
| Design (40%) | 7 | `home/d-01-hero`: strong serif hierarchy, memorable box-and-rays composition; palette holds through `d-04` and `d-07`. Held back by the default Netlify 404, a loose `d-03` (how it works) and a weaker `d-05` (the shop). |
| Usability (30%) | 7 | Mobile LCP 804 ms, CLS 0, mobile 60 fps, no overflow, reduced motion is still. Held back by one tag with no hover change, two contrast flags, one invisible focus stop, desktop scroll at 50 fps. |
| Creativity (20%) | 7 | The sealed "05 One thing we won't tell you" card, the "Packing slip, Box No. 1" form and the lit closed box are specific to the subject. Prices, questions and the quote are stock patterns. |
| Content (10%) | 7 | Copy has voice and real prices, date and address. All imagery is drawn; no real stone, box, shop or person. |

| Developer | Score | Evidence |
|---|---|---|
| Semantics/SEO | 6 | One h1; no canonical, robots.txt, sitemap or JSON-LD |
| Animations/Transitions | 6 | Idle motion present; two hover targets weak |
| Accessibility | 7 | Skip link first, clear focus rings; 1 serious axe flag, invisible focus on "Monthly" |
| WPO | 8 | About 225 KB, 3 KB of JS, mobile LCP 804 ms; 205 KB of that is TTF fonts |
| Responsive | 7 | No overflow; phone hero art pushes the countdown under the fold |
| Markup/Meta-data | 8 | 0 audit FAILs; the 404 is unbranded |

## Fixes, most score first
1. [Design] `404/d-01-hero`: default Netlify page. Build a 404 in the site's language.
2. [Content] `d-01` to `d-07`: add real imagery: one honest photo of the shelves, the packing, or a sample box.
3. [Design] `d-05`: cropped ray fragments read as leftovers; two stacked quotes compete.
4. [Design] `d-03`: stair-stepped steps with copy floating in empty space.
5. [Animations] `h-03`: the "$11" gift tag has no hover change.
6. [Animations] `h-02`: "See what's inside" only shifts its underline.
7. [Accessibility] two `p[aria-hidden]` lines measured as yellow on cream, 1.46:1.
8. [Accessibility] invisible focus on the "Monthly" pill.
9. [Usability] desktop scroll 50 fps, worst frame 217 ms (software GPU; check on real hardware).
10. [Responsive] `m-01`: phone hero art pushes the countdown below the fold.
11. [SEO] canonical, robots.txt, sitemap, JSON-LD.
12. [WPO] ship woff2 subsets, not TTF.

## Measured
Mobile LCP 804 ms, CLS 0, no loader, desktop 50 fps and mobile 60 fps, 1 serious axe violation (color-contrast x2), no overflow, `noHoverChange` 1, `colorOnly` 0, idle motion yes, audit 0 FAIL and 9 WARN.

Not scored: anything stills can't show (how motion feels, the open questions, form sending and success).

## What was done with the list
Fixes 1 and 3 to 10 and 12 went to the fix pass the same day, with the og:image address, a /index.html redirect and a Store JSON-LD block from the SEO audit. Fix 2 needs a real photo from the shop. The rest of fix 11 (canonical, robots.txt, sitemap) waits for the real domain: see `../launch-checklist.md`.
