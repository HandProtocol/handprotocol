// Loads the site document + media from Supabase, falling back to defaults so
// the page always renders (even with no database configured, e.g. local
// preview).

import { config, seedMedia } from './config.mjs';
import { CONTENT_KEY, DEFAULT_CONTENT, sanitize } from './site.mjs';
import { dbConfigured, sb } from './db.mjs';
import { IMAGE_WIDTHS, toView } from './photo-view.mjs';
import { contentVersion } from './version.mjs';

export { seedMedia };
export { IMAGE_WIDTHS, toView };

export async function loadSite() {
  if (!dbConfigured()) {
    return { content: sanitize(DEFAULT_CONTENT), media: seedMedia(), source: 'defaults', updated_at: null, version: contentVersion(null), site: siteInfo() };
  }
  const [rows, mediaRows] = await Promise.all([
    sb(`/{content}?key=eq.${CONTENT_KEY}&select=value,updated_at`),
    sb('/{media}?select=*&order=sort.asc,created_at.asc'),
  ]);
  const content = rows && rows[0] ? sanitize(rows[0].value) : sanitize(DEFAULT_CONTENT);
  // A removed photo stays in the table for 30 days (lib/media-store.mjs) and is
  // never shown. Filtered here, not in the query: the column may not exist yet.
  const shown = (mediaRows || []).filter((m) => !m.removed_at);
  const media = shown.length ? shown : seedMedia();
  return {
    content,
    media,
    source: rows && rows[0] ? 'db' : 'defaults',
    updated_at: rows && rows[0] ? rows[0].updated_at : null,
    version: contentVersion(rows && rows[0] ? rows[0].value : null),
    site: siteInfo(),
  };
}

// What the admin needs to brand itself. Safe to expose (it is on the page).
export function siteInfo() {
  return { slug: config.slug, name: config.name, logo: config.logo, theme: config.theme, assetVersion: config.assetVersion };
}
