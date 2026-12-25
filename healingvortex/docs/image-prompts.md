# Image prompts: The Healing Vortex Mystery Box

Written 2026-12-25 when koH asked for "a really good prompt for an image design tool" after seeing the three looks. Tool-neutral: works in Nano Banana, ChatGPT images, Midjourney, Ideogram or Flux.

A generated picture is not the real box. Label it as an illustration on the page, or photograph the first packed box in the same setup and swap it in.

## Master prompt: the hero image (look A)

Studio product photograph, three-quarter view from slightly above, of a small sealed gift box sitting at the centre of a paper pinwheel.

The box: deep teal matte card with a fitted lid, wrapped by one wide cream paper band, closed with a round red wax-style seal embossed with the numerals 1.11.

The pinwheel: eight long flat shards of thick matte paper radiate from under the box like pinwheel blades. Each shard is a slanted, crystal-like quadrilateral, narrow at the centre and wider toward the tip, with crisp cut edges. Colours, clockwise from the top: teal #51C2C8, green #5FC19B, yellow #DBD342, amber #F7B44C, coral #ED654D, red #E92749, pink #ED4F9A, lavender #AF96C6.

Six real crystals rest among the shards with soft contact shadows: an upright lavender amethyst point, a small pink quartz cluster, a honey citrine chunk, a teal fluorite octahedron, a tumbled rose-red rhodochrosite, and a green aventurine drop pendant.

