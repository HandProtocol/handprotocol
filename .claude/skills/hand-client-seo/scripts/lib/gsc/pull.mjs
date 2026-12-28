// One pull: every set of Search Console rows the report needs, in one plain
// object (the snapshot). Writing it to disk is store.mjs's job.
import { bareHost, hostOf, mapLimit, nowIso, tryUrl } from '../util.mjs';
import { pacificDate } from './store.mjs';

export const AI_START = '2026-05-18'; // Google has no AI-answer data before this day
const LATE_DAYS = 3; // the newest days are not final yet
const AT_ONCE = 4;

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function addMonths(date, n) {
  const [y, m, day] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate(); // 31 May minus 3 months is 28 Feb
  return new Date(Date.UTC(y, m - 1 + n, Math.min(day, last))).toISOString().slice(0, 10);
}

export function lastFinalDay(today = pacificDate()) {
  return addDays(today, -LATE_DAYS);
}

// All dates inclusive.
export function windowsFor(today = pacificDate(), { days = 28, months = 16 } = {}) {
  const end = lastFinalDay(today);
  const start = addDays(end, 1 - days);
  return {
    current: { start, end, days },
    previous: { start: addDays(start, -days), end: addDays(start, -1), days },
    long: { start: addDays(addMonths(end, -months), 1), end },
    aiStart: AI_START,
  };
}

const domainOf = (siteUrl) => (/^sc-domain:/.test(siteUrl) ? siteUrl.slice(10).toLowerCase() : null);

// '/a' and '/a/index.html' are both the site in '/a/'.
const folderOf = (url) => url.pathname.replace(/\/[^/]*\.[^/]*$/, '/').replace(/\/?$/, '/');

// The property that holds this site's data. → a sites entry, or null
// For a site in a folder, the property of exactly that folder wins. Then a
// Domain property for the site's own host, then the closest URL-prefix (http
// and https are separate properties, so the scheme must be the same).
// A Domain property for a parent host comes last: it also counts other sites.
export function matchProperty(sites, target) {
  const url = tryUrl(target.productionUrl || target.url);
  if (!url) return null;
  const host = bareHost(url.host);
  const usable = sites.filter((s) => s.permissionLevel !== 'siteUnverifiedUser');

  const prefixes = usable
    .map((s) => ({ s, p: /^https?:/i.test(s.siteUrl) ? tryUrl(s.siteUrl) : null }))
    .filter(({ p }) => p && p.protocol === url.protocol && bareHost(p.host) === host && folderOf(url).startsWith(p.pathname))
    .map(({ s, p }) => ({ s, path: p.pathname, rank: [p.host === url.host, p.pathname.length].map(Number) }))
    .sort((a, b) => b.rank[0] - a.rank[0] || b.rank[1] - a.rank[1]);
  const exact = folderOf(url) !== '/' && prefixes.find((x) => x.path === folderOf(url));
  if (exact) return exact.s;
  const own = usable.find((s) => domainOf(s.siteUrl) === host);
  if (own) return own;
  if (prefixes.length) return prefixes[0].s;

  const parents = usable.filter((s) => domainOf(s.siteUrl) && host.endsWith(`.${domainOf(s.siteUrl)}`));
  return parents.sort((a, b) => b.siteUrl.length - a.siteUrl.length)[0] || null;
}

// True when the property also counts pages that are not this site's.
export function coversMore(siteUrl, target) {
  const url = tryUrl(target.productionUrl || target.url);
  if (!url) return false;
  if (domainOf(siteUrl)) return domainOf(siteUrl) !== bareHost(hostOf(url.href)) || folderOf(url) !== '/';
  return (tryUrl(siteUrl)?.pathname || '/').length < folderOf(url).length;
}

const both = (name, dimensions, scope) => ['current', 'previous'].map((window) => ({ name: `${name}.${window}`, window, scope, dimensions }));
const one = (name, window, dimensions, scope) => ({ name: `${name}.${window}`, window, scope, dimensions });
const AI = 'generativeAi';
export const SETS = [
  ...both('totals', [], 'overall'),
  one('daily', 'long', ['date'], 'overall'),
  ...both('queries', ['query'], 'overall'),
  ...both('pages', ['page'], 'overall'),
  one('queryPages', 'current', ['query', 'page'], 'overall'),
  one('countries', 'current', ['country'], 'overall'),
  one('devices', 'current', ['device'], 'overall'),
  one('appearance', 'current', ['searchAppearance'], 'overall'),
  ...both('branded', ['brandedClassification'], 'overall'),
  ...both('ai.totals', [], AI),
  one('ai.daily', 'long', ['date'], AI),
  ...both('ai.pages', ['page'], AI),
  one('ai.countries', 'current', ['country'], AI),
  one('ai.devices', 'current', ['device'], AI),
];

const why = (err) => (err.hint ? `${err.message} (${err.hint})` : err.message);

async function pullSet(client, siteUrl, set, windows, rows) {
  const { window, scope, dimensions } = set;
  const out = { window, scope, dimensions, rows: [], complete: true, error: null };
  const range = windows[window];
  const startDate = scope === AI && range.start < windows.aiStart ? windows.aiStart : range.start;
  if (startDate > range.end) return { out }; // the whole window is before AI data began
  const body = { startDate, endDate: range.end, dimensions, type: 'web', dataState: 'final', ...(scope === 'overall' ? {} : { scope }) };
  // A small --rows must not cut days off the daily series.
  const maxRows = dimensions[0] === 'date' ? Math.max(rows, 1000) : rows;
  try {
    // No dimensions means one row: no paging to do.
    if (!dimensions.length) out.rows = (await client.query(siteUrl, body)).rows;
    else Object.assign(out, await client.queryAll(siteUrl, body, { maxRows }));
    return { out };
  } catch (err) {
    out.complete = false;
    out.error = why(err);
    return { out, err };
  }
}

// → the snapshot. One set that fails keeps its error and the rest go on; when
// every set fails there is nothing worth saving, so the first error is thrown.
export async function pullSnapshot({ client, siteUrl, permissionLevel = null, clientKey, today = pacificDate(), days = 28, months = 16, rows = 5000, via = client.via || 'rest', pulledAt = nowIso(), notes: given = [] }) {
  const windows = windowsFor(today, { days, months });
  const notes = [...given];
  if (windows.previous.start < AI_START) notes.push(`AI-answer data begins on ${AI_START}, so its earlier window is shorter than the later one`);
  let sitemaps = null;
  const jobs = SETS.map((set) => () => pullSet(client, siteUrl, set, windows, rows));
  jobs.push(async () => {
    try {
      sitemaps = await client.sitemapsList(siteUrl);
    } catch (err) {
      notes.push(`Sitemaps could not be read: ${why(err)}`);
    }
  });
  const results = (await mapLimit(jobs, AT_ONCE, (job) => job())).slice(0, SETS.length);
  const failed = results.filter((r) => r.err);
  if (failed.length === SETS.length) throw failed[0].err;
  return {
    version: 1,
    client: clientKey,
    siteUrl,
    permissionLevel,
    pulledAt,
    via,
    windows,
    sets: Object.fromEntries(SETS.map((s, i) => [s.name, results[i].out])),
    sitemaps,
    inspections: null,
    notes,
  };
}
