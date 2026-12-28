import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../lib/gsc/client.mjs';
import { startMock } from './helpers/gsc-mock.mjs';

const auth = { headers: async () => ({ authorization: 'Bearer test-access', 'x-goog-user-project': 'demo-project' }) };
const SITE = 'sc-domain:example.com';
const body = { startDate: '2026-12-01', endDate: '2026-12-03', dimensions: ['query'] };
let mock;
let slept;
const make = (more = {}) => createClient({ auth, base: mock.origin, sleep: async (ms) => slept.push(ms), env: {}, ...more });

before(async () => (mock = await startMock()));
beforeEach(async () => {
  await mock.close();
  mock = await startMock();
  slept = [];
});
after(() => mock.close());

test('query: path, headers and rows', async () => {
  const { rows } = await make().query(SITE, body);
  assert.equal(rows[0].keys[0], 'pottery class');
  const [req] = mock.requests;
  assert.equal(req.path, '/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query');
  assert.equal(req.headers['x-goog-user-project'], 'demo-project');
  assert.deepEqual(req.body, body);
});

test('no rows from Google is an empty list; a missing count is 0; AI rows have no position', async () => {
  mock.rows = () => [];
  assert.deepEqual((await make().query(SITE, body)).rows, []);
  mock.rows = () => [{ impressions: 3 }];
  assert.deepEqual((await make().query(SITE, body)).rows, [{ keys: [], clicks: 0, impressions: 3, ctr: 0 }]);
});

test('queryAll pages past 25,000 rows, and says when it stopped at the cap', async () => {
  mock.rows = () => Array.from({ length: 25_010 }, (_, i) => ({ keys: [`q${i}`], clicks: 0, impressions: 1, ctr: 0, position: 1 }));
  const all = await make().queryAll(SITE, body, { maxRows: 50_000 });
  assert.equal(all.rows.length, 25_010);
  assert.equal(all.complete, true);
  assert.equal(new Set(all.rows.map((r) => r.keys[0])).size, 25_010);
  assert.deepEqual(mock.to('query').map((r) => [r.body.startRow, r.body.rowLimit]), [[0, 25_000], [25_000, 25_000]]);
  const capped = await make().queryAll(SITE, body, { maxRows: 100 });
  assert.deepEqual([capped.rows.length, capped.complete], [100, false]);
});

test('retries 429 and 5xx with a growing wait, then gives up after three tries', async () => {
  mock.fail('query', { status: 429, times: 1 });
  mock.fail('query', { status: 500, times: 1 });
  assert.equal((await make().query(SITE, body)).rows.length, 3);
  assert.equal(slept.length, 2);
  assert.ok(slept[1] > slept[0]);
  mock.fail('query', { status: 429 });
  mock.requests.length = 0;
  await assert.rejects(make().query(SITE, body), (e) => e.name === 'GscError' && e.status === 429 && /quota/.test(e.hint));
  assert.equal(mock.requests.length, 3);
});

test('a refusal is not retried, and each kind has its own hint', async () => {
  const cases = [
    [401, { message: 'bad credentials' }, /gsc connect/],
    [403, { message: 'Search Console API has not been used in project 1 before or it is disabled.' }, /API is off/],
    [403, { message: 'Request had insufficient authentication scopes.', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] }, /--write/],
    [403, { message: 'User does not have sufficient permission for site.' }, /no access to that property/],
  ];
  for (const [status, error, hint] of cases) {
    mock.fail('query', { status, body: { error }, times: 1 });
    mock.requests.length = 0;
    await assert.rejects(make().query(SITE, body), (e) => e.status === status && hint.test(e.hint));
    assert.equal(mock.requests.length, 1);
  }
  // Older Google APIs report a spent quota as 403.
  mock.fail('query', { status: 403, body: { error: { message: 'Slow down', errors: [{ reason: 'quotaExceeded' }] } }, times: 1 });
  assert.equal((await make().query(SITE, body)).rows.length, 3);
});

