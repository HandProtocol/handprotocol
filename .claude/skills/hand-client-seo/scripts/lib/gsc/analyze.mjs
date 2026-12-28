// Turns a Search Console snapshot into findings a business owner can use.
// Pure: no files, no network, no clock. Small sites are the normal case, so
// every comparison has a floor below which it says nothing.
import { overlapping } from './updates.mjs';

// Share of searchers who click a result at each position. Rounded and
// approximate: in the range of widely published third-party click studies of
// desktop and phone results, not a Google figure. AI answers, maps and ads
// push real rates lower. Only used to rank ideas and to spot a very weak rate.
export const BENCHMARK_CTR = { 1: 0.28, 2: 0.15, 3: 0.11, 4: 0.08, 5: 0.06, 6: 0.05, 7: 0.04, 8: 0.03, 9: 0.025, 10: 0.02, 15: 0.01, 20: 0.005, 50: 0.001 };

export const LIMITS = {
  smallClicks: 30, // fewer clicks than this in both windows: no trend
  smallImpressions: 200,
  baseClicks: 10, // an earlier window under either of these is too thin to
  baseImpressions: 100, // compare with: 2 clicks to 31 is not "+1,450%"
  winPosition: 20, // past this, searchers do not see the title they could click
  minImpressions: 10, // a query needs this many, or the top quarter of the site's queries…
  floorImpressions: 3, // …but never fewer than this
  weakExpectedClicks: 3, // zero clicks is only odd when about three were due
  moverClicks: 3,
  moverPlaces: 2,
  noise: 1.5, // change ÷ √(before + after); smaller is ordinary week-to-week noise
  pageShare: 0.2, // a page's share of a query's impressions to count as competing
  top: 25,
};

const QUESTION = new Set(['who', 'what', 'when', 'where', 'why', 'how', 'can', 'does', 'is', 'should']);
const STOP = new Set('a an and are at be best by can cerca de do does for from how i in is it me mi my near nearby of on or should that the to what when where who why with you your'.split(' '));
const NEAR_ME = /\b(near me|nearby|near by|close to me|around me|cerca de mi)\b/;
const STATES = Object.fromEntries('al:alabama ak:alaska az:arizona ar:arkansas ca:california co:colorado ct:connecticut de:delaware fl:florida ga:georgia hi:hawaii id:idaho il:illinois in:indiana ia:iowa ks:kansas ky:kentucky la:louisiana me:maine md:maryland ma:massachusetts mi:michigan mn:minnesota ms:mississippi mo:missouri mt:montana ne:nebraska nv:nevada nh:new_hampshire nj:new_jersey nm:new_mexico ny:new_york nc:north_carolina nd:north_dakota oh:ohio ok:oklahoma or:oregon pa:pennsylvania ri:rhode_island sc:south_carolina sd:south_dakota tn:tennessee tx:texas ut:utah vt:vermont va:virginia wa:washington wv:west_virginia wi:wisconsin wy:wyoming'.split(' ').map((s) => s.replace(/_/g, ' ').split(':')));
// State codes that are also everyday words: never matched on their own.
const WORDY_CODES = new Set(['in', 'or', 'me', 'ok', 'hi', 'oh', 'la', 'ma', 'pa', 'id', 'de', 'al', 'mi', 'co']);

