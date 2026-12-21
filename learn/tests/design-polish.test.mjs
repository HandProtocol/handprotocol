// The second design pass: keyboard, hover, fonts, motion and phone details,
// held on the built pages and the hand-written client and stylesheet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { loadRegistry, builtCourses, courseHomePath, modulePagePath } from '../lib/registry.mjs';

const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const LEARN_JS = read('web/academy/learn.js');
const CSS = read('web/academy/style.css');
// The pages come from the registry, so the tests hold before and after the
// switch to the rebuilt course (which removes /academy/claude-code/index.html
// and the flat /academy/00-welcome/ pages).
const REG = loadRegistry(REPO);
const BUILT = builtCourses(REG);
const homes = [...new Set(['web/academy/index.html', ...BUILT.map((c) => courseHomePath(REG, c))])];
const firstModules = BUILT.map((c) => modulePagePath(c, c.modules[0]));

test('the auth tabs follow the tabs pattern: one Tab stop, arrow keys, labelled panels', () => {
  for (const f of homes) {
    const html = read(f);
    if (!html.includes('data-auth-card')) continue;
    assert.match(html, /class="auth-card__tabs" role="tablist"/, f);
    const tabs = html.match(/<button class="auth-card__tab[^>]*>/g);
    assert.equal(tabs.length, 2, f);
    for (const t of tabs) assert.match(t, /role="tab"/, f);
    assert.equal(tabs.filter((t) => /aria-selected="true"/.test(t)).length, 1, `${f}: one selected tab`);
    assert.equal(tabs.filter((t) => /tabindex="-1"/.test(t)).length, 1, `${f}: the unselected tab leaves the Tab order`);
    for (const id of ['signup', 'login']) {
      assert.match(html, new RegExp(`<form id="auth-panel-${id}" role="tabpanel" aria-labelledby="auth-tab-${id}"`), f);
    }
  }
  assert.match(LEARN_JS, /ArrowRight[\s\S]{0,200}ArrowLeft[\s\S]{0,200}Home[\s\S]{0,80}End/);
  assert.match(LEARN_JS, /t\.tabIndex = on \? 0 : -1/);
});

test('a pin sits straight after its heading in the page, so Tab meets it where it is drawn', () => {
  assert.match(LEARN_JS, /heading\.insertAdjacentElement\('afterend', btn\)/);
});

// Every rule in the stylesheet, as [selector, body], outside @media blocks
// unless the block's own text is given.
const rules = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);
const motionBlock = (() => {
  const start = CSS.indexOf('@media (prefers-reduced-motion: no-preference)');
  const end = CSS.indexOf('@media (prefers-reduced-motion: reduce)');
  return CSS.slice(start, end);
})();
const outsideMotion = CSS.replace(motionBlock, '');

