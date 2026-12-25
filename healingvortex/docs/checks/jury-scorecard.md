# The Healing Vortex Mystery Box: jury score, second round

Estimate, not affiliated with Awwwards. Independent critic (a new agent that saw only screenshots and measurements, never the code, the brief or the first score), from 2 pages (home and the 404) on 2026-12-25. Scored on the final build: the look change, the 3D hero box, no scrolling band, generated pictures. The first card is `jury-scorecard-1.md`.

**The idea, as the critic read it:** a local crystal shop packs a sealed mystery box that you watch burst open into colour, and you reserve one before January 11.

**Critic overall: 7.0** (0.4 Design + 0.3 Usability + 0.2 Creativity + 0.1 Content, on the critic's strict scale)
**Jury estimate: about 8.1** (critic + 1.1, an offset measured on only two recent Sites of the Day; the gap on other sites is not measured, so treat this as rough)
**Band, from the estimate:** Site of the Day range (7.2 and up)

| Criterion | Round 1 | Round 2 | Evidence, round 2 |
|---|---|---|---|
| Design (40%) | 7 | 7 | Good type hierarchy, palette and slanted-button motif, and a designed 404. Held at 7 because the faceted real-time 3D, the glossy pictures, the flat shards and the hard-shadow gift tags do not read as one world; the questions list is plain. |
| Usability (30%) | 7 | 7 | Largest paint 1.05 s, no overflow, clear main button and "Nothing is charged today". Against it: no "Reserve a box" in reach while scrolling a long page, a weak hover on Pause motion, a hard-to-read hover on the 404 button, 39 fps on the simulated phone. |
| Creativity (20%) | 7 | 7 | The box opens, and returns as the "won't tell you" panel, the closing scene and the 404. Sizes, questions and form are standard patterns. |
| Content (10%) | 7 | 7 | Specific copy with voice. All imagery is illustration, as the footer says: no shop, people or real stones. |

| Developer | Round 1 | Round 2 | Evidence, round 2 |
|---|---|---|---|
| Semantics/SEO | 6 | 7 | One h1, 0 FAIL; no canonical, robots.txt or sitemap yet |
| Animations/Transitions | 6 | 6 | Idle motion with a pause control; one target with no hover change; desktop scroll 53 fps |
| Accessibility | 7 | 7 | 0 axe violations, skip link first, nothing moves under reduced motion; "Monthly" flagged for focus |
| WPO | 8 | 9 | Throttled largest paint 1.05 s, layout shift 0, no loader, 4 KB of page script |
| Responsive | 7 | 8 | No overflow, no small targets, size cards recomposed for phones; phone hero art small |
| Markup/Meta-data | 8 | 8 | 0 audit FAILs |

## What the two rounds say together
The overall did not move: 7.0 both times. The first round's faults were fixed and the developer areas rose (SEO, speed, responsive). The new work brought its own fault with it: the real-time 3D box and the generated pictures are two different renderings of the same objects, and a juror sees that before anything else. A score that holds while the page changes this much is a fair result, and the top fix is now a design decision, not a bug.

## Fixes, most score first
1. [Design] One visual world: the hero's low-poly box and stones look like a different product from the glossy box and heart in the pictures. Make both sets share material, light and faceting; bring the gift tags' hard shadows into line with the slanted buttons.
2. [Usability] Keep "Reserve a box" in reach: the page is about 7,600px on desktop and 8,800px on phone. A slim bar that hides once the form is in view.
3. [Usability] 404 button hover: dark text on a dark fill. **Fixed the same day** (the fill turns yellow on dark grounds; checked on the live page).
4. [Animations] "Pause motion" hover: **fixed** (the button fills yellow).
5. [Animations] Hover on the main buttons was not captured by the tool. Checked by hand: the face changes colour and the slanted edge squares off.
6. [Content] Real evidence of the shop: a photo of the counter and the people who pick, and one real packed box. Needs the shop.
7. [Usability] Phone frame rate: measured on software graphics. On real built-in laptop graphics the scene holds 60 fps; a safety now lowers quality or holds a still on slow devices. A real phone is untested.
8. [Responsive] Phone hero art: make the box larger and tuck the 1.11 sticker onto it.
9. [Animations] Logo hover: **fixed** (the pinwheel gives a small turn).
10. [Accessibility] Monthly/Yearly focus ring: **fixed** (now the same red ring as every other control, over a white ring).
11. [Design] Size cards on desktop: art, name, price and button should fit one screen.
12. [Design] Reduced-motion hero: use the open-box frame as the still.
13. [Design] Questions: tie the stone group to the box motif.
14. [SEO] Canonical link, robots.txt, sitemap: at launch, on the real domain.

## Measured
Mobile largest paint 1,052 ms, layout shift 0, no loader, desktop 53 fps and simulated phone 39 fps (software graphics), 0 serious axe violations, no overflow, no small targets, audit 0 FAIL and 3 WARN.

Not scored: anything stills can't show (how the motion feels, the open questions, form sending and success).
