// GET /sitemap.xml — every route the pack serves (ROUTES minus NOINDEX) on the
// production address (config.productionUrl), so a preview or the old
// *.netlify.app alias never advertises itself. Pages the pack holds back for now
// (heldRoutes) stay out too: a page is in the sitemap or noindex, never both.
// <lastmod> is the later of the owner's last publish and the site's last
// release (the date in config.assetVersion). Submit it in Google Search Console once the domain is live.
// A pack that ships its own static sitemap.xml (image entries) wins:
// preferStatic lets the file on the CDN take precedence over this function.

import { config as site } from './lib/config.mjs';
import { loadSite } from './lib/content.mjs';
import { DEFAULT_CONTENT, NOINDEX, ROUTES, heldRoutes } from './lib/site.mjs';

// '20261220a' → '2026-12-20'; '' when the version does not start with a date.
export function releaseDate(version) {
  const m = /^(20\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])/.exec(String(version || ''));
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

// The overrides exist for tests (no database).
export async function sitemapXml({ load = loadSite, cfg = site } = {}) {
  let lastmod = '';
  let content = DEFAULT_CONTENT;
  try {
    const data = await load();
    if (data && data.content) content = data.content;
    if (data && data.updated_at) lastmod = [new Date(data.updated_at).toISOString().slice(0, 10), releaseDate(cfg.assetVersion)].sort().pop();
  } catch {
    lastmod = ''; // a database hiccup costs the date, never the sitemap
  }
  const origin = cfg.productionUrl;
  const held = heldRoutes(content);
  const rows = ROUTES.filter((r) => !NOINDEX.includes(r) && !held.includes(r))
    .map((r) => `  <url><loc>${origin}${r}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${rows}
</urlset>
`;
}

export default async () =>
  new Response(await sitemapXml(), {
    status: 200,
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
  });

export const config = { path: '/sitemap.xml', preferStatic: true };
