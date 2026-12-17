// llms.txt (llmstxt.org): one plain-text page that tells an AI assistant what
// the site is and where its pages are. Optional: Google Search ignores it, so
// it can never be sold as a ranking fix. Written only from what the site says.
import { normalizeUrl } from './util.mjs';

const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const label = (s) => oneLine(s).replace(/[[\]]/g, '');

// → the links in the file, as absolute URLs.
export function llmsLinks(text, base) {
  return [...String(text || '').matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => normalizeUrl(m[1], base)).filter(Boolean);
}

// result: an audit result. Pages kept out of search stay out of this file too.
export function draftLlms(result, facts = {}) {
  const seen = new Set();
  const pages = result.pages.filter((p) => {
    const url = normalizeUrl(p.canonical || p.url);
    if (!p.indexable || p.status !== 200 || !p.title || normalizeUrl(p.url) !== url || seen.has(url)) return false;
    return seen.add(url);
  });
  const home = result.pages.find((p) => normalizeUrl(p.url) === normalizeUrl(result.target.url));
  const out = [`# ${oneLine(facts.name || (home && home.title) || new URL(result.target.url).host)}`, ''];
  if (home && home.description) out.push(`> ${oneLine(home.description)}`, '');
  out.push('## Pages', '', ...pages.map((p) => `- [${label(p.title)}](${p.url})${p.description ? `: ${oneLine(p.description)}` : ''}`));
  const contact = [facts.email && `- Email: ${facts.email}`, facts.phone && `- Phone: ${facts.phone}`, facts.bookingUrl && `- Book: ${facts.bookingUrl}`, facts.locality && `- Place: ${[facts.locality, facts.region].filter(Boolean).join(', ')}`].filter(Boolean);
  if (contact.length) out.push('', '## Contact', '', ...contact);
  return `${out.join('\n')}\n`;
}
