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
