// A photo row as the page needs it. Apart from lib/content.mjs, so that
// lib/blocks.mjs can use it without loading the site pack.

import { publicObjectUrl } from './db.mjs';

export const IMAGE_WIDTHS = [480, 800, 1200, 1600, 2000];

function imageCdn(url, w) {
  return `/.netlify/images?url=${encodeURIComponent(url)}&w=${w}&q=78&fm=webp`;
}

// Adds the URLs the page needs (src, srcset, full).
export function toView(row) {
  const isLocal = row.is_placeholder || row.path.startsWith('/');
  const original = isLocal ? row.path : publicObjectUrl(row.path);
  const width = Number(row.width) || 1200;
  const height = Number(row.height) || 900;
  // SVGs are served as-is. Raster files (uploads, or photos shipped with the
  // site under public/img) go through the Image CDN, which also accepts
  // site-relative paths. SITE_STATIC_PREVIEW=1 (render-static) has no CDN.
  const resizable = !/\.svg$/i.test(row.path) && !process.env.SITE_STATIC_PREVIEW;
  const view = {
    id: row.id,
    alt: row.alt || '',
    caption: row.caption || '',
    category: row.category || '',
    featured: Boolean(row.featured),
    is_placeholder: Boolean(row.is_placeholder),
    width,
    height,
    original,
    src: original,
    srcset: '',
    full: original,
  };
  if (resizable) {
    const widths = IMAGE_WIDTHS.filter((w) => w <= Math.max(width, 480));
    view.src = imageCdn(original, Math.min(1200, Math.max(width, 480)));
    view.srcset = widths.map((w) => `${imageCdn(original, w)} ${w}w`).join(', ');
    view.full = imageCdn(original, Math.min(2000, Math.max(width, 480)));
  }
  return view;
}
