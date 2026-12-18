// The page pipeline shared by render.mjs (custom path: "/" and "/index.html")
// and page.mjs (no custom path). Netlify matches a function's custom `path`
// before redirects and static files, and a function with a custom path is not
// reachable at /.netlify/functions/<name>; so the pack's routes beyond "/" are
// rewritten in netlify.toml to page.mjs's default URL, and this one place
// decides everything else: the 301 for /index.html, which route a request is,
// the content load (and what happens when the database is down), the cache
// headers, and the 404.

import { loadStripeKeys } from './stripe.mjs';
import { config as site, isStrayHost } from './config.mjs';
import { loadSite, seedMedia, toView } from './content.mjs';
import { supabaseUrl } from './db.mjs';
import { SEARCH_SECTION, hiddenFromSearch, redirectFor } from './search.mjs';
import { DEFAULT_CONTENT, NOINDEX, SECTIONS, renderNotFound, renderPage, routesOf, sanitize } from './site.mjs';
import { movedTo, pageAt } from './pages.mjs';
import { renderOwnPage } from './page-view.mjs';
import { announcement, applyTimed, cacheSeconds } from './timed.mjs';
import { escapeHtml } from './html.mjs';

const HTML = 'text/html; charset=utf-8';

// '/about/' counts as '/about'. null when the pack has no such route.
export function matchRoute(pathname, routes = routesOf(null)) {
  const p = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return routes.includes(p) ? p : null;
}

// noindex: a 404, a route the pack or the owner keeps out of search, a site on hold
// (config.seo.indexing = 'hold'), or a stray Netlify host once the site has
// its own domain. A stray host is never cached, so its noindex can never be
// served on the real domain.
// netlify.toml [[headers]] reach static files only, never a function's
// response, so the page carries the baseline security headers itself.
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

// Photos the owner uploads are served from the site's storage, so img-src always allows it.
export function pageCsp(csp, storage = supabaseUrl()) {
  if (!csp || !storage) return csp || '';
  return csp.replace(/(^|; )img-src [^;]*/, (d) => (d.includes(storage) || / \*( |$)/.test(d) ? d : `${d.replace(/ 'none'/, '')} ${storage}`));
}

function headers(cfg, cache, { noindex = false, content = null, now } = {}) {
  const h = { 'Content-Type': HTML, 'Netlify-Cache-Tag': cfg.cacheTag, 'Netlify-Vary': 'query=theme', ...SECURITY };
  if (cfg.csp) h['Content-Security-Policy'] = pageCsp(cfg.csp);
  if (noindex) h['X-Robots-Tag'] = 'noindex';
  if (cache) {
    h['Cache-Control'] = 'public, max-age=0, must-revalidate';
    const { fresh, stale } = cacheSeconds(content, { fresh: 600, stale: 86400 }, now);
    h['Netlify-CDN-Cache-Control'] = `public, s-maxage=${fresh}, stale-while-revalidate=${stale}, durable`;
  } else {
    h['Cache-Control'] = 'no-store';
  }
  return h;
}

function unavailable(cfg) {
  return new Response(`<!doctype html><title>${escapeHtml(cfg.name)}</title><p style="font-family:system-ui;padding:2rem">Back in a moment.</p>`, {
    status: 503,
    headers: { 'Content-Type': HTML, 'Cache-Control': 'no-store', 'Retry-After': '30' },
  });
}

function plainNotFound(cfg) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Page not found · ${escapeHtml(cfg.name)}</title></head><body style="font-family:system-ui;padding:2rem"><h1>Page not found</h1><p><a href="/">${escapeHtml(cfg.name)}</a></p></body></html>`;
}

// The share photo of a page is stored as a photo id; blocks.headTags() needs
// the photo itself. Untouched content comes back as the same object.
export function withSharePhotos(content, media) {
  const sec = content && content[SEARCH_SECTION];
  if (!sec || !Array.isArray(sec.pages) || !sec.pages.some((p) => p && p.image)) return content;
  const pages = sec.pages.map((p) => {
    const row = p && p.image && media.find((m) => m.id === p.image);
    return row ? { ...p, share: toView(row) } : p;
  });
  return { ...content, [SEARCH_SECTION]: { ...sec, pages } };
}

// An address the owner sends elsewhere (the search section). Tagged like a
// page so a publish clears it, and never kept by a browser: the owner may undo it.
function redirected(cfg, origin, to, search) {
  return new Response(null, {
    status: 301,
    headers: {
      Location: `${origin}${to}${to.includes('?') || to.includes('#') ? '' : search}`,
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Netlify-CDN-Cache-Control': 'public, s-maxage=600, durable',
      'Netlify-Cache-Tag': cfg.cacheTag,
      ...SECURITY,
    },
  });
}

// The overrides exist for tests (no database, no pack side effects) and for a
// draft preview (lib/door.mjs).
export async function renderRoute(req, { load = loadSite, cfg = site, page = renderPage, notFound = renderNotFound, preview = false, now = Date.now() } = {}) {
  const url = new URL(req.url);
  const origin = `${url.protocol}//${url.host}`;
  if (url.pathname === '/index.html') return Response.redirect(`${origin}/${url.search}`, 301);
  const route = matchRoute(url.pathname);
  // One address per page: /about/ → /about (query kept).
  if (route && route !== '/' && url.pathname !== route) return Response.redirect(`${origin}${route}${url.search}`, 301);
  const stray = isStrayHost(url.host, cfg.productionUrl);
  const hold = cfg.seo && cfg.seo.indexing === 'hold';
  let data;
  let fallback = false;
  try {
    await loadStripeKeys(); // a pack may say "deposit" only once Stripe is connected
    data = await load();
  } catch (err) {
    console.error(`[${cfg.slug}] content load failed:`, err && err.message);
    if (cfg.render.fallback !== 'defaults') return unavailable(cfg);
    fallback = true;
    data = { content: sanitize(DEFAULT_CONTENT), media: seedMedia() };
  }
  // The document as it reads right now (lib/timed.mjs), and the owner's own page at this address.
  const stored = data.content;
  if (cfg.timed) data = { ...data, content: applyTimed(stored, SECTIONS, now) };
  const own = !route && !fallback && cfg.pages ? pageAt(data.content, url.pathname, { preview }) : null;
  if (own && url.pathname !== own.slug) return Response.redirect(`${origin}${own.slug}${url.search}`, 301);
  if (!route && !own && !fallback) {
    const to = (cfg.pages && movedTo(data.content, url.pathname)) || redirectFor(data.content, url.pathname, routesOf(data.content));
    if (to) return redirected(cfg, origin, to, url.search);
  }
  try {
    const args = { content: withSharePhotos(data.content, data.media), media: data.media, origin, url, route };
    let out = route ? await page(args) : own ? await renderOwnPage({ ...args, page: own }) : notFound ? await notFound(args) : null;
    if (out instanceof Response) return out;
    if (out == null) out = plainNotFound(cfg);
    if (cfg.timed) { const bar = announcement(data.content, now); if (bar) out = String(out).replace(/<body[^>]*>/i, (m) => `${m}\n${bar}`); }
    const noindex = (!route && !own) || hold || stray || NOINDEX.includes(route) || hiddenFromSearch(data.content, own ? own.slug : route);
    return new Response(String(out), { status: route || own ? 200 : 404, headers: headers(cfg, !fallback && !stray, { noindex, content: cfg.timed ? stored : null, now }) });
  } catch (err) {
    console.error(`[${cfg.slug}] render failed:`, err && (err.stack || err.message));
    return unavailable(cfg);
  }
}
