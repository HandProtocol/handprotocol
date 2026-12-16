// The editor must be readable on ANY client's colours: every text colour at
// 4.5:1 on the canvas, cards and sheets, and the primary button's label at
// 4.5:1 on the accent and on every colour the button is painted with.
// Runs lib/theme.mjs over this site's theme, every sibling client's theme
// when this sits in the monorepo's clients/ folder, and a few hard colours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { config } from '../netlify/functions/lib/config.mjs';
import { AA, adminTheme, contrast, hexToRgb } from '../netlify/functions/lib/theme.mjs';

const TEXT = ['ink', 'ink-2', 'ink-3', 'accent-2', 'accent-3', 'ok', 'bad'];

const themes = [['this site', config.theme]];
const clients = new URL('../../', import.meta.url);
if (fs.existsSync(new URL('_template/ENGINE_FILES', clients))) {
  for (const dir of fs.readdirSync(clients).sort()) {
    const file = new URL(`${dir}/site.config.mjs`, clients);
    if (!fs.existsSync(file)) continue;
    const raw = (await import(file.href)).default;
    if (raw && raw.theme && raw.theme.bg && raw.theme.accent) themes.push([dir, raw.theme]);
  }
}
const HARD = {
  'orange on cream (white label was 3.1:1)': { bg: '#f4f0e6', ink: '#14213d', accent: '#ff5a1f' },
  'yellow accent on white': { bg: '#ffffff', ink: '#222222', accent: '#ffd400' },
  'mid grey accent': { bg: '#ffffff', ink: '#333333', accent: '#808080' },
  'a pack ink-3 that is too faint': { bg: '#ffffff', ink: '#111111', 'ink-3': '#bbbbbb', accent: '#1c65c8' },
  'neon on near-black, dim captions': { bg: '#050805', ink: '#d7f5dc', 'ink-3': '#3f5f48', accent: '#39ff88' },
  'mid-tone canvas': { bg: '#7a7a7a', ink: '#ffffff', accent: '#ff0000' },
  'flat button in a pale brand colour': { bg: '#ffffff', ink: '#1a1a1a', accent: '#0a2c71', pale: '#cfe3ff', admin: { 'btn-primary-bg': 'var(--pale)' } },
};
for (const [name, t] of Object.entries(HARD)) themes.push(['hard: ' + name, t]);

// every hex colour the primary button is painted with (var(--x) resolved)
function paint(t) {
  const out = [];
  String(t['btn-primary-bg']).replace(/var\(--([\w-]+)\)|#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi, (m, name) => {
    const c = name ? t[name] : m;
    if (hexToRgb(c)) out.push(c);
    return m;
  });
  return out;
}

for (const [name, theme] of themes) {
  test(`readable admin colours: ${name}`, () => {
    const t = adminTheme(theme);
    const surfaces = ['bg', 'bg-2', 'bg-3'].map((k) => t[k]).filter((c) => hexToRgb(c));
    assert.ok(surfaces.length, 'has a hex canvas');
    for (const key of TEXT) {
      if (!hexToRgb(t[key])) continue;
      for (const s of surfaces) assert.ok(contrast(t[key], s) >= AA, `${key} ${t[key]} on ${s} is ${contrast(t[key], s).toFixed(2)}:1`);
    }
    for (const c of [t.accent, ...paint(t)]) assert.ok(contrast(t['on-accent'], c) >= AA, `button label ${t['on-accent']} on ${c} is ${contrast(t['on-accent'], c).toFixed(2)}:1`);
  });
}

test('colours that already pass are left exactly as the pack set them', () => {
  const pack = { bg: '#082625', ink: '#ECEBE3', 'ink-2': '#CBD3CD', 'ink-3': '#A6BAB6', accent: '#D8C971', 'on-accent': '#082625' };
  const t = adminTheme(pack);
  for (const key of ['ink', 'ink-2', 'ink-3', 'on-accent']) assert.equal(t[key], pack[key]);
});

test('the button label is picked by contrast, not by a brightness cut-off', () => {
  // white on this orange is 3.1:1; near-black reads
  assert.equal(adminTheme({ bg: '#f4f0e6', ink: '#14213d', accent: '#ff5a1f' })['on-accent'], '#111111');
  assert.equal(adminTheme({ bg: '#07060b', ink: '#f4f1fb', accent: '#8b3dff' })['on-accent'], '#ffffff');
});
