// Turns the Search Console analysis into something to read. The content is
// built once as sections of plain blocks; text, Markdown and HTML only differ
// in how they draw a block. Every number block carries its source and dates.
import { c, clip, escapeHtml } from '../util.mjs';
import { count as plural, LIMITS, niceDay as day } from './analyze.mjs';
import { pacificDate } from './store.mjs';

const NOT_ENOUGH = 'not enough data';
const NOT_READ = 'could not be read from Google this time';
// Too little now, or too little before: counts, no percentages, no direction.
// No comparison: a small site, or an earlier window that is thin or partly filled.
const countsOnly = (a) => a.smallData || !a.comparable;
// A click rate or a share of the current dates only needs enough data now.
const noRates = (a) => a.smallData;

// ---------- words and numbers ----------

const int = (n) => (n == null ? '–' : Math.round(n).toLocaleString('en-US'));
const one = (n) => (n == null ? '–' : (Math.round(n * 10) / 10).toFixed(1));
const pct = (n, places = 1) => (n == null ? '–' : `${(n * 100).toFixed(places)}%`);
const plus = (n, places = 0) => {
  const v = Number(n.toFixed(places));
  return v > 0 ? `+${v.toLocaleString('en-US')}` : v < 0 ? `-${Math.abs(v).toLocaleString('en-US')}` : '0';
};
const range = (w) => (w && w.start && w.end ? `${day(w.start, w.start.slice(0, 4) !== w.end.slice(0, 4))} to ${day(w.end)}` : 'dates unknown');
// The Pacific day, so it matches the snapshot's folder and --id.
const pulledDay = (a) => day(a.pulledAt && pacificDate(a.pulledAt));
const source = (w, extra = '') => `Source: Google Search Console, web search${extra}, ${range(w)}`;

const shortPage = (url, siteUrl) => {
  try {
    const u = new URL(url);
    const host = String(siteUrl || '').replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').split('/')[0];
    const path = u.pathname + u.search;
    return u.host.replace(/^www\./, '') === host.replace(/^www\./, '') ? (path === '/' ? 'home' : path) : u.host + path;
  } catch {
    return String(url || '');
  }
};

function changeText(d, { small = false, places = 0, note = '' } = {}) {
  if (!d || d.abs == null) return 'no earlier number';
  if (small) return NOT_ENOUGH;
  return `${plus(d.abs, places)}${d.pct == null ? '' : ` (${plus(d.pct * 100)}%)`}${note}`;
}
// A change in click rate, in percentage points: "+1 point", "−0.4 points".
const pointsText = (n) => `${plus(n, 1)} ${/^\D?1$/.test(plus(n, 1)) ? 'point' : 'points'}`;
const placesText = (d) => {
  if (!d || d.abs == null) return 'no earlier number';
  const n = Math.abs(d.abs).toFixed(1);
  return n === '0.0' ? 'no change' : `${n} places ${d.abs < 0 ? 'higher' : 'lower'}`;
};

// ---------- blocks ----------

const P = (text, dim = false) => ({ type: 'p', text, dim });
const LIST = (items) => ({ type: 'list', items });
const H = (text) => ({ type: 'h', text });
const STATS = (items, src) => ({ type: 'stats', items, source: src });
// cols: [label, 'l' | 'r']; the first column is the name of the row.
const TABLE = (cols, rows, src) => ({ type: 'table', cols, rows, source: src });

function statTiles(cur, change, { small, rate = !small, position = true, why = NOT_ENOUGH }) {
  const countNote = (k) => (change?.[k]?.abs == null ? 'no earlier number' : `${small ? why : changeText(change[k])}, was ${int(cur[k] - change[k].abs)}`);
  const out = [
    { label: 'Clicks', value: int(cur.clicks), note: countNote('clicks') },
    { label: 'Impressions', value: int(cur.impressions), note: countNote('impressions') },
    { label: 'Click rate', value: rate ? pct(cur.ctr) : why, note: small ? (rate ? why : '') : change?.ctr?.abs == null ? 'no earlier number' : pointsText(change.ctr.abs * 100) },
  ];
  if (position) out.push({ label: 'Average position', value: one(cur.position), note: small ? why : placesText(change?.position) });
  return out;
}

