// GET /llms.txt: the words are in site/llms.mjs, from Maria's published content.
// Pack-owned (not in ENGINE_FILES), so an engine sync never touches it.
import { config as site } from './lib/config.mjs';
import { loadSite } from './lib/content.mjs';
import { llmsTxt } from '../../site/llms.mjs';

// The override exists for tests (no database).
export async function respond({ load = loadSite } = {}) {
  const type = { 'Content-Type': 'text/plain; charset=utf-8' };
  try {
    const { content } = await load();
    return new Response(llmsTxt(content, site.productionUrl), { status: 200, headers: { ...type, 'Cache-Control': 'public, max-age=3600' } });
  } catch (err) {
    // Shipped defaults could be older than what Maria published: say "later" instead.
    console.error(`[${site.slug}] llms.txt:`, err && err.message);
    return new Response('Back in a moment.\n', { status: 503, headers: { ...type, 'Cache-Control': 'no-store', 'Retry-After': '30' } });
  }
}

export default () => respond();

export const config = { path: '/llms.txt', preferStatic: true };