// ---------- small helpers ----------

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
// Queries are typed by strangers: no control characters reach a terminal.
const clean = (s) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim();
const norm = (s) => clean(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const stem = (w) => (w.length > 3 ? w.replace(/(ss|x|ch|sh)es$/, '$1').replace(/(?<!s)s$/, '') : w);
const sum = (rows, k) => rows.reduce((n, r) => n + num(r[k]), 0);
export const count = (n, one, many = `${one}s`) => `${Number(n).toLocaleString('en-US')} ${n === 1 ? one : many}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// '2026-12-24' → 'Dec 24, 2026', read as written (no time zone shift).
export function niceDay(iso, year = true) {
  const [y, m, d] = String(iso || '').slice(0, 10).split('-').map(Number);
  return d ? `${MONTHS[m - 1]} ${d}${year ? `, ${y}` : ''}` : 'unknown date';
}
const daysIn = (w) => (w && w.start && w.end ? Math.round((Date.parse(w.end) - Date.parse(w.start)) / 864e5) + 1 : 0);

const byTraffic = (a, b) => b.clicks - a.clicks || b.impressions - a.impressions || (a.position ?? 999) - (b.position ?? 999) || String(a.key ?? '').localeCompare(String(b.key ?? ''));

// One row or many → { clicks, impressions, ctr, position }, position weighted by impressions.
function metrics(rows, { position = true } = {}) {
  const clicks = sum(rows, 'clicks');
  const impressions = sum(rows, 'impressions');
  const out = { clicks, impressions, ctr: impressions ? clicks / impressions : null };
  if (position) {
    const seen = rows.filter((r) => r.position != null && num(r.impressions) > 0);
    const weight = sum(seen, 'impressions');
    out.position = weight ? seen.reduce((n, r) => n + num(r.position) * num(r.impressions), 0) / weight : null;
  }
  return out;
}

function delta(now, before) {
  if (now == null || before == null) return { abs: null, pct: null };
  return { abs: now - before, pct: before === 0 ? null : (now - before) / before };
}

// Position gets no percentage: 4 to 8 is "four places lower", not "100%".
function changeOf(cur, prev) {
  if (!cur || !prev) return null;
  const out = { clicks: delta(cur.clicks, prev.clicks), impressions: delta(cur.impressions, prev.impressions), ctr: delta(cur.ctr, prev.ctr) };
  if ('position' in cur) out.position = { abs: delta(cur.position, prev.position).abs, pct: null };
  return out;
}

const beyondNoise = (now, before) => now + before > 0 && Math.abs(now - before) / Math.sqrt(now + before) >= LIMITS.noise;
const trendOf = (now, before) => (!beyondNoise(now, before) ? 'level' : now > before ? 'up' : 'down');
const isSmall = (a, b) => Math.max(a?.clicks ?? 0, b?.clicks ?? 0) < LIMITS.smallClicks || Math.max(a?.impressions ?? 0, b?.impressions ?? 0) < LIMITS.smallImpressions;
const isThin = (m) => Boolean(m) && (m.clicks < LIMITS.baseClicks || m.impressions < LIMITS.baseImpressions);
const countsOnly = (change) => change && Object.fromEntries(Object.entries(change).map(([k, d]) => [k, { ...d, pct: null }]));

// A set that failed or was never pulled is "unknown", which is not "zero".
function reader(snapshot) {
  const sets = snapshot.sets || {};
  return (name) => {
    const s = sets[name];
    const known = Boolean(s) && !s.error;
    return { known, rows: known ? s.rows || [] : [], complete: known && s.complete !== false, error: s ? s.error || null : 'not pulled' };
  };
}

// One key per page: Google lists /a#part, www and campaign-tagged links
// (?utm_source=…) as separate addresses of the same page.
export function pageKey(url) {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (/^(utm_.*|gclid|gbraid|wbraid|fbclid|srsltid|msclkid)$/i.test(k)) u.searchParams.delete(k);
    const path = u.pathname.replace(/\/index\.html?$/i, '/').replace(/(.)\/+$/, '$1');
    return `${u.host.toLowerCase().replace(/^www\./, '')}${path}${u.search}`;
  } catch {
    return clean(url);
  }
}

function pageUrl(url) {
  try {
    const u = new URL(url);
    const slash = u.pathname.length > 1 && u.pathname.endsWith('/');
    const [path, query] = pageKey(url).replace(/^[^/]+/, '').split(/\?(.*)/s);
    return `${u.origin}${path}${slash && !path.endsWith('/') ? '/' : ''}${query ? `?${query}` : ''}`;
  } catch {
    return clean(url);
  }
}

function inProperty(siteUrl, url) {
  try {
    const host = new URL(url).host.toLowerCase();
    if (/^sc-domain:/.test(siteUrl)) {
      const domain = siteUrl.slice(10).toLowerCase();
      return host === domain || host.endsWith(`.${domain}`);
    }
    return url.startsWith(siteUrl);
  } catch {
    return false;
  }
}

// rows → Map(key → { key, label, …metrics }), merging rows that share a key.
function groupRows(rows, keyOf, labelOf, opts) {
  const map = new Map();
  for (const r of rows) {
    const key = keyOf(r);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  }
  return new Map([...map].map(([key, rs]) => {
    const lead = rs.reduce((a, b) => (num(b.impressions) > num(a.impressions) ? b : a));
    return [key, { key, label: labelOf(lead), ...metrics(rs, opts) }];
  }));
}
const queryMap = (rows) => groupRows(rows, (r) => clean(r.keys[0]), (r) => clean(r.keys[0]));
const pageMap = (rows, opts) => groupRows(rows, (r) => pageKey(r.keys[0]), (r) => pageUrl(r.keys[0]), opts);

const publicRow = (field) => ({ key, label, ...m }) => ({ [field]: label, ...m });

export function benchmarkCtr(position) {
  const points = Object.entries(BENCHMARK_CTR).map(([p, v]) => [Number(p), v]);
  if (position == null) return 0;
  if (position <= 1) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [p1, v1] = points[i - 1];
    const [p2, v2] = points[i];
    if (position <= p2) return v1 + ((v2 - v1) * (position - p1)) / (p2 - p1);
  }
  return points[points.length - 1][1];
}

function impressionFloor(rows) {
  const sorted = rows.map((r) => r.impressions).sort((a, b) => a - b);
  const quarter = sorted.length ? sorted[Math.floor(sorted.length * 0.75)] : 0;
  return Math.max(LIMITS.floorImpressions, Math.min(LIMITS.minImpressions, quarter || 0));
}

// ---------- movers ----------

// Rows of { [field], before, after, change }. `scale` turns the earlier count
// into what the later window would hold when the two differ in length.
function movers(cur, prev, field, { scale = 1, minImpressions = LIMITS.minImpressions, limit = 10 } = {}) {
  const none = { clicks: 0, impressions: 0, ctr: null, position: null };
  const all = [...new Set([...cur.keys(), ...prev.keys()])].map((key) => {
    const a = cur.get(key);
    const b = prev.get(key);
    return { [field]: (a || b).label, after: a || none, before: b || none };
  });
  const clicks = all
    .map((r) => ({ [field]: r[field], before: r.before.clicks, after: r.after.clicks, change: r.after.clicks - r.before.clicks * scale }))
    .filter((r) => Math.abs(r.change) >= LIMITS.moverClicks && beyondNoise(r.after, r.before * scale));
  const position = all
    .filter((r) => r.before.position != null && r.after.position != null && Math.min(r.before.impressions, r.after.impressions) >= minImpressions)
    .map((r) => ({ [field]: r[field], before: r.before.position, after: r.after.position, change: r.after.position - r.before.position }))
    .filter((r) => Math.abs(r.change) >= LIMITS.moverPlaces && Math.min(r.before, r.after) <= 50);
  const pick = (rows, dir) => rows.filter((r) => Math.sign(r.change) === dir).sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a[field].localeCompare(b[field])).slice(0, limit);
  return {
    clicks: { up: pick(clicks, 1), down: pick(clicks, -1) },
    position: { better: pick(position, -1), worse: pick(position, 1) }, // a smaller number is a higher place
  };
}

// ---------- quick wins ----------

function auditPages(audit) {
  const map = new Map();
  for (const p of audit?.pages || []) {
    if (p.status && p.status !== 200) continue;
    for (const u of [p.url, p.requested]) if (u) map.set(pageKey(u), p);
  }
  return map;
}

// Are the query's own words (not "near me", "the", …) on the page's title, H1, description?
export function wordCheck(query, page) {
  const words = [...new Set(norm(query).split(' ').filter((w) => w && !STOP.has(w)).map(stem))];
  if (!page || !words.length) return null;
  const missing = (text) => {
    const have = new Set(norm(text).split(' ').map(stem));
    return words.filter((w) => !have.has(w));
  };
  const parts = { title: missing(page.title), h1: missing([].concat(page.h1 || []).join(' ')), description: missing(page.description) };
  return { title: !parts.title.length, h1: !parts.h1.length, description: !parts.description.length, missing: parts };
}

const pathOf = (url) => {
  try {
    const u = new URL(url);
    return u.pathname === '/' && !u.search ? 'the home page' : u.pathname + u.search;
  } catch {
    return url;
  }
};

function winAction(kinds, query, page, words) {
  const where = page ? pathOf(page) : null;
  const q = `“${query}”`;
  if (!where) return `Search ${q} yourself, decide which one page should answer it, and say so in that page's title and first lines.`;
  // Nobody should write "near me" on a page: Google answers it by distance.
  if (NEAR_ME.test(norm(query))) return `Name the service and your town in the title and main heading of ${where}, and keep your Business Profile complete: Google answers ${q} by distance.`;
  const gaps = words ? [!words.title && 'title', !words.h1 && 'main heading', !words.description && 'description'].filter(Boolean) : [];
  const list = gaps.length > 1 ? `${gaps.slice(0, -1).join(', ')} and ${gaps.at(-1)}` : gaps[0];
  if (kinds.includes('striking')) {
    if (gaps.length) return `Work the words of ${q} into the ${list} of ${where}, where they read naturally, and answer that search on the page.`;
    if (words) return `The title, main heading and description of ${where} already use these words, so add real detail about ${q} (photos, prices, what to expect) and link to the page from your other pages.`;
    return `Make sure ${where} answers ${q} clearly, starting with its title and main heading, and link to it from your other pages.`;
  }
  if (gaps.includes('title') || gaps.includes('description')) return `Rewrite the ${list} of ${where} so a person who searched ${q} sees at once that the page is for them.`;
  return `Rewrite the title and description of ${where} to give a person who searched ${q} a clear reason to click.`;
}

