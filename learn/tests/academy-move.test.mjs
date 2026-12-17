// HAND Academy was "Learn with HAND" at /learn/ until December 2026. Learners
// hold old links in their mail and their bookmarks, so every old address must
// answer with one 301 to the same place under /academy/, the query kept. What
// other systems hold (the sign-in door, the agent endpoint, the functions)
// did not move, and stored page names did not change.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';
import { parseRedirectsFile, parseToml, isLearn } from './helpers/redirect-rules.mjs';
import { createServer } from '../dev/server.mjs';

const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const PAGES = walk(path.join(REPO, 'web/academy')).filter((f) => f.endsWith('index.html'))
  .map((f) => `/${path.relative(path.join(REPO, 'web'), f).split(path.sep).join('/').replace(/index\.html$/, '')}`);

// The first rule of a list that takes a path, the way the hosts read them.
function go(rules, p) {
  for (const r of rules) {
    if (r.from === p) return r.to;
    if (r.from.endsWith('/*') && p.startsWith(r.from.slice(0, -1))) return r.to.replace(':splat', p.slice(r.from.length - 1));
  }
  return null;
}
const RULES = {
  'web/_redirects': parseRedirectsFile(read('web/_redirects')).filter((r) => r.status === 301),
  'netlify.toml': parseToml(read('netlify.toml')).filter((r) => r.status === 301),
  'vercel.json': JSON.parse(read('vercel.json')).redirects
    .map((r) => ({ from: r.source.replace(/\(\.\*\)$/, '*'), to: r.destination.replace('$1', ':splat'), status: 301 })),
};

describe('every old /learn/ address has one hop to /academy/', () => {
  test('there are pages to check', () => assert.ok(PAGES.length > 50 && PAGES.includes('/academy/') && PAGES.includes('/academy/join/stop/')));

  for (const [file, rules] of Object.entries(RULES)) {
    test(`${file}: each page's old address goes to the page itself`, () => {
      for (const page of PAGES) assert.equal(go(rules, page.replace('/academy/', '/learn/')), page);
      assert.equal(go(rules, '/learn'), '/academy/');
      assert.equal(go(rules, '/learn/review/claude-code.json'), '/academy/review/claude-code.json');
      assert.equal(go(rules, '/learn/ai-basics/nuggets.json'), '/academy/ai-basics/nuggets.json');
      assert.equal(go(rules, '/course'), '/academy/');
      assert.equal(go(rules, '/claude-code'), '/academy/claude-code/');
    });
    test(`${file}: a retired lesson goes straight to the lesson that took its place`, () => {
      assert.equal(go(rules, '/learn/00-welcome/'), '/academy/claude-code/start-here/');
      assert.equal(go(rules, '/learn/08-level-up'), '/academy/claude-code/loop-engineering/');
    });
    test(`${file}: no chains, and nothing points at /learn/ any more`, () => {
      for (const r of rules.filter(isLearn)) {
        assert.ok(!r.to.startsWith('/learn'), `${r.from} -> ${r.to}`);
        if (!r.to.includes(':splat')) assert.equal(go(rules, r.to), null, `${r.from} -> ${r.to} goes on to another rule`);
      }
    });
    test(`${file}: the sign-in door, the agent endpoint and the functions did not move`, () => {
      for (const p of ['/oauth/learn/authorize', '/oauth/learn/token', '/api/learn-mcp', '/.netlify/functions/learn-mcp', '/.netlify/functions/learn-api', '/.well-known/oauth-protected-resource/api/learn-mcp', '/start/learn']) {
        assert.equal(go(rules, p), null, p);
      }
    });
  }

  test('the move is forced, so a file left under web/learn can never hide it', () => {
    for (const rules of [RULES['web/_redirects'], RULES['netlify.toml']]) {
      for (const from of ['/learn', '/learn/*']) assert.equal(rules.find((r) => r.from === from).force, true, from);
    }
    assert.ok(!fs.existsSync(path.join(REPO, 'web/learn')));
  });
});

