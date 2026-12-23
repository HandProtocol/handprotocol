import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedMedia } from '../netlify/functions/lib/config.mjs';
import { DEFAULT_CONTENT } from '../site/schema.mjs';
import { renderPage } from '../site/page.mjs';

// The page's JSON-LD is one @graph: the business and the website.
function business(html) {
  const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const node = data['@graph'].find((n) => n['@type'] === 'LocalBusiness');
  assert.equal(node.name, DEFAULT_CONTENT.brand.name);
  return node;
}

test('renders Legacy Care with editable copy, bilingual attributes, media, and admin link', () => {
  const html = renderPage({ content: DEFAULT_CONTENT, media: seedMedia(), origin: 'https://example.test' });
  assert.match(html, /Legacy Care/);
  assert.match(html, /data-es=/);
  assert.match(html, /id="main"/);
  assert.match(html, /href="\/admin\/"/);
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /hero\.webp/);
  assert.match(html, /Call 817-565-0648/);
  assert.match(html, new RegExp(`© ${new Date().getFullYear()} Legacy Care LLC\\.`));
  assert.match(html, /<footer>[\s\S]*Made by HAND[\s\S]*<\/footer>/);
  assert.doesNotMatch(html, /\{(?:phone|year|business)\}/);
});

test('escapes owner copy before rendering it', () => {
  const content = structuredClone(DEFAULT_CONTENT);
  content.hero.copy_2 = '<script>alert(1)</script>';
  const html = renderPage({ content, media: seedMedia() });
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('existing content gains social defaults, with profiles in metadata and reviews kept separate', async () => {
  const { sanitize } = await import('../netlify/functions/lib/site.mjs');
  const stored = structuredClone(DEFAULT_CONTENT);
  delete stored.social;
  const content = sanitize(stored);
  const html = renderPage({ content, media: seedMedia(), origin: 'https://example.test' });
  for (const url of Object.values(content.social).filter((value) => value.startsWith('https:'))) {
    assert.equal(html.split(`href="${url}"`).length - 1, 2);
  }
  const metadata = business(html);
  assert.deepEqual(metadata.sameAs, [content.social.facebook_url, content.social.instagram_url]);
  assert.equal(metadata.telephone, '+1-817-565-0648');
  assert.match(html, /Deje una reseña en Google/);
});

test('blank and unsafe owner social URLs are omitted from links and metadata', () => {
  const content = structuredClone(DEFAULT_CONTENT);
  content.social.facebook_url = 'javascript:alert(1)';
  content.social.instagram_url = '';
  content.social.google_review_url = 'https://name:password@example.com/';
  const html = renderPage({ content, media: seedMedia(), origin: 'https://example.test' });
  assert.doesNotMatch(html, /contact-social-title|footer-social-title|javascript:|name:password/);
  const metadata = business(html);
  assert.equal(metadata.sameAs, undefined);
});

test('babysitting section renders rates, reasons, and a nav link; stored content without it gains the defaults', async () => {
  const { sanitize } = await import('../netlify/functions/lib/site.mjs');
  const stored = structuredClone(DEFAULT_CONTENT);
  delete stored.children;
  const content = sanitize(stored);
  const html = renderPage({ content, media: seedMedia(), origin: 'https://example.test' });
  assert.match(html, /href="#babysitting"/);
  assert.match(html, /id="babysitting"/);
  assert.equal(html.split('class="rate"').length - 1, DEFAULT_CONTENT.children.rates.length);
  assert.match(html, /\$18 – \$20<span class="rate__unit" data-es="\/hora">\/hr<\/span>/);
  assert.match(html, /3-hour minimum booking/);
  assert.match(html, /Call 817-565-0648 to book/);
  assert.equal(html.split('name="description"').length - 1, 1);
});

test('an empty rates list hides the rates card and unknown icons fall back', () => {
  const content = structuredClone(DEFAULT_CONTENT);
  content.children.rates = [];
  assert.doesNotMatch(renderPage({ content, media: seedMedia() }), /id="rates-title"/);
  content.children.rates = [{ label: 'Overnight', label_es: 'Noche', price: '$30', icon: 'nope' }];
  assert.match(renderPage({ content, media: seedMedia() }), /class="rate__name" data-es="Noche">Overnight</);
});

test('search engines are pointed at legacycare.llc, also from a Netlify address', () => {
  const html = renderPage({ content: DEFAULT_CONTENT, media: seedMedia(), origin: 'https://abc--legacy-care-llc.netlify.app' });
  assert.match(html, /<link rel="canonical" href="https:\/\/legacycare\.llc\/">/);
  assert.equal(business(html).url, 'https://legacycare.llc/');
});

// 2026-10-16: the owner removed the hero, meal and hands photos in the editor
// and uploaded flyers; the page then showed three empty frames for two months.
test('a photo the owner removed never leaves an empty frame: the place shows the photo the site shipped with', () => {
  const kept = seedMedia().filter((row) => /walk|logo/.test(row.path));
  const uploads = [{ id: 'u1', path: 'uploads/flyer.jpg', width: 659, height: 811, alt: 'Flyer', category: '', featured: true }];
  const html = renderPage({ content: DEFAULT_CONTENT, media: [...kept, ...uploads], origin: 'https://example.test' });
  for (const place of ['hero__photo', 'about__photo', 'contact__photo']) {
    assert.match(html, new RegExp(`<div class="${place}">\\s*<img `), `${place} is empty`);
  }
  assert.match(html, /<figure class="p1"><img [^>]*meal\.webp/);
  assert.match(html, /<figure class="p2"><img [^>]*hands\.webp/);
  // Only the hero photo is fetched first; the same photo lower down waits.
  assert.equal(html.split('fetchpriority="high"').length - 1, 1);
});

test('the page names the domain, not the Netlify address, as its own', () => {
  const html = renderPage({ content: DEFAULT_CONTENT, media: seedMedia(), origin: 'https://legacy-care-llc.netlify.app' });
  assert.match(html, /<link rel="canonical" href="https:\/\/legacycare\.llc\/">/);
  assert.doesNotMatch(html, /netlify\.app/);
});