function quickWins(queries, queryPages, audit, floor) {
  const pagesFor = new Map();
  for (const r of queryPages) {
    const q = clean(r.keys[0]);
    if (!pagesFor.has(q)) pagesFor.set(q, []);
    pagesFor.get(q).push({ keys: [r.keys[1]], clicks: r.clicks, impressions: r.impressions, position: r.position });
  }
  const audited = auditPages(audit);
  const wins = [];
  for (const q of queries) {
    if (q.impressions < floor || q.position == null) continue;
    const kinds = [];
    const targets = [];
    if (q.position >= 4 && q.position <= LIMITS.winPosition) {
      kinds.push('striking');
      targets.push(benchmarkCtr(Math.max(3, q.position - 5))); // "about five places higher"
    }
    const usual = benchmarkCtr(q.position);
    if (q.position <= LIMITS.winPosition && q.impressions * usual >= LIMITS.weakExpectedClicks && q.ctr < usual / 2) {
      kinds.push('weakCtr');
      targets.push(usual);
    }
    if (q.clicks === 0 && q.position <= LIMITS.winPosition) {
      kinds.push('noClicks');
      targets.push(usual);
    }
    const extra = Math.max(0, ...targets) * q.impressions - q.clicks;
    if (extra <= 0) continue; // nothing to fix, or already doing better than usual
    const best = [...pageMap(pagesFor.get(q.key) || []).values()].sort(byTraffic)[0];
    const page = best ? best.label : null;
    const words = wordCheck(q.label, best && audited.get(best.key));
    wins.push({
      query: q.label,
      kinds,
      clicks: q.clicks,
      impressions: q.impressions,
      ctr: q.ctr,
      position: q.position,
      usualCtr: usual,
      page,
      words,
      estimatedExtraClicks: extra, // rough
      thin: q.impressions < LIMITS.minImpressions, // a handful of impressions: a hint, not a finding
      action: winAction(kinds, q.label, page, words),
    });
  }
  return wins.sort((a, b) => b.estimatedExtraClicks - a.estimatedExtraClicks || b.impressions - a.impressions || a.query.localeCompare(b.query)).slice(0, LIMITS.top);
}

