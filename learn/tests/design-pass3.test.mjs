// The third design pass: tour numbers, the rail, the lesson's main button,
// names, empty states, transitions and the logo, held on the built pages and
// the hand-written client and stylesheet. The real-browser checks (no number
// over a word from 320 to 1440, the rail level with the first content, a Tab
// walk) are in learn/dev/e2e/browser.e2e.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';

const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const LEARN_JS = read('web/academy/learn.js');
const CSS = read('web/academy/style.css');
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const fnBody = (name) => {
  const start = LEARN_JS.indexOf(`function ${name}(`);
  assert.ok(start !== -1, name);
  const next = LEARN_JS.indexOf('\n  function ', start + 10);
  return LEARN_JS.slice(start, next === -1 ? undefined : next);
};

test('tour numbers sit beside their controls, never inside a named button', () => {
  const tour = fnBody('initMarkerTour');
  // Not appended into the pin (its aria-label must hold what it shows) or into "I know this".
  assert.doesNotMatch(tour, /pin\.appendChild|know\.appendChild/);
  assert.match(tour, /pin\.insertAdjacentElement\('afterend', n\)/);
  assert.match(tour, /know\.insertAdjacentElement\('afterend', n\)/);
  assert.match(tour, /setAttribute\('aria-hidden', 'true'\)/);
  // No longer drawn as a corner marker over its host.
  assert.doesNotMatch(noComments(CSS), /\.tour-host/);
  const rule = noComments(CSS).match(/(^|\n)\.tour-n \{([^}]*)\}/);
  assert.ok(rule, '.tour-n rule');
  assert.doesNotMatch(rule[2], /position:\s*absolute/);
  // The one placed absolutely (beside the pin) has room the heading keeps clear.
  assert.match(CSS, /\.lesson section\.has-tour-pin > :is\(h2, h3\) \{ padding-right: calc\(var\(--tap\) \+ var\(--space-2\) \+ 28px\); \}/);
});

test('tour numbers retire once seen: remembered on this device, not shown again', () => {
  const tour = fnBody('initMarkerTour');
  assert.match(LEARN_JS, /var TOUR_SEEN_KEY = 'hand_learn_tour_seen';/);
  assert.match(tour, /if \(tourSeen\(\)\) return;/);
  assert.match(tour, /IntersectionObserver[\s\S]*markTourSeen\(\)/);
  // A separate key: the learner store and outbox are untouched by it.
  assert.doesNotMatch(fnBody('markTourSeen'), /hand_learn_v2|saveStore|outbox/);
});