test('hover answers with shape or elevation, not colour alone, on every control the critic named', () => {
  const body = (sel) => rules(CSS).filter(([s]) => s.split(',').map((x) => x.trim()).includes(sel)).map(([, b]) => b).join(';');
  const shape = /box-shadow|background-size|transform/;
  for (const sel of ['.auth-card__tab:hover', '.btn--ghost:hover', '.btn--quiet:hover', '.pin-btn:hover',
    '.prompt-card__copy:hover', '.section-rail a:hover', '.nav__logo:hover > span', '.lesson-header__crumbs a:hover',
    '.footer a:hover', '.agent-tab:hover', '.page-lede a:hover']) {
    assert.match(body(sel), shape, `${sel} changes more than colour`);
  }
  for (const sel of ['.btn--ghost:hover', '.auth-card__tab:hover', '.pin-btn:hover svg']) {
    assert.match(motionBlock, new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${sel} moves only when motion is welcome`);
  }
});

test('nothing moves on hover when less motion is asked for', () => {
  for (const [sel, b] of rules(outsideMotion)) {
    if (/:hover/.test(sel) && !/@media print/.test(sel)) assert.doesNotMatch(b, /transform\s*:/, `${sel} sets a transform outside the motion block`);
  }
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none !important; animation: none !important;/);
});

test('fonts are served from /academy/fonts/ with their licences, small, and only Inter is preloaded', () => {
  const faces = [...CSS.matchAll(/@font-face \{ font-family: '(Inter|JetBrains Mono|Source Serif 4)';([^}]*)\}/g)];
  assert.deepEqual(faces.map((f) => f[1]).sort(), ['Inter', 'JetBrains Mono', 'Source Serif 4']);
  let bytes = 0;
  for (const [, family, body] of faces) {
    const url = /url\('([^']+)'\) format\('woff2'\)/.exec(body);
    assert.ok(url, `${family} is woff2`);
    const file = path.join(REPO, 'web/academy', url[1]);
    assert.ok(fs.existsSync(file), `${file} exists`);
    assert.equal(fs.readFileSync(file).subarray(0, 4).toString('latin1'), 'wOF2', `${file} is a woff2 file`);
    bytes += fs.statSync(file).size;
    const ofl = fs.readFileSync(path.join(path.dirname(file), 'OFL.txt'), 'utf8');
    assert.match(ofl, /SIL Open Font License, Version 1\.1/, `${family} has its licence beside it`);
    assert.match(body, /font-display: optional/, `${family} never swaps in late`);
  }
  assert.ok(bytes < 200 * 1024, `all fonts together are ${bytes} bytes`);
  // Weights the stylesheet asks for sit inside the declared ranges.
  const used = new Set([...CSS.matchAll(/font-weight: (\d{3})/g)].map((m) => +m[1]));
  for (const w of used) assert.ok(w >= 400 && w <= 800, `weight ${w} is in Inter's 400 to 800`);
  for (const f of homes.concat(firstModules, ['web/academy/review/index.html'])) {
    const html = read(f);
    const preloads = html.match(/<link rel="preload"[^>]*>/g) || [];
    assert.deepEqual(preloads, ['<link rel="preload" href="/academy/fonts/inter/inter-latin-var.woff2" as="font" type="font/woff2" crossorigin>'], f);
    assert.ok(html.indexOf('rel="preload"') < html.indexOf('rel="stylesheet"'), `${f}: the preload comes before the stylesheet`);
  }
});

test('the sticky bar and the docked stuck bar are opaque, with no backdrop blur to repaint on scroll', () => {
  assert.doesNotMatch(CSS, /backdrop-filter/);
  assert.doesNotMatch(CSS, /--color-nav-glass/);
  const nav = rules(CSS).find(([s]) => s === '.nav')[1];
  assert.match(nav, /background: var\(--color-bg\)/);
  assert.match(nav, /border-bottom: 1px solid transparent/);
  assert.match(CSS, /\.nav\.is-scrolled, \.no-js \.nav \{ border-bottom-color: var\(--color-border\); \}/);
  assert.match(LEARN_JS, /addEventListener\('scroll', check, \{ passive: true \}\)/);
});

test('signed out, pins are kept on the device and listed on the review page', () => {
  assert.match(LEARN_JS, /function setLocalPin\(/);
  // Device pins sync after progress and choices, and before the outbox is
  // flushed; the step between marks this device's progress as the account's.
  assert.match(LEARN_JS, /syncLocalChoices\)\.then\(syncLocalPins\)\.then\(function \(\) \{[\s\S]{0,200}?localOwner[\s\S]{0,120}?\}\)\.then\(flushOutbox\)/);
  assert.match(LEARN_JS, /var allPins = shownPins\(\);/);
});

test('phone details: roomy lesson bar, balanced door labels, taller inline links', () => {
  assert.match(CSS, /@media \(max-width: 480px\) \{\s*body\[data-lesson\] \.nav__logo > span \{[^}]*clip: rect\(0 0 0 0\)/);
  const door = rules(CSS).find(([s]) => s === '.door-picker__option')[1];
  assert.match(door, /text-wrap: balance/);
  assert.match(CSS, /\.door-picker__status a \{[^}]*padding-block: 0\.2em;/);
});

test('page transitions: opted in only when motion is welcome, nav and title shared, one name each', () => {
  assert.match(motionBlock, /@view-transition \{ navigation: auto; \}/);
  assert.doesNotMatch(outsideMotion, /@view-transition/);
  for (const name of ['site-nav', 'page-title']) {
    assert.equal((CSS.match(new RegExp(`view-transition-name: ${name};`, 'g')) || []).length, 1, `${name} is named once`);
  }
  // Smooth scrolling only for a same-page link the learner presses (third
  // design pass), so a jump from another page to #a-section lands on it
  // instead of stopping short mid-transition.
  assert.doesNotMatch(rules(CSS).find(([s]) => s === 'html')[1], /scroll-behavior: smooth/);
  assert.match(motionBlock, /html\.is-gliding \{ scroll-behavior: smooth; \}/);
  assert.match(LEARN_JS, /root\.classList\.add\('is-gliding'\)/);
  for (const k of ['vt-out', 'vt-in']) {
    const kf = new RegExp(`@keyframes ${k} \\{([^}]*\\})`).exec(CSS)[1];
    assert.doesNotMatch(kf.replace(/opacity|transform|translateY\([^)]*\)/g, ''), /[a-z-]+\s*:/, `${k} animates transform and opacity only`);
  }
});

test('the signature: the home picture numbers arrive in order once, and the first module wears the same numbers', () => {
  const delays = ['pin', 'know', 'answer', 'stuck'].map((k) => {
    const m = new RegExp(`\\.lesson-figure__${k} \\.lesson-figure__n \\{ animation-delay: (\\d+)ms; \\}`).exec(motionBlock);
    assert.ok(m, `${k} marker has a delay inside the motion block`);
    return +m[1];
  });
  assert.deepEqual([...delays].sort((a, b) => a - b), delays, 'one after another, 1 to 4');
  assert.match(motionBlock, /\.lesson-figure__n \{ animation: marker-in 420ms var\(--ease\) both; \}/);
  assert.doesNotMatch(motionBlock, /infinite/);
  assert.match(CSS, /@keyframes marker-in \{ from \{ opacity: 0; transform: scale\(0\.3\); \} \}/);
  assert.match(LEARN_JS, /function initMarkerTour\(lessonKey\)[\s\S]*?course\.modules\[0\]\.key !== lessonKey[\s\S]*?setAttribute\('aria-hidden', 'true'\)/);
});

test('the coach sign-in is a card with one plain line on who it is for, gone once the dashboard opens', () => {
  const html = read('web/academy/coach/index.html');
  assert.match(html, /<div class="coach-gate">[\s\S]*<form class="coach-form" data-coach-form>[\s\S]*This page is for the HAND guides who support learners\./);
  assert.match(html, /<button class="btn btn--primary btn--block" type="submit">Open dashboard<\/button>/);
  const card = rules(CSS).find(([s]) => s === '.coach-form')[1];
  assert.match(card, /box-shadow: var\(--shadow-card\)/);
  assert.match(card, /border-radius: var\(--radius-lg\)/);
  assert.match(CSS, /\.coach-gate:has\(> \.coach-form\[hidden\]\) \{ display: none; \}/);
});

test('sign-up says plainly when no welcome email is coming (welcome_email: "none")', () => {
  assert.match(LEARN_JS, /json\.welcome_email === 'none'[\s\S]{0,120}No welcome email is coming today, but you are signed in/);
});