// Name + clicks, impressions, click rate (left out on a small site) and position.
function trafficTable(field, label, rows, src, { small, position = true, change = false, name = (r) => r[field] } = {}) {
  const cols = [[label, 'l'], ['Clicks', 'r'], ...(change ? [['Change', 'r']] : []), ['Impressions', 'r'], ...(small ? [] : [['Click rate', 'r']]), ...(position ? [['Position', 'r']] : [])];
  return TABLE(cols, rows.map((r) => [name(r), int(r.clicks), ...(change ? [r.change?.clicks?.abs == null ? '–' : plus(r.change.clicks.abs)] : []), int(r.impressions), ...(small ? [] : [pct(r.ctr)]), ...(position ? [one(r.position)] : [])]), src);
}

// Whole weeks, counted back from the last day; days Google leaves out are zero.
export function weekly(daily, end, field) {
  if (!daily.length || !end) return [];
  const MS = 864e5;
  const last = Date.parse(end);
  const weeks = Math.floor(((last - Date.parse(daily[0].date)) / MS + 1) / 7);
  const out = Array.from({ length: Math.max(0, weeks) }, (_, i) => ({ end: new Date(last - (weeks - 1 - i) * 7 * MS).toISOString().slice(0, 10), value: 0 }));
  for (const d of daily) {
    const back = Math.floor((last - Date.parse(d.date)) / MS / 7);
    if (back >= 0 && back < weeks) out[weeks - 1 - back].value += d[field];
  }
  return out;
}

function chart(title, daily, end, field, extra = '') {
  const points = weekly(daily, end, field);
  if (points.length < 3) return null;
  const start = new Date(Date.parse(points[0].end) - 6 * 864e5).toISOString().slice(0, 10);
  return { type: 'chart', title, points, source: source({ start, end }, extra) };
}

function moverRows(up, down, field, name) {
  return [...up, ...down].map((r) => [name(r[field]), int(r.before), int(r.after), plus(r.change, Number.isInteger(r.change) ? 0 : 1)]);
}
function positionRows(m, field, name) {
  return [...m.better, ...m.worse].map((r) => [name(r[field]), one(r.before), one(r.after), placesText({ abs: r.change })]);
}

// ---------- sections ----------

const TREND = { up: 'Visits from Google are up on the days before.', down: 'Visits from Google are down on the days before.', level: 'Visits from Google are about level with the days before.' };

function overviewSection(a) {
  const o = a.overview;
  const small = countsOnly(a);
  const src = source(a.windows.current);
  const b = [];
  if (!o.current) b.push(P('Google did not return the totals this time, so there is nothing to show here.'));
  else {
    b.push(P(!a.comparable ? 'There is not enough in the earlier dates to compare with yet. The counts are real, but they show no direction.' : small ? 'There is not enough data to call a trend yet. The counts are real, the direction is not.' : TREND[o.trend] || 'There is no earlier number to compare with.'));
    b.push(STATS(statTiles(o.current, o.change, { small, rate: !noRates(a), why: a.smallData ? NOT_ENOUGH : 'not enough to compare' }), `${src}${o.previous ? `, compared with ${range(a.windows.previous)}` : ''}`));
    b.push(P('Clicks are visits from Google. Impressions are times a page was shown. Position is the average place in the results: 1 is the top.', true));
  }
  b.push(H('What to do next'), LIST(a.nextSteps));
  if (a.warnings.length) b.push(H('Read this with care'), LIST(a.warnings));
  const end = (a.windows.long || a.windows.current || {}).end;
  b.push(chart('Clicks per week', o.daily, end, 'clicks'), chart('Impressions per week', o.daily, end, 'impressions'));
  if (o.devices.length) b.push(H('Devices'), trafficTable('device', 'Device', o.devices, src, { small: noRates(a) }));
  if (o.countries.length) b.push(H('Countries'), trafficTable('country', 'Country', o.countries, src, { small: noRates(a), name: (r) => (r.country === 'ZZZ' ? 'not known' : r.country) }));
  b.push(H('Searches by name'));
  if (o.branded.available) b.push(trafficTable('kind', 'Searches', [{ kind: 'With the business name', ...o.branded.current.branded }, { kind: 'Without the name', ...o.branded.current.nonBranded }], src, { small: noRates(a) }));
  else b.push(P(o.branded.reason));
  return { id: 'overview', title: 'Overview', blocks: b };
}

