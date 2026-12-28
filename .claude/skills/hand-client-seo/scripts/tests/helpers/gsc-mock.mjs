// Plays Google for the tests, on 127.0.0.1: the Search Console REST routes,
// the token endpoint, the MCP door, and the site's own sitemap.xml.
//   mock.requests          every request it got: { route, method, path, headers, body }
//   mock.fail(route, ...)  the next answers for a route: { status, body?, times?, when? }
//   mock.rows              (body, siteUrl) => rows, for query
// Routes: sites, query, sitemaps, submit, inspect, token, mcp, sitemap.xml
import { createServer } from 'node:http';

const DAY = 86_400_000;

function days(start, end) {
  const out = [];
  for (let t = Date.parse(start); t <= Date.parse(end); t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

// A made-up pottery studio. Honours startRow and rowLimit like the real API.
export function sampleRows(body) {
  const ai = body.scope === 'generativeAi';
  const row = (keys, clicks, impressions, position) => ({ keys, clicks, impressions, ctr: impressions ? clicks / impressions : 0, ...(ai ? {} : { position }) });
  const values = {
    date: () => days(body.startDate, body.endDate),
    query: () => ['pottery class', 'clay studio near me', 'how to glaze a bowl'],
    page: () => ['https://example.com/', 'https://example.com/classes'],
    country: () => ['usa', 'can'],
    device: () => ['MOBILE', 'DESKTOP'],
  };
  const dims = body.dimensions || [];
  if (!dims.length) return [row(undefined, 40, 800, 11.5)];
  if (dims.some((x) => !values[x])) return []; // searchAppearance, brandedClassification
  let keys = [[]];
  for (const x of dims) keys = keys.flatMap((k) => values[x]().map((v) => [...k, v]));
  return keys.map((k, i) => row(k, Math.max(0, 9 - i), 100 - (i % 50), 5 + (i % 20)));
}

export async function startMock({ sites, sitemaps, rows = sampleRows, token = 'test-access' } = {}) {
  const requests = [];
  const failures = [];
  const mock = {
    requests,
    rows,
    sites: sites || [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }],
    sitemaps: sitemaps || [{ path: 'https://example.com/sitemap.xml', isPending: false, errors: '0', warnings: '0' }],
    sitemapXml: null,
    tokenReply: { access_token: token, expires_in: 3600, scope: 'https://www.googleapis.com/auth/webmasters.readonly', token_type: 'Bearer' },
    fail: (route, { status, body, times = Infinity, when = () => true }) => failures.push({ route, status, body, times, when }),
    to: (route) => requests.filter((r) => r.route === route),
    close: () => new Promise((r) => {
      server.close(r);
      server.closeAllConnections();
    }),
  };

  const query = (siteUrl, body) => {
    const page = mock.rows(body, siteUrl).slice(body.startRow || 0, (body.startRow || 0) + (body.rowLimit || 1000));
    return { ...(page.length ? { rows: page } : {}), responseAggregationType: 'byProperty' };
  };

  function mcp({ id, method, params }) {
    const reply = (result) => ({ jsonrpc: '2.0', id, result });
    if (method === 'tools/list') return reply({ tools: [{ name: 'sites_list' }, { name: 'query' }] });
    const { name, arguments: args } = params;
    const { siteUrl, ...body } = args;
    const data = name === 'sites_list' ? { siteEntry: mock.sites } : query(siteUrl, body);
    return reply({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data });
  }

  const routeOf = (method, path) => {
    if (path === '/token') return 'token';
    if (path === '/mcp') return 'mcp';
    if (path === '/sitemap.xml') return 'sitemap.xml';
    if (path === '/v1/urlInspection/index:inspect') return 'inspect';
    if (path === '/webmasters/v3/sites') return 'sites';
    if (/^\/webmasters\/v3\/sites\/[^/]+\/searchAnalytics\/query$/.test(path)) return 'query';
    if (/^\/webmasters\/v3\/sites\/[^/]+\/sitemaps$/.test(path)) return 'sitemaps';
    if (/^\/webmasters\/v3\/sites\/[^/]+\/sitemaps\/[^/]+$/.test(path) && method === 'PUT') return 'submit';
    return null;
  };

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const path = req.url.split('?')[0];
    const route = routeOf(req.method, path);
    const body = !raw ? null : route === 'token' ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
    requests.push({ route, method: req.method, path, headers: req.headers, body });
    const send = (status, data, type = 'application/json') => res.writeHead(status, { 'content-type': type }).end(typeof data === 'string' ? data : JSON.stringify(data));

    const f = failures.find((x) => x.route === route && x.times > 0 && x.when(body));
    if (f) {
      f.times -= 1;
      return send(f.status, f.body ?? { error: { code: f.status, message: `mock ${f.status}` } });
    }
    const siteUrl = decodeURIComponent(path.split('/')[4] || '');
    if (route === null) return send(404, { error: { code: 404, message: `no route ${req.method} ${path}` } });
    if (route === 'token') return send(200, mock.tokenReply);
    if (route === 'sitemap.xml') return mock.sitemapXml ? send(200, mock.sitemapXml, 'application/xml') : send(404, 'no', 'text/plain');
    const listing = route === 'mcp' && body.method === 'tools/list';
    if (!listing && req.headers.authorization !== `Bearer ${token}`) return send(401, { error: { code: 401, message: 'Request is missing required authentication credential.', status: 'UNAUTHENTICATED' } });
    if (route === 'mcp') return send(200, mcp(body));
    if (route === 'sites') return send(200, { siteEntry: mock.sites });
    if (route === 'query') return send(200, query(siteUrl, body));
    if (route === 'sitemaps') return send(200, mock.sitemaps.length ? { sitemap: mock.sitemaps } : {});
    if (route === 'submit') return res.writeHead(204).end();
    return send(200, { inspectionResult: { indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: '2026-12-20T08:00:00Z' } } });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  mock.origin = `http://127.0.0.1:${server.address().port}`;
  mock.tokenUrl = `${mock.origin}/token`;
  return mock;
}
