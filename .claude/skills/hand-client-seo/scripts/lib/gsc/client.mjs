// Google Search Console over plain fetch. REST is the default; via: 'mcp'
// sends sitesList and query through Google's MCP door instead, which is
// unofficial and expected to disappear. Everything else always uses REST.
const BASE = 'https://searchconsole.googleapis.com';
const PAGE_ROWS = 25000;
const TRIES = 3;
const TIMEOUT_MS = 90_000;

export class GscError extends Error {
  constructor(message, { status = 0, reason = null, hint = null } = {}) {
    super(message);
    this.name = 'GscError';
    this.status = status;
    this.reason = reason;
    this.hint = hint;
  }
}

// Google's older APIs report a spent quota as 403.
export const isQuota = ({ status, reason, message }) => status === 429 || (status === 403 && (/quota|rateLimit|dailyLimit|RESOURCE_EXHAUSTED/i.test(reason || '') || /quota exceeded|rate limit exceeded/i.test(message)));

function hintFor(e, { via }) {
  const { status, reason, message } = e;
  if (status === 0) return 'Google could not be reached: check the internet connection and try again.';
  if (status === 401) return 'Google did not accept the sign-in: run "gsc connect" to sign in again.';
  if (isQuota(e)) return 'Google\'s request quota is used up for now: wait 15 minutes and run it again (URL Inspection allows 2,000 a day per property).';
  if (status === 403) {
    if (/has not been used in project|disabled/i.test(message) || /accessNotConfigured|SERVICE_DISABLED/.test(reason || '')) return 'The Search Console API is off in the quota project: turn on "Google Search Console API" in Google Cloud, wait a few minutes, and try again.';
    if (/authentication scopes/i.test(message) || /SCOPE_INSUFFICIENT/.test(reason || '')) return 'This sign-in does not carry the needed permission: run "gsc connect" again (with --write to submit sitemaps).';
    if (/USER_PROJECT_DENIED/.test(reason || '') || /permission to use project/i.test(message)) return 'This account may not use the quota project: run "gsc connect" to use HAND\'s own sign-in.';
    return 'This account has no access to that property: ask the owner to add it in Search Console (Settings, Users and permissions), or run "gsc sites" to see what it can open.';
  }
  if (via === 'mcp' && (status === 404 || status === 410)) return 'Google\'s MCP door looks closed (it was never official): run it again with --via=rest.';
  if (status >= 500) return 'Google had a problem on its side: try again in a few minutes.';
  return null;
}

function errorFrom(status, body, text, ctx) {
  const e = body?.error && typeof body.error === 'object' ? body.error : {};
  const info = (e.details || []).find((d) => d.reason);
  const reason = info?.reason || e.errors?.[0]?.reason || e.status || null;
  const plain = /^\s*</.test(text) ? '' : text.trim().slice(0, 300); // never an HTML error page
  const message = String(e.message || plain || `Google answered HTTP ${status}`);
  return new GscError(message, { status, reason, hint: hintFor({ status, reason, message }, ctx) });
}

function parseBody(text, type) {
  // The MCP door may answer as a one-event stream.
  const json = /event-stream/.test(type) ? text.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).at(-1) : text;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

// Counts are always numbers; position stays absent when Google sends none.
function row(r) {
  const out = { keys: r.keys || [], clicks: Number(r.clicks ?? 0), impressions: Number(r.impressions ?? 0), ctr: Number(r.ctr ?? 0) };
  if (r.position != null) out.position = Number(r.position);
  return out;
}

