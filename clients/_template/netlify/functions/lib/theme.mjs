// Theme math shared by the site renderer (blocks.mjs) and the admin page.
// The site gets config.theme verbatim as CSS variables. The admin gets the
// same palette plus derived surfaces (bg-2…4, ink-2/3, accent-2/3/deep/hi,
// on-accent, ok/bad, sheen) for anything the pack did not define, and the
// "feel" tokens (radii, label case, weights) from config.theme.admin, so the
// editor reads as the site it edits — pill-and-glow for one brand, square
// hairlines for another.

import { config } from './config.mjs';

export function hexToRgb(hex) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]) {
  return `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
}

// mix(a, b, t): a moved t of the way toward b, in sRGB.
export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  if (!A || !B) return a;
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
}

export function luminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const f = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}

export function isDark(hex) {
  return luminance(hex) < 0.4;
}

// WCAG contrast ratio of two hex colours (1 to 21).
export function contrast(a, b) {
  const x = luminance(a) + 0.05, y = luminance(b) + 0.05;
  return x > y ? x / y : y / x;
}

// Body text and button labels must read at 4.5:1 (WCAG AA) whatever colours
// a client brings.
export const AA = 4.5;

// `color` moved the least distance toward `target` that reads at `min` on
// every surface; null when even `target` does not.
function fit(color, surfaces, target, min = AA) {
  const ok = (c) => surfaces.every((s) => contrast(c, s) >= min);
  if (ok(color)) return color;
  if (!ok(target)) return null;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const m = (lo + hi) / 2;
    if (ok(mix(color, target, m))) hi = m;
    else lo = m;
  }
  return mix(color, target, hi);
}

// The closest colour to `color` that reads at `min` on every surface, going
// toward white or black, whichever is nearer; null when neither does.
export function closestReadable(color, surfaces, min = AA) {
  const far = (c) => { const a = hexToRgb(c), b = hexToRgb(color); return a.reduce((n, v, i) => n + (v - b[i]) ** 2, 0); };
  return ['#ffffff', '#000000'].map((t) => fit(color, surfaces, t, min)).filter(Boolean).sort((a, b) => far(a) - far(b))[0] || null;
}

// The pole (white or black) that reads best on `bg`.
const poleFor = (bg) => (contrast('#ffffff', bg) >= contrast('#000000', bg) ? '#ffffff' : '#000000');

// The guarantee, applied to the merged admin tokens (so a pack's own values
// are held to it too): every text colour reads at 4.5:1 on the canvas, cards
// and sheets (bg, bg-2, bg-3), moved toward ink and then toward white/black
// only as far as needed; the button label (on-accent) is the one of the
// pack's own, white or near-black that reads on the accent; and each colour
// the primary button is painted with is nudged away from that label until it
// reads too.
export function ensureReadable(tokens) {
  const t = { ...tokens };
  const hex = (v) => (hexToRgb(v) ? v : null);
  const surfaces = ['bg', 'bg-2', 'bg-3'].map((k) => hex(t[k])).filter(Boolean);
  if (!surfaces.length) return t;
  const pole = poleFor(t.bg);
  const settle = (key, toward) => {
    if (!hex(t[key])) return;
    t[key] = fit(t[key], surfaces, toward) || fit(t[key], surfaces, pole) || pole;
  };
  settle('ink', pole);
  for (const key of ['ink-2', 'ink-3']) settle(key, hex(t.ink) || pole);
  for (const key of ['accent-2', 'accent-3', 'ok', 'bad']) settle(key, pole);

  const accent = hex(t.accent);
  if (!accent) return t;
  if (!(hex(t['on-accent']) && contrast(t['on-accent'], accent) >= AA)) {
    const best = contrast('#ffffff', accent) >= contrast('#111111', accent) ? '#ffffff' : '#111111';
    t['on-accent'] = contrast(best, accent) >= AA ? best : poleFor(accent);
  }
  const label = t['on-accent'], away = poleFor(label);
  const paint = String(t['btn-primary-bg'] || '');
  t['btn-primary-bg'] = paint.replace(/var\(--([\w-]+)\)|#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi, (m, name) => {
    const c = name ? hex(t[name]) : m;
    if (!c || contrast(label, c) >= AA) return m;
    return fit(c, [label], away) || away;
  });
  return t;
}

// :root declarations for any token object (a pack uses this to inject an
// alternate palette when the owner picks a different theme at runtime).
export function themeVarsFor(tokens) {
  return declarations(tokens);
}

function declarations(tokens) {
  const out = [];
  for (const [key, value] of Object.entries(tokens)) {
    if (value == null || typeof value === 'object') continue;
    out.push(`--${key}:${value}`);
    const rgb = hexToRgb(value);
    if (rgb) out.push(`--${key}-rgb:${rgb.join(' ')}`);
  }
  return out.join(';');
}

// :root variables for the SITE: every config.theme key (except `admin`) +
// the two font stacks.
export function siteThemeVars() {
  const { admin, ...palette } = config.theme;
  return declarations({ ...palette, 'font-display': config.fonts.display, 'font-body': config.fonts.body });
}

// The admin's full token set: pack palette, derived gaps, feel defaults,
// then held to 4.5:1 (ensureReadable). `t` defaults to the site's theme.
export function adminTheme(t = config.theme) {
  const { admin: feel = {}, ...palette } = t;
  const bg = t.bg, ink = t.ink, accent = t.accent;
  const dark = isDark(bg);
  const toward = dark ? '#ffffff' : '#000000';
  const derived = {
    'bg-2': mix(bg, ink, 0.05),
    'bg-3': mix(bg, ink, 0.1),
    'bg-4': mix(bg, ink, 0.16),
    'ink-2': mix(ink, bg, 0.22),
    'ink-3': mix(ink, bg, 0.48),
    'accent-2': mix(accent, toward, dark ? 0.25 : 0.15),
    'accent-3': mix(accent, toward, dark ? 0.5 : 0.3),
    'accent-deep': mix(accent, '#000000', 0.3),
    'accent-hi': mix(accent, '#ffffff', 0.12),
    'on-accent': contrast('#ffffff', accent) >= contrast('#111111', accent) ? '#ffffff' : '#111111',
    sheen: dark ? '#ffffff' : '#000000',
    ok: dark ? '#57e6a1' : '#1e9e63',
    bad: dark ? '#ff6b8a' : '#c8324f',
    // hairlines: a pack may set line/line-2 in its palette (e.g. gold-35)
    line: 'rgb(var(--accent-2-rgb) / 0.14)',
    'line-2': 'rgb(var(--accent-2-rgb) / 0.3)',
  };
  const FEEL = {
    r: '12px', // inputs, list rows, toasts
    'r-lg': '16px', // cards, sections, the login card
    'r-btn': '999px', // buttons
    'r-pill': '999px', // tabs, badges, the save bar
    'label-transform': 'none',
    'label-spacing': '0.04em',
    'display-weight': '800',
    'display-spacing': '-0.02em',
    'btn-weight': '700',
    'btn-primary-bg': 'linear-gradient(135deg, var(--accent-hi), var(--accent) 45%, var(--accent-deep))',
    'btn-primary-shadow': '0 8px 24px -8px rgb(var(--accent-rgb) / 0.7)',
    'glow-opacity': '1', // the soft accent radials behind the editor
  };
  return ensureReadable({
    ...derived,
    ...palette,
    ...FEEL,
    ...feel,
    'font-display': config.fonts.display,
    'font-body': config.fonts.body,
    'color-scheme': dark ? 'dark' : 'light',
  });
}

export function adminThemeVars() {
  return declarations(adminTheme());
}
