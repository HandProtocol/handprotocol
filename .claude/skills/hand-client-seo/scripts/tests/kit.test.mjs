import { test } from 'node:test';
import assert from 'node:assert/strict';
import { article, excerpt } from '../lib/checks/kit.mjs';

test('excerpt cuts at word boundaries', () => {
  const text = 'Sessions in Texas. Booking and contact details will be added at launch, so check back soon for everything.';
  const out = excerpt(text, text.indexOf('will be added'), { before: 20, after: 30 });
  assert.match(out, /^…\w/);
  assert.match(out, /…$/);
  for (const w of out.replace(/…/g, '').split(' ')) assert.ok(text.includes(` ${w}`) || text.startsWith(w), `"${w}" is a whole word`);
});

test('excerpt of short text has no ellipses', () => {
  assert.equal(excerpt('coming soon', 0), 'coming soon');
});

test('article fits spelled-out file types', () => {
  assert.equal(article('SVG'), 'an');
  assert.equal(article('AVIF'), 'an');
  assert.equal(article('WEBP'), 'a');
  assert.equal(article('PNG'), 'a');
});

test('url-twins: /about and /about.html are one page, reported once', async () => {
  const { checks, twinKey } = await import('../lib/checks/page.mjs');
  assert.equal(twinKey('https://x.test/about.html'), twinKey('https://x.test/about'));
  assert.equal(twinKey('https://x.test/a/index.html'), twinKey('https://x.test/a/'));
  assert.notEqual(twinKey('https://x.test/a'), twinKey('https://x.test/b'));
  const page = (url, title) => ({ url, title, indexable: true });
  const pages = [page('https://x.test/about', 'About'), page('https://x.test/about.html', 'About'), page('https://x.test/', 'Home')];
  const twins = checks.find((c) => c.id === 'url-twins').site({ pages });
  assert.equal(twins.length, 1);
  assert.equal(checks.find((c) => c.id === 'title-duplicate').site({ pages }).length, 0);
});

test('placeholder markers count only in capitals: Spanish "todo" is a word', async () => {
  const { PLACEHOLDER_RE } = await import('../lib/checks/kit.mjs');
  assert.equal(PLACEHOLDER_RE.exec('y dejamos todo limpio'), null);
  assert.ok(PLACEHOLDER_RE.exec('TODO: real hours'));
  assert.ok(PLACEHOLDER_RE.exec('Lorem ipsum dolor'));
});

test('structured data: Spanish "todo" is a word, "TODO" is a marker', async () => {
  const { validateBlocks } = await import('../lib/jsonld.mjs');
  const codes = (description) => validateBlocks([{ data: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'X', description } }]).issues.map((i) => i.code);
  assert.equal(codes('Limpieza de todo el patio').includes('jsonld-placeholder'), false);
  assert.equal(codes('TODO: write this').includes('jsonld-placeholder'), true);
});

test('hreflang: a page whose canonical is another page is not judged', async () => {
  const { checks } = await import('../lib/checks/local.mjs');
  const hreflang = checks.find((c) => c.id === 'hreflang');
  const page = (selfCanonical) => ({ url: 'https://x.test/book/?svc=a', canonical: 'https://x.test/book/', selfCanonical, head: { links: [{ rel: ['alternate'], hreflang: 'en', href: 'https://x.test/book/', inHead: true }] } });
  assert.equal(hreflang.page({ byUrl: new Map() }, page(false)).length, 0);
  assert.equal(hreflang.page({ byUrl: new Map() }, page(true)).length, 1);
});

test('bilingual toggle: quiet once a real second-language page is announced', async () => {
  const { checks } = await import('../lib/checks/local.mjs');
  const toggle = checks.find((c) => c.id === 'bilingual-toggle');
  const page = (links) => ({ url: 'https://x.test/', bilingualToggle: true, head: { links } });
  const crawl = { start: 'https://x.test/' };
  assert.equal(toggle.page({ crawl }, page([])).length, 1);
  assert.equal(toggle.page({ crawl }, page([{ rel: ['alternate'], hreflang: 'es', href: 'https://x.test/es/' }])).length, 0);
});

test('a missing <h1> is a warning, and only a note on a noindex page', async () => {
  const { checks } = await import('../lib/checks/page.mjs');
  const h1 = checks.find((c) => c.title === 'the page has one main heading');
  assert.equal(h1.page({}, { h1s: [], noindex: false })[0].severity, 'warn');
  assert.equal(h1.page({}, { h1s: [], noindex: true })[0].severity, 'info');
});
