// The words of /llms.txt (llmstxt.org): a plain summary for AI assistants, written only from what
// the homepage already shows, so it follows Maria's edits and never says more than her site does.
// /services and /faq are left out on purpose: they are not hers yet until she signs them off, and
// the practice pages already lead to every session. Google ignores this file; it is not a ranking fix.
import { COLLECTIVE } from './brand.mjs';

// route → its content section (page.mjs PAGES; importing that here would load the engine in a circle)
const PRACTICES = [['/body', 'page_body'], ['/mind', 'page_mind'], ['/pets', 'page_pets']];

const line = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const isUrl = (u) => /^https?:\/\//i.test(line(u));

export function llmsTxt(c, origin) {
  const practices = PRACTICES.map(([route, key]) => ({ route, p: c[key] })).filter(({ p }) => p && p.title);
  const contact = [
    c.contact.fine_1 && `- ${line(c.contact.fine_1)}`,
    isUrl(c.contact.kohsi_url) && `- Book a session: ${line(c.contact.kohsi_url)}`,
    c.ways.intro_call_heading && `- ${line(c.ways.intro_call_heading)} ${line(c.ways.intro_call_body)}`,
    c.contact.phone && `- Phone: ${line(c.contact.phone)}`,
    c.contact.email && `- Email: ${line(c.contact.email)}`,
  ].filter(Boolean);
  const blocks = [
    `# ${line(c.brand.name)}`,
    c.seo.description && `> ${line(c.seo.description)}`,
    c.hello.body && line(`${c.hello.salute} ${c.hello.body}`),
    practices.length && `## Practices\n\n${practices.map(({ route, p }) => `- [${line(p.eyebrow || p.title)}](${origin}${route}): ${[p.tagline, p.tags && `${line(p.tags).replace(/\.$/, '')}.`].map(line).filter(Boolean).join(' ')}`).join('\n')}`,
    c.session.steps.length && `## ${line(c.session.heading)}\n\n${[...c.session.steps.map((s) => `- ${line(s.title)}: ${line(s.body)}`), c.session.note && `- ${line(c.session.note)}`].filter(Boolean).join('\n')}`,
    contact.length && `## Book or ask\n\n${contact.join('\n')}`,
    `## Part of\n\n- [${COLLECTIVE.name}](${COLLECTIVE.url})`,
    c.footer.disclaimer && line(c.footer.disclaimer),
  ];
  return `${blocks.filter(Boolean).join('\n\n')}\n`;
}