// ---------- the client's own name and places ----------

// A search for the business by name often shows several of its pages at once.
// That is normal, not pages competing.
function brandTest(facts, siteUrl) {
  const names = [norm(facts?.name).replace(/ /g, '')];
  const host = siteUrl.replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').split('/')[0].replace(/^www\./, '');
  names.push(norm(host.split('.')[0]).replace(/ /g, ''));
  const known = names.filter((n) => n.length >= 5);
  return (query) => {
    const q = norm(query);
    const flat = q.replace(/ /g, '');
    return known.some((n) => flat.includes(n) || (q.includes(' ') && flat.length >= 6 && n.startsWith(flat)));
  };
}

function placeNames(facts) {
  const raw = [facts?.locality, facts?.region, ...[].concat(facts?.areaServed || []).map((a) => (a && typeof a === 'object' ? a.name : a))].filter(Boolean);
  const out = new Set();
  for (const value of raw) {
    for (const part of String(value).split(/[,;/]| and | & /i)) {
      const p = norm(part).replace(/\b(greater|metro|area|surrounding|the)\b/g, '').replace(/\s+/g, ' ').trim();
      if (!p) continue;
      if (STATES[p]) {
        out.add(STATES[p]);
        if (!WORDY_CODES.has(p)) out.add(p);
        continue;
      }
      out.add(p);
      const code = Object.keys(STATES).find((k) => STATES[k] === p);
      if (code && !WORDY_CODES.has(code)) out.add(code);
    }
  }
  return [...out];
}

function localSearches(queries, facts) {
  const places = placeNames(facts);
  const tag = (q) => {
    const text = norm(q.label);
    const place = places.find((p) => ` ${text} `.includes(` ${p} `)) || null;
    const nearMe = NEAR_ME.test(text);
    return place || nearMe ? { ...publicRow('query')(q), place, nearMe } : null;
  };
  const found = queries.map(tag).filter(Boolean);
  const listed = { clicks: sum(queries, 'clicks'), impressions: sum(queries, 'impressions') };
  const m = metrics(found, { position: false });
  return {
    placesKnown: places.length > 0,
    places,
    count: found.length,
    nearMeCount: found.filter((q) => q.nearMe).length,
    placeCount: found.filter((q) => q.place).length,
    clicks: m.clicks,
    impressions: m.impressions,
    listedClicks: listed.clicks,
    listedImpressions: listed.impressions,
    shareOfClicks: listed.clicks ? m.clicks / listed.clicks : null,
    shareOfImpressions: listed.impressions ? m.impressions / listed.impressions : null,
    queries: found.slice(0, LIMITS.top),
  };
}

function cannibalized(queryPages, floor, isBrand) {
  const byQuery = new Map();
  for (const r of queryPages) {
    const q = clean(r.keys[0]);
    if (!byQuery.has(q)) byQuery.set(q, []);
    byQuery.get(q).push({ ...r, keys: [r.keys[1]] });
  }
  const out = [];
  for (const [query, rows] of byQuery) {
    if (isBrand(query)) continue;
    const pages = [...pageMap(rows).values()];
    const impressions = sum(pages, 'impressions');
    if (impressions < floor) continue;
    const real = pages
      .map((p) => ({ ...publicRow('page')(p), share: p.impressions / impressions }))
      .filter((p) => p.share >= LIMITS.pageShare && p.impressions >= LIMITS.floorImpressions)
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
    if (real.length >= 2) out.push({ query, impressions, clicks: sum(pages, 'clicks'), pages: real, action: `Pick one main page for “${query}” (${pathOf(real[0].page)} does best today), link to it from the other, and make the other clearly about something else.` });
  }
  return out.sort((a, b) => b.impressions - a.impressions || a.query.localeCompare(b.query)).slice(0, LIMITS.top);
}

// ---------- AI answers ----------

