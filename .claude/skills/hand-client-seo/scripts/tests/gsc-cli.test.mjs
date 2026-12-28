import { after, beforeEach, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGsc } from '../lib/gsc/cli.mjs';
import { args } from '../lib/util.mjs';
import { startMock } from './helpers/gsc-mock.mjs';

let mock;
let root;
let state;
let out;
let notes;
let calls;
const exit = process.exitCode;

beforeEach(async () => {
  mock = await startMock({ sites: [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }, { siteUrl: 'https://other.example/', permissionLevel: 'siteFullUser' }] });
  root = mkdtempSync(join(tmpdir(), 'gsc-cli-'));
  state = { facts: {}, stages: { baseline: { status: 'done' }, google: { items: { 'search-console': 'todo', bing: 'todo' } } }, audits: [] };
  out = [];
  notes = [];
  calls = {};
});
afterEach(async () => {
  await mock.close();
  rmSync(root, { recursive: true, force: true });
});
after(() => (process.exitCode = exit));

const target = { kind: 'client', slug: 'example-client', url: 'https://example.com/', productionUrl: 'https://example.com/', host: 'example.com' };

// Runs one command the way seo.mjs does, with the analysis side faked.
function gsc(line, { deps = {}, to = target, token = 'test-access' } = {}) {
  const ctx = {
    script: 'seo.mjs',
    resolveTarget: async (input) => {
      calls.resolved = input;
      if (input === 'unknown') throw new Error('"unknown" is not a client slug');
      return to;
    },
    loadState: () => state,
    saveState: (_, next) => (state = next),
    deps: {
      options: { base: mock.origin, tokenUrl: mock.tokenUrl, dataDir: join(root, 'data'), configDir: join(root, 'config'), adcFile: join(root, 'none.json'), env: token ? { GSC_ACCESS_TOKEN: token } : {}, sleep: async () => {} },
      now: () => new Date('2026-12-27T20:00:00Z'),
      out: (l = '') => out.push(l),
      ok: (l) => out.push(l),
      note: (l) => notes.push(l),
      open: (p) => (calls.opened = p),
      slugs: () => ['example-client', 'unknown'],
      gatherFacts: async () => ({ facts: { locality: 'Springfield' } }),
      latestAudit: () => ({ score: 1 }),
      analysis: async () => ({
        analyze: (snapshot, extra) => ({ client: snapshot.client, clicks: snapshot.sets['totals.current'].rows[0].clicks, extra }),
        headline: (x) => [`${x.clicks} clicks`],
        analyzeImpact: (x) => (calls.impact = x),
      }),
      report: async () => ({
        renderReport: (x, { format }) => (format === 'json' ? JSON.stringify(x) : `${format} report ${x.clicks}`),
        renderSection: (x, name) => `${name} ${x.clicks}`,
        renderImpact: () => 'impact text',
      }),
      updates: async () => ({ loadUpdates: async () => [{ name: 'Test update', begin: '2026-12-01', end: null }] }),
      ...deps,
    },
  };
  return runGsc(args(['gsc', ...line.split(' ')]), ctx);
}
const text = () => out.join('\n');
const dayDir = () => join(root, 'data/gsc/example-client/2026-12-27');
const saved = () => JSON.parse(readFileSync(join(dayDir(), 'snapshot.json'), 'utf8'));