function keywordsSection(a) {
  const k = a.keywords;
  const small = countsOnly(a);
  const src = source(a.windows.current);
  const both = `${src}, compared with ${range(a.windows.previous)}`;
  const b = [];
  if (!k.known) b.push(P(`The list of searches ${NOT_READ}.`));
  else if (!k.total) b.push(P('Google lists no searches for this site in these dates.'));
  else {
    b.push(P(`Google lists ${plural(k.total, 'search', 'searches')} that showed this site.`));
    b.push(trafficTable('query', 'Search', k.top, a.comparable ? both : src, { small: noRates(a), change: a.comparable }));
  }
  if (k.hidden.clicks != null && a.overview.current?.clicks) {
    b.push(P(`${int(k.hidden.clicks)} of ${plural(a.overview.current.clicks, 'click')}${noRates(a) ? '' : ` (${pct(k.hidden.clickShare, 0)})`} came from searches Google does not name${k.complete ? ', to protect the people who typed them' : ' or that fell past the row limit'}. They count in the totals and are missing from this list.`), { type: 'source', source: src });
  }
  const mv = a.movers.queries;
  if (mv && !small) {
    const rows = moverRows(mv.clicks.up, mv.clicks.down, 'query', (q) => q);
    if (rows.length) b.push(H('Biggest changes in clicks'), TABLE([['Search', 'l'], ['Before', 'r'], ['Now', 'r'], ['Change', 'r']], rows, both));
    const pos = positionRows(mv.position, 'query', (q) => q);
    if (pos.length) b.push(H('Biggest changes in position'), TABLE([['Search', 'l'], ['Before', 'r'], ['Now', 'r'], ['Change', 'r']], pos, both));
    if (!rows.length && !pos.length) b.push(P('No search changed by more than ordinary ups and downs.'));
  }
  if (k.new.length) b.push(H('Newly listed searches'), trafficTable('query', 'Search', k.new.slice(0, 10), src, { small: noRates(a) }));
  if (k.lost.length) b.push(H('No longer listed'), trafficTable('query', 'Search', k.lost.slice(0, 10), source(a.windows.previous), { small: noRates(a) }));
  if (k.new.length || k.lost.length) b.push(P('A rare search can come and go from Google’s list without any real change.', true));

  const l = a.local;
  b.push(H('Local searches'));
  if (!k.known) b.push(P(`These ${NOT_READ}.`));
  else if (l.count) {
    b.push(P(`${plural(l.count, 'search names', 'searches name')} the area or ${l.count === 1 ? 'says' : 'say'} “near me”. ${l.count === 1 ? 'It' : 'Together they'} brought ${l.listedClicks ? `${int(l.clicks)} of ${plural(l.listedClicks, 'listed click')}` : 'no listed clicks'} and ${int(l.impressions)} of ${plural(l.listedImpressions, 'listed impression')}${noRates(a) ? '' : ` (${pct(l.shareOfImpressions, 0)} of impressions)`}.`));
    b.push(trafficTable('query', 'Search', l.queries.slice(0, 10), src, { small: noRates(a) }));
  } else b.push(P('No listed search names the area or says “near me”.'));
  if (k.known && !l.placesKnown) b.push(P('We have no confirmed town or service area on file, so only “near me” searches are counted here.', true));

  if (a.questions.length) b.push(H('Questions people ask'), P('Each one can be answered in a few plain lines on the page that fits it best.'), trafficTable('query', 'Question', a.questions.slice(0, 10), src, { small: noRates(a) }));
  if (a.cannibalization.length) {
    b.push(H('Searches where two of your pages compete'));
    for (const x of a.cannibalization.slice(0, 5)) {
      b.push(P(`Search: “${x.query}”`), trafficTable('page', 'Page', x.pages, src, { small: noRates(a), name: (r) => shortPage(r.page, a.siteUrl) }), P(x.action));
    }
  }
  return { id: 'keywords', title: 'Keywords', blocks: b };
}

const KIND = { striking: 'within reach', weakCtr: 'low click rate', noClicks: 'seen, not clicked' };

