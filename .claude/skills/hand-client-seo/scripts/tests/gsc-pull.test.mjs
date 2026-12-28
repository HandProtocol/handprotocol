import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../lib/gsc/client.mjs';
import { coversMore, matchProperty, pullSnapshot, windowsFor } from '../lib/gsc/pull.mjs';
import { startMock } from './helpers/gsc-mock.mjs';

let mock;
before(async () => (mock = await startMock()));
after(() => mock.close());

const auth = { headers: async () => ({ authorization: 'Bearer test-access' }) };
const props = (...urls) => urls.map((siteUrl) => ({ siteUrl, permissionLevel: 'siteOwner' }));
const match = (urls, url) => matchProperty(props(...urls), { url })?.siteUrl ?? null;
const NAMES = ['totals.current', 'totals.previous', 'daily.long', 'queries.current', 'queries.previous', 'pages.current', 'pages.previous', 'queryPages.current', 'countries.current', 'devices.current', 'appearance.current', 'branded.current', 'branded.previous', 'ai.totals.current', 'ai.totals.previous', 'ai.daily.long', 'ai.pages.current', 'ai.pages.previous', 'ai.countries.current', 'ai.devices.current'];

test('windows for a fixed day', () => {
  assert.deepEqual(windowsFor('2026-12-27'), {
    current: { start: '2026-11-27', end: '2026-12-24', days: 28 },
    previous: { start: '2026-10-30', end: '2026-11-26', days: 28 },
    long: { start: '2025-08-25', end: '2026-12-24' },
    aiStart: '2026-05-18',
  });
  const w = windowsFor('2026-06-03', { days: 7, months: 3 });
  assert.deepEqual([w.current.start, w.previous.start, w.previous.end], ['2026-05-25', '2026-05-18', '2026-05-24']);
  assert.equal(w.long.start, '2026-03-01', '31 May back three months stops at the end of February');
});

test('matchProperty: the Domain property first, then the closest URL prefix', () => {
  const all = ['https://example.com/', 'https://www.example.com/', 'sc-domain:example.com', 'sc-domain:other.example'];
  assert.equal(match(all, 'https://www.example.com/'), 'sc-domain:example.com');
  assert.equal(match(all.slice(0, 2), 'https://www.example.com/'), 'https://www.example.com/');
  assert.equal(match(all.slice(0, 2), 'https://example.com/'), 'https://example.com/');
  assert.equal(match(['https://www.example.com/'], 'https://example.com/'), 'https://www.example.com/', 'www and non-www are one site');
  assert.equal(match(['http://example.com/', 'https://example.com/'], 'https://example.com/'), 'https://example.com/');
  assert.equal(match(['https://example.com/', 'https://example.com/studio/', 'https://example.com/other/'], 'https://example.com/studio/'), 'https://example.com/studio/');
  assert.equal(match(['sc-domain:notexample.com', 'https://example.com.evil.test/'], 'https://example.com/'), null);
});

test('matchProperty: a parent domain is the last choice, and is flagged', () => {
  assert.equal(match(['sc-domain:example.com', 'https://shop.example.com/'], 'https://shop.example.com/'), 'https://shop.example.com/');
  assert.equal(match(['sc-domain:example.com'], 'https://shop.example.com/'), 'sc-domain:example.com');
  assert.equal(coversMore('sc-domain:example.com', { url: 'https://shop.example.com/' }), true);
  assert.equal(coversMore('https://example.com/', { url: 'https://example.com/studio/' }), true);
  assert.equal(coversMore('sc-domain:example.com', { url: 'https://www.example.com/' }), false);
  assert.equal(coversMore('https://example.com/', { url: 'https://example.com/' }), false);
  assert.equal(matchProperty([{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteUnverifiedUser' }], { url: 'https://example.com/' }), null);
});

test('a full pull holds every set; one that fails keeps its error and the rest go on', async () => {
  mock.fail('query', { status: 400, body: { error: { message: 'bad dimension' } }, when: (b) => b.dimensions[0] === 'searchAppearance' });
  let open = 0;
  let most = 0;
  const fetchImpl = async (...args) => {
    most = Math.max(most, ++open);
    try {
      return await fetch(...args);
    } finally {
      open -= 1;
    }
  };
  const client = createClient({ auth, base: mock.origin, env: {}, fetchImpl });
  const s = await pullSnapshot({ client, siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', clientKey: 'example-client', today: '2026-12-27', rows: 2, pulledAt: '2026-12-27T20:00:00.000Z' });

  assert.deepEqual(Object.keys(s.sets), NAMES);
  for (const set of Object.values(s.sets)) assert.deepEqual(Object.keys(set).sort(), ['complete', 'dimensions', 'error', 'rows', 'scope', 'window']);
  assert.deepEqual([s.version, s.client, s.via, s.inspections, s.permissionLevel], [1, 'example-client', 'rest', null, 'siteOwner']);
  assert.match(s.sets['appearance.current'].error, /bad dimension/);
  assert.deepEqual(s.sets['appearance.current'].rows, []);
  assert.deepEqual(s.sets['branded.current'], { window: 'current', scope: 'overall', dimensions: ['brandedClassification'], rows: [], complete: true, error: null });
  assert.deepEqual([s.sets['queries.current'].rows.length, s.sets['queries.current'].complete], [2, false]);
  assert.equal(s.sets['daily.long'].rows.length, 487, 'a small --rows does not cut the daily series');
  assert.equal(s.sets['ai.daily.long'].rows[0].keys[0], '2026-05-18');
  assert.equal('position' in s.sets['ai.totals.current'].rows[0], false);
  assert.equal(s.sitemaps.length, 1);
  assert.ok(most <= 4, `${most} at once`);
  for (const { body } of mock.to('query')) {
    assert.equal(body.dataState, 'final');
    if (body.scope) assert.ok(!body.dimensions.includes('query'));
  }
});

test('sitemaps that fail are null with a note; a pull where everything fails throws', async () => {
  const query = async () => ({ rows: [] });
  const ok = { via: 'mcp', query, queryAll: async () => ({ rows: [], complete: true }), sitemapsList: async () => { throw new Error('nope'); } };
  const s = await pullSnapshot({ client: ok, siteUrl: 'x', clientKey: 'x', today: '2026-12-27' });
  assert.equal(s.sitemaps, null);
  assert.equal(s.via, 'mcp');
  assert.match(s.notes[0], /Sitemaps could not be read: nope/);
  const no = async () => { throw new Error('signed out'); };
  await assert.rejects(pullSnapshot({ client: { query: no, queryAll: no, sitemapsList: no }, siteUrl: 'x', clientKey: 'x', today: '2026-12-27' }), /signed out/);
});

test('matchProperty: http and https are different properties', () => {
  assert.equal(match(['http://example.com/'], 'https://example.com/'), null);
  assert.equal(match(['http://example.com/', 'sc-domain:example.com'], 'https://shop.example.com/'), 'sc-domain:example.com');
});

test('matchProperty: a site in a folder prefers the property of that folder over the whole domain', () => {
  const all = ['sc-domain:example.com', 'https://example.com/', 'https://example.com/a/'];
  assert.equal(match(all, 'https://example.com/a/'), 'https://example.com/a/');
  assert.equal(match(all, 'https://example.com/a'), 'https://example.com/a/');
  assert.equal(match(all, 'https://example.com/b/'), 'sc-domain:example.com');
  assert.equal(match(all, 'https://example.com/'), 'sc-domain:example.com');
  assert.equal(coversMore('https://example.com/a/', { url: 'https://example.com/a' }), false);
  assert.equal(coversMore('https://example.com/', { url: 'https://example.com/a' }), true);
});