test('no connection: retried, then a plain message', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
  };
  await assert.rejects(make({ fetchImpl }).sitesList(), (e) => e.status === 0 && /ECONNREFUSED/.test(e.message) && /internet/.test(e.hint));
  assert.equal(calls, 3);
});

test('both transports give the same sites and rows', async () => {
  const rest = make();
  const mcp = make({ via: 'mcp' });
  assert.deepEqual(await mcp.sitesList(), await rest.sitesList());
  assert.deepEqual(await mcp.queryAll(SITE, body), await rest.queryAll(SITE, body));
  const calls = mock.to('mcp').map((r) => r.body.params);
  assert.deepEqual(calls[0], { name: 'sites_list', arguments: {} });
  assert.equal(calls[1].arguments.siteUrl, SITE);
  assert.equal(mock.to('mcp')[0].headers.authorization, 'Bearer test-access');
});

test('the MCP door: errors inside a 200, an event stream, a closed door, and its tool list', async () => {
  const mcp = make({ via: 'mcp' });
  mock.fail('mcp', { status: 200, body: { jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: 'User does not have sufficient permission for site' }] } }, times: 1 });
  await assert.rejects(mcp.sitesList(), (e) => e.status === 403 && /no access/.test(e.hint));
  mock.fail('mcp', { status: 404, times: 1 });
  await assert.rejects(mcp.sitesList(), /mock 404/);
  mock.requests.length = 0;
  assert.deepEqual(await make({ auth: null }).mcpTools(), ['sites_list', 'query']);
  assert.equal(mock.requests[0].headers.authorization, undefined);
  const text = 'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"siteEntry":[{"siteUrl":"sc-domain:example.org"}]}}}\n\n';
  const stream = make({ via: 'mcp', fetchImpl: async () => new Response(text, { headers: { 'content-type': 'text/event-stream' } }) });
  assert.equal((await stream.sitesList())[0].siteUrl, 'sc-domain:example.org');
});

test('sitemaps and inspection use REST even with via mcp', async () => {
  const mcp = make({ via: 'mcp' });
  assert.equal((await mcp.sitemapsList(SITE))[0].path, 'https://example.com/sitemap.xml');
  await mcp.sitemapSubmit(SITE, 'https://example.com/sitemap.xml');
  assert.equal((await mcp.inspect(SITE, 'https://example.com/')).indexStatusResult.verdict, 'PASS');
  assert.equal(mock.to('mcp').length, 0);
  assert.equal(mock.to('submit')[0].path, '/webmasters/v3/sites/sc-domain%3Aexample.com/sitemaps/https%3A%2F%2Fexample.com%2Fsitemap.xml');
  assert.deepEqual(mock.to('inspect')[0].body, { inspectionUrl: 'https://example.com/', siteUrl: SITE });
  mock.sitemaps = [];
  assert.deepEqual(await mcp.sitemapsList(SITE), []);
});

test('a header fetch refuses is never quoted in the error', async () => {
  const bad = { headers: async () => ({ authorization: 'Bearer secret-token\nWARN' }) };
  await assert.rejects(make({ auth: bad }).sitesList(), (e) => e.status === 0 && !/secret-token/.test(`${e.message}${e.hint}${e.stack}`));
});

test('the MCP door: an answer that is not data is an error, not "no rows"', async () => {
  const mcp = make({ via: 'mcp' });
  for (const content of [[{ type: 'text', text: 'Service has moved' }], [{ type: 'text', text: 'null' }], []]) {
    mock.fail('mcp', { status: 200, body: { jsonrpc: '2.0', id: 1, result: { content } }, times: 1 });
    await assert.rejects(mcp.queryAll(SITE, body), (e) => e.name === 'GscError' && /cannot read/.test(e.message) && /--via=rest/.test(e.hint));
  }
  mock.fail('mcp', { status: 200, body: { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{"rows":[]}' }] } }, times: 1 });
  assert.deepEqual(await mcp.queryAll(SITE, body), { rows: [], complete: true });
});