function winsSection(a) {
  const b = [];
  if (!a.keywords.known) b.push(P(`Quick wins come from the list of searches, which ${NOT_READ}.`));
  else if (!a.quickWins.length) b.push(P(`There is not enough data for a quick win yet. A search needs at least ${plural(a.quickWinsFloor, 'impression')} to show up here.`));
  else {
    b.push(P('These are searches where the site already shows and a small change could bring more visits. Best first. Skip any that name something you do not offer.'));
    if (a.quickWins.every((w) => w.thin)) b.push(P('Google has shown this site only a few times for each of these, so treat them as hints, not findings.'));
    b.push({
      type: 'wins',
      source: source(a.windows.current),
      items: a.quickWins.slice(0, 15).map((w) => ({
        title: w.query,
        tags: [...w.kinds.map((x) => KIND[x]), ...(w.thin ? ['a hint only'] : [])],
        meta: [plural(w.clicks, 'click'), plural(w.impressions, 'impression'), `position ${one(w.position)}`, w.page ? `page ${shortPage(w.page, a.siteUrl)}` : a.winPagesKnown ? 'no page listed' : 'its page could not be read this time', !countsOnly(a) && w.estimatedExtraClicks >= 1 ? `rough guess: ${Math.round(w.estimatedExtraClicks)} more ${Math.round(w.estimatedExtraClicks) === 1 ? 'click' : 'clicks'} in the same number of days` : null].filter(Boolean).join(' · '),
        action: w.action,
      })),
    });
    b.push(P('The guess uses average click rates from public studies, not from Google, and assumes the site moves up a few places. It is only there to sort the list. It is not a forecast.', true));
  }
  return { id: 'wins', title: 'Quick wins', blocks: b };
}

function pagesSection(a) {
  const small = countsOnly(a);
  const src = source(a.windows.current);
  const both = `${src}, compared with ${range(a.windows.previous)}`;
  const name = (r) => shortPage(r.page ?? r, a.siteUrl);
  const b = [];
  if (!a.pages.known) b.push(P(`The list of pages ${NOT_READ}.`));
  else if (!a.pages.total) b.push(P('Google showed no pages of this site in these dates.'));
  else b.push(P(`Google showed ${plural(a.pages.total, 'page')} of this site.`), trafficTable('page', 'Page', a.pages.top, a.comparable ? both : src, { small: noRates(a), change: a.comparable, name }));
  const mv = a.movers.pages;
  if (mv && !small) {
    const rows = moverRows(mv.clicks.up, mv.clicks.down, 'page', name);
    if (rows.length) b.push(H('Biggest changes in clicks'), TABLE([['Page', 'l'], ['Before', 'r'], ['Now', 'r'], ['Change', 'r']], rows, both));
    const pos = positionRows(mv.position, 'page', name);
    if (pos.length) b.push(H('Biggest changes in position'), TABLE([['Page', 'l'], ['Before', 'r'], ['Now', 'r'], ['Change', 'r']], pos, both));
  }
  if (a.pages.noClicks.length) b.push(H('Shown but not clicked'), P('Look at the title and description of these pages first. They are what a searcher sees.'), trafficTable('page', 'Page', a.pages.noClicks, src, { small: noRates(a), name }));
  if (a.pages.neverShown) {
    b.push(H('Pages Google never showed'));
    if (a.pages.neverShown.length) b.push(P(`${a.pages.neverShown.length} of ${plural(a.pages.knownCount, 'page')} we know about did not show once. Check that other pages link to them and that each one answers something people search for.`), LIST(a.pages.neverShown.slice(0, 25).map(name)), { type: 'source', source: src });
    else b.push(P('Every page we know about was shown at least once.'), { type: 'source', source: src });
  }
  return { id: 'pages', title: 'Pages', blocks: b };
}

function aiSection(a) {
  const ai = a.ai;
  const b = [];
  if (!ai.available) b.push(P(ai.reason));
  else {
    const small = ai.smallData; // no trend; a share or a rate can still be fair
    const share = !countsOnly(a);
    const rate = share && ai.current.impressions >= LIMITS.smallImpressions;
    const src = source(a.windows.current, ', AI answers');
    b.push(P('These are the times this site appeared as a source in Google’s AI answers (AI Overviews and AI Mode). They are already inside the totals on this report. Do not add them on top.'));
    b.push(STATS(statTiles(ai.current, ai.change, { small, rate, position: false }), `${src}${ai.previous ? `, compared with ${range(a.windows.previous)}` : ''}`));
    if (ai.comparisonNote) b.push(P(ai.comparisonNote, true));
    if (ai.overall) {
      const part = (k, word) => `${int(ai.current[k])} of ${plural(ai.overall[k], word)}${!share || !ai.overall[k] ? '' : ` (${pct(ai.current[k] / ai.overall[k])})`}`;
      b.push(P(`AI answers account for ${part('clicks', 'click')} and ${part('impressions', 'impression')}.${!rate ? '' : ` People clicked ${pct(ai.current.ctr)} of the time from AI answers, against ${pct(ai.overall.ctr)} across all results.`}`), { type: 'source', source: src });
    }
    if (ai.pages.length) b.push(H('Pages used in AI answers'), trafficTable('page', 'Page', ai.pages, src, { small: !rate, position: false, name: (r) => shortPage(r.page, a.siteUrl) }));
    const end = (a.windows.long || a.windows.current || {}).end;
    b.push(chart('AI answer impressions per week', ai.daily, end, 'impressions', ', AI answers'));
  }
  b.push(P('Google does not say what people asked or where the site was listed in the answer, so this report cannot either.', true));
  return { id: 'ai', title: 'AI answers', blocks: b };
}

