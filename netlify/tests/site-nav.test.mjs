// Every page on the Discovery stylesheet that shows HAND's own bar has the same
// eight links, the phone menu button and the script that opens it.
// Run: node --test netlify/tests/site-nav.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PAGES = [
  'discovery/index.html', 'discovery/skill-exchange-vision.html', 'discovery/skill-exchange-models.html',
  'discovery/impact-org-landscape.html', 'governance/index.html', 'fiscal/index.html',
  'sovereign-reciprocates/index.html', 'grants/index.html', 'fiscal/decision/index.html',
  'mystichearts/airstreamstudio/index.html', 'p/index.html', 'p/2/index.html',
];
const LINKS = ['/#about', '/academy/', '/#problem', '/discovery/', '/reciprocates/', '/sovereign-reciprocates/', '/governance/', '/fiscal/'];

for (const page of PAGES) {
  test(`${page}: the shared menu`, () => {
    const html = readFileSync(path.join(ROOT, 'web', page), 'utf8');
    const hrefs = [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0])
      .filter((tag) => /class="nav__link[ "]/.test(tag)).map((tag) => tag.match(/href="([^"]*)"/)[1]);
    assert.deepEqual(hrefs, LINKS);
    assert.equal(html.split('id="navToggle"').length, 2, 'one menu button');
    assert.equal(html.split('id="navLinks"').length, 2, 'one menu');
    assert.match(html, /<script src="\/discovery\/nav\.js" defer><\/script>/);
    assert.ok(!html.includes('—'), 'no em dash');
    for (const [, href] of html.matchAll(/<link rel="stylesheet" href="([^":]+)"/g)) {
      const file = path.join(ROOT, 'web', href.startsWith('/') ? '' : path.dirname(page), href.split('?')[0]);
      assert.ok(existsSync(file), `stylesheet ${href} exists`);
    }
  });
}