export function createClient({ auth = null, base, via = 'rest', fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), env = process.env } = {}) {
  if (!['rest', 'mcp'].includes(via)) throw new Error(`via must be rest or mcp, got "${via}"`);
  const root = (base || env.GSC_API_BASE || BASE).replace(/\/+$/, '');
  const site = (siteUrl) => `${root}/webmasters/v3/sites/${encodeURIComponent(siteUrl)}`;

  // One call with up to 3 tries. `check` may turn a 200 into an error.
  async function call(url, { method = 'GET', body, signed = true, door = 'rest', check = () => null, accept = 'application/json' } = {}) {
    for (let attempt = 1; ; attempt++) {
      const headers = { accept, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(signed && auth ? await auth.headers() : {}) };
      let err;
      try {
        const res = await fetchImpl(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
        const text = await res.text();
        const data = parseBody(text, res.headers.get('content-type') || '');
        err = check(data, res.status) || (res.ok ? null : errorFrom(res.status, data, text, { via: door }));
        if (!err && data === null && text.trim()) err = new GscError('Google sent an answer this tool cannot read', { status: res.status });
        if (!err) return data || {};
      } catch (cause) {
        // Never cause.message: it can quote a header, and so the token.
        const message = cause.name === 'TimeoutError' ? 'the request timed out' : `the request failed (${cause.cause?.code || cause.name})`;
        err = new GscError(message, { hint: hintFor({ status: 0 }, { via: door }) });
      }
      const daily = /dailyLimit/i.test(err.reason || '');
      const passing = err.status === 0 || err.status >= 500 || (isQuota(err) && !daily);
      if (!passing || attempt === TRIES) throw err;
      await sleep(1000 * 4 ** (attempt - 1));
    }
  }

  let rpcId = 0;
  async function rpc(method, params, { signed = true } = {}) {
    const check = (data, status) => {
      if (data?.error && status < 400) {
        const code = data.error.code === -32601 ? 404 : 400;
        const message = `MCP: ${data.error.message}`;
        return new GscError(message, { status: code, reason: 'mcp', hint: hintFor({ status: code, message }, { via: 'mcp' }) });
      }
      if (!data?.result?.isError) return null;
      const message = (data.result.content || []).map((x) => x.text).filter(Boolean).join(' ') || 'the MCP door returned an error';
      // Tool errors can come back as HTTP 200 with only words to go by.
      const code = status >= 400 ? status : /quota|rate limit/i.test(message) ? 429 : /authentication credential|unauthenticated/i.test(message) ? 401 : /permission|has not been used in project|disabled/i.test(message) ? 403 : 400;
      return new GscError(message, { status: code, reason: 'mcp', hint: hintFor({ status: code, reason: null, message }, { via: 'mcp' }) });
    };
    const data = await call(`${root}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: ++rpcId, method, params }, signed, door: 'mcp', check, accept: 'application/json, text/event-stream' });
    return data.result || {};
  }
  async function tool(name, params) {
    const result = await rpc('tools/call', { name, arguments: params });
    if (result.structuredContent) return result.structuredContent;
    const text = (result.content || []).map((x) => x.text).filter(Boolean).join('');
    const data = parseBody(text, '');
    if (!data || typeof data !== 'object') throw new GscError('Google\'s MCP door sent an answer this tool cannot read', { reason: 'mcp', hint: 'It was never official: run it again with --via=rest.' });
    return data;
  }

  const client = {
    via,
    async sitesList() {
      const data = via === 'mcp' ? await tool('sites_list', {}) : await call(`${root}/webmasters/v3/sites`);
      return data.siteEntry || [];
    },
    async query(siteUrl, body) {
      const data = via === 'mcp' ? await tool('query', { siteUrl, ...body }) : await call(`${site(siteUrl)}/searchAnalytics/query`, { method: 'POST', body });
      return { ...data, rows: (data.rows || []).map(row) };
    },
    // Pages until Google runs out or maxRows is reached. → { rows, complete }
    async queryAll(siteUrl, body, { maxRows = 5000 } = {}) {
      const rows = [];
      while (rows.length < maxRows) {
        const rowLimit = Math.min(PAGE_ROWS, maxRows - rows.length);
        const page = await client.query(siteUrl, { ...body, rowLimit, startRow: rows.length });
        rows.push(...page.rows);
        if (page.rows.length < rowLimit) return { rows, complete: true };
      }
      return { rows, complete: false };
    },
    async sitemapsList(siteUrl) {
      return (await call(`${site(siteUrl)}/sitemaps`)).sitemap || [];
    },
    async sitemapSubmit(siteUrl, feedpath) {
      await call(`${site(siteUrl)}/sitemaps/${encodeURIComponent(feedpath)}`, { method: 'PUT' });
    },
    async inspect(siteUrl, url) {
      const data = await call(`${root}/v1/urlInspection/index:inspect`, { method: 'POST', body: { inspectionUrl: url, siteUrl } });
      return data.inspectionResult || null;
    },
    // Needs no sign-in: tells doctor whether the door is still there.
    async mcpTools() {
      return ((await rpc('tools/list', {}, { signed: false })).tools || []).map((t) => t.name);
    },
  };
  return client;
}
