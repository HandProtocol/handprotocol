---
version: alpha
name: hand-command-center-design-system
description: >
  HUD-dark operator console for HAND Protocol. Deep navy void, cream ink warmed toward amber,
  one signature amber that means "the operator's move". Dense and calm like a good console:
  14px UI body, 13px tables, 36px rows, hairline structure instead of boxes. Borrows Linear's
  discipline (one surface ladder, three hairlines, four radii, status colour with one meaning
  each) and keeps HAND's own palette, Inter, corner brackets and loader. Measured from the
  local app on 2026-12-02; the target values below govern new work (see "System discipline"
  at the end of this file).
colors:
  canvas: "#07090f"          # --bg, the void
  surface: "#0c1220"         # --bg-2, panels and cards
  surface-raised: "#13192b"  # --bg-3, popovers, palette, modals, drawers
  well: "rgba(7,9,15,0.6)"   # inputs and inset wells
  scrim: "rgba(7,9,15,0.85)" # sidebar glass, modal backdrop
  hover: "rgba(245,239,225,0.04)"
  hairline: "rgba(245,239,225,0.06)"
  hairline-strong: "rgba(245,239,225,0.12)"
  hud: "rgba(245,239,225,0.18)"   # brackets, ring chrome, input borders on focus-less state
  ink: "#f5efe1"
  ink-2: "#b8b3a6"           # new: secondary body copy (9.5:1 on canvas)
  ink-dim: "#8e8a7e"         # labels, meta; the floor for any text (5.8:1)
  ink-faint: "#4a4940"       # NON-TEXT only: disabled, decoration, kbd borders (2.2:1)
  primary: "#d97706"         # --amber
  primary-hover: "#ffba49"   # --amber-soft, also amber text on dark and focus ring
  primary-pressed: "#b45309"
  on-primary: "#1a1208"
  amber-wash: "rgba(217,119,6,0.08)"   # selected row, active nav, outline-button hover
  amber-line: "rgba(217,119,6,0.35)"   # amber outlines
  amber-glow: "rgba(217,119,6,0.55)"
  status-idle: "#8e8a7e"     # not started, parked
  status-yours: "#ffba49"    # waiting on the operator
  status-theirs: "#6b8eff"   # out the door, waiting on someone else
  status-live: "#73c9c1"     # happening right now (call connected, transcribing, syncing)
  status-won: "#4ade80"      # awarded, closed-won
  status-ended: "#4a4940"    # declined, withdrawn, passed (fill/dot only; label in ink-dim)
  danger: "#f87171"          # errors and destructive actions only
  danger-ink: "#fda4a4"
typography:
  display:   { fontFamily: Inter, fontSize: 30px, fontWeight: 600, lineHeight: 1.15, letterSpacing: -0.025em }
  heading-1: { fontFamily: Inter, fontSize: 24px, fontWeight: 600, lineHeight: 1.2, letterSpacing: -0.02em }
  heading-2: { fontFamily: Inter, fontSize: 18px, fontWeight: 500, lineHeight: 1.3, letterSpacing: -0.012em }
  heading-3: { fontFamily: Inter, fontSize: 15px, fontWeight: 500, lineHeight: 1.4 }
  body:      { fontFamily: Inter, fontSize: 14px, fontWeight: 400, lineHeight: 1.5 }
  body-dense: { fontFamily: Inter, fontSize: 13px, fontWeight: 400, lineHeight: 1.45 }
  prose:     { fontFamily: Inter, fontSize: 15px, fontWeight: 400, lineHeight: 1.65 }
  label:     { fontFamily: Inter, fontSize: 12px, fontWeight: 400, fontStyle: italic, lineHeight: 1.4, letterSpacing: 0.005em }
  caption:   { fontFamily: Inter, fontSize: 12px, fontWeight: 400, lineHeight: 1.4 }
  chip:      { fontFamily: Inter, fontSize: 11px, fontWeight: 500, lineHeight: 1, letterSpacing: 0.08em, textTransform: uppercase }
  button:    { fontFamily: Inter, fontSize: 14px, fontWeight: 500, lineHeight: 1 }
  numeric:   { fontFeatureSettings: '"tnum" 1, "lnum" 1' }
rounded:
  xs: 4px     # kbd, chips inside inputs, fit-score keys
  sm: 6px     # buttons, inputs, nav rows, menu items
  md: 10px    # panels, cards, popovers, modals
  pill: 9999px  # status chips, avatars, toggles
spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 48px
components:
  button-primary:   { background: "{colors.primary}", color: "{colors.on-primary}", radius: "{rounded.sm}", height: 32px, padding: "0 12px", font: "{typography.button}", hover: "{colors.primary-hover} + 0 0 14px {colors.amber-glow}" }
  button-secondary: { background: transparent, color: "{colors.primary-hover}", border: "1px solid {colors.amber-line}", radius: "{rounded.sm}", height: 32px, hover: "{colors.amber-wash}" }
  button-ghost:     { background: transparent, color: "{colors.ink-dim}", radius: "{rounded.sm}", height: 32px, hover: "{colors.hover} + {colors.ink}" }
  button-danger:    { background: transparent, color: "{colors.danger-ink}", border: "1px solid rgba(248,113,113,0.5)", radius: "{rounded.sm}", height: 32px }
  button-sizes:     { sm: 28px, md: 32px, lg: 36px, phone-min: 44px }
  text-input:       { background: "{colors.well}", border: "1px solid {colors.hairline-strong}", radius: "{rounded.sm}", height: 32px, font: "{typography.body}", focus: "border {colors.amber-line} + ring 1px {colors.primary-hover}" }
  field-label:      { font: "{typography.label}", color: "{colors.ink-dim}" }
  panel:            { background: "{colors.surface}", border: "1px solid {colors.hairline}", radius: "{rounded.md}", padding: "{spacing.md} {spacing.lg}" }
  popover:          { background: "{colors.surface-raised}", border: "1px solid {colors.hairline-strong}", radius: "{rounded.md}" }
  status-chip:      { radius: "{rounded.pill}", height: 20px, padding: "0 8px", font: "{typography.chip}", fill: "status hue at 12%", border: "status hue at 45%", dot: 6px }
  data-table:       { header: "{typography.label} in {colors.ink-dim}", row-height: 36px, cell-padding: "0 12px", font: "{typography.body-dense}", divider: "1px {colors.hairline}", hover: "{colors.hover}", selected: "{colors.amber-wash}" }
  nav-item:         { height: 32px, radius: "{rounded.sm}", active: "{colors.amber-wash} + {colors.ink}", idle: "{colors.ink-dim}" }
  notice:           { tones: "info | pending | danger", background: "tone wash", border: "1px tone line", icon: "leading 16px", radius: "{rounded.md}" }
  page-header:      { eyebrow: "amber area word + italic context", title: "{typography.heading-1}", intro: "{colors.ink-2}, 68ch", actions: "right; own row under 640px, primary full width", divider: "1px {colors.hairline}" }
  empty-state:      { border: "1px dashed {colors.hairline-strong}", radius: "{rounded.md}", icon: "16px in a 36px ring", copy: "what is here, how to fill it, one button" }
  scrollbar:        { width: thin, thumb: "rgba(245,239,225,0.14)", thumb-hover: "rgba(245,239,225,0.28)", thumb-active: "rgba(217,119,6,0.6)", track: transparent }
---

# Design system, HAND Command Center

The HUD-dark counterpart to HAND's public warm-editorial system at `../DESIGN.md`. Two rooms, one building. Tokens here are sourced from `web/3d-test/loading.html`, which is the visual North Star and the cold-boot loader for this app.

## Color strategy

**Committed.** One saturated color (amber `#d97706`) carries the role of action, state, attention, and accent across roughly 25 to 35% of any view. Tinted neutrals (cream ink on deep navy) fill the rest. The amber is not optional decoration. It is the operator's eye anchor. Without it, the HUD-dark surface would read as oppressive.

### Tokens (OKLCH where stated, hex for legacy compatibility)

| Token | Hex | OKLCH | Use |
|---|---|---|---|
| `--bg` | `#07090f` | `oklch(0.10 0.012 250)` | Page background, the void |
| `--bg-2` | `#0c1220` | `oklch(0.16 0.024 260)` | Card and panel base |
| `--bg-3` | `#13192b` | `oklch(0.22 0.028 260)` | Elevated panels, modals |
| `--ink` | `#f5efe1` | `oklch(0.945 0.022 80)` | Primary text, cream warmed toward amber |
| `--ink-dim` | `#8e8a7e` | `oklch(0.60 0.012 80)` | Secondary text |
| `--ink-faint` | `#4a4940` | `oklch(0.36 0.010 80)` | Non-text only: disabled, separators, decoration (2.2:1, never words) |
| `--amber` | `#d97706` | `oklch(0.66 0.18 50)` | Signature accent, primary action |
| `--amber-soft` | `#ffba49` | `oklch(0.82 0.15 65)` | Glow, focus rings, hover |
| `--amber-deep` | `#b45309` | `oklch(0.54 0.16 45)` | Pressed state (not yet a CSS token) |
| `--on-primary` | `#1a1208` | — | Text on an amber fill, the only one |
| `--success` | `#4ade80` | — | Success, awarded: the same green as `--status-won`; label ink `--status-won-ink #86efac` |
| `--danger` | `#f87171` | — | Errors and destructive actions only, never a status; text `--danger-ink #fda4a4` |
| `--grid` | `rgba(217,119,6,0.08)` | — | 56px HUD grid, radial-masked |
| `--hud` | `rgba(245,239,225,0.18)` | — | Brackets, ring chrome |
| `--hud-strong` | `rgba(245,239,225,0.55)` | — | Stronger brackets, key dividers |

