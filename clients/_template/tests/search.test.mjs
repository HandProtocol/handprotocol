// The editable search section (config.search): empty changes nothing, stored
// values win, hours and address only when shown, redirects, sitemap and robots.
// Runs on any pack; the request-level tests need the section switched on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../netlify/functions/lib/blocks.mjs';
import { config, normalizeConfig, normalizeSeo, seedMedia } from '../netlify/functions/lib/config.mjs';
import { DEFAULT_CONTENT, NOINDEX, ROUTES, renderPage, sanitize } from '../netlify/functions/lib/site.mjs';
import { redirectFor, searchDefaults, searchFacts, searchProblems, searchSection } from '../netlify/functions/lib/search.mjs';
import { assertSections, publicContent } from '../netlify/functions/lib/sanitize.mjs';
import { renderRoute } from '../netlify/functions/lib/render.mjs';
import { robotsTxt } from '../netlify/functions/robots.mjs';
import { sitemapXml } from '../netlify/functions/sitemap.mjs';
import { redirectCatchAll } from '../scripts/gen-netlify-toml.mjs';

const doc = (search) => ({ ...sanitize(DEFAULT_CONTENT), search: { ...searchDefaults(), ...search } });
const load = (search) => async () => ({ content: doc(search), media: seedMedia(), updated_at: null });
const get = (path, search) => renderRoute(new Request(`${config.productionUrl}${path}`), { load: load(search), notFound: null });
const graph = (html) => JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1])['@graph'];
const business = (search) => graph(B.jsonLd(doc(search), '', null))[1];
const head = (search, o = {}) => B.headTags({ content: doc(search), featured: null, ...o });

test('the section is valid, its defaults are empty, and a site has it only when it opts in', () => {
  assertSections([searchSection()]);
  assert.equal(Object.values(searchDefaults()).every((v) => v === '' || (Array.isArray(v) && !v.length)), true);
  const base = { slug: 'x-y', name: 'X', theme: { bg: '#000', ink: '#fff', accent: '#f00' } };
  assert.equal(normalizeConfig(base).search, false);
  assert.equal(redirectCatchAll({ search: false }), '');
  assert.match(redirectCatchAll({ search: true }), /from = "\/\*"\n  to = "\/\.netlify\/functions\/page"\n  status = 200/);
});

test('an empty section renders the same bytes as no section, on every page', async () => {
  for (const route of ROUTES) {
    const page = async (content) => String(await renderPage({ content, media: seedMedia(), origin: config.productionUrl, url: new URL(`${config.productionUrl}${route}`), route }));
    const { search, ...without } = doc({});
    assert.equal(await page(doc({})), await page(without), route);
  }
  assert.equal(searchFacts({}, config.seo), config.seo);
});

test('a page’s own title and description win everywhere they are shown', () => {
  const html = head({ pages: [{ path: '/about/', title: 'Mine & yours', description: 'My words' }] }, { path: '/about', title: 'Pack title', description: 'Pack words' });
  assert.ok(html.includes('<title>Mine &amp; yours</title>'));
  for (const tag of ['name="description"', 'property="og:description"', 'name="twitter:description"']) assert.ok(html.includes(`${tag} content="My words"`), tag);
  assert.ok(html.includes(`rel="canonical" href="${config.productionUrl}/about"`));
  const other = head({ pages: [{ path: '/about', title: 'Mine' }] }, { path: '/', title: 'Pack title' });
  assert.ok(other.includes('<title>Pack title</title>'));
});