test('the rail sits in .lesson-body after the skip bar, so on wide screens it starts level with the first content', () => {
  const pages = ['web/academy/local-audit/reviews/index.html', 'web/academy/local-audit/start-here/index.html',
    'web/academy/claude-code/start-here/index.html', 'web/academy/00-welcome/index.html'].filter((f) => fs.existsSync(path.join(REPO, f)));
  assert.ok(pages.length >= 3);
  for (const f of pages) {
    const html = read(f);
    const body = html.indexOf('<div class="lesson-body">');
    const tools = html.indexOf('<div class="lesson-tools');
    const rail = html.indexOf('<nav class="section-rail"');
    const article = html.indexOf('<article class="lesson');
    assert.ok(body > html.indexOf('</header>') && body < tools, `${f}: the box opens under the title`);
    assert.ok(tools < rail && rail < article, `${f}: rail after the skip bar (Tab order), before the lesson`);
    assert.match(html, /<\/article>\n {4}<\/div>\n {2}<\/main>/, `${f}: the box closes after the lesson`);
  }
  const css = noComments(CSS);
  assert.match(css, /\.lesson-body \{ position: relative; max-width: var\(--container-doc\); margin: 0 auto; \}/);
  assert.match(css, /\.section-rail \{\s*display: block; position: absolute; top: var\(--space-6\); bottom: 0;/);
  assert.match(css, /\.section-rail__inner \{ position: sticky; top: 88px; \}/);
});

const motionBlock = (() => {
  const i = CSS.indexOf('@media (prefers-reduced-motion: no-preference) {');
  assert.ok(i !== -1);
  let depth = 0;
  for (let j = CSS.indexOf('{', i); j < CSS.length; j++) {
    if (CSS[j] === '{') depth++;
    else if (CSS[j] === '}' && --depth === 0) return CSS.slice(i, j + 1);
  }
  return '';
})();

test('Complete Module answers the pointer like Start learning: no glide leaves it moving under the pointer', () => {
  // Cause of the dead hover in the capture: html { scroll-behavior: smooth }
  // made every scroll (the capture's scrollIntoView too) a long glide, and the
  // button was still moving when hovered. Now only a same-page link glides.
  assert.doesNotMatch(noComments(CSS), /html\.is-ready \{ scroll-behavior/);
  assert.match(motionBlock, /html\.is-gliding \{ scroll-behavior: smooth; \}/);
  assert.doesNotMatch(noComments(CSS.replace(motionBlock, '')), /scroll-behavior: smooth/);
  const arm = fnBody('armSmoothScroll');
  assert.match(arm, /closest\('a\[href\^="#"\]'\)/);
  assert.match(arm, /scrollend/);
});

test('the checkpoint button has every state: rest, hover, pressed, disabled and done', () => {
  const css = noComments(CSS);
  // Hover and press: the primary's lift, shadow and fill; done gets the same lift and press.
  assert.match(css, /\.btn--primary:hover \{ background: var\(--color-accent-action-hover\);[^}]*box-shadow: var\(--shadow-card\)/);
  assert.match(motionBlock, /\.btn--primary:hover, \.btn--ghost:hover, \.btn--done:hover,[^{]*\{ transform: translateY\(-1px\); \}/);
  assert.match(motionBlock, /\.btn--primary:active, \.btn--ghost:active, \.btn--done:active,[^{]*\{ transform: translateY\(1px\) scale\(0\.98\); \}/);
  assert.match(css, /\.btn--done:hover \{[^}]*box-shadow: var\(--shadow-card\)/);
  // Disabled does not answer the pointer.
  assert.match(css, /\.btn--primary\[disabled\]:hover \{ background: var\(--color-accent-action\); box-shadow: none; \}/);
  assert.match(motionBlock, /\.btn\[disabled\]:hover, \.btn\[disabled\]:active \{ transform: none; \}/);
  // Done: drawn on a pass and on load when the module is already complete.
  assert.match(fnBody('renderLessonStatus'), /renderCheckButton\(!!\(p && p\.status === 'complete'\)\)/);
  assert.match(fnBody('initCheckpoint'), /renderCheckButton\(true\);\n\s*showLessonDone/);
  assert.match(fnBody('renderCheckButton'), /'Module ' \+ m\[1\] \+ ' complete'/);
});

test('every field names itself with the words of its visible label, so no two read alike', () => {
  const files = ['web/academy/index.html', 'web/academy/local-audit/index.html', 'web/academy/claude-code/index.html',
    'web/academy/coach/index.html', 'web/academy/local-audit/reviews/index.html', 'web/academy/00-welcome/index.html']
    .filter((f) => fs.existsSync(path.join(REPO, f)));
  let seen = 0;
  for (const f of files) {
    const html = read(f);
    for (const m of html.matchAll(/<label(?: class="sr-only")? for="([^"]+)">([^<]+)<\/label>\s*<(input|select|textarea) id="([^"]+)"([^>]*)>/g)) {
      const [, forId, text, , id, rest] = m;
      assert.equal(forId, id, f);
      assert.match(rest, new RegExp(` aria-label="${text.replace(/[?.*+()]/g, '\\$&')}"`), `${f}: #${id} is named "${text}"`);
      seen++;
    }
  }
  assert.ok(seen >= 10, `checked ${seen} fields`);
});

test('a pin says which section and whether it is pinned; its note field has a name', () => {
  const pins = fnBody('initPins');
  assert.match(pins, /btn\.setAttribute\('aria-label', 'Pin “' \+ title \+ '” for review later'\);/);
  assert.match(pins, /btn\.setAttribute\('aria-pressed', 'false'\);/);
  assert.match(pins, /btn\.setAttribute\('aria-pressed', pinned \? 'true' : 'false'\);/);
  assert.match(pins, /noteInput\.setAttribute\('aria-label', 'Note on “' \+ title \+ '” for your review list'\);/);
  // Nothing but the icon inside it, so its name always holds what it shows.
  assert.doesNotMatch(LEARN_JS, /btn\.appendChild\(n\)|pin\.appendChild/);
});

test('empty review list and signed-out coach page are composed: what it is for, what lands here, one next step', () => {
  const card = fnBody('emptyReviewCard');
  assert.match(card, /class="empty-card"/);
  assert.match(card, /<ol class="empty-key">/);
  assert.equal((card.match(/<li>/g) || []).length, 3);
  assert.match(card, /'<div class="empty-card__actions">' \+ action \+ '<\/div><\/div>'/);
  const review = fnBody('initReview');
  assert.equal((review.match(/emptyReviewCard\(/g) || []).length, 2, 'signed out and signed in with no pins');
  // Each has one action, and it is the primary.
  for (const m of review.matchAll(/emptyReviewCard\([\s\S]*?\);\n/g)) {
    assert.equal((m[0].match(/class="btn /g) || []).length, 1, m[0]);
    assert.match(m[0], /class="btn btn--primary"/);
  }
  const coach = read('web/academy/coach/index.html');
  const gate = coach.slice(coach.indexOf('<div class="coach-gate">'), coach.indexOf('</form>'));
  assert.match(gate, /<p class="eyebrow">What you will see<\/p>\s*<ol class="empty-key">(\s*<li>[^<]+<\/li>){4}\s*<\/ol>/);
  assert.equal((gate.match(/class="btn /g) || []).length, 1, 'one next step on the coach page');
  // Card language: the coach sign-in card's border, radius and shadow; no image.
  const css = noComments(CSS);
  assert.match(css, /\.empty-card \{\s*background: var\(--color-bg\); border: 1px solid var\(--color-border\);\s*border-radius: var\(--radius-lg\); box-shadow: var\(--shadow-card\);/);
  assert.doesNotMatch(card + gate, /<img|<svg/);
});

// Canvas size of a WebP (VP8X, VP8L or VP8 chunk first).
function webpSize(buf) {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WEBP');
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
  if (chunk === 'VP8L') { const b = buf.readUInt32LE(21); return [1 + (b & 0x3fff), 1 + ((b >> 14) & 0x3fff)]; }
  return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
}

test('the nav logo is the same mark at the sizes it is drawn, a few KB, with its size set', () => {
  for (const [name, px] of [['logo-60.webp', 60], ['logo-90.webp', 90]]) {
    const buf = fs.readFileSync(path.join(REPO, 'web/academy/img', name));
    assert.deepEqual(webpSize(buf), [px, px], name);
    assert.ok(buf.length < 8 * 1024, `${name} is ${buf.length} bytes`);
  }
  const pages = fs.readdirSync(path.join(REPO, 'web/academy'), { recursive: true })
    .filter((f) => f.endsWith('index.html')).map((f) => `web/academy/${f}`);
  // At least every built course's modules and homes (fewer once the legacy course is retired).
  assert.ok(pages.length >= 20, `${pages.length} pages`);
  for (const f of pages) {
    const html = read(f);
    assert.doesNotMatch(html, /\/assets\/logo\.png/, f);
    assert.match(html, /<img src="\/academy\/img\/logo-60\.webp" srcset="\/academy\/img\/logo-60\.webp 2x, \/academy\/img\/logo-90\.webp 3x" alt="" width="30" height="30"/, f);
  }
});

test('the rail ticks what you know (and the checkpoint once passed) and dots what you pinned', () => {
  const marks = fnBody('renderSectionMarks');
  assert.match(marks, /a\.classList\.toggle\('is-known', isKnown \|\| isDone\);/);
  assert.match(marks, /a\.classList\.toggle\('is-pinned', isPinned\);/);
  assert.match(marks, /var isDone = id === 'checkpoint' && complete;/);
  // Drawn again whenever the lesson's status changes (a pass, a sync).
  assert.match(fnBody('renderLessonStatus'), /renderSectionMarks\(lessonKey\);/);
  const css = noComments(CSS);
  assert.match(css, /\.section-rail a\.is-known::before \{ border-color: var\(--color-teal-dark\); background: var\(--color-teal-dark\);/);
  assert.match(css, /\.section-rail a\.is-pinned::before \{ border-color: var\(--color-accent-action\);/);
  // The words stay for screen readers, out of sight on the rail.
  assert.match(css, /\.section-rail \.section-list__mark \{\s*position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect\(0 0 0 0\);/);
});