No `#000` or `#fff` anywhere. Every neutral is tinted toward the amber hue (warm chroma 0.010 to 0.024).

### Status palette
Six tones, one meaning each; every status maps to one (`src/lib/status-tone.ts`) and chips paint from
`.status-chip[data-tone]`. Full table in "Status colours, one meaning each" below.

| Tone | Token | Grants |
|---|---|---|
| idle | `--status-idle #8e8a7e` | `discovery` |
| yours | `--status-yours #ffba49` | `drafting` |
| theirs | `--status-theirs #6b8eff` | `submitted` |
| live | `--status-live #73c9c1` | (none) |
| won | `--status-won #4ade80` | `awarded` |
| ended | `--status-ended #4a4940`, label `--ink-dim` | `declined`, `withdrawn`, `closed` |

## Typography

Three families, three jobs. Add a fourth display font for the loader chrome (see "Display font" below).

| Token | Family | Role |
|---|---|---|
| `--font-sans` | Inter (+ system fallbacks) | UI, body, headings, the workhorse |
| `--font-mono` | Inter (same as sans) | Kept as a name only; real code blocks use the system mono via `.prose-hud` |
| `--font-display` | TBD (see below) | Loader chrome, hero stage names, big stat numbers |
| `--font-serif` | Source Serif 4 | Reserved for retrospective pull-quotes if ever needed |

Inter is loaded via `next/font/google` with weights 200 to 700. No mono face is loaded.

### Display font, TBD

The loader currently uses JetBrains Mono uppercase 11px tracked 0.42em for "INITIALIZING SOVEREIGN RECIPROCATE." It reads as technical-spec, which is correct but flat. A display font in the slot would give the loader a true voice without changing the body chrome.

Three candidates worth probing in the visual mock pass:

1. **Major Mono Display** — geometric mono, more architectural than JetBrains Mono, retains the technical feel
2. **Space Grotesk** — humanist sans with geometric bones, distinct from Inter, plays well on dark
3. **Cinzel** — Roman caps display, gives the loader a "monument" feel, contrasts strongly with the technical Mono

Pick one in the shape pass.

### Scale

All headings use `clamp()` for fluid responsiveness.

| Element | Scale | Notes |
|---|---|---|
| `h1` | `clamp(1.625rem, 2.4vw, 2rem)` | Letter-spacing −0.025em |
| `h2` | `clamp(1.25rem, 1.8vw, 1.5rem)` | Letter-spacing −0.018em |
| `h3` | `clamp(1rem, 1.4vw, 1.125rem)` | Letter-spacing −0.012em |
| `body` | `0.9375rem` / `1.6` | Default |
| `prose` | `1rem` / `1.7` | Long-form, capped at 65ch |
| `eyebrow` | `12px`, italic Inter, weight 400, `--ink-dim` | Section labels (`.eyebrow`, `.hud-label`) |
| `caption` | `12px` Inter, `--ink-dim` | Timestamps, IDs |

Body line length is capped at 65 to 75ch via `--container-doc: 720px`.

## Layout

### Spacing scale

Modular 4-step. Used uniformly across the app.

| Token | Value |
|---|---|
| `--space-xs` | `0.25rem` |
| `--space-sm` | `0.5rem` |
| `--space-md` | `1rem` |
| `--space-lg` | `1.5rem` |
| `--space-xl` | `2rem` |
| `--space-2xl` | `3rem` |
| `--space-3xl` | `4rem` |

Vary spacing for rhythm. Section padding alternates between `--space-2xl` and `--space-3xl` to keep the page from feeling like a uniform grid.

### Container widths

| Token | Value | Use |
|---|---|---|
| `--container-max` | `1280px` | Full-width pages |
| `--container-doc` | `720px` | Long-form reading (detail view prose) |
| `--container-wide` | `1080px` | Kanban, dashboards |