test('the share photo of a page is one of the site’s photos; one that is gone falls back', async () => {
  const media = seedMedia();
  if (media.length < 2) return;
  const og = async (image) => /og:image" content="([^"]*)"/.exec(await (await get('/', { pages: [{ path: '/', image }] })).text())?.[1];
  const before = await og('');
  const pick = media.find((m) => !m.featured && m.id !== media[0].id);
  const after = await og(pick.id);
  if (before === undefined) return; // a pack that writes its own tags
  assert.ok(after.includes(encodeURIComponent(pick.path)) || after.includes(pick.path));
  assert.equal(await og('00000000-0000-4000-8000-ffffffffffff'), before);
});

test('keeping a page out of search: noindex on the page and the header, gone from the sitemap, still open in robots.txt', async () => {
  const hide = { pages: [{ path: '/', hide: true }] };
  assert.match(head(hide), /<meta name="robots" content="noindex">/);
  assert.equal((await get('/', hide)).headers.get('x-robots-tag'), 'noindex');
  const xml = await sitemapXml({ load: load(hide) });
  assert.equal(xml.includes(`<loc>${config.productionUrl}/</loc>`), false);
  assert.equal((xml.match(/<loc>/g) || []).length, ROUTES.length - NOINDEX.length - (NOINDEX.includes('/') ? 0 : 1));
  assert.equal(/Disallow: \/\n/.test(robotsTxt()), false);
});

test('business facts: stored wins over site.config.mjs, empty leaves it', () => {
  const seo = normalizeSeo({ type: 'Florist', areaServed: ['Here'], priceRange: '$', sameAs: ['https://a.test/x'] });
  assert.deepEqual(searchFacts(doc({}), seo), seo);
  const out = searchFacts(doc({ business_type: 'DaySpa', areas: [{ name: 'There' }], price_range: '$$', socials: [{ url: 'https://b.test/y' }, { url: 'javascript:x' }] }), seo);
  assert.deepEqual([out.type, out.areaServed, out.priceRange, out.sameAs], ['DaySpa', ['There'], '$$', ['https://b.test/y']]);
  assert.equal(business({ business_type: 'DaySpa' })['@type'], 'DaySpa');
});

test('address and hours reach the page only when the owner chose to show them, and never the public API', () => {
  const facts = { address_street: '1 Secret Lane', address_city: 'Town', address_country: 'us', hours: [{ day: 'Monday', opens: '09:00', closes: '17:00' }] };
  for (const show of ['', 'hide']) {
    const b = JSON.stringify(business({ ...facts, show_address: show, show_hours: show }));
    assert.equal(b.includes('Secret Lane'), false, show);
    assert.equal(b.includes('09:00'), false, show);
  }
  const shown = business({ ...facts, show_address: 'show', show_hours: 'show' });
  assert.deepEqual(shown.address, { '@type': 'PostalAddress', streetAddress: '1 Secret Lane', addressLocality: 'Town', addressCountry: 'US' });
  assert.deepEqual(shown.openingHoursSpecification, [{ '@type': 'OpeningHoursSpecification', dayOfWeek: 'Monday', opens: '09:00', closes: '17:00' }]);
  const seo = normalizeSeo({ address: { addressLocality: 'Set' }, geo: { latitude: 1, longitude: 2 }, hours: [{ dayOfWeek: 'Monday' }] });
  const hidden = searchFacts(doc({ show_address: 'hide', show_hours: 'hide' }), seo);
  assert.deepEqual([hidden.address, hidden.geo, hidden.hours], [null, null, []]);
  const open = JSON.stringify(publicContent([searchSection()], doc({ ...facts, show_address: 'show', show_hours: 'show' })).search);
  assert.equal(/Secret|09:00/.test(open), false);
});

test('redirects: one 301 hop on this site, chains followed, query kept, cleared by a publish', async () => {
  const redirects = [{ from: '/Old-Page/', to: '/mid' }, { from: '/mid', to: '/#book' }, { from: '/caf%C3%A9', to: '/?x=1' }];
  const r = await get('/old-page?utm=1', { redirects });
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), `${config.productionUrl}/#book`);
  assert.equal(r.headers.get('netlify-cache-tag'), config.cacheTag);
  assert.match(r.headers.get('cache-control'), /max-age=0/);
  assert.equal((await get('/café', { redirects })).headers.get('location'), `${config.productionUrl}/?x=1`);
  assert.equal((await get('/elsewhere', { redirects })).status, 404);
  assert.equal((await get('/mid2?utm=1', { redirects: [{ from: '/mid2', to: '/' }] })).headers.get('location'), `${config.productionUrl}/?utm=1`);
});

test('a redirect cannot leave the site, hide a page, take an engine address or go in a circle', () => {
  const problem = (from, to) => searchProblems({ ...searchDefaults(), redirects: [{ from, to }] }, { routes: ['/', '/about'] }).length;
  assert.equal(problem('/old', '/about'), 0);
  for (const to of ['https://evil.test', '//evil.test', '/\\evil.test', '/%2F/evil.test', '/%5Cevil.test', 'about', '', 'javascript:alert(1)', '/a b', '/x\r\nSet-Cookie: a=b']) {
    assert.equal(problem('/old', to), 1, to);
    assert.equal(redirectFor(doc({ redirects: [{ from: '/old', to }] }), '/old'), null, to);
  }
  for (const from of ['/', '/about', '/About/', '/admin', '/admin/x', '/api/kohsi/publish', '/.netlify/functions/page', '/%61dmin', '//x', 'old', '/a?b=1', '/sitemap.xml']) assert.equal(problem(from, '/about') > 0, true, from);
  const loop = [{ from: '/a', to: '/b' }, { from: '/b', to: '/A/' }];
  assert.equal(searchProblems({ ...searchDefaults(), redirects: loop }).length, 1);
  assert.equal(redirectFor(doc({ redirects: loop }), '/a'), null);
  assert.equal(searchProblems({ ...searchDefaults(), redirects: [{ from: '/self', to: '/self#x' }] }).length, 1);
  assert.equal(searchProblems({ ...searchDefaults(), redirects: [{ from: '', to: '' }] }).length, 0);
});

test('the other checks name the field they are about', () => {
  const at = (s, o) => searchProblems({ ...searchDefaults(), ...s }, o).map((p) => p.path);
  assert.deepEqual(at({ pages: [{ path: '/nope', title: 'x' }] }), ['search.pages']);
  assert.deepEqual(at({ pages: [{ path: '/', title: 'x' }, { path: '/', title: 'y' }] }), ['search.pages']);
  assert.deepEqual(at({ pages: [{ path: '/', image: 'zz' }] }, { mediaIds: ['a'] }), ['search.pages']);
  assert.deepEqual(at({ socials: [{ url: 'http://x.test' }] }), ['search.socials']);
  assert.deepEqual(at({ hours: [{ day: 'Monday', opens: '9', closes: '17:00' }] }), ['search.hours']);
  assert.deepEqual(at({ address_country: 'USA' }), ['search.address_country']);
});