Background: seamless warm off-white paper (#FBF6EE). Light: soft late-morning window light from the upper left, gentle shadows, no hard reflections.

Composition: box and pinwheel sit right of centre and bleed off the top-right corner. The left 40% of the frame is empty warm white, reserved for a headline.

Mood: joyful, bright, hand-made, a friendly neighbourhood crystal shop. The viewer wonders what is inside the box.

Medium-format camera, 80mm lens, f/8, everything in focus, true-to-life colour, fine paper texture visible. Aspect ratio 16:9.

Avoid: any text other than "1.11" on the seal, logos, hands, people, purple-black mystical haze, smoke, glitter, sparkles, stars and moons, tarot cards, neon glow, plastic-looking gems, lens flare, heavy vignette.

## Variants (replace the scene, keep the colour list and the Avoid line)

- Phone and social: same scene, 4:5 vertical. Box in the lower half, blades fanning upward, top third empty warm white for text.
- Dark version (look B): the same box in near-black matte card on a very dark green-black surface (#141A17). The lid is lifted a finger's width. A band of rainbow light spills from the gap and eight soft beams of coloured light fan upward into the dark, same colour order. Crystals at the edges each catch the light on one facet. Box low and centred, upper two thirds dark for a headline. 16:9.
- What's inside: top-down view into the open teal box. Cream tissue paper covers most of the contents: only the edges of a few stones, the back of a small printed card, a paper tea sachet and two incense sticks peek out. Nothing is fully visible. Same light and background. 1:1.
- Flat illustration (matches the drawn stones on the page): flat vector illustration, no outlines, no gradients, no texture. Every object is built from 4 to 7 flat facets, lighter on the upper left, darker on the lower right. Same box, pinwheel, colours and layout. 16:9.

## How to use them

- Attach the shop's logo (`reference/hv-logo-reference.png`) and add "match these eight colours exactly". Tools follow a reference image better than hex codes.
- Change one thing per round: light, then layout, then stones.
- Midjourney: add `--ar 16:9 --style raw --s 150` and move the Avoid list into `--no`.

## Why the prompt is built this way

Subject first, then each object with its material, then the exact colours in order, then background and light, then where the empty space goes (so a headline fits), then the mood in plain words, then camera terms, then what to leave out. The Avoid list names the category cliches from PRODUCT.md (witchy haze, glitter, stars and moons) so the tool does not drift into them.

## The set that was generated for the page (2026-12-25)

Made with the Codex command line (`codex exec`), one request per image, from an empty folder so nothing about the project went with the request. No shop name, address or person is in any prompt.

Every prompt is two parts: what is in THIS picture, then one style block that is word for word the same in all eight. The shared block is what makes eight separate pictures look like one set.

### The shared style block

```
STYLE (same for every image in this set): a stylized 3D illustration, clearly not a photograph. Gemstones are low-poly and faceted with crisp flat facets like cut gems, glossy, slightly translucent with a soft inner glow, in saturated candy-bright colours. Soft even studio light from the upper left, one soft contact shadow under the objects. Colours come only from this set: teal #51C2C8, mint green #5FC19B, citron yellow #DBD342, amber #F7B44C, coral #ED654D, red #E92749, hot pink #ED4F9A, lavender #AF96C6, plus deep teal #1F5B62 for the box, white for ribbon and paper, near-black #272727 only where stated.
Leave out: text of any kind unless stated, people, hands, sparkles, stars, lens flare, glitter, smoke, moons, tarot cards, gold foil, sage bundles, any prop not listed.
BACKGROUND: fully transparent (a PNG with an alpha channel), with only the soft contact shadow under the objects. If you cannot make a transparent background, use one flat plain white background with no gradient and no floor line.
```

Three things in it did most of the work:

- "clearly not a photograph": the pictures are illustrations, so nobody takes them for photos of the real box.
- the eight colours as hex values, from the shop's logo.
- a transparent background, so each picture can sit on any coloured band of the page.

### The eight pictures

**What's inside: the open box**

an open gift box seen from a three-quarter view, slightly from above, centred, with generous empty space around it. The box is matte deep teal card with a white ribbon band running down the middle of its front face; its lid leans against the back of the box. Inside is hot pink tissue paper with a zigzag edge. Rising out of the tissue paper: one tall lavender hexagonal crystal point, a mint green crystal cluster, a rough coral raw stone, a honey amber tumbled pebble, a small teal sphere and a hot pink faceted gem. On the ground beside the box: a small white card with a tiny simple drawing of a stone on it, and a short citron yellow candle in a small round tin. Square format, 1:1.

**Size 1: the pouch**

a small drawstring pouch in matte coral cotton, standing upright and tied closed with a thin white cord, with a small round deep teal paper tag hanging from the cord (the tag is blank). In front of the pouch on the ground lie three small tumbled gemstones: one lavender, one honey amber, one mint green. Three-quarter view, slightly from above, like one item in a product line-up. The pouch is small in the frame and centred, with generous empty space around it. Square format, 1:1.

**Size 2: the box**

a closed gift box in matte deep teal card with a separate lid that overhangs slightly, a white ribbon band running over the lid and down the middle of the front face, and a round red wax seal on the ribbon at the front, embossed with the characters 1.11 (the only text in the image). Three-quarter view, slightly from above, like one item in a product line-up. Centred, with generous empty space around it. Square format, 1:1.

**Size 3: the big box**

a large closed gift box in matte lavender card with a separate lid, wrapped with a wide citron yellow ribbon that crosses over the lid and is tied in a full bow on top. Leaning against the front of the box: one tall hot pink crystal point and one small teal sphere. Three-quarter view, slightly from above, like one item in a product line-up. Centred, with generous empty space around it. Square format, 1:1.

**The mystery item**

a closed gift box in matte near-black card (#272727) with a separate lid that is lifted just a finger's width, so that a thin band of bright light escapes all the way around the gap between lid and box. The light is a rainbow in this order from left to right: hot pink, lavender, teal, mint green, citron yellow, amber, coral. The light glows softly onto the edges of the box. Nothing else is visible, and what is inside the box cannot be seen. Three-quarter view, slightly from above. Centred, with generous empty space around it. Square format, 1:1. This image will sit on a very dark background, so keep the glow clean at its edges.

**The logo, made of stones**

eight long faceted crystal shards arranged flat as a pinwheel, seen from directly above. Each shard is a different colour, in this order clockwise starting from the top: teal, mint green, citron yellow, amber, coral, red, hot pink, lavender. Every shard points outward from the centre with its sharp tip at the outside, and each one is turned slightly clockwise from the true radius so the whole shape looks like it is spinning. The centre is empty. The shards do not touch each other. Evenly spaced, perfectly round overall shape, with empty space around it. Square format, 1:1.

**The gift band**

one large faceted gemstone cut in the shape of a heart, hot pink, standing upright and tilted slightly. A small blank white paper gift tag is tied to it with a thin white cord. Nothing else. Three-quarter view, slightly from above. Centred, with generous empty space around it. Square format, 1:1.

**Loose stones (cut into eight)**

eight separate loose gemstones laid out in a tidy grid of four columns and two rows with wide gaps between them, none touching, seen from a three-quarter view slightly from above. Top row, left to right: a teal sphere, a tall mint green crystal point, a citron yellow raw chunk, a honey amber tumbled pebble. Bottom row, left to right: a coral faceted octahedron, a red rough stone, a hot pink round brilliant-cut gem, a lavender crystal cluster. Each stone has its own small soft shadow. Landscape format, 3:2.

### How it was run

```bash
cd <an empty folder>
codex exec --skip-git-repo-check --ephemeral --sandbox read-only "<the prompt>" < /dev/null
# the picture lands in ~/.codex/generated_images/<session id>/
```

Two things to know: without `< /dev/null` the command waits forever for typed input, and each picture takes one to two minutes, so run a few side by side.