### Cards

The kanban uses cards because the affordance (drag, group by column) is genuinely a card affordance. Other pages avoid cards by default. No nested cards.

## Chrome vocabulary (from `loading.html`)

These elements appear on every full-screen view. They're not decoration. They tell the operator where they are and that the system is alive.

- **Corner brackets** at 18px inset, 28x28px, 1px stroke `--hud`. Top-left, top-right, bottom-left, bottom-right. Frame the active surface.
- **HUD readouts** at the four corners in Inter 12px. Top-left shows app name and pillar. Top-right shows uplink state and project ref. Bottom-left shows current sequence. Bottom-right shows build version and dev FPS.
- **Concentric ring motif** on any "stage" view (loader, full-screen overlays). Outer ticked compass, mid dashed orbit, inner amber sweep. Rotation rates: outer 38s, mid 24s counter-spin, sweep 6s.
- **Center crosshair micro** at the active focal point, 4 tiny strokes at the center.

## Motion

anime.js (already loaded in `loading.html`) drives all custom motion. Tailwind transitions and CSS `@keyframes` handle hover and basic state.

### Motion vocabulary

- **Pulse** (1.1s, radial expand, amber glow): used on submit, save, accepting an AI suggestion. `cubic-bezier(0.22, 0.8, 0.2, 1)`
- **Burst** (one-shot, particle field): used on `awarded` status flip. The celebration moment. 30 to 50 particles, mixed amber + cream, decaying over 1.5s.
- **Sweep** (continuous amber gradient arc rotating): used on regenerate, sync, scanning. Inherits from the loader's ring sweep.
- **Cycle** (letter or word morph, 200 to 360ms): used on stage transitions in long flows. Inherits from the loader's H-A-N-D letter ladder.
- **Bloom** (radial light from center, soft, 1.4s): used on the loader-to-dashboard handoff and on "decision arrived" notification.
- **Card-pop** (200ms, transform translateY + scale): used on grant card hover, on AI suggestion arrival.
- **Drag-glow** (continuous while dragging, soft amber pulse on the active card): used when dragging a kanban card.

All motion respects `prefers-reduced-motion`. The `Reduce motion` toggle in Settings is the explicit override.

Avoid animating layout properties (per shared design law). Use `transform` and `opacity` only.

### Easing curves

| Curve | When to use |
|---|---|
| `cubic-bezier(0.22, 0.8, 0.2, 1)` | Default ease-out-quart, most transitions |
| `cubic-bezier(0.16, 1, 0.3, 1)` | Ease-out-expo, larger transforms, pulse |
| `cubic-bezier(0.7, 0, 0.2, 1)` | Ease-in-out-quart, letter cycles |

No bounce. No elastic. Per shared design law.

## Components

### Buttons

| Variant | Tailwind base |
|---|---|
| Primary | Amber fill, ink-dark text, soft amber-glow shadow on hover, pulse on press |
| Secondary | Amber outline 1px on dark, amber text, hover fills 12% amber |
| Destructive | Warning red outline, never solid |
| Ghost | Ink-dim text only, hover ink-cream |

Focus ring is `--amber-soft` 2px offset 2px.

### Inputs

Dark `--bg-2` fill, 1px `--hud` border, focus ring amber-soft. Labels are `.hud-label`: italic Inter 12px/400 in `--ink-dim`. Help text and placeholders in `--ink-dim` 12px or larger.

### Status chips

Pill shape, the status tone above with a 6px dot, Inter uppercase 11px tracked 0.08em.

### Cards (kanban)

`--bg-2` fill, 1px `--hud` border, corner brackets at smaller scale (12x12px) on hover only. Status chip top-left, fit-score chip top-right, funder name + deadline in body, days-since-discovered in footer.

## Empty states

Helpful, not cute. Format:
```
<one-line statement of what is here>
<one-line description of how to populate>
<call-to-action button>
```

Example for an empty pipeline column:
```
Nothing in Submitted.
Drag a card from Drafting once you've sent the application.
```

## Imagery and iconography

- **Icons**: lucide-react. 16px or 20px. Stroke 1.8px. Color inherits.
- **Photography**: none in v1. The command center is text-and-chrome.
- **Illustration**: the 3D rigged hand from `web/3d-test/models/jtoastie-rigged-hand.glb`. Used in the loader. Available as a smaller accent on the auth login page.
- **Branding**: HAND amber hand silhouette from `web/assets/favicon.svg`. Used as favicon and as a small accent in the sidebar.