function aiAnswers(set, windows, total, sitePartial) {
  const cur = set('ai.totals.current');
  const prev = set('ai.totals.previous');
  const flat = { position: false };
  const current = cur.known ? metrics(cur.rows, flat) : null;
  const previous = prev.known ? metrics(prev.rows, flat) : null;
  const daily = set('ai.daily.long').rows.map((r) => ({ date: r.keys[0], ...metrics([r], flat) })).sort((a, b) => a.date.localeCompare(b.date));
  if (!cur.known) return { available: false, reason: `The AI numbers could not be read from Google this time (${clean(cur.error)}).` };
  if (!current.impressions && !(previous && previous.impressions)) {
    return { available: false, reason: daily.length ? 'Google shows no AI answer impressions for this site in these dates, though it did show some earlier.' : 'Google has no AI answer numbers for this site. That is common for a small site and is not a fault.' };
  }
  if (!current.impressions) {
    return { available: false, reason: `Google returned no AI answer numbers for these dates. In the earlier dates (${niceDay(windows.previous?.start)} to ${niceDay(windows.previous?.end)}) it counted ${count(previous.clicks, 'click')} from ${count(previous.impressions, 'impression')}.` };
  }
  const early = Boolean(windows.aiStart && windows.previous && windows.previous.start < windows.aiStart);
  const partial = early || sitePartial;
  const comparable = previous && !partial ? previous : null;
  const pagesBefore = pageMap(set('ai.pages.previous').rows, flat);
  const pagesPrevKnown = set('ai.pages.previous').known && !partial;
  const share = (k) => (total && total[k] ? current[k] / total[k] : null);
  return {
    available: true,
    reason: null,
    smallData: isSmall(current, comparable) || isThin(comparable),
    current,
    previous: comparable,
    change: isThin(comparable) ? countsOnly(changeOf(current, comparable)) : changeOf(current, comparable),
    comparisonNote: early ? `Google's AI numbers start on ${niceDay(windows.aiStart)}, so the earlier window is not complete and is left out.` : partial ? 'The earlier dates are only partly filled, so they are left out.' : null,
    shareOfClicks: share('clicks'),
    shareOfImpressions: share('impressions'),
    overall: total ? { clicks: total.clicks, impressions: total.impressions, ctr: total.ctr } : null,
    pages: [...pageMap(set('ai.pages.current').rows, flat).values()].sort(byTraffic).slice(0, LIMITS.top).map((p) => ({ ...publicRow('page')(p), clicksBefore: pagesPrevKnown ? pagesBefore.get(p.key)?.clicks ?? 0 : null })),
    devices: set('ai.devices.current').rows.map((r) => ({ device: clean(r.keys[0]).toLowerCase(), ...metrics([r], flat) })).sort(byTraffic),
    countries: set('ai.countries.current').rows.map((r) => ({ country: clean(r.keys[0]).toUpperCase(), ...metrics([r], flat) })).sort(byTraffic).slice(0, 10),
    daily,
  };
}

// ---------- index and sitemaps ----------

function indexState(inspections) {
  if (!inspections) return { checked: false, total: 0, indexed: 0, pages: [], problems: [] };
  const pages = inspections.map((i) => {
    const s = i.result?.indexStatusResult;
    if (i.error || !s) return { url: clean(i.url), error: clean(i.error || 'Google sent no answer'), indexed: null, problems: [] };
    const problems = [];
    if (s.verdict !== 'PASS') problems.push(`Not in Google: ${clean(s.coverageState || s.verdict || 'no reason given')}.`);
    if (s.googleCanonical && s.userCanonical && pageKey(s.googleCanonical) !== pageKey(s.userCanonical)) problems.push(`Google treats ${clean(s.googleCanonical)} as the main address, the page names ${clean(s.userCanonical)}.`);
    if (s.robotsTxtState === 'DISALLOWED') problems.push('robots.txt blocks Google from this page.');
    if (/^BLOCKED/.test(s.indexingState || '')) problems.push('The page tells Google not to list it (noindex).');
    if (s.pageFetchState && !['SUCCESSFUL', 'PAGE_FETCH_STATE_UNSPECIFIED'].includes(s.pageFetchState)) problems.push(`Google could not load the page (${clean(s.pageFetchState).toLowerCase().replace(/_/g, ' ')}).`);
    return {
      url: clean(i.url),
      error: null,
      indexed: s.verdict === 'PASS',
      verdict: s.verdict || null,
      coverage: s.coverageState ? clean(s.coverageState) : null,
      lastCrawl: s.lastCrawlTime ? s.lastCrawlTime.slice(0, 10) : null,
      googleCanonical: s.googleCanonical || null,
      userCanonical: s.userCanonical || null,
      robots: s.robotsTxtState || null,
      fetch: s.pageFetchState || null,
      problems,
    };
  });
  return { checked: true, total: pages.length, indexed: pages.filter((p) => p.indexed).length, errors: pages.filter((p) => p.error).length, pages, problems: pages.filter((p) => p.problems.length) };
}