function indexSection(a) {
  const b = [];
  const x = a.index;
  const checked = `Source: Google Search Console, URL Inspection, saved with the pull of ${pulledDay(a)}`;
  if (!x.checked) b.push(P('No page has been checked against Google’s index yet. HAND can run that check.'));
  else {
    const done = x.total - x.errors;
    if (!done) b.push(P(`${x.total === 1 ? 'The one page asked about could not be checked.' : `None of the ${x.total} pages could be checked.`} Run the check again.`));
    else b.push(P(`${x.indexed} of ${plural(done, 'checked page')} ${x.indexed === 1 ? 'is' : 'are'} in Google.${x.errors ? ` ${plural(x.errors, 'page')} could not be checked.` : ''}`));
    b.push(TABLE([['Page', 'l'], ['In Google', 'l'], ['What Google says', 'l'], ['Last visit', 'l']], x.pages.map((p) => [shortPage(p.url, a.siteUrl), p.error ? 'unknown' : p.indexed ? 'yes' : 'no', p.error || p.coverage || '–', p.lastCrawl ? day(p.lastCrawl) : p.error ? 'unknown' : 'never']), checked));
    if (x.problems.length) b.push(H('Problems to look at'), LIST(x.problems.flatMap((p) => p.problems.map((t) => `${shortPage(p.url, a.siteUrl)}: ${t}`))));
  }
  const s = a.sitemaps;
  b.push(H('Sitemaps'));
  if (!s.available) b.push(P('The sitemap list could not be read from Google this time.'));
  else if (!s.items.length) b.push(P('No sitemap is on file with Google. Submit one in Search Console so new pages are found sooner.'));
  else {
    b.push(TABLE([['Sitemap', 'l'], ['Last read', 'l'], ['Pages listed', 'r'], ['Errors', 'r'], ['Warnings', 'r']], s.items.map((i) => [i.path, i.lastRead ? `${day(i.lastRead)}${i.pending ? ' (new read waiting)' : ''}` : i.pending ? 'waiting' : 'never', int(i.submitted), int(i.errors), int(i.warnings)]), `Source: Google Search Console, sitemaps, read on ${pulledDay(a)}`));
    if (s.problems.length) b.push(LIST(s.problems));
  }
  return { id: 'index', title: 'Index', blocks: b };
}

function reportDoc(a) {
  return {
    title: 'What Google shows',
    meta: `${a.client ? `${a.client} · ` : ''}${a.siteUrl.replace(/^sc-domain:/, '')} · ${range(a.windows.current)} · pulled ${pulledDay(a)}`,
    sections: [overviewSection, keywordsSection, winsSection, pagesSection, aiSection, indexSection].map((f) => f(a)).map(trim),
  };
}
const trim = (s) => ({ ...s, blocks: s.blocks.filter(Boolean) });

// ---------- text ----------

function textTable(cols, rows) {
  const cells = [cols.map((x) => x[0]), ...rows].map((r) => r.map((v, i) => clip(v, i ? 44 : 48)));
  const widths = cols.map((_, i) => Math.max(...cells.map((r) => r[i].length)));
  return cells.map((r, n) => {
    const line = `  ${r.map((v, i) => (cols[i][1] === 'r' ? v.padStart(widths[i]) : v.padEnd(widths[i]))).join('  ')}`.trimEnd();
    return n ? line : c.dim(line);
  });
}

function textBlock(b) {
  const src = b.source ? [c.dim(`  ${b.source}`)] : [];
  if (b.type === 'h') return ['', `  ${c.bold(b.text)}`];
  if (b.type === 'p') return [b.dim ? c.dim(`  ${b.text}`) : `  ${b.text}`];
  if (b.type === 'list') return b.items.map((i) => `  - ${i}`);
  if (b.type === 'stats') return [...b.items.map((i) => `  ${i.label.padEnd(17)} ${c.bold(i.value)}${i.note && i.note !== i.value ? `   ${i.note}` : ''}`), ...src];
  if (b.type === 'table') return [...textTable(b.cols, b.rows), ...src];
  if (b.type === 'wins') return [...b.items.flatMap((i) => ['', `  ${c.bold(i.title)}  ${c.dim(`[${i.tags.join(', ')}]`)}`, c.dim(`    ${i.meta}`), `    → ${i.action}`]), '', ...src];
  if (b.type === 'source') return src;
  return []; // charts are for the page
}
const textSection = (s) => ['', c.bold(s.title), ...s.blocks.flatMap(textBlock)];
const toText = (doc) => ['', `${c.bold(doc.title)}  ${doc.meta}`, ...doc.sections.flatMap(textSection), ''].join('\n');