## Two rooms

The public-facing surfaces at `web/foundation-campaign/`, `web/discovery/`, `web/governance/`, `web/grants/` (public tracker), `web/reciprocates/`, and `web/sovereign-reciprocates/` use the warm-editorial system documented at `../DESIGN.md`. White surfaces, near-black text with warm cast, amber accent at five to ten percent.

The command center inverts that into HUD-dark. Both share:
- The amber accent (`#d97706`)
- The Inter typeface family
- The corner-bracket motif (subtler on the public side)
- The HAND amber hand silhouette as the brand mark

What differs:
- Surface (white vs navy)
- Text color (near-black vs cream)
- Grid density (none on public; subtle on command)
- Motion (gentle fades vs deliberate pulses and bursts)
- Chrome (clean editorial vs operator HUD)

The two rooms are intentional. A patron arriving at the foundation campaign should never see the command center's HUD chrome. A grant admin in the command center should never feel like they're in a marketing brochure.

## System discipline (added 2026-12-02, measured)

Everything above records the intent. This section records what the running app measured on
2026-12-02 (local, preview role, 32 routes at 1440 and 390) and the one system new work follows.
The front matter at the top of this file holds the tokens. Reference for the discipline, not the
brand: Linear (getdesign `linear.app`): one surface ladder, few hairlines, four radii, a status
colour that means one thing. HAND keeps its amber, cream, navy, Inter and chrome.

Where the prose above and the code disagree today, this section says which way to go:

| Topic | Prose above | Code today | Going forward |
|---|---|---|---|
| Mono face | JetBrains Mono for eyebrows, IDs, table headers | `--font-mono` resolves to Inter; JetBrains Mono is not loaded | Inter everywhere. Real code blocks use the system mono. |
| Labels | Uppercase mono 11px tracked | Two languages: italic Inter eyebrows (177 uses) and uppercase tracked 10px (165 uses) | One label: italic Inter 12px/400, `ink-dim`. Uppercase tracking survives only inside status chips and `kbd`. |
| `submitted` colour | Blue band | Chip amber, card top edge blue, README amber | Blue (`status-theirs`). |
| `declined` / `withdrawn` | Red / violet | Grey / faint | Ended grey. Red is never a status. |
| Success | `--ok #10b981` | `--success` is amber-soft; greens `#4ade80`, `#22c55e`, `#86efac` in use | One green, `status-won #4ade80`, label ink `#86efac`. |
| `--bg-3` | Defined | Missing from `globals.css` | Add it; popovers, palette, drawers, modals sit on it. |

Wave 1 (2026-12-02, branch `fix/command-design-wave-1`) brought the code in line for the mono face,
`submitted`, `declined`/`withdrawn`, success and `--bg-3`, and set the 12px / `ink-dim` text floor.
Wave 2 (2026-12-12, branch `feat/command-design-wave-2`) closed both: labels are italic sentence
case outside status chips and `kbd`, and `.data-table` is the one table style. See "Wave 2" below.

### One grey ladder

Measured: 38 distinct background colours, 36 border colours, 20 text colours across 32 routes.
In source: 19 distinct cream alphas (`rgba(245,239,225,0.018 … 0.55)`), 12 distinct canvas alphas,
19 distinct amber alphas. Collapse them to these, and nothing else:

- **Surfaces**: `canvas` → `surface` → `surface-raised`. Inputs sit in `well`. Overlays use `scrim`.
- **Lines**: `hairline` (0.06, dividers and panel edges), `hairline-strong` (0.12, inputs, popovers,
  outlined controls), `hud` (0.18, brackets and chrome only). Hover fill is `hover` (0.04).
- **Ink**: `ink` (titles, values), `ink-2` (descriptions, secondary copy), `ink-dim` (labels, meta,
  timestamps). **`ink-dim` is the floor for text.** `ink-faint` measured 2.2:1 on the canvas and
  carried 681 of 2,080 text nodes (33%), including every form label; it is for disabled controls,
  separators and decoration, never for words someone has to read.
- **Amber washes**: `amber-wash` (0.08, selected/active), `amber-line` (0.35, outlines), `amber-glow`
  (0.55, glow only). Arbitrary `rgba(...)` in a `className` is a smell: add a token instead.

### One radius scale

