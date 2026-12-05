// The second design pass: keyboard, hover, fonts, motion and phone details,
// held on the built pages and the hand-written client and stylesheet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';

const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const LEARN_JS = read('web/learn/learn.js');
const CSS = read('web/learn/style.css');
const homes = ['web/learn/claude-code/index.html', 'web/learn/local-audit/index.html', 'web/learn/index.html'];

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