// ---------- Markdown ----------

const md = (s) => String(s).replace(/[\\`*_[\]<>|]/g, '\\$&');

function mdBlock(b) {
  const src = b.source ? ['', `*${md(b.source)}*`] : [];
  if (b.type === 'h') return ['', `### ${md(b.text)}`];
  if (b.type === 'p') return ['', md(b.text)];
  if (b.type === 'list') return ['', ...b.items.map((i) => `- ${md(i)}`)];
  if (b.type === 'stats') return ['', ...b.items.map((i) => `- **${i.label}:** ${md(i.value)}${i.note && i.note !== i.value ? `, ${md(i.note)}` : ''}`), ...src];
  if (b.type === 'table') return ['', `| ${b.cols.map((x) => md(x[0])).join(' | ')} |`, `|${b.cols.map((x) => (x[1] === 'r' ? '---:' : '---')).join('|')}|`, ...b.rows.map((r) => `| ${r.map(md).join(' | ')} |`), ...src];
  if (b.type === 'wins') return ['', ...b.items.flatMap((i) => [`- **${md(i.title)}** (${i.tags.join(', ')})`, `  - ${md(i.meta)}`, `  - Do this: ${md(i.action)}`]), ...src];
  if (b.type === 'source') return src;
  return [];
}
const mdSection = (s) => ['', `## ${s.title}`, ...s.blocks.flatMap(mdBlock)];
const toMarkdown = (doc) => [`# ${md(doc.title)}`, '', md(doc.meta), ...doc.sections.flatMap(mdSection), ''].join('\n');

// ---------- HTML ----------

const e = escapeHtml;

// One line on its own scale. Labels are HTML so they stay readable on a phone;
// each week has a full-height hover strip; the numbers sit in a table below.
function htmlChart(b) {
  const W = 600;
  const HT = 120;
  const top = Math.max(...b.points.map((p) => p.value));
  const max = Math.max(1, top);
  const step = W / (b.points.length - 1);
  const xy = b.points.map((p, i) => [i * step, HT - (p.value / max) * (HT - 8)].map((n) => n.toFixed(1)).join(','));
  const week = (p) => `Week to ${day(p.end)}: ${int(p.value)}`;
  const strips = b.points.map((p, i) => `<rect x="${(i * step - step / 2).toFixed(1)}" y="0" width="${step.toFixed(1)}" height="${HT}"><title>${e(week(p))}</title></rect>`).join('');
  const last = b.points[b.points.length - 1];
  return `<figure><figcaption>${e(b.title)}</figcaption><p class="scale"><span>Highest week: ${int(top)}</span><span>Last week: ${int(last.value)}</span></p>
<svg viewBox="0 0 ${W} ${HT}" preserveAspectRatio="none" role="img" aria-label="${e(`${b.title}. ${week(last)}.`)}"><line class="base" x1="0" y1="${HT}" x2="${W}" y2="${HT}"/><polygon points="0,${HT} ${xy.join(' ')} ${W},${HT}"/><polyline points="${xy.join(' ')}"/><g class="hit">${strips}</g></svg>
<p class="scale"><span>${e(day(b.points[0].end))}</span><span>${e(day(last.end))}</span></p>
<details><summary>Show the numbers</summary>${htmlTable([['Week to', 'l'], ['Count', 'r']], b.points.map((p) => [day(p.end), int(p.value)]))}</details>${htmlSource(b)}</figure>`;
}
const htmlSource = (b) => (b.source ? `<p class="src">${e(b.source)}</p>` : '');
const cls = (t) => (t === 'r' ? ' class="r"' : '');
const htmlTable = (cols, rows) => `<div class="tw"><table><thead><tr>${cols.map((x) => `<th scope="col"${cls(x[1])}>${e(x[0])}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v, i) => (i ? `<td${cls(cols[i][1])}>${e(v)}</td>` : `<th scope="row">${e(v)}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;

function htmlBlock(b) {
  if (b.type === 'h') return `<h3>${e(b.text)}</h3>`;
  if (b.type === 'p') return `<p${b.dim ? ' class="dim"' : ''}>${e(b.text)}</p>`;
  if (b.type === 'list') return `<ul>${b.items.map((i) => `<li>${e(i)}</li>`).join('')}</ul>`;
  if (b.type === 'stats') return `<div class="cats">${b.items.map((i) => `<div class="cat"><span>${e(i.label)}</span><b${/^not enough/.test(i.value) ? ' class="none"' : ''}>${e(i.value)}</b>${i.note && i.note !== i.value ? `<small>${e(i.note)}</small>` : ''}</div>`).join('')}</div>${htmlSource(b)}`;
  if (b.type === 'table') return htmlTable(b.cols, b.rows) + htmlSource(b);
  if (b.type === 'wins') return `<ul>${b.items.map((i) => `<li class="win"><strong>${e(i.title)}</strong> ${i.tags.map((t) => `<span class="tag">${e(t)}</span>`).join(' ')}<p class="where">${e(i.meta)}</p><p class="fix">${e(i.action)}</p></li>`).join('')}</ul>${htmlSource(b)}`;
  if (b.type === 'chart') return htmlChart(b);
  return htmlSource(b);
}

// Same bones as the audit report (lib/report.mjs), on a cool neutral ground.
const CSS = `:root{--bg:#f3f5f5;--ink:#1a1e1d;--ink2:#56605c;--line:#d5dbd9;--card:#fff;--info:#55605b;--ok:#1f6b45}
@media (prefers-color-scheme:dark){:root{--bg:#121413;--ink:#e6ebe9;--ink2:#a3ada9;--line:#2c312f;--card:#1a1d1c;--info:#a3ada9;--ok:#7fd1a4}}
*{box-sizing:border-box}html{scroll-padding-top:64px}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 16px 64px}h1{font-size:1.6rem;margin:0 0 4px}h2{font-size:1.3rem;margin:44px 0 8px}h3{font-size:1.05rem;margin:28px 0 8px}
.meta{color:var(--ink2);margin:0 0 16px;overflow-wrap:anywhere}p{margin:8px 0}.dim,.src{color:var(--ink2);font-size:.9rem}.src{font-size:.8rem;margin:6px 0 16px}
nav{position:sticky;top:0;z-index:1;background:var(--bg);border-bottom:1px solid var(--line);display:flex;gap:4px;overflow-x:auto;padding:6px 0}
nav a{color:var(--ink);text-decoration:none;padding:10px 12px;border-radius:8px;white-space:nowrap}nav a:hover,nav a:focus-visible{background:var(--card);text-decoration:underline}
.cats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:16px 0 0}
.cat{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 12px;display:flex;flex-direction:column}
.cat span,.cat small{color:var(--ink2);font-size:.9rem}.cat b{font-size:1.7rem;line-height:1.3}.cat b.none{font-size:1rem;font-weight:600;line-height:2.2}
ul{list-style:none;padding:0;margin:0}li{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:8px 0;overflow-wrap:anywhere}li p{margin:4px 0}
.where{color:var(--ink2);font-size:.9rem}.fix::before{content:"Do this: ";font-weight:600}.tag{font-size:.75rem;border:1px solid var(--line);color:var(--ink2);border-radius:99px;padding:1px 8px;white-space:nowrap}
.tw{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:8px;margin:8px 0 0}table{border-collapse:collapse;width:100%;font-size:.92rem}
th,td{text-align:left;padding:8px 10px;border-top:1px solid var(--line);font-weight:400;vertical-align:top}thead th{border-top:0;color:var(--ink2);font-size:.82rem;white-space:nowrap}tbody th{min-width:9rem;overflow-wrap:anywhere}
.r{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
figure{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px;margin:16px 0}figcaption{font-weight:600}svg{display:block;width:100%;height:120px}
.scale{display:flex;justify-content:space-between;gap:12px;color:var(--ink2);font-size:.82rem;margin:4px 0}
polyline{fill:none;stroke:var(--ok);stroke-width:2;stroke-linejoin:round;vector-effect:non-scaling-stroke}polygon{fill:var(--ok);opacity:.12}.base{stroke:var(--line);vector-effect:non-scaling-stroke}
.hit rect{fill:transparent}.hit rect:hover{fill:var(--ink);opacity:.12}summary{cursor:pointer;color:var(--ink2);font-size:.9rem;padding:6px 0}details .tw{max-height:260px;overflow:auto}
@media (max-width:480px){th,td{padding:8px 6px}table{font-size:.85rem}thead th{font-size:.74rem}tbody th{min-width:6.5rem}}
@media print{nav{display:none}}`;

function toHtml(doc) {
  const nav = doc.sections.length > 1 ? `<nav aria-label="Parts of this report">${doc.sections.map((s) => `<a href="#${s.id}">${e(s.title)}</a>`).join('')}</nav>` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${e(`${doc.title}: ${doc.meta}`)}</title>
<style>
${CSS}
</style></head><body><main>
<h1>${e(doc.title)}</h1>
<p class="meta">${e(doc.meta)}</p>
${nav}
${doc.sections.map((s) => `<section id="${s.id}"><h2>${e(s.title)}</h2>${s.blocks.map(htmlBlock).join('\n')}</section>`).join('\n')}
</main></body></html>
`;
}

// ---------- exports ----------

function draw(doc, format, data) {
  if (format === 'json') return `${JSON.stringify(data, null, 2)}\n`;
  if (format === 'html') return toHtml(doc);
  if (format === 'md') return toMarkdown(doc);
  if (format === 'text') return toText(doc);
  throw new Error(`format is one of text, md, html, json (got ${format})`);
}

export function renderReport(analysis, { format = 'text' } = {}) {
  return draw(reportDoc(analysis), format, analysis);
}

export function renderSection(analysis, name, { format = 'text' } = {}) {
  const pick = { wins: [winsSection, 'quickWins'], ai: [aiSection, 'ai'] }[name];
  if (!pick) throw new Error(`section is wins or ai (got ${name})`);
  const doc = reportDoc(analysis);
  return draw({ ...doc, sections: [trim(pick[0](analysis))] }, format, analysis[pick[1]]);
}

const IMPACT = { up: 'Visits from Google went up after this date.', down: 'Visits from Google went down after this date. Before changing more, check the Business Profile, calls and bookings.', level: 'Visits from Google stayed about level after this date.' };

export function renderImpact(r, { format = 'text' } = {}) {
  const { before, after } = r.windows;
  const small = r.smallData;
  const src = `${source(before)}, against ${after.days ? range(after) : 'no finished days yet'}`;
  const b = [];
  if (!after.days) b.push(P('There is nothing to compare yet.'));
  else {
    b.push(P(small ? 'There is not enough data to call a trend. Read the counts only.' : IMPACT[r.trend]));
    const row = (label, f, k, text) => [label, f(r.totals.before[k]), f(r.totals.after[k]), text];
    const per = r.perDay ? ' a day' : '';
    const places = r.perDay ? 1 : 0;
    const rows = [
      row('Clicks', int, 'clicks', changeText(r.change.clicks, { small, places, note: per })),
      row('Impressions', int, 'impressions', changeText(r.change.impressions, { small, places, note: per })),
      ...(small ? [] : [row('Click rate', pct, 'ctr', r.change.ctr.abs == null ? 'no earlier number' : `${plus(r.change.ctr.abs * 100, 1)} points`)]),
      row('Average position', one, 'position', small ? NOT_ENOUGH : placesText(r.change.position)),
    ];
    b.push(TABLE([['', 'l'], [`Before (${plural(before.days, 'day')})`, 'r'], [`After (${plural(after.days, 'day')})`, 'r'], ['Change', 'r']], rows, src));
    if (!small) {
      for (const [title, label, field, m] of [['Pages that changed most', 'Page', 'page', r.pages], ['Searches that changed most', 'Search', 'query', r.queries]]) {
        const rowsM = moverRows(m.clicks.up, m.clicks.down, field, (v) => (field === 'page' ? shortPage(v, v) : v));
        const cols = [[label, 'l'], ['Before', 'r'], ['After', 'r'], [r.perDay ? 'Change, length evened out' : 'Change', 'r']];
        b.push(H(title), rowsM.length ? TABLE(cols, rowsM, src) : P(`None changed by more than ordinary ups and downs (at least ${LIMITS.moverClicks} clicks).`));
      }
    }
  }
  if (r.warnings.length) b.push(H('Read this with care'), LIST(r.warnings));
  const doc = { title: `Before and after ${day(r.since)}`, meta: `${r.page ? `page ${r.page}` : 'whole site'} · ${plural(r.days, 'day')} each side asked for`, sections: [trim({ id: 'impact', title: 'What changed', blocks: b })] };
  return draw(doc, format, r);
}