Measured: 12 distinct radii (6px ×690, pill ×113 across three spellings, 10px ×95, 4px ×91,
50% ×20, 12px ×9, plus 2, 7, 8, 14, 16). Going forward: `xs 4` (kbd, chips inside inputs, fit keys),
`sm 6` (every control), `md 10` (every container), `pill` (status chips, avatars). 12px tiles and
the 7px/14px/16px one-offs move to `md`; `rounded-full`/`50%`/`999px` all become `pill`.

### Buttons

Measured: 49 distinct button looks (background · colour · border · radius · height · size · weight).
`components/ui/button.tsx` defines the right four variants but only 1 file imports it; 98 raw
`<button>` elements style themselves. Primary amber appears with three text colours (`#1a1208`,
`#1a1206`, and white in `resend-action-panel.tsx`, which is 3.2:1 and fails). Heights seen: 16 to 39px.

Rule: every button is `<Button variant size>`. Four variants (primary, secondary, ghost, danger),
three heights (28 / 32 / 36), 44px minimum tap height under 640px. Primary text is always
`on-primary`. One primary per view; on a detail page that is the save or the stage move, not
"Paste RFP".

### One table style

Today there are four list looks: the data table (`sites-table`, boilerplate: uppercase 10px
`ink-faint` headers, ~44px rows), the markdown table in `.prose-hud` (boxed cells, italic headers),
`divide-y` row lists (6 files), and cards. Going forward, anything with columns is the `data-table`:

- Header: `label` style (italic 12px `ink-dim`), no fill, `hairline` under it, sticky on scroll.
- Rows: 36px, `body-dense` 13px, `hairline` dividers, no vertical rules, `hover` on hover, `amber-wash` when selected.
- Numbers right-aligned with tabular figures; money with commas and no rounding (`$22,777`); dates `Dec 2` in the row, full date in a tooltip.
- Status is a `status-chip` in its own column, never coloured row text.
- Under 640px a table becomes stacked rows (title line, then two meta values), never a sideways scroll.
- Markdown tables in prose follow the same rules (drop the boxed cells).

Cards stay for the kanban only (the affordance is genuinely a card). Row lists are tables with one column.

### Status colours, one meaning each

Measured: amber carries at least ten meanings today (primary action, active nav, selected fit
score, links, the admin role chip, and the statuses drafting, submitted, demo built, contacted,
interested); blue means both `discovery` and `submitted`; there are four greens and a lavender.
Six hues, one meaning each, used the same way in grants, Develop, inbox, calls and feedback:

| Hue | Token | Means | Grants | Develop leads | Elsewhere |
|---|---|---|---|---|---|
| Grey | `status-idle` | Not started, parked | discovery | prospect | inbox: needs triage is NOT idle (it is yours) |
| Amber | `status-yours` | Waiting on the operator | drafting | demo built, interested | inbox needs triage, feedback new |
| Blue | `status-theirs` | Out the door, waiting on them | submitted | contacted | invite sent |
| Teal | `status-live` | Happening now | (none) | (none) | call connected, transcribing, sync running |
| Green | `status-won` | Done and won | awarded | closed | delivered |
| Faint | `status-ended` | Ended without a win | declined, withdrawn | passed | discarded |

Red (`danger`) is for errors and destructive buttons only, never a status. The admin role chip and
other identity tags are neutral (`hairline-strong` outline, `ink-dim`), not amber. Fit score is a
neutral 1 to 5 key row with the chosen key in `amber-wash`; the kanban band keeps 4 to 5 in amber
because a strong fit is the operator's move. Every chip pairs the hue with its word: colour is never
the only signal. Chip text is 11px, never 10.

### Density

- UI body 14px, tables 13px, labels and captions 12px, chips 11px. **Nothing under 11px.**
  Measured: 34 distinct font sizes; 702 text nodes at 10px (`text-[10px]` ×160 in source) and 4 at 9px.
