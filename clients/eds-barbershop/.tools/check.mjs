// node .tools/check.mjs: the promises this page makes, checked before a commit or a deploy.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lead = join(root, '../../biz/eds-hair-austin/lead.md');
const plain = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&ndash;/g, '–').replace(/&rsquo;|’/g, "'").replace(/\s+/g, ' ').trim();
const problems = [];
const ok = (cond, msg) => { if (!cond) problems.push(msg); };

const reviews = plain(readFileSync(lead, 'utf8').split('## Notes')[0].replace(/^> ?/gm, ''));
const facts = (html) => {
  const nodes = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'];
  const body = plain(html.slice(html.indexOf('<body>')));
  ok(nodes.length === 2 && nodes.every((n) => n['@type'] === 'HairSalon'), 'one HairSalon per shop');
  for (const n of nodes) {
    ok(!n.aggregateRating && !n.review, 'no ratings in the structured data');
    ok(body.includes(n.address.streetAddress) && body.includes(`Austin, TX ${n.address.postalCode}`), `address on the page: ${n.address.streetAddress}`);
    ok(html.includes(`tel:${n.telephone.replace(/-/g, '')}`), `phone on the page: ${n.telephone}`);
    const time = (t) => `${((+t.slice(0, 2) + 11) % 12) + 1}${+t.slice(0, 2) < 12 ? 'am' : 'pm'}`;
    for (const h of n.openingHoursSpecification) ok(body.includes(`${time(h.opens)} – ${time(h.closes)}`), `hours on the page: ${h.opens} to ${h.closes}`);
  }
};
for (const file of ['index.html', 'es/index.html']) {
  const html = readFileSync(join(root, file), 'utf8');
  facts(html);
  const quotes = [...html.matchAll(/<blockquote[\s\S]*?<p lang="en">"([\s\S]*?)"<\/p>\s*<cite>([^<]+)</g)];
  ok(quotes.length === 7, `${file}: 7 quotes, found ${quotes.length}`);
  for (const [, q, who] of quotes) ok(reviews.includes(plain(q)), `${file}: not word for word in lead.md: ${who}`);
  const title = plain(html.match(/<title[^>]*>([^<]*)/)[1]);
  ok(title.length < 60, `${file}: title is ${title.length} characters`);
  for (const l of ['en" href="https://eds-barbershop.com/"', 'es" href="https://eds-barbershop.com/es/"']) ok(html.includes(`hreflang="${l}`), `${file}: hreflang ${l}`);
  ok(!/4\.5|\b51\b/.test(plain(html.slice(html.indexOf('<body>')).replace(/<script[\s\S]*?<\/script>/g, ''))), `${file}: a star average or review count is back`);
}
try { execFileSync(process.execPath, [join(root, '.tools/build-es.mjs'), '--check']); } catch { problems.push('es/index.html is stale: run node .tools/build-es.mjs'); }
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log("all checks pass");
