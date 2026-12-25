# Design brief: The Healing Vortex Mystery Box launch page

Shaped with Impeccable (`shape`), 2026-12-25. Product context: `../PRODUCT.md`.

## 1. Summary

A one-page pre-launch site for a monthly crystal mystery box from The Healing Vortex, a boutique crystal and metaphysical shop in South Austin. It speaks to shop regulars and to strangers arriving from a social link, mostly on phones. It must collect a box reservation, a gift pledge or an email before the first box goes out on January 11, 2027.

## 2. Primary action

Reserve a box. Nothing is charged today.

## 3. Direction: three looks on one page

koH asked to see several. The page ships with a preview-only switcher (`?look=a|b|c`). All three grow from the shop's own mark: an eight-blade rainbow pinwheel whose blades read as crystal shards.

Brand colours, measured from the logo: teal `#51C2C8`, green `#5FC19B`, yellow `#DBD342`, amber `#F7B44C`, coral `#ED654D`, red `#E92749`, pink `#ED4F9A`, lavender `#AF96C6`, ink `#272727`. Wheel order clockwise from the top: teal, green, yellow, amber, coral, red, pink, lavender. Convert to OKLCH in CSS; tint neutrals; never pure `#000` or `#fff`.

Wordmark in every look: live text "The Healing Vortex" in Fraunces (the shop's own face), with the letters of "Healing" coloured as in the logo (H lavender, e pink, a red, l coral, i amber, n yellow, g teal), beside the SVG pinwheel.

### Look A: Pinwheel daylight
- Scene: Saturday late morning, someone at the shop counter in window light, scanning a QR code with their phone. Light theme.
- Colour strategy: full palette on warm paper white. Blade colours appear as big flat shards. Ink carries text and the main button.
- Type: Young Serif (display), Figtree (text).
- Hero: asymmetric split. Text left. Right, a giant pinwheel turning slowly and bleeding off the top right edge, the sealed box at its centre, drawn stones drifting around it.
- What's inside: an open-box drawing beside a numbered packing list; the last line stays veiled.

### Look B: Light in the box
- Scene: ten at night on the couch, lamp off, phone bright, half-watching the shop's live sale. Dark theme.
- Colour strategy: near-black obsidian with a faint green tint (not purple-black). The eight colours appear only as light: beams, glints, countdown numerals.
- Type: Gloock (display), Hanken Grotesk (text). Add 0.05 to 0.1 line-height for light-on-dark.
- Hero: centred, full viewport. The box sits low, lid lifted a crack; eight beams of colour fan upward and breathe. Headline sits in the light.
- What's inside: five silhouettes, each backlit by one beam colour; the fifth stays dark.

### Look C: Turning wheel
- Scene: lunch break outdoors in bright Texas sun, thumb scrolling; a bold post stops it. Must read in sunlight.
- Colour strategy: drenched. Each section takes one blade colour in wheel order as you scroll. Tune lightness per section so text passes 4.5:1.
- Type: Caprasimo (display), Schibsted Grotesk (text).
- Hero: type-led poster. Huge stacked headline, the pinwheel as a spinning sticker, a round "1.11" seal, countdown in ink-outlined boxes, a marquee band along the bottom. 2px ink outlines and hard offset shadows.
- What's inside: an outlined packing slip; the last row is redacted with an ink bar.

Named anchors (Lapa Ninja): Crystals (the category look to move away from), Jackie (subscription box skeleton), Bloom & Wolf (one drenched colour behind an object), Caphe Roasters (seal sticker, colour bands), Ruby (outlined boxes, marquee, plan picker), Lasso (monthly/yearly pill), Overlay (one-field form, orbit line), Bedouin's Daughter (numbered "what's inside" rows).

Image probes: skipped; this harness has no built-in image generation. The three looks are built as real pages instead.

## 4. Scope

Production-ready, one page, real working form. Step 1 (probe): header, hero, countdown, "what's inside", look switcher, in all three looks. Step 2: the remaining sections in the look or looks koH picks.

## 5. Layout: section order

1. Header: pinwheel + wordmark, "Reserve a box".
2. Hero: promise, countdown, primary and secondary action, "nothing is charged today".
3. What's inside (without spoiling it).
4. How it works: reserve, we pack, it goes out on the 11th.
5. Sizes and prices: monthly/yearly switch; Pocket Vortex $17, Vortex Box $33, Deep Vortex $55; yearly is twelve boxes for the price of eleven ($187, $363, $605).
6. Give without a box: a gift helps keep The Healing Vortex, an all-denominational community space, open in South Austin.
7. The shop: its own words and address.
8. Questions.
9. Sign-up form and footer.

## 6. Key states

- Countdown: counting; after January 11 ("Box No. 1 is out. Reserve Box No. 2."); JavaScript off (plain date).
- Form: empty, field error (inline, next to the field), sending, done, failed (with a way to retry).
- Plan switch: monthly or yearly, prices update without layout shift.
- Reduced motion: pinwheel, beams, marquee and drifting stones hold still.
- Narrow phone (360px), tablet, wide desktop: recomposed, not shrunk.

## 7. Interaction

Scroll turns the pinwheel a little faster. Sections reveal once on entry. Plan choice carries into the form. One form with three intents: a box, a gift, just news. Every opt-in box starts unticked. No pop-ups, no modals.

## 8. Content rules

Plain, warm shopkeeper voice. No em dashes. No health claims. No invented reviews, counts or sourcing claims. Anything not yet confirmed by the owner is kept in a private list outside this folder.

Countdown target: 2027-01-11 00:00 Central (2027-01-11T06:00:00Z).

## 9. Impeccable references to load

spatial-design, typography, color-and-contrast, motion-design, interaction-design, responsive-design, ux-writing.

## 10. Open questions

- Which look, or which parts of each, carry forward.
- Shipping area and cost, local pickup, cancel and skip rules.
- Whether the yearly offer and the three sizes match what the owner wants to pack.

## 11. What changed after the founder saw it (2026-12-25)

The brief above is as first written. The page that shipped differs in these ways, each from a one-line ask after the first full build was on a link:

- Look A was finished as the page, with the sticker from C and the glowing dark box from B.
- No "Claude look": the warm white ground became a cool white, the brown ink became the logo's neutral black, the serif headline face (Young Serif) became a heavy sans (Gabarito), the wordmark is set in a face close to the shop's real logo (Lora), asterisks and 01 to 05 numerals are gone. See the last anti-reference in `PRODUCT.md`.
- The hero box is a real-time 3D scene (three.js r188, served from the site). It opens on load, the pieces rise into a slow spiral, a click replays it. It loads after first paint; reduced motion, Save-Data, no WebGL and no JavaScript keep the drawn box.
- The scrolling band is gone. The Pause motion button moved to the hero's corner; the "1.11" sticker moved onto the hero art and is pink.
- The gift band is yellow, with a pink heart stone.
- Drawn art below the hero was replaced by a set of generated illustrations (see `image-prompts.md`), with a footer line saying they are illustrations.
