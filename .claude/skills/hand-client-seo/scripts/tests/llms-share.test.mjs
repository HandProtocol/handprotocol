import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveDir } from '../lib/serve.mjs';
import { runAudit } from '../lib/audit.mjs';
import { draftLlms, llmsLinks } from '../lib/llms.mjs';
import { buildShare, sendShare } from '../lib/share.mjs';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
async function audit(name) {
  const server = await serveDir(join(FIXTURES, name));
  try {
    return await runAudit({ url: `https://${name}.test/`, rewrite: { from: `https://${name}.test`, to: server.origin } }, {}, { external: false });
  } finally {
    await server.close();
  }
}
const found = (r) => r.findings.filter((f) => f.id === 'llms-txt');

test('llms.txt: a right one passes; a wrong one names the dead page on this site only', async () => {
  assert.deepEqual(found(await audit('good')), []);
  const bad = found(await audit('bad'));
  assert.ok(bad.some((f) => /does not start with/.test(f.message)));
  const links = bad.find((f) => f.severity === 'warn');
  assert.match(links.message, /no-such-page/);
  assert.doesNotMatch(links.message, /other\.test/);
});

test('a site without llms.txt loses no points', async () => {
  const { checks } = await import('../lib/checks/site.mjs');
  const out = await checks.find((c) => c.id === 'llms-txt').site({ crawl: { llms: { status: 404 } } });
  assert.deepEqual(out.map((f) => f.severity), ['info']);
});

test('the draft lists only pages open to search, once, in the site\'s own words', () => {
  const page = (url, more = {}) => ({ url, canonical: url, status: 200, indexable: true, title: `T ${url}`, description: 'D  one\nline', ...more });
  const text = draftLlms({ target: { url: 'https://x.test/' }, pages: [page('https://x.test/', { title: 'Home [new]' }), page('https://x.test/a'), page('https://x.test/a?topic=1', { canonical: 'https://x.test/a' }), page('https://x.test/secret', { indexable: false })] }, { name: 'X', email: 'hi@x.test' });
  assert.match(text, /^# X\n\n> D one line\n/);
  assert.deepEqual(llmsLinks(text, 'https://x.test/'), ['https://x.test/', 'https://x.test/a']);
  assert.match(text, /- Email: hi@x\.test/);
  assert.doesNotMatch(text, /secret|Phone|Place/);
});

test('share: address and name stay out unless asked for', () => {
  const audits = [{ url: 'https://x.test/', score: 80 }, { url: 'https://other.test/', score: 10 }, { url: 'https://x.test/', score: 98 }];
  const plain = buildShare({ audits, url: 'https://x.test/' });
  assert.match(plain.text, /80 to 98 out of 100/);
  assert.doesNotMatch(JSON.stringify(plain), /x\.test/);
  assert.equal(plain.name, '');
  const full = buildShare({ audits, url: 'https://x.test/', site: true, name: 'Sam', built: 'a bakery site' });
  assert.match(full.text, /https:\/\/x\.test\//);
  assert.match(full.text, /a bakery site/);
  assert.equal(full.name, 'Sam');
});

test('share: posts exactly the note, and says so when HAND did not get it', async () => {
  let got; let answer = [200, { status: 'synced' }];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; }).on('end', () => { got = JSON.parse(raw); res.writeHead(answer[0], { 'content-type': 'application/json' }); res.end(JSON.stringify(answer[1])); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const note = buildShare({});
    await sendShare(note, { url });
    assert.deepEqual(got, note);
    answer = [429, { status: 'limited', error: 'Lots of notes right now.' }];
    await assert.rejects(sendShare(note, { url }), /did not get the note \(Lots of notes/);
  } finally {
    server.close();
  }
});

test('a photo that fails to answer once is asked again before it counts as broken', async () => {
  const { checkResources } = await import('../lib/crawl.mjs');
  let asked = 0;
  const answer = (status) => ({ hops: 0, final: { status, url: 'https://x.test/a.jpg', headers: {}, bytes: 0, buffer: null, error: status ? null : 'timeout' } });
  const crawl = { io: { follow: async () => answer(asked++ ? 200 : 0) }, pages: [], redirects: [], sitemapEntries: [] };
  const res = await checkResources(crawl, { extraImages: ['https://x.test/a.jpg'] });
  assert.equal(asked, 2);
  assert.equal(res.images.get('https://x.test/a.jpg').status, 200);
});

test('the browser check finds the newest Chromium that is installed', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { findChromium } = await import('../lib/lab.mjs');
  const root = mkdtempSync(join(tmpdir(), 'seo-pw-'));
  try {
    for (const n of ['chromium-900', 'chromium-1259']) {
      mkdirSync(join(root, n, 'chrome-linux64'), { recursive: true });
      writeFileSync(join(root, n, 'chrome-linux64', 'chrome'), '');
    }
    assert.equal(findChromium(root), join(root, 'chromium-1259', 'chrome-linux64', 'chrome'));
    assert.equal(findChromium(join(root, 'none')), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