function sitemapState(sitemaps, pulledAt) {
  if (!sitemaps) return { available: false, items: [], problems: [] };
  const items = sitemaps.map((s) => {
    const read = s.lastDownloaded ? s.lastDownloaded.slice(0, 10) : null;
    const item = { path: clean(s.path), lastRead: read, pending: Boolean(s.isPending), errors: num(s.errors), warnings: num(s.warnings), submitted: (s.contents || []).reduce((n, x) => n + num(x.submitted), 0), problems: [] };
    if (item.errors) item.problems.push(`Google found ${count(item.errors, 'error')} in ${item.path}.`);
    if (item.warnings) item.problems.push(`Google has ${count(item.warnings, 'warning')} about ${item.path}.`);
    if (!read) item.problems.push(`Google has not read ${item.path} yet.`);
    else if (pulledAt && Date.parse(pulledAt) - Date.parse(read) > 30 * 864e5) item.problems.push(`Google last read ${item.path} on ${niceDay(read)}, over a month before this report.`);
    return item;
  });
  return { available: true, items, problems: items.flatMap((i) => i.problems) };
}

// ---------- the whole report ----------

const updateLine = (u, what) => `${u.name} (${niceDay(u.begin)} to ${u.end ? niceDay(u.end) : 'now, still running'}) overlaps ${what}. Google changed how it ranks sites then, so a rise or fall may come from that and not from this site.`;

function nextSteps(a) {
  const steps = [];
  if (!a.smallData && a.overview.trend === 'down') steps.push('Visits from Google fell. Before you change any page, check your Business Profile, your calls and your bookings: if those held up, the business may not have lost anything.');
  if (a.sitemaps.available && !a.sitemaps.items.length) steps.push('No sitemap is on file with Google. Submit the site’s sitemap address in Search Console.');
  steps.push(...a.sitemaps.problems.slice(0, 1));
  if (a.index.problems.length) steps.push(`${count(a.index.problems.length, 'page has', 'pages have')} a problem in Google’s index. Look at ${pathOf(a.index.problems[0].url)} first.`);
  const firm = a.quickWins.filter((w) => !w.thin);
  steps.push(...firm.slice(0, 3).map((w) => w.action));
  if (a.cannibalization.length) steps.push(a.cannibalization[0].action);
  if (!steps.length && !(a.overview.current && a.keywords.known && a.pages.known)) steps.push('Some of the numbers could not be read from Google this time. Pull them again before you decide anything.');
  if (!steps.length) steps.push('Nothing here needs fixing today. Keep the Business Profile current, keep asking happy customers for reviews, and look again next month.');
  if (!firm.length && a.quickWins.length) steps.push('The searches under Quick wins come from a handful of impressions. They are hints worth a look, not findings.');
  return steps.slice(0, 5);
}

