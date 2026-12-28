import { test } from 'node:test';
import assert from 'node:assert/strict';
import sitemap, { config, releaseDate, sitemapXml } from '../netlify/functions/sitemap.mjs';
import { config as site } from '../netlify/functions/lib/config.mjs';
import { DEFAULT_CONTENT, NOINDEX, ROUTES, heldRoutes } from '../netlify/functions/lib/site.mjs';

const OUT = [...new Set([...NOINDEX, ...heldRoutes(DEFAULT_CONTENT)])];

test('sitemap lists every indexable route on the production address, whatever host asked', async () => {
  const res = await sitemap(new Request('https://deploy-preview-3--x.netlify.app/sitemap.xml'));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /xml/);
  const xml = await res.text();
  const origin = site.productionUrl;
  assert.ok(xml.includes(`<loc>${origin}/</loc>`));
  for (const r of ROUTES) assert.equal(xml.includes(`<loc>${origin}${r}</loc>`), !OUT.includes(r), r);
  assert.equal((xml.match(/<loc>/g) || []).length, ROUTES.length - OUT.length);
  assert.equal(xml.includes('netlify.app/sitemap'), false);
  assert.equal(config.path, '/sitemap.xml');
  assert.equal(config.preferStatic, true, 'a static sitemap.xml in the publish dir wins');
});

test('sitemap dates each URL with the later of the last publish and the last release, and survives a database failure without one', async () => {
  const load = async () => ({ updated_at: '2026-09-28T17:04:00Z' });
  const dates = async (assetVersion) => [...(await sitemapXml({ load, cfg: { ...site, assetVersion } })).matchAll(/<lastmod>([^<]*)<\/lastmod>/g)].map((m) => m[1]);
  assert.deepEqual(await dates('20260901a'), Array(ROUTES.length - OUT.length).fill('2026-09-28'), 'the owner published last');
  assert.deepEqual(await dates('20261220a'), Array(ROUTES.length - OUT.length).fill('2026-12-20'), 'the site was released last');
  assert.deepEqual(await dates('7'), Array(ROUTES.length - OUT.length).fill('2026-09-28'), 'a version with no date changes nothing');
  assert.equal(releaseDate('20261399'), '');
  const down = await sitemapXml({ load: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(down.includes('<lastmod>'), false);
  assert.ok(down.includes('<loc>'));
});