describe('over HTTP (the local server, with the real rules)', () => {
  let server;
  let base;
  before(async () => {
    server = createServer({ env: { REST_PORT: '1' }, port: 0 });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());
  const get = (p) => fetch(base + p, { redirect: 'manual' });

  test('an invite link and a stop link from a mail keep their token', async () => {
    for (const [from, to] of [
      ['/learn/join/?i=tok_en-123', '/academy/join/?i=tok_en-123'],
      ['/learn/join/stop/?i=tok_en-123', '/academy/join/stop/?i=tok_en-123'],
      ['/learn/?utm_source=mail&x=a%20b', '/academy/?utm_source=mail&x=a%20b'],
      ['/learn/00-welcome/?x=1', '/academy/claude-code/start-here/?x=1'],
    ]) {
      const res = await get(from);
      assert.equal(res.status, 301, from);
      assert.equal(res.headers.get('location'), to);
      const page = await get(to);
      assert.equal(page.status, 200, to);
      assert.match(page.headers.get('content-security-policy'), /script-src 'self' 'sha256-/);
    }
  });
  test('a mistyped address gets the not-found page of the Academy, with a 404', async () => {
    const res = await get('/academy/nothing-here/');
    assert.equal(res.status, 404);
    assert.match(await res.text(), /<title>Page not found · HAND Academy<\/title>/);
  });
});

describe('the name', () => {
  test('built pages say HAND Academy; only the terms name the old one, once', () => {
    for (const page of PAGES) {
      const html = read(`web${page}index.html`);
      assert.match(html, /HAND Academy/, page);
      const old = (html.match(/Learn with HAND|HAND Learn/g) || []).length;
      assert.equal(old, page === '/academy/terms/' ? 1 : 0, page);
      assert.doesNotMatch(html, /(?:href|src|srcset|content)="(?:https:\/\/handprotocol\.org)?\/learn[/"]/, page);
      assert.ok(html.includes(`<link rel="canonical" href="https://handprotocol.org${page}">`), page);
    }
  });
});

describe('stored page names run on over the move', () => {
  test('visit: both addresses count, under the first one, labelled HAND Academy', async (t) => {
    const env = { ...process.env };
    const real = globalThis.fetch;
    t.after(() => { globalThis.fetch = real; process.env = env; });
    for (const k of Object.keys(process.env)) if (/^(TELEGRAM|FORUM|ACTIVITY|ALERTS)/.test(k)) delete process.env[k];
    Object.assign(process.env, { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'fake' });
    const rows = [];
    globalThis.fetch = async (url, init) => { rows.push(JSON.parse(init.body)); return new Response(null, { status: 201 }); };
    const visit = loadCjs(path.join(REPO, 'netlify/functions/visit.js'));
    const send = (p) => visit.handler({ httpMethod: 'POST', headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0' }, body: JSON.stringify({ path: p }) });
    for (const p of ['/academy/', '/learn/', '/academy/claude-code/setup/', '/academy/coach/', '/learn/coach/', '/governance/']) await send(p);
    assert.deepEqual(rows.map((r) => [r.page_path, r.page_label]), [
      ['/learn/', 'HAND Academy · home'],
      ['/learn/', 'HAND Academy · home'],
      ['/learn/claude-code/setup/', 'HAND Academy · claude-code/setup'],
      ['/governance/', 'Governance'],
    ]);
  });
  test('visit: the token of an invite or stop link never reaches the visit list or the alert', async (t) => {
    const env = { ...process.env };
    const real = globalThis.fetch;
    t.after(() => { globalThis.fetch = real; process.env = env; });
    Object.assign(process.env, {
      SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'fake', TELEGRAM_BOT_TOKEN: 'fake', FORUM_GROUP_ID: '-1', ACTIVITY_TOPIC_ID: '1',
    });
    const sent = [];
    globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: String(init.body) }); return new Response('{"ok":true}', { status: 200 }); };
    const visit = loadCjs(path.join(REPO, 'netlify/functions/visit.js'));
    const send = (ref) => visit.handler({
      httpMethod: 'POST', headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0' },
      body: JSON.stringify({ path: '/academy/claude-code/', ref }),
    });
    for (const ref of [
      'https://handprotocol.org/academy/join/?i=hi_SECRET', 'https://handprotocol.org/learn/join/stop/?i=hi_SECRET',
      'https://handprotocol.org/academy/join?i=hi_SECRET', 'https://handprotocol.org/academy/#hi_SECRET',
      'https://example.com/?q=kept',
    ]) await send(ref);
    const rows = sent.filter((c) => c.url.startsWith('https://db.test/')).map((c) => JSON.parse(c.body).referrer);
    assert.deepEqual(rows, [
      'https://handprotocol.org/academy/join/', 'https://handprotocol.org/learn/join/stop/',
      'https://handprotocol.org/academy/join', 'https://handprotocol.org/academy/', 'https://example.com/?q=kept',
    ]);
    assert.ok(sent.some((c) => c.url.includes('telegram')), 'the alert was sent (to the fake)');
    assert.ok(!JSON.stringify(sent).includes('SECRET'));
  });
  test('the site-wide visit script counts the new address and its file number moved with it', () => {
    assert.match(read('web/assets/visit-beacon.js'), /\^\\\/academy\\\//);
    assert.match(read('web/academy/index.html'), /visit-beacon\.js\?v=2"/);
  });
});