export function analyze(snapshot, { facts = null, audit = null, updates = [] } = {}) {
  const known = facts && facts.facts && typeof facts.facts === 'object' ? facts.facts : facts; // gatherFacts() wraps them
  const set = reader(snapshot);
  const windows = snapshot.windows || {};
  const siteUrl = String(snapshot.siteUrl || '');

  const tc = set('totals.current');
  const tp = set('totals.previous');
  const current = tc.known ? metrics(tc.rows) : null;
  const previous = tp.known ? metrics(tp.rows) : null;
  const smallData = isSmall(current, previous);
  const daily = set('daily.long').rows.map((r) => ({ date: r.keys[0], ...metrics([r]) })).sort((a, b) => a.date.localeCompare(b.date));
  // Did the site only start to show inside the earlier window? The daily
  // series can say so only when it was pulled from before that window.
  const first = daily.find((d) => d.impressions > 0);
  const partial = Boolean(first && windows.previous && first.date > windows.previous.start && !(windows.long?.start > windows.previous.start));
  const comparable = !partial && !isThin(previous);

  const qc = set('queries.current');
  const qp = set('queries.previous');
  const curQ = queryMap(qc.rows);
  const prevQ = queryMap(qp.rows);
  const queries = [...curQ.values()].sort(byTraffic);
  const floor = impressionFloor(queries);
  const listed = { clicks: sum(queries, 'clicks'), impressions: sum(queries, 'impressions') };
  const hidden = (k) => (qc.known && current ? { count: Math.max(0, current[k] - listed[k]), share: current[k] ? Math.max(0, current[k] - listed[k]) / current[k] : null } : { count: null, share: null });

  const pc = set('pages.current');
  const pp = set('pages.previous');
  const curP = pageMap(pc.rows);
  const prevP = pageMap(pp.rows);
  const pages = [...curP.values()].sort(byTraffic);

  const compared = (field, map, isKnown) => (row) => {
    const b = map.get(row.key);
    return { ...publicRow(field)(row), previous: b ? { clicks: b.clicks, impressions: b.impressions, ctr: b.ctr, position: b.position } : null, change: isKnown && comparable ? changeOf(row, b || { clicks: 0, impressions: 0, ctr: null, position: null }) : null };
  };

  // Pages we know exist (the audit's crawl, the inspected addresses) that Google never showed.
  const knownPages = new Map();
  for (const p of audit?.pages || []) if (p.status === 200 && p.indexable !== false && inProperty(siteUrl, p.url)) knownPages.set(pageKey(p.url), pageUrl(p.url));
  for (const i of snapshot.inspections || []) if (inProperty(siteUrl, i.url)) knownPages.set(pageKey(i.url), pageUrl(i.url));
  const canTell = pc.known && pc.complete && knownPages.size > 0;

  const branded = (name) => {
    const s = set(name);
    if (!s.rows.length) return null;
    const pick = (value) => metrics(s.rows.filter((r) => String(r.keys[0]).toUpperCase() === value));
    return { branded: pick('BRANDED'), nonBranded: pick('NON_BRANDED') };
  };
  const brandedNow = branded('branded.current');
  const breakdown = (name, field, fix) => set(name).rows.map((r) => ({ [field]: fix(clean(r.keys[0])), ...metrics([r]) })).sort(byTraffic);

  const out = {
    client: snapshot.client ?? null,
    siteUrl,
    permissionLevel: snapshot.permissionLevel ?? null,
    windows,
    pulledAt: snapshot.pulledAt ?? null,
    smallData,
    comparable, // false: the earlier window is too thin or only partly filled
    warnings: [],
    updates: [],
    overview: {
      current,
      previous,
      change: comparable ? changeOf(current, previous) : countsOnly(changeOf(current, previous)),
      trend: smallData || !comparable || !current || !previous ? null : trendOf(current.clicks, previous.clicks),
      daily,
      devices: breakdown('devices.current', 'device', (s) => s.toLowerCase()),
      countries: breakdown('countries.current', 'country', (s) => s.toUpperCase()).slice(0, 10),
      appearance: breakdown('appearance.current', 'appearance', (s) => s.toLowerCase().replace(/_/g, ' ')),
      branded: brandedNow ? { available: true, current: brandedNow, previous: branded('branded.previous') } : { available: false, reason: set('branded.current').known ? 'No data, or the site is not eligible. Google only splits searches by brand name for sites with enough traffic.' : 'This split could not be read from Google this time.' },
    },
    keywords: {
      known: qc.known,
      total: queries.length,
      complete: qc.complete,
      top: queries.slice(0, LIMITS.top).map(compared('query', prevQ, qp.known)),
      // Only fair when the other window's list is whole.
      new: comparable && qp.known && qp.complete ? queries.filter((q) => !prevQ.has(q.key)).map(publicRow('query')).slice(0, LIMITS.top) : [],
      lost: comparable && qp.known && qc.known && qc.complete ? [...prevQ.values()].filter((q) => !curQ.has(q.key)).sort(byTraffic).map(publicRow('query')).slice(0, LIMITS.top) : [],
      comparable: comparable && qc.known && qp.known && qc.complete && qp.complete,
      listed,
      hidden: { clicks: hidden('clicks').count, clickShare: hidden('clicks').share, impressions: hidden('impressions').count, impressionShare: hidden('impressions').share },
    },
    quickWins: quickWins(queries, set('queryPages.current').rows, audit, floor),
    quickWinsFloor: floor,
    winPagesKnown: set('queryPages.current').known,
    pages: {
      known: pc.known,
      total: pages.length,
      top: pages.slice(0, LIMITS.top).map(compared('page', prevP, pp.known)),
      noClicks: pages.filter((p) => p.clicks === 0 && p.impressions >= LIMITS.minImpressions).map(publicRow('page')).slice(0, LIMITS.top),
      neverShown: canTell ? [...knownPages].filter(([k]) => !curP.has(k)).map(([, url]) => url).sort() : null,
      knownCount: knownPages.size,
    },
    movers: {
      queries: comparable && qc.known && qp.known ? movers(curQ, prevQ, 'query') : null,
      pages: comparable && pc.known && pp.known ? movers(curP, prevP, 'page') : null,
    },
    ai: aiAnswers(set, windows, current, partial),
    cannibalization: cannibalized(set('queryPages.current').rows, floor, brandTest(known, siteUrl)),
    local: localSearches(queries, known),
    questions: queries.filter((q) => QUESTION.has(norm(q.label).split(' ')[0])).map(publicRow('query')).slice(0, LIMITS.top),
    index: indexState(snapshot.inspections),
    sitemaps: sitemapState(snapshot.sitemaps, snapshot.pulledAt),
  };

  const w = out.warnings;
  w.push(...(snapshot.notes || []).map(clean));
  for (const [key, what] of [['current', 'the dates in this report'], ['previous', 'the earlier dates we compare with']]) {
    const win = windows[key];
    for (const u of overlapping(updates, win?.start, win?.end)) {
      if (!out.updates.includes(u)) out.updates.push(u);
      w.push(updateLine(u, what));
    }
  }
  if (smallData && current) w.push('There are too few clicks or impressions here to call a trend. Read the counts, not the direction.');
  if (current && isThin(previous) && !smallData) w.push(`The earlier dates hold only ${count(previous.clicks, 'click')} and ${count(previous.impressions, 'impression')}. That is not enough to compare with, so read the counts and not the direction.`);
  if (partial) w.push(`Google shows nothing for this site before ${niceDay(first.date)}, so the earlier dates are only partly filled and the comparison is not fair yet.`);
  const failed = Object.entries(snapshot.sets || {}).filter(([, s]) => s.error).map(([name]) => name);
  if (failed.length) w.push(`Google did not answer for: ${failed.join(', ')}. Those parts are blank, which does not mean zero.`);
  const cut = Object.entries(snapshot.sets || {}).filter(([, s]) => !s.error && s.complete === false).map(([name]) => name);
  if (cut.length) w.push(`These lists were cut off at the row limit: ${cut.join(', ')}. Pull again with a higher --rows to see the rest.`);
  if (windows.current) w.push(`The numbers stop on ${niceDay(windows.current.end)}. Google needs two to three days to finish counting.`);
  w.push('This is the site’s own Google record only. It has no competitor, search-volume or backlink data.');
  out.nextSteps = nextSteps(out);
  return out;
}

