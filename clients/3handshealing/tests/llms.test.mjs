import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config, respond } from '../netlify/functions/llms.mjs';
import { seedMedia } from '../netlify/functions/lib/config.mjs';
import { DEFAULT_CONTENT, renderPage } from '../netlify/functions/lib/site.mjs';
import { llmsTxt } from '../site/llms.mjs';

const ORIGIN = 'https://3handshealing.com';
const unescape = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');

test('llms.txt: name, the three practice pages, how to book, the collective, and no unapproved page', () => {
  const txt = llmsTxt(DEFAULT_CONTENT, ORIGIN);
  assert.match(txt, /^# Three Hands Healing\n\n> /);
  for (const r of ['/body', '/mind', '/pets']) assert.ok(txt.includes(`](${ORIGIN}${r}): `), r);
  assert.ok(txt.includes('(https://mysticheartshealing.com/)'));
  assert.equal(/\/(services|faq)\b/.test(txt), false, 'pages Maria has not signed off stay out');
  assert.equal(/massage/i.test(txt), false);
  assert.equal(/undefined|null|\[object/.test(txt), false);
});

test('llms.txt says nothing the homepage does not already say', () => {
  const home = unescape(renderPage({ content: DEFAULT_CONTENT, media: seedMedia(), origin: ORIGIN, route: '/' }));
  const c = DEFAULT_CONTENT;
  for (const s of [c.hello.body, c.session.note, c.footer.disclaimer, c.contact.fine_1, c.ways.intro_call_heading, c.ways.intro_call_body, c.session.steps[0].body, c.brand.name, c.page_body.tagline, c.page_mind.tagline, c.page_pets.tagline].filter(Boolean)) {
    assert.ok(home.includes(s.replace(/\s+/g, ' ').trim()), s);
  }
});

test('llms.txt follows the published content, and a database failure says "later" instead of serving old words', async () => {
  const content = { ...DEFAULT_CONTENT, contact: { ...DEFAULT_CONTENT.contact, email: 'new@example.com' } };
  const ok = await respond({ load: async () => ({ content }) });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /text\/plain/);
  assert.match(await ok.text(), /new@example\.com/);
  const down = await respond({ load: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(down.status, 503);
  assert.equal(down.headers.get('cache-control'), 'no-store');
  assert.equal(config.path, '/llms.txt');
});
