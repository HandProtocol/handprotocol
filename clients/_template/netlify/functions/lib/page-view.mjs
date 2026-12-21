// The owner's own page (config.pages) as HTML. The pack may bring its own
// renderPageShell and renderBlock (site/page.mjs); without them a page still
// reads as the site: its stylesheet, colours, fonts, logo and menu.

import * as B from './blocks.mjs';
import { e, safeHref, telHref } from './html.mjs';
import { jsonForScript } from './html.mjs';
import { SECTIONS, renderPackBlock, renderPageShell } from './site.mjs';
import { PAGE_CSS, faqLd, offerLists, renderBlock } from './pages.mjs';

function ctaOf(block, content) {
  const c = content.contact || {};
  const own = block.label;
  if (block.button === 'link') return safeHref(block.href) ? { href: safeHref(block.href), label: own || 'Open', external: /^https:/i.test(block.href) } : null;
  if (block.button === 'call' && telHref(c.phone)) return { href: telHref(c.phone), label: own || 'Call' };
  if (block.button === 'email' && c.email) return { href: `mailto:${c.email}`, label: own || 'Email' };
  return B.primaryCta(content, { anchor: '/#book', ...(own ? { label: own } : {}) });
}

// A pack's menu points into its home page (#about); from another page that is /#about.
const fromHere = (href) => (href.startsWith('#') ? `/${href}` : href);

function plainShell({ page, html, content, media, origin, featured }) {
  const menu = B.menu(content, B.config.nav);
  const name = (content.brand && content.brand.name) || B.config.name;
  return `<!DOCTYPE html>
<html lang="en">
<head>
${headFor({ page, content, media, origin, featured })}
<style>${PAGE_CSS}</style>
</head>
<body>
<header class="pg-nav"><a href="/"><strong>${e(name)}</strong></a>${menu.map((n) => `<a href="${e(fromHere(n.href))}"${n.href === page.slug ? ' aria-current="page"' : ''}>${e(n.label)}</a>`).join('')}</header>
<main class="pg" id="main"><h1>${e(page.title)}</h1>${html}</main>
<footer class="pg-foot">${B.footerLinks()}</footer>
</body>
</html>`;
}

// Title, description, share photo and structured data of one page.
export function headFor({ page, content, media, origin, featured }) {
  const ld = faqLd(page.blocks);
  const first = page.blocks.find((x) => x.type === 'text' && x.body);
  return `${B.headTags({ content, featured, origin, path: page.slug, title: page.seo_title || page.title, description: page.seo_description || (first ? first.body.replace(/\s+/g, ' ').slice(0, 160) : ''), share: B.photo(media, page.share) })}
${B.jsonLd(content, origin, featured)}${ld ? `\n<script type="application/ld+json">${jsonForScript(ld)}</script>` : ''}`;
}

export async function renderOwnPage({ page, content, media, origin, url }) {
  const views = media.map((m) => B.photo(media, m.id));
  const featured = views.find((m) => m.featured) || views[0] || null;
  const ctx = { content, media, photo: (id) => B.photo(media, id), img: B.img, cta: (x) => ctaOf(x, content), offers: offerLists(SECTIONS) };
  const html = page.blocks.map((x) => {
    const own = renderPackBlock ? renderPackBlock(x, ctx) : null;
    return own == null ? renderBlock(x, ctx) : own;
  }).filter(Boolean).join('\n');
  const args = { page, html, content, media, origin, url, featured, head: headFor({ page, content, media, origin, featured }), css: PAGE_CSS };
  return renderPageShell ? renderPageShell(args) : plainShell(args);
}