- Rows 36px, controls 32px, nav items 32px on desktop. Phone: 44px tap targets, same type sizes.
- Page padding 24px desktop, 16px phone. Panel padding 16px/24px. Gaps from the spacing scale only.
- Tabular figures on every number, money and time.
- Weight 300 italic at 12px (today's `.eyebrow`) is too thin on this canvas: labels use 400.

### Phone

Measured at 390: no horizontal overflow on any route, but the permanent 56px icon rail takes 14%
of the width and page headers keep their actions inline, so on Develop/Projects the intro wraps one
or two words per line and "+ New" is clipped at the edge. Rules: under 640px the page header stacks
(title, one line of intro, actions on their own row, primary full width); the rail becomes a bottom
bar of five places plus Menu, or a top menu button, not a standing column.

### Empty, loading, error and degraded states

These are screens. Each has one component, used everywhere:

- **Empty** keeps the format above (what is here, how to fill it, one button). The palette's
  "Nothing matches. Try a shorter query" is the model.
- **Loading**: skeleton rows in the real layout (`hover` fill, 36px rows, no shimmer under reduced
  motion). No full-page spinners; the amber Sweep belongs inside the button that started the work.
  Every route group gets a `loading.tsx`; today there are none.
- **Error**: an `error.tsx` per route group in HUD-dark: what failed in one line, what still works
  ("the markdown file is canonical and safe"), a Retry button, and the error digest in `ink-dim`.
  Today there is no `error.tsx`, `not-found.tsx` or `global-error.tsx`: an unknown URL shows
  Next's default white 404 page outside the dashboard and a bare "404 | This page could not be
  found." inside it.
- **Degraded / pending config** ("Sync · pending", "Config · pending"): the `notice` component,
  pending tone (amber left edge), one sentence, the command in a code chip. This pattern is already
  good; make it one component.
- **Destructive confirm** stays two-step (arm, confirm) as in the attachment vault.

### Known gaps (2026-12-02)

- Lists were measured empty: with no Supabase env the app runs in its preview role, so the kanban,
  funders, inbox, Develop and tables rendered their empty states. Populated list styling above is
  read from the code (`kanban/*`, `develop/sites-table.tsx`, `boilerplate/page.tsx`), not measured.
- Voice: em dashes removed from operator-facing strings in wave 1 (onboarding, settings, invites,
  apply form, role labels). Date ranges keep the en dash.
- Evidence: `~/design-library/_hand/command/2026-12-02/` (screens, `census.json`) and the scout
  capture `~/design-library/127.0.0.1:3311/2026-12-02/` (`tokens-1440.json`). Not in the repo.

## Wave 2 (2026-12-12, measured on `feat/command-design-wave-2`)

What changed in the system, and the rule each change sets. Before/after screens at 1440 and 390
were taken locally and are not in the repo.

### Tokens are CSS now
The front-matter ladder exists as variables in `globals.css` and as Tailwind colours:
`--ink-2`, `--well`, `--scrim`, `--hover`, `--hairline`, `--hairline-strong`, `--amber-wash`,
`--amber-line`, plus motion tokens `--ease-out`, `--ease-expo`, `--dur-fast 120ms`,
`--dur-base 200ms`, `--dur-slow 320ms`. New code uses `var(--hairline)`, never
`rgba(245,239,225,0.06)` in a className. Older files still carry the literals; convert them when
you touch them.

### Scrollbars
Thin everywhere, no track, a cream thumb at 0.14 that rises to 0.28 on hover and turns amber while
dragged, through `::-webkit-scrollbar` (Chromium and Safari). Firefox gets thin + the cream thumb
via `scrollbar-color` behind `@supports not selector(::-webkit-scrollbar)`; it has no hover or drag
state. Never set `scrollbar-width`/`scrollbar-color` where Chromium sees it: Chromium 121+ then
ignores every `::-webkit-scrollbar` rule.
`color-scheme: dark` so native controls match.

### Focus, selection, reduced motion
- One focus ring for every interactive element: `amber-soft` 2px, offset 2px, instant, keyboard only
  (`:focus-visible`). Inputs keep their own amber border focus.
- Text selection is amber at 0.35.
- `prefers-reduced-motion: reduce` stops every animation and transition app-wide; components do
  not need their own guard (anime.js helpers keep theirs).

### Shell
- **Sidebar** 240px, five groups: Desk (Dashboard, Inbox), Funding (Grants, Deadlines, Funders),
  Work (Projects, Call desk, Reciprocates), Signals (Feedback, Site activity, Page review), Tools
  (Templates, Resend, Settings). Group labels replace the per-row meta tags. Active row:
  `amber-wash` fill, amber icon, a 6px amber dot; never a side stripe. Legacy routes (`/develop`,
  `/pins`, `/inspector`, `/boilerplate`) light their area.
- The operator can **fold** the sidebar to a 64px icon rail (labels move to tooltips and
  aria-labels). The choice is the `hand_cc_sidebar` cookie, read by the server layout, so there is
  no flash.
- **Search** is a button (sidebar, and the phone header) that opens the palette; cmd/ctrl+K still
  works. Event: `hand:command-palette-open`.
- **Top bar** says where you are: `Command / Group / Area`, only the area in ink. Both bars stick
  and blur the content under them.
- Content max width 1440px; the footer tagline is an italic caption, not uppercase.

### Page header
`components/ui/page-header.tsx` on every list page: amber area word (the sidebar group) plus an
italic context phrase, the title (24px/600, tracking -0.02em), one or two lines of intro in
`ink-2` capped at 68ch, actions at the right, a hairline under the block. Under 640px the actions
take their own row and the last (primary) stretches. The H-A-N-D pillar codes
(`H · HOLISTIC · ...`) are gone from eyebrows; they stay in the docs.

### Notice, empty, loading
- **Notice** (`components/states/notice.tsx`): pending (amber), info (neutral), danger (red, errors
  only). Tinted fill, a full 1px line in the tone and a leading icon. No side stripe: a coloured
  `border-left` reads as decoration and is banned by the design kit. Commands go in `NoticeCode`.
- **EmptyState** (`components/states/empty-state.tsx`): dashed `hairline-strong` frame, an icon in
  a ring, the line, the hint, at most one button. Kanban columns use the same dashed slot ("Nothing
  in Submitted."), which turns amber under a dragged card.
- **Loading** skeletons use `.skeleton` (hover fill, slow breathe) in the PageHeader shape and 36px
  rows.

### Home desk (dashboard)
Read order: **Needs you** (the operator's moves, ranked: deadlines inside a week, feedback to
triage with high/critical called out, projects at our step, drafting grants, access requests),
then **Deadlines** as rows with the status chip and a right-aligned day count, then **At a glance**
(four counts in one block, not four cards), then **Funding** (counts and money with every dollar)
with a stacked **status bar** per pipeline whose legend pairs each hue with its word, then the
three streams (feedback, projects with their status chip, public visits). The logic lives in
`lib/dashboard/summary.ts` (pure, tested); the page only fetches.

### Boards and tables
- Kanban: phone is one stacked column. md to xl, 15rem columns scroll sideways with snap and a
  right-edge fade until the end. xl (1280) and up, all six fit: four open columns at 9rem+ and
  Declined/Withdrawn narrower (0.7fr). The fit chip sits in the card's meta row so titles get the
  full width. Column money sits on the eyebrow line, in full (`$62,777`, never `$63K`).
- Toolbars are a sentence ("9 grants · $121,577 expected from open grants · Drag a card to move
  it"). The figure is the home page's Expected: open statuses only, ask weighted by fit / 5.
  "Syncing" is a live-tone chip with the halo.
- Card meta is sentence case: `Fit 4`, `Rolling`, `Found 40d ago`, `No site`, `155 reviews`.
- `.data-table` in `globals.css` is the one table: sticky italic header on `surface`, 36px rows,
  13px, hairline dividers, hover fill, `aria-selected` rows in `amber-wash`, `.num` cells right
  aligned with tabular figures. `.row-link` is the one-column version for dashboard lists (44px on
  phones).

### Motion vocabulary (CSS, all transform/opacity)
| Class | Use | Timing |
|---|---|---|
| `.page-enter` | every dashboard screen (`template.tsx`) | 4px rise, 320ms ease-out |
| `.rise-in` + `--i` | dashboard modules, staggered | 6px rise, 420ms expo, 45ms step |
| `.meter-in` + `--i` | status bar segments | scaleX from 0, 700ms expo |
| `.live-dot` | something happening now (status-live) | 2.4s halo |
| `.pop-in` / `.fade-in` | palette panel / backdrops | 200ms |
| `.drawer-in` | phone nav drawer | 16px slide, 200ms expo |
| `.skeleton` | loading blocks | 1.6s breathe |

### Dev-only design preview
`/dev/design` (`?view=kanban|projects|sites`) renders the dashboard, both kanbans and the live-sites
table on invented fixtures (`lib/dashboard/fixtures.ts`). It needs a dev server (`npm run dev`)
AND `COMMAND_DESIGN_PREVIEW=1`. The page checks `process.env.NODE_ENV` literally, so a production
build drops the preview and its fixtures at build time, and `src/proxy.ts` answers `/dev/*` with a
true 404; setting NODE_ENV=development on a production build does not turn it on. After a build,
`npm run check:preview-build` fails if any fixture text reached `.next/`. Do not drag cards there:
the server actions are real.

### Still open after wave 2
- Older components still carry literal `rgba(...)` greys and amber alphas; convert on touch.
- Detail pages (grant, funder, project) and forms did not get a layout pass.
- Empty states inside configured-but-empty pages (grants, funders, templates) still use their own
  centred panels; move them to `EmptyState`.
- The palette does not list pages yet ("Go to Grants"); it searches records only.
