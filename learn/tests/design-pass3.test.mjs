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
const LEARN_JS = read('web/learn/learn.js');
const CSS = read('web/learn/style.css');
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
  const pages = ['web/learn/local-audit/reviews/index.html', 'web/learn/local-audit/start-here/index.html',
    'web/learn/claude-code/start-here/index.html', 'web/learn/00-welcome/index.html'].filter((f) => fs.existsSync(path.join(REPO, f)));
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