test('pull then report: one saved snapshot, a state file with no numbers, a JSON report', async () => {
  await gsc('pull example-client');
  assert.match(text(), /40 clicks/);
  assert.equal(Object.keys(saved().sets).length, 20);
  assert.deepEqual(state.gsc, { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', lastPull: '2026-12-27' });
  assert.deepEqual(state.stages, { baseline: { status: 'done' }, google: { items: { 'search-console': 'done', bing: 'todo' } } });

  out = [];
  await gsc('report example-client --format=json');
  const report = JSON.parse(text());
  assert.equal(report.clicks, 40);
  assert.deepEqual(report.extra, { facts: { locality: 'Springfield' }, audit: { score: 1 }, updates: [{ name: 'Test update', begin: '2026-12-01', end: null }] });
});

test('report: html is saved beside the snapshot and opened; wins and ai print a section', async () => {
  await gsc('pull example-client');
  out = [];
  await gsc('report example-client --open');
  assert.equal(calls.opened, join(dayDir(), 'report.html'));
  assert.equal(readFileSync(calls.opened, 'utf8'), 'html report 40');
  assert.deepEqual(out, [calls.opened]);
  await gsc('wins example-client');
  await gsc('ai example-client', { deps: { gatherFacts: async () => { throw new Error('site is down'); } } });
  assert.deepEqual(out.slice(1), ['wins 40', 'ai 40']);
  assert.match(notes.join(), /site is down/);
  await assert.rejects(gsc('report example-client --id=2026-01-01'), /no saved pull/);
  await assert.rejects(gsc('report example-client --format=pdf'), /--format must be/);
});

test('pull by property name, over MCP, as JSON; a target with no client touches no state', async () => {
  const before = structuredClone(state);
  await gsc('pull sc-domain:example.com --via=mcp --json', { to: { kind: 'url', url: 'https://example.com/', host: 'example.com' } });
  assert.equal(calls.resolved, 'https://example.com/');
  assert.equal(JSON.parse(text()).via, 'mcp');
  assert.equal(mock.to('query').length, 0);
  assert.ok(existsSync(join(root, 'data/gsc/example.com/2026-12-27/snapshot.json')));
  assert.deepEqual(state, before);
});

test('pull: bad flags, no property, and a refusal all explain themselves and save nothing', async () => {
  await assert.rejects(gsc('pull'), /needs a client slug/);
  await assert.rejects(gsc('pull example-client --days=0'), /--days needs/);
  await assert.rejects(gsc('pull example-client --via=ftp'), /--via must be/);
  await assert.rejects(gsc('pull sc-domain:missing.example'), /cannot see the property/);
  await assert.rejects(gsc('pull example-client', { token: 'wrong' }), /missing required authentication[\s\S]*gsc connect/);
  mock.sites = [];
  await assert.rejects(gsc('pull example-client'), /no Search Console property/);
  await assert.rejects(gsc('nonsense'), /gsc needs one of/);
  assert.equal(existsSync(join(root, 'data')), false);
  assert.equal(state.gsc, undefined);
});

test('inspect: the live sitemap, saved into the snapshot; a second pull the same day keeps it', async () => {
  mock.sitemapXml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', 'classes', 'visit'].map((p) => `<url><loc>${mock.origin}/${p}</loc></url>`).join('')}</urlset>`;
  const to = { ...target, url: `${mock.origin}/` };
  await assert.rejects(gsc('inspect example-client', { to }), /gsc pull example-client" first/);
  await gsc('pull example-client');
  await gsc('inspect example-client --max=2', { to });
  assert.deepEqual(saved().inspections.map((x) => [x.url, x.result.indexStatusResult.verdict, x.error]), [[`${mock.origin}/`, 'PASS', null], [`${mock.origin}/classes`, 'PASS', null]]);
  assert.match(notes.join('\n'), /first 2 of 3/);
  await gsc('inspect example-client --urls=/visit', { to });
  assert.equal(saved().inspections.length, 3);
  await gsc('pull example-client');
  assert.equal(saved().inspections.length, 3);
});

test('inspect stops asking once the quota is gone', async () => {
  await gsc('pull example-client');
  mock.fail('inspect', { status: 429 });
  await gsc('inspect example-client --urls=/a,/b,/c,/d,/e,/f');
  const list = saved().inspections;
  assert.equal(list.length, 6);
  assert.ok(list.every((x) => x.result === null && x.error));
  assert.ok(mock.to('inspect').length <= 6, 'two pages, three tries each');
});

test('sitemaps: listing, and a submit only with --yes', async () => {
  await gsc('sitemaps example-client');
  assert.match(text(), /example\.com\/sitemap\.xml/);
  await gsc('sitemaps example-client --submit=https://example.com/new.xml');
  assert.match(text(), /Nothing was sent/);
  assert.equal(mock.to('submit').length, 0);
  await gsc('sitemaps example-client --submit=https://example.com/new.xml --yes');
  assert.equal(mock.to('submit').length, 1);
  await assert.rejects(gsc('sitemaps example-client --submit --yes'), /full address/);
});

test('impact: both windows, capped at the last final day, with the page filter', async () => {
  await gsc('impact example-client --since=2026-12-15 --days=14 --page=/classes');
  const { before, after: later, page, days } = calls.impact;
  assert.deepEqual(before.window, { start: '2026-12-01', end: '2026-12-14' });
  assert.deepEqual(later.window, { start: '2026-12-15', end: '2026-12-24' });
  assert.deepEqual([page, days, before.totals[0].clicks, later.queries.length], ['/classes', 14, 40, 3]);
  assert.match(notes.join(), /not the same length/);
  for (const { body } of mock.to('query')) assert.deepEqual(body.dimensionFilterGroups[0].filters[0], { dimension: 'page', operator: 'contains', expression: '/classes' });
  assert.equal(out.at(-1), 'impact text');
  await assert.rejects(gsc('impact example-client --since=2026-12-26'), /no final data/);
  await assert.rejects(gsc('impact example-client --since=2026-02-31'), /--since needs a date/);
});

test('sites names the client each property belongs to', async () => {
  await gsc('sites --json');
  assert.deepEqual(JSON.parse(text()).map((r) => r.clients), [['example-client'], []]);
});

test('doctor reports each part, never a token, and fails when signed out', async () => {
  assert.equal(await gsc('doctor'), true);
  assert.match(text(), /GSC_ACCESS_TOKEN variable[\s\S]*2 properties[\s\S]*MCP door: open[\s\S]*unofficial[\s\S]*private/);
  assert.ok(!text().includes('test-access'));
  out = [];
  assert.equal(await gsc('doctor', { token: null }), false);
  assert.match(text(), /no Google sign-in[\s\S]*reachable \(not signed in\)/);
});

test('mcp-headers: one JSON object of headers and nothing else, and never to a terminal', async () => {
  const options = { env: { GSC_ACCESS_TOKEN: 'test-access', GSC_QUOTA_PROJECT: 'example-project' }, configDir: join(root, 'config'), dataDir: join(root, 'data'), adcFile: join(root, 'none.json') };
  await gsc('mcp-headers', { deps: { options, isTTY: () => false } });
  assert.equal(out.length, 1);
  assert.deepEqual(JSON.parse(out[0]), { Authorization: 'Bearer test-access', 'x-goog-user-project': 'example-project' });
  out = [];
  await gsc('mcp-headers', { deps: { isTTY: () => false } }); // no quota project: the header is left out, not sent empty
  assert.deepEqual(JSON.parse(out[0]), { Authorization: 'Bearer test-access' });
  out = [];
  await assert.rejects(gsc('mcp-headers', { deps: { isTTY: () => true } }), /does not print one to a terminal/);
  await assert.rejects(gsc('mcp-headers', { deps: { isTTY: () => false }, token: null }), /no Google sign-in/);
  assert.deepEqual(out, []);
  assert.equal(mock.requests.length, 0, 'it asks Google nothing');
});

test('mcp prints both ways in, the helper one first, as commands Claude Code accepts', async () => {
  await gsc('mcp', { deps: { helper: () => '/usr/bin/node /repo/seo.mjs gsc mcp-headers' } });
  const [a, b] = [...text().matchAll(/claude mcp add-json --scope (\w+) search-console '(.+)'( --client-secret)?$/gm)];
  assert.equal(a[1], 'local');
  assert.deepEqual(JSON.parse(a[2]), { type: 'http', url: 'https://searchconsole.googleapis.com/mcp', headersHelper: '/usr/bin/node /repo/seo.mjs gsc mcp-headers' });
  assert.equal(a[3], undefined);
  assert.deepEqual(JSON.parse(b[2]).oauth, { clientId: '<client id>', callbackPort: 8765, scopes: 'https://www.googleapis.com/auth/webmasters.readonly' });
  assert.equal(b[3], ' --client-secret');
  assert.match(text(), /unofficial[\s\S]*claude mcp remove search-console[\s\S]*out of the repo/);
});

test('connect prints the Google Cloud steps when there is no client file; mcp prints no secret', async () => {
  await gsc('connect', { token: null });
  assert.match(text(), /Desktop app[\s\S]*google-oauth-client\.json/);
  out = [];
  await gsc('mcp');
  assert.match(text(), /<client id>/);
  mkdirSync(join(root, 'config'));
  writeFileSync(join(root, 'config/google-oauth-client.json'), JSON.stringify({ installed: { client_id: 'own-id', client_secret: 'own-secret' } }));
  out = [];
  await gsc('mcp');
  assert.match(text(), /"clientId":"own-id"[\s\S]*unofficial|unofficial[\s\S]*"clientId":"own-id"/);
  assert.ok(!text().includes('own-secret'));
  await gsc('connect --write --port=9000', { deps: { connect: async (o) => ((calls.connect = o), { path: '/p' }) } });
  assert.deepEqual([calls.connect.write, calls.connect.port], [true, 9000]);
});

test('an http property is not used for an https site, and the message names it', async () => {
  mock.sites = [{ siteUrl: 'http://example.com/', permissionLevel: 'siteOwner' }];
  await assert.rejects(gsc('pull example-client'), /no Search Console property.*http:\/\/example\.com\/.*https/);
  assert.equal(state.stages.google.items['search-console'], 'todo');
});

test('a failed inspect keeps the earlier good answers', async () => {
  await gsc('pull example-client');
  mock.sitemapXml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['a', 'b'].map((p) => `<url><loc>${mock.origin}/${p}</loc></url>`).join('')}</urlset>`;
  const to = { ...target, url: `${mock.origin}/` };
  await gsc('inspect example-client', { to });
  const good = saved().inspections;
  mock.fail('inspect', { status: 429 });
  await gsc('inspect example-client', { to });
  assert.deepEqual(saved().inspections, good);
  await gsc('inspect example-client --urls=/a,/new', { to });
  assert.deepEqual(saved().inspections.map((x) => Boolean(x.result)).sort(), [false, true, true]);
  assert.match(notes.join('\n'), /earlier answer/);
});

test('two folders on one host do not share a snapshot', async () => {
  const at = (p) => ({ to: { kind: 'url', url: `https://example.com/${p}/`, host: 'example.com' } });
  await gsc('pull https://example.com/a/', at('a'));
  await assert.rejects(gsc('report https://example.com/b/', at('b')), /no saved pull/);
});

test('a property that also counts other pages says so in the snapshot and in impact', async () => {
  await gsc('pull https://example.com/a/ --json', { to: { kind: 'url', url: 'https://example.com/a/', host: 'example.com' } });
  assert.match(JSON.parse(text()).notes.join('\n'), /sc-domain:example\.com also counts pages/);
  assert.equal(notes.filter((n) => /also counts/.test(n)).length, 1, 'said once');
  await gsc('impact https://example.com/a/ --since=2026-12-15 --days=14', { to: { kind: 'url', url: 'https://example.com/a/', host: 'example.com' } });
  assert.match(calls.impact.notes.join(), /also counts pages/);
  await gsc('pull example-client');
  assert.ok(!saved().notes.some((n) => /also counts/.test(n)));
});

test('a sitemap submit without --yes asks Google nothing', async () => {
  await gsc('sitemaps example-client --submit=https://example.com/new.xml');
  assert.match(text(), /Nothing was sent/);
  assert.equal(mock.requests.length, 0);
});

test('impact refuses dates older than Google keeps', async () => {
  await assert.rejects(gsc('impact example-client --since=2025-08-20'), /16 months.*2025-09-22/);
  assert.equal(mock.to('query').length, 0);
  await gsc('impact example-client --since=2025-09-22');
  assert.equal(calls.impact.before.window.start, '2025-08-25');
});
