import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, analyzeImpact, headline } from '../lib/gsc/analyze.mjs';
import { renderImpact, renderReport, renderSection, weekly } from '../lib/gsc/report.mjs';

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/gsc/snapshot-${name}.json`, import.meta.url), 'utf8'));
const FACTS = { name: 'Stillwater Movement Studio', locality: 'Fernhollow', region: 'TX', areaServed: ['Cedar Mill'] };
const empty = () => {
  const s = load('full');
  for (const set of Object.values(s.sets)) set.rows = [];
  return { ...s, sitemaps: [], inspections: null };
};
const FORMATS = ['text', 'md', 'html', 'json'];
const bodyText = (html) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ');

test('every format renders on a full, a tiny, an empty and a failed snapshot', () => {
  const failed = empty();
  for (const set of Object.values(failed.sets)) set.error = 'HTTP 500';
  failed.sitemaps = null;
  const bare = { version: 1, client: null, siteUrl: 'sc-domain:example.com', windows: {}, sets: {} };
  for (const s of [load('full'), load('small'), empty(), failed, bare]) {
    const a = analyze(s, { facts: FACTS });
    assert.ok(headline(a).length >= 2);
    for (const format of FORMATS) {
      for (const out of [renderReport(a, { format }), renderSection(a, 'wins', { format }), renderSection(a, 'ai', { format })]) {
        assert.ok(format === 'json' || out.length > 20);
        if (format === 'json') JSON.parse(out);
        else assert.ok(!/undefined|NaN|\[object|Infinity|\bnull\b/.test(out), format);
      }
    }
  }
  assert.throws(() => renderReport(analyze(empty()), { format: 'pdf' }), /format/);
  assert.throws(() => renderSection(analyze(empty()), 'pages'), /section/);
});

test('the numbers and their source reach every readable format', () => {
  const a = analyze(load('full'), { facts: FACTS });
  for (const out of [renderReport(a), renderReport(a, { format: 'md' }), bodyText(renderReport(a, { format: 'html' }))]) {
    for (const part of ['+40 (+50%), was 80', '2,400', '30 of 120 clicks (25%)', 'evening stretch class fernhollow', '6 of 120 clicks (5.0%)', 'Source: Google Search Console, web search, Nov 27 to Dec 24, 2026']) assert.ok(out.includes(part), part);
  }
});

test('every number block carries a source line with dates', () => {
  const html = renderReport(analyze(load('full'), { facts: FACTS }), { format: 'html' });
  const blocks = html.match(/<\/table><\/div>(?!<\/details>)|<\/svg>|<div class="cats">/g).length;
  const sources = html.match(/<p class="src">Source: [^<]*20\d\d/g).length;
  assert.ok(sources >= blocks, `${sources} sources for ${blocks} blocks`);
});

test('the AI section has no position and no searches', () => {
  const a = analyze(load('full'), { facts: FACTS });
  for (const format of ['text', 'md', 'html']) {
    const out = renderSection(a, 'ai', { format });
    const text = format === 'html' ? bodyText(out) : out;
    assert.ok(!/position/i.test(text), format);
    for (const q of a.keywords.top) assert.ok(!text.includes(q.query), q.query);
    assert.match(text, /already inside the totals/);
  }
});

test('the tiny site reads "not enough data" and shows no percentage at all', () => {
  const a = analyze(load('small'));
  for (const format of ['text', 'md', 'html']) {
    const out = renderReport(a, { format });
    const text = format === 'html' ? bodyText(out) : out;
    assert.match(text, /not enough data/);
    assert.ok(!/\d\s*%/.test(text), format);
    assert.ok(!/rough guess/.test(text));
  }
});

test('the HTML is one self-contained file in the house look', () => {
  const html = renderReport(analyze(load('full'), { facts: FACTS }), { format: 'html' });
  for (const [, url] of html.matchAll(/(?:src|href)\s*=\s*"([^"]*)"/g)) assert.match(url, /^#[a-z]+$/);
  assert.ok(!/<script|<link|<img|<iframe|@import|url\(/i.test(html));
  for (const id of ['overview', 'keywords', 'wins', 'pages', 'ai', 'index']) assert.ok(html.includes(`href="#${id}"`) && html.includes(`<section id="${id}">`), id);
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.ok(!/georgia|times|garamond|(?<!sans-)serif/i.test(css), 'no serif face');
  assert.ok(!/[✨✦✧★]|&#10024;/u.test(html), 'no sparkles');
  assert.ok(!/>\s*0[1-9]\s*</.test(html), 'no 01 / 02 rows');
  // A cream ground or brown ink has clearly more red than blue.
  for (const [, name, r, g, b] of css.matchAll(/--(bg|ink|ink2|card):#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/g)) assert.ok(parseInt(r, 16) <= parseInt(b, 16) + 1, `--${name} is warm`);
  assert.match(html, /name="viewport"/);
  assert.match(html, /noindex/);
});

test('a hostile search cannot break out of the page or the table', () => {
  const s = load('full');
  s.sets['queries.current'].rows[0].keys[0] = '<img src=x onerror=alert(1)> | a "b"';
  const a = analyze(s);
  assert.ok(!renderReport(a, { format: 'html' }).includes('<img'));
  assert.ok(renderReport(a, { format: 'md' }).includes('\\<img src=x onerror=alert(1)\\> \\| a'));
});

test('house wording: no promise, no em dash', () => {
  const a = analyze(load('full'), { facts: FACTS });
  const text = renderReport(a, { format: 'md' });
  assert.ok(!/guarantee|will rank|rank #?1|semrush|ahrefs|—/i.test(text));
  assert.match(text, /no competitor, search\\?-volume or backlink data/);
});

test('weekly sums whole weeks and fills the days Google leaves out', () => {
  const daily = [{ date: '2026-12-01', clicks: 9 }, { date: '2026-12-04', clicks: 1 }, { date: '2026-12-17', clicks: 2 }, { date: '2026-12-18', clicks: 5 }, { date: '2026-12-24', clicks: 3 }];
  assert.deepEqual(weekly(daily, '2026-12-24', 'clicks'), [{ end: '2026-12-10', value: 1 }, { end: '2026-12-17', value: 2 }, { end: '2026-12-24', value: 8 }]);
  assert.deepEqual(weekly([], '2026-12-24', 'clicks'), []);
});

test('renderImpact renders every format, and handles tiny and unfinished windows', () => {
  const row = (keys, clicks, impressions) => ({ keys, clicks, impressions, ctr: 0, position: 9 });
  const side = (start, end, n) => ({ window: { start, end }, totals: [row([], n, n * 20)], pages: [row(['https://example.com/a/'], n, n * 20)], queries: [row(['sound bath'], n, n * 20)] });
  const run = (after, nb, na) => analyzeImpact({ since: '2026-11-27', days: 28, page: '/a/', before: side('2026-10-30', '2026-11-26', nb), after: side('2026-11-27', after, na) });
  const cases = { equal: run('2026-12-24', 80, 120), short: run('2026-12-05', 80, 40), tiny: run('2026-12-24', 1, 2), none: run('2026-11-26', 80, 0) };
  for (const [name, r] of Object.entries(cases)) {
    for (const format of FORMATS) assert.ok(!/undefined|NaN|\[object/.test(renderImpact(r, { format })), `${name} ${format}`);
  }
  assert.match(renderImpact(cases.equal), /\+40 \(\+50%\)/);
  assert.match(renderImpact(cases.short), /a day/);
  assert.match(renderImpact(cases.tiny), /not enough data/);
  assert.ok(!/\d%/.test(renderImpact(cases.tiny)));
  assert.match(renderImpact(cases.none), /nothing to compare yet/);
});

const readable = (s) => ['text', 'md', 'html'].map((format) => {
  const out = renderReport(analyze(s, { facts: FACTS }), { format });
  return format === 'html' ? bodyText(out) : out;
});

test('too little in the earlier window: plain counts, no change in percent, no direction, no movers', () => {
  const thin = load('full');
  Object.assign(thin.sets['totals.current'].rows[0], { clicks: 31, impressions: 400 });
  Object.assign(thin.sets['totals.previous'].rows[0], { clicks: 2, impressions: 30 });
  const partial = load('full');
  partial.sets['daily.long'].rows = partial.sets['daily.long'].rows.filter((r) => r.keys[0] >= '2026-11-20');
  for (const [s, was] of [[thin, 'was 2'], [partial, 'was 80']]) {
    for (const text of readable(s)) {
      assert.match(text, /not enough to compare/);
      assert.ok(text.includes(was));
      // No change is given in percent or in points…
      assert.ok(!/[+\-−–]\s?[\d.,]+\s*%|\d points?\b/.test(text), text.match(/.{40}([+\-−–]\s?[\d.,]+\s*%|\d points?\b)/)?.[0]);
      // …but the click rate of the current dates is a fair number on its own.
      assert.match(text, /Click rate\W+\d+(\.\d+)?%/);
      assert.ok(!/are (up|down|about level)|Biggest changes|Newly listed|No longer listed/.test(text));
    }
  }
});

test('a set that failed is "could not be read", never "no data"', () => {
  const s = load('full');
  for (const name of ['queries.current', 'pages.current', 'queryPages.current']) Object.assign(s.sets[name], { rows: [], complete: false, error: 'HTTP 500' });
  for (const text of readable(s)) {
    assert.ok(text.match(/could not be read from Google this time/g).length >= 4); // keywords, local, wins, pages
    assert.ok(!/lists no searches|showed no pages|No listed search|not enough data for a quick win/.test(text));
  }
  assert.ok(!/0 searches/.test(headline(analyze(s)).join('\n')));
  const onlyPages = load('full');
  Object.assign(onlyPages.sets['queryPages.current'], { rows: [], error: 'HTTP 500' });
  assert.ok(!/no page listed/.test(renderSection(analyze(onlyPages), 'wins')));
});

test('pages whose check failed are not counted as checked', () => {
  for (const text of readable(load('full'))) assert.match(text, /1 of 2 checked pages is in Google\. 1 page could not be checked/);
  const s = load('full');
  s.inspections = s.inspections.map((x) => ({ url: x.url, result: null, error: 'timeout' }));
  for (const text of readable(s)) assert.match(text, /None of the 3 pages could be checked/);
});
