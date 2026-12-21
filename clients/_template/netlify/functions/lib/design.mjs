// The engine's `design` section (config.design): palette, accent, fonts,
// corners, spacing, motion. What leaves here is CSS variables and, for a font
// the pack approved, its stylesheet link. Never free CSS: every value is a
// hex colour or something the pack wrote in site.config.mjs.
//
// Contrast: the accent must read on every surface it sits on (bg, bg-2, bg-3).
// publish refuses one that does not and names the closest that does; the page
// itself moves it there, so a later change of look can never make it unreadable.

import { config } from './config.mjs';
import { AA, closestReadable, contrast, hexToRgb, mix, themeVarsFor } from './theme.mjs';
import { e } from './html.mjs';

export const DESIGN_SECTION = 'design';
export const LARGE = 3;
const AS_IS = { value: '', label: 'As the site was set up' };
const LABELS = { square: 'Square', soft: 'Soft', round: 'Round', tight: 'Closer together', roomy: 'More room', calm: 'Calm', none: 'None' };
const KINDS = [['corners', 'Corners', ''], ['spacing', 'Space between sections', ''], ['motion', 'Motion', 'A visitor who asked their device for less motion always gets less.']];

export function designSection(d = config.design) {
  for (const p of d.palettes) {
    const t = { ...config.theme, ...p.theme };
    for (const k of ['ink', 'ink-2']) for (const s of surfaces(t)) if (hexToRgb(t[k]) && contrast(t[k], s) < AA) throw new Error(`site.config.mjs: design.palettes ${p.id}: ${k} does not read on ${s} (needs ${AA}:1)`);
    if (accentProblem(t.accent, t, d)) throw new Error(`site.config.mjs: design.palettes ${p.id}: accent: ${accentProblem(t.accent, t, d).message}`);
  }
  const pick = (key, label, rows, help) => ({ key, type: 'select', label, ...(help ? { help } : {}), options: [AS_IS, ...rows.map((r) => ({ value: r.id, label: r.label }))] });
  return {
    key: DESIGN_SECTION,
    label: 'Design',
    help: 'Optional. Anything left as it was set up stays that way. Look at the preview before you publish.',
    fields: [
      ...(d.palettes.length ? [pick('palette', 'Colours', d.palettes)] : []),
      ...(d.colour || d.accents.length ? [{ key: 'accent', type: 'color', label: 'Main colour', help: 'Buttons and highlights. A colour that would be hard to read is refused, with the closest one that works.', choices: d.accents, ...(d.colour ? {} : { only_choices: true }) }] : []),
      ...(d.fonts.length ? [pick('font', 'Fonts', d.fonts)] : []),
      ...KINDS.filter(([k]) => Object.keys(d[k]).length).map(([k, label, help]) => pick(k, label, Object.keys(d[k]).map((id) => ({ id, label: LABELS[id] || id })), help)),
    ],
  };
}

const surfaces = (t) => ['bg', 'bg-2', 'bg-3'].map((k) => t[k]).filter((v) => hexToRgb(v));
const paletteOf = (s, d) => (d.palettes.find((p) => p.id === s.palette) || { theme: {} }).theme;

function accentProblem(accent, theme, d) {
  const min = d.accentOn === 'text' ? AA : LARGE;
  if (!hexToRgb(accent) || surfaces(theme).every((s) => contrast(accent, s) >= min)) return null;
  const closest = closestReadable(accent, surfaces(theme), min);
  return { message: `${accent} is hard to read on this background (it needs ${min}:1).${closest ? ` The closest that works is ${closest}.` : ''}`, ...(closest ? { closest } : {}) };
}

export function designProblems(content, d = config.design) {
  const s = (content && content[DESIGN_SECTION]) || {};
  if (!d || !s.accent) return [];
  if (!d.colour && !d.accents.some((a) => a.value === s.accent)) return [{ path: 'design.accent', message: 'Pick one of the colours offered.' }];
  const p = accentProblem(s.accent, { ...config.theme, ...paletteOf(s, d) }, d);
  return p ? [{ path: 'design.accent', ...p }] : [];
}

// The accent and the shades the theme derives from it. Only keys the theme
// already has are written, so a pack never meets a variable it did not know.
function accentTokens(wanted, theme, d) {
  const min = d.accentOn === 'text' ? AA : LARGE;
  const on = surfaces(theme);
  const accent = closestReadable(wanted, on, min) || wanted;
  const toward = contrast('#ffffff', theme.bg) >= contrast('#000000', theme.bg) ? '#ffffff' : '#000000';
  const text = (c) => closestReadable(c, on, AA) || toward;
  const label = [theme['on-accent'], '#ffffff', '#111111', '#000000'].find((c) => hexToRgb(c) && contrast(c, accent) >= AA) || '#000000';
  const paint = (c) => closestReadable(c, [label], AA) || accent;
  const t = {
    accent, 'on-accent': label,
    'accent-2': text(mix(accent, toward, 0.3)), 'accent-3': text(mix(accent, toward, 0.6)),
    'accent-deep': paint(mix(accent, '#000000', 0.3)), 'accent-hi': paint(mix(accent, '#ffffff', 0.12)), 'accent-glow': accent,
  };
  return Object.fromEntries(Object.entries(t).filter(([k]) => k === 'accent' || k === 'on-accent' || hexToRgb(theme[k])));
}

// What the head needs, or null when nothing is stored: { bg, font, style }.
export function designFor(content, theme = config.theme, d = config.design) {
  const s = content && content[DESIGN_SECTION];
  if (!d || !s) return null;
  const palette = paletteOf(s, d);
  const merged = { ...config.theme, ...theme, ...palette };
  const font = d.fonts.find((f) => f.id === s.font) || null;
  const tokens = {
    ...palette,
    ...(hexToRgb(s.accent) ? accentTokens(s.accent, merged, d) : {}),
    ...(font ? { 'font-display': font.display, 'font-body': font.body } : {}),
    ...(d.corners[s.corners] || {}), ...(d.spacing[s.spacing] || {}), ...(d.motion[s.motion] || {}),
  };
  if (!Object.keys(tokens).length) return null;
  const still = d.motion.none && d.motion[s.motion] ? `@media (prefers-reduced-motion:reduce){:root{${themeVarsFor(d.motion.none)}}}` : '';
  return { bg: merged.bg, font, style: `<style id="design">:root{${themeVarsFor(tokens)}}${still}</style>` };
}

export const fontSheet = (font) => (font && font.css ? `<link href="${e(font.css)}" rel="stylesheet">` : '');