const signed = (n) => (n > 0 ? `up ${n.toLocaleString('en-US')}` : n < 0 ? `down ${(-n).toLocaleString('en-US')}` : 'no change');

// 3 to 6 plain lines for the terminal, after a pull.
export function headline(a) {
  const { current, previous, change } = a.overview;
  const win = a.windows.current || {};
  const lines = [`Google Search, ${niceDay(win.start)} to ${niceDay(win.end)}, ${a.siteUrl}`];
  if (!current) lines.push('Google did not return the totals this time. Pull again in a few minutes.');
  else {
    const compare = !change ? '' : a.smallData ? ' (not enough data to call a trend)' : !a.comparable ? ' (not enough to compare with the days before)' : ` (clicks ${signed(change.clicks.abs)}, impressions ${signed(change.impressions.abs)} on the ${count(daysIn(a.windows.previous), 'day')} before)`;
    lines.push(`${count(current.clicks, 'click')} from ${count(current.impressions, 'impression')}${compare}`);
    if (current.position != null) lines.push(`Average position ${current.position.toFixed(1)}${previous?.position != null && !a.smallData && a.comparable ? `, was ${previous.position.toFixed(1)}` : ''}; ${a.keywords.known ? `${count(a.keywords.total, 'search', 'searches')} listed` : 'the list of searches could not be read'}`);
  }
  lines.push(a.ai.available ? `AI answers: ${count(a.ai.current.clicks, 'click')} from ${count(a.ai.current.impressions, 'impression')} (already inside the totals above)` : `AI answers: ${a.ai.reason}`);
  if (a.quickWins.length) lines.push(`${a.quickWins[0].thin ? `A hint, not yet a finding (${count(a.quickWins[0].impressions, 'impression')})` : 'First quick win'}: ${a.quickWins[0].action}`);
  if (a.updates.length) lines.push(`Careful with the comparison: it overlaps ${[...new Set(a.updates.map((u) => u.name))].join(', ')}`);
  return lines.slice(0, 6);
}

// before / after: { window: {start, end}, totals: rows, pages: rows, queries: rows }
export function analyzeImpact({ since, days, page = null, before, after, updates = [], notes = [] }) {
  const daysBefore = daysIn(before.window);
  const daysAfter = Math.max(0, daysIn(after.window));
  const same = daysBefore === daysAfter;
  const scale = daysBefore ? daysAfter / daysBefore : 1;
  const b = metrics(before.totals || []);
  const a = metrics(after.totals || []);
  // Different lengths are compared per day; the raw counts stay visible.
  const perDay = (m, n) => ({ ...m, clicks: n ? m.clicks / n : 0, impressions: n ? m.impressions / n : 0 });
  const ratesB = perDay(b, daysBefore);
  const ratesA = perDay(a, daysAfter);
  const thin = isThin(b);
  const smallData = isSmall(a, b) || thin;
  const list = (map, field) => (daysAfter && !thin ? movers(map(after[field === 'page' ? 'pages' : 'queries'] || []), map(before[field === 'page' ? 'pages' : 'queries'] || []), field, { scale }) : { clicks: { up: [], down: [] }, position: { better: [], worse: [] } });
  const warnings = notes.map(clean);
  if (!daysAfter) warnings.push('Google has no finished numbers after that date yet. Look again in a few days.');
  for (const [win, what] of [[before.window, 'the days before'], [after.window, 'the days after']]) {
    for (const u of overlapping(updates, win?.start, win?.end)) warnings.push(updateLine(u, what));
  }
  if (daysAfter && !same) warnings.push(`The two sides are not the same length (${count(daysBefore, 'day')} before, ${count(daysAfter, 'day')} after), so the change is worked out per day.`);
  if (daysAfter && daysAfter < 14) warnings.push('Less than two weeks have passed. Google often needs several weeks to react to a change.');
  if (smallData) warnings.push('There are too few clicks or impressions here to call a trend. Read the counts, not the direction.');
  warnings.push('A change after a date does not prove the work caused it. Season, news and other sites move these numbers too.');
  return {
    since,
    days,
    page,
    windows: { before: { ...before.window, days: daysBefore }, after: { ...after.window, days: daysAfter } },
    perDay: !same,
    smallData,
    totals: { before: b, after: a },
    change: daysAfter ? (thin ? countsOnly : (x) => x)(same ? changeOf(a, b) : changeOf(ratesA, ratesB)) : null,
    trend: smallData || !daysAfter ? null : trendOf(a.clicks, b.clicks * scale),
    pages: list(pageMap, 'page'),
    queries: list(queryMap, 'query'),
    warnings,
  };
}
