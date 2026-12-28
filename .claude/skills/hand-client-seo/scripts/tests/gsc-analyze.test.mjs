import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, analyzeImpact, benchmarkCtr, headline, pageKey, wordCheck } from '../lib/gsc/analyze.mjs';

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/gsc/snapshot-${name}.json`, import.meta.url), 'utf8'));
const FACTS = { name: 'Stillwater Movement Studio', locality: 'Fernhollow', region: 'TX', areaServed: ['Cedar Mill'] };
const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-9, `${msg || ''} ${actual} is not ${expected}`);
const row = (keys, clicks, impressions, position) => ({ keys, clicks, impressions, ctr: impressions ? clicks / impressions : 0, ...(position == null ? {} : { position }) });

test('overview: 120 and 2,400 against 80 and 2,000', () => {
  const o = analyze(load('full'), { facts: FACTS }).overview;
  assert.deepEqual(o.change.clicks, { abs: 40, pct: 0.5 }); // (120 - 80) / 80
  assert.deepEqual(o.change.impressions, { abs: 400, pct: 0.2 }); // (2400 - 2000) / 2000
  near(o.current.ctr, 0.05); // 120 / 2400
  near(o.change.ctr.abs, 0.01); // 5% - 4%
  near(o.change.position.abs, -1.8); // 14.2 - 16
  assert.equal(o.change.position.pct, null);
  assert.equal(o.trend, 'up');
  assert.equal(o.branded.available, false);
  assert.deepEqual(o.devices.map((d) => d.device), ['mobile', 'desktop', 'tablet']);
});

test('percent change is null when the earlier value is 0', () => {
  const s = load('full');
  s.sets['totals.previous'].rows = [];
  assert.deepEqual(analyze(s).overview.change.clicks, { abs: 120, pct: null });
  assert.equal(analyze(s).overview.previous.position, null);
});

test('hidden searches: the listed rows hold 90 of 120 clicks and 1,800 of 2,400 impressions', () => {
  const s = load('full');
  const add = (k) => s.sets['queries.current'].rows.reduce((n, r) => n + r[k], 0);
  assert.deepEqual([add('clicks'), add('impressions')], [90, 1800]);
  assert.deepEqual(analyze(s).keywords.hidden, { clicks: 30, clickShare: 0.25, impressions: 600, impressionShare: 0.25 });
});

test('new and lost searches, and none claimed when the other list is unknown or cut off', () => {
  const s = load('full');
  const k = analyze(s).keywords;
  assert.equal(k.total, 40);
  assert.deepEqual(k.new.map((q) => q.query).sort(), ['calm evening class', 'sound bath gift card', 'sound healing cedar mill', 'tuesday stretch class', 'where to try a sound bath', 'who runs stillwater studio']);
  assert.deepEqual(k.lost.map((q) => q.query), ['winter stretch workshop', 'free breathwork pdf']);
  s.sets['queries.previous'].complete = false;
  assert.equal(analyze(s).keywords.new.length, 0);
  s.sets['queries.previous'] = { ...s.sets['queries.previous'], rows: [], complete: false, error: 'quota' };
  const failed = analyze(s);
  assert.deepEqual([failed.keywords.new.length, failed.keywords.lost.length, failed.movers.queries, failed.keywords.top[0].change], [0, 0, null, null]);
  assert.ok(failed.warnings.some((w) => /queries\.previous/.test(w)));
});

test('the first quick win is the 300-impression search at position 8', () => {
  const [first, ...rest] = analyze(load('full'), { facts: FACTS }).quickWins;
  assert.equal(first.query, 'evening stretch class fernhollow');
  assert.equal(first.page, 'https://example.com/classes/');
  // position 8 usually gets 3%: 9 of 300. It got 3, under half of that.
  assert.deepEqual(first.kinds, ['striking', 'weakCtr']);
  near(first.estimatedExtraClicks, 30); // five places up is position 3: 11% of 300 = 33, less the 3 it has
  assert.ok(rest.every((w) => w.estimatedExtraClicks > 0 && w.estimatedExtraClicks <= 30));
  const breath = rest.find((w) => w.query === 'what is breathwork');
  assert.deepEqual(breath.kinds, ['striking', 'noClicks']);
  near(breath.estimatedExtraClicks, 3.2); // position 7 gets 4% of 80
  assert.match(rest.find((w) => w.query === 'breathwork near me').action, /Business Profile/);
});

test('a small site gets a lower floor for quick wins, never under 3 impressions', () => {
  const s = load('full');
  assert.equal(analyze(s).quickWinsFloor, 10);
  s.sets['queries.current'].rows = [row(['a one'], 0, 1, 8), row(['b two'], 0, 2, 8), row(['c three'], 0, 2, 8), row(['d four'], 0, 5, 8)];
  const a = analyze(s);
  assert.equal(a.quickWinsFloor, 5);
  assert.deepEqual(a.quickWins.map((w) => w.query), ['d four']);
  s.sets['queries.current'].rows = [row(['a one'], 0, 1, 8)];
  assert.equal(analyze(s).quickWinsFloor, 3);
});

test('a quick win from a handful of impressions is a hint, and is not handed out as a next step', () => {
  const s = load('small');
  s.sets['queries.current'].rows = [row(['made-up name website'], 0, 3, 6.7), row(['stretching class'], 0, 1, 9)];
  s.sets['queryPages.current'].rows = [row(['made-up name website', 'https://example.com/about/'], 0, 3, 6.7)];
  const a = analyze(s);
  assert.deepEqual(a.quickWins.map((w) => [w.query, w.impressions, w.thin]), [['made-up name website', 3, true]]);
  assert.ok(!a.nextSteps.some((x) => x.includes('made-up name website')), 'a hint is not an instruction');
  assert.ok(a.nextSteps.some((x) => /hints worth a look, not findings/.test(x)));
  assert.match(headline(a).join('\n'), /A hint, not yet a finding \(3 impressions\)/);
  // The full fixture's first win has 300 impressions: a finding, and it leads the next steps.
  const full = analyze(load('full'), { facts: FACTS });
  assert.equal(full.quickWins[0].thin, false);
  assert.ok(full.nextSteps.includes(full.quickWins[0].action));
  assert.match(headline(full).join('\n'), /First quick win:/);
});

test('with an audit, the win says which parts of the page miss the words', () => {
  const audit = { pages: [
    { url: 'https://www.example.com/classes', status: 200, indexable: true, title: 'Evening stretch classes', h1: ['Stretch class, evenings'], description: 'Evening stretch class in Fernhollow.' },
    { url: 'https://example.com/workshops/', status: 200, indexable: true },
    { url: 'https://example.com/thanks/', status: 200, indexable: false },
    { url: 'https://elsewhere.example.org/', status: 200, indexable: true },
  ] };
  const a = analyze(load('full'), { audit });
  assert.deepEqual([a.quickWins[0].words.title, a.quickWins[0].words.h1, a.quickWins[0].words.description], [false, false, true]);
  assert.deepEqual(a.quickWins[0].words.missing.title, ['fernhollow']);
  assert.match(a.quickWins[0].action, /into the title and main heading of \/classes\//);
  assert.deepEqual(a.pages.neverShown, ['https://example.com/workshops/']);
  assert.equal(wordCheck('near me', audit.pages[0]), null);
  const none = load('full');
  none.inspections = null;
  assert.equal(analyze(none).pages.neverShown, null, 'unknown is not "none"');
});

test('pages: tagged links fold into their page; shown but not clicked', () => {
  const p = analyze(load('full')).pages;
  assert.equal(p.total, 8);
  const classes = p.top.find((x) => x.page === 'https://example.com/classes/');
  assert.deepEqual([classes.clicks, classes.impressions, classes.change.clicks.abs], [22, 670, 6]); // 20+2, 640+30, 22-16
  near(classes.position, (12 * 640 + 9 * 30) / 670);
  assert.deepEqual(p.noClicks.map((x) => x.page), ['https://example.com/about/', 'https://example.com/visit/']);
  assert.equal(pageKey('https://www.example.com/a/?utm_source=x&b=1#c'), 'example.com/a?b=1');
});

test('movers leave out changes too small to mean anything', () => {
  const m = analyze(load('full')).movers;
  assert.deepEqual(m.queries.clicks.up.map((r) => [r.query, r.change]), [['sound bath fernhollow', 11]]); // 30 against 22 is noise
  assert.deepEqual(m.queries.clicks.down.map((r) => [r.query, r.change]), [['wellness studio near me', -7], ['winter stretch workshop', -5]]);
  assert.equal(m.queries.position.better[0].query, 'sound bath fernhollow');
  assert.deepEqual(m.queries.position.worse.map((r) => r.query), ['wellness studio near me']);
  assert.deepEqual(m.pages.clicks.up.map((r) => r.page), ['https://example.com/sound-bath/']);
});

test('AI: 6 of 120 clicks, 10% of impressions, no position, never added to totals', () => {
  const s = load('full');
  const a = analyze(s);
  near(a.ai.shareOfClicks, 0.05);
  near(a.ai.shareOfImpressions, 0.1);
  near(a.ai.current.ctr, 0.025);
  assert.deepEqual([a.ai.previous.clicks, a.ai.change.clicks.abs], [4, 2]);
  assert.equal(a.ai.smallData, true);
  assert.deepEqual([a.overview.current.clicks, a.overview.current.impressions], [120, 2400]);
  assert.ok(!/position|query|queries/i.test(JSON.stringify(a.ai)));
  for (const k of Object.keys(s.sets)) if (k.startsWith('ai.')) s.sets[k].rows = [];
  const without = analyze(s);
  assert.deepEqual(without.overview, a.overview);
  assert.equal(without.ai.available, false);
  assert.match(without.ai.reason, /not a fault/);
  s.sets['ai.totals.current'].error = 'HTTP 500';
  assert.match(analyze(s).ai.reason, /could not be read/);
});

test('AI: an earlier window from before the AI data began is not compared', () => {
  const s = load('full');
  s.windows.aiStart = '2026-11-10';
  const { ai } = analyze(s);
  assert.equal(ai.change, null);
  assert.match(ai.comparisonNote, /Nov 10, 2026/);
});

test('one search has two pages competing; tagged copies and brand searches do not count', () => {
  const s = load('full');
  const c = analyze(s, { facts: FACTS }).cannibalization;
  assert.equal(c.length, 1);
  assert.equal(c[0].query, 'gentle movement class');
  assert.deepEqual(c[0].pages.map((p) => [p.page, p.clicks, p.impressions, p.share]), [['https://example.com/classes/', 2, 60, 0.6], ['https://example.com/gentle-movement/', 1, 40, 0.4]]);
  s.sets['queryPages.current'].rows.push(row(['stillwater movement studio', 'https://example.com/about/'], 2, 50, 2));
  assert.equal(analyze(s, { facts: FACTS }).cannibalization.length, 1);
});

test('local searches use confirmed places; a state code that is a word is not a place', () => {
  const s = load('full');
  const l = analyze(s, { facts: FACTS }).local;
  // 8 name Fernhollow, 3 Cedar Mill, 3 say near me
  assert.deepEqual([l.count, l.placeCount, l.nearMeCount], [14, 11, 3]);
  assert.deepEqual([l.clicks, l.impressions], [48, 947]);
  near(l.shareOfImpressions, 947 / 1800);
  const unknown = analyze(s).local;
  assert.deepEqual([unknown.placesKnown, unknown.count], [false, 3]);
  const wordy = analyze(s, { facts: { region: 'IN' } }).local;
  assert.deepEqual([wordy.places, wordy.count], [['indiana'], 3]);
  assert.equal(analyze(s, { facts: { facts: FACTS, sources: {} } }).local.count, 14, 'gatherFacts() output works as it is');
});

test('questions are searches that start with a question word', () => {
  assert.deepEqual(analyze(load('full')).questions.map((q) => q.query), ['how long is a sound bath', 'where to try a sound bath', 'what is breathwork', 'is breathwork safe', 'can you do breathwork every day', 'does stretching help balance', 'who runs stillwater studio']);
});

test('index and sitemaps', () => {
  const a = analyze(load('full'));
  assert.deepEqual([a.index.total, a.index.indexed, a.index.errors, a.index.problems.length], [3, 1, 1, 1]);
  assert.match(a.index.problems[0].problems.join(' '), /treats https:\/\/example\.com\/classes\/ as the main address/);
  assert.deepEqual([a.sitemaps.items[0].warnings, a.sitemaps.items[0].errors, a.sitemaps.items[0].submitted], [2, 0, 9]);
  assert.equal(analyze(load('small')).index.checked, false);
  assert.equal(analyze({ ...load('small'), sitemaps: null }).sitemaps.available, false);
});

test('a ranking update inside either window is named', () => {
  const updates = [{ name: 'Example core update', begin: '2026-11-10', end: '2026-11-24' }, { name: 'Old update', begin: '2026-01-01', end: '2026-01-09' }];
  const a = analyze(load('full'), { updates });
  assert.equal(a.warnings.filter((w) => /Example core update \(Nov 10, 2026 to Nov 24, 2026\) overlaps the earlier dates/.test(w)).length, 1);
  assert.ok(!a.warnings.some((w) => /Old update/.test(w)));
  assert.ok(headline(a).some((l) => /Example core update/.test(l)));
});

test('the tiny site is smallData and gets no trend', () => {
  const a = analyze(load('small'));
  assert.equal(a.smallData, true);
  assert.equal(a.overview.trend, null);
  assert.equal(a.ai.available, false);
  assert.ok(a.warnings.some((w) => /too few/.test(w)));
  assert.ok(a.warnings.some((w) => /before Nov 5, 2026/.test(w)));
});

test('headline is 3 to 6 plain lines', () => {
  for (const name of ['full', 'small']) {
    const lines = headline(analyze(load(name)));
    assert.ok(lines.length >= 3 && lines.length <= 6);
    assert.ok(lines.every((l) => typeof l === 'string' && !/undefined|NaN|null/.test(l)));
  }
  assert.match(headline(analyze(load('full')))[1], /120 clicks from 2,400 impressions \(clicks up 40, impressions up 400/);
  assert.ok(!/%/.test(headline(analyze(load('small'))).join('\n')));
});

test('analyze does not change the snapshot, and control characters in a search are dropped', () => {
  const s = load('full');
  s.sets['queries.current'].rows[0].keys[0] = '\u001b[31mred\u0007 search';
  const copy = structuredClone(s);
  assert.equal(analyze(s).keywords.top[0].query, '[31mred search');
  assert.deepEqual(s, copy);
});

test('the click rate curve falls all the way down', () => {
  assert.equal(benchmarkCtr(1), 0.28);
  near(benchmarkCtr(8), 0.03);
  near(benchmarkCtr(1.5), 0.215);
  for (let p = 1; p < 60; p += 0.5) assert.ok(benchmarkCtr(p + 0.5) <= benchmarkCtr(p));
});

const side = (start, end, clicks, impressions, page, query) => ({ window: { start, end }, totals: [row([], clicks, impressions, 10)], pages: [row(['https://example.com/a/'], page, impressions, 10)], queries: [row(['sound bath'], query, impressions, 10)] });

test('impact: equal windows compare counts', () => {
  const r = analyzeImpact({ since: '2026-11-27', days: 28, before: side('2026-10-30', '2026-11-26', 80, 2000, 10, 5), after: side('2026-11-27', '2026-12-24', 120, 2400, 30, 6), updates: [{ name: 'Example spam update', begin: '2026-12-08', end: '2026-12-09' }] });
  assert.equal(r.perDay, false);
  assert.deepEqual(r.change.clicks, { abs: 40, pct: 0.5 });
  assert.equal(r.trend, 'up');
  assert.deepEqual(r.pages.clicks.up.map((p) => p.change), [20]);
  assert.equal(r.queries.clicks.up.length, 0);
  assert.ok(r.warnings.some((w) => /Example spam update/.test(w)));
  assert.ok(r.warnings.some((w) => /does not prove/.test(w)));
});

test('impact: a shorter side is compared per day; no finished days gives no change', () => {
  const r = analyzeImpact({ since: '2026-12-11', days: 28, before: side('2026-11-13', '2026-12-10', 112, 2800, 56, 5), after: side('2026-12-11', '2026-12-24', 56, 1400, 28, 6) });
  assert.equal(r.perDay, true);
  assert.deepEqual(r.change.clicks, { abs: 0, pct: 0 }); // 4 a day on both sides
  assert.equal(r.trend, 'level');
  assert.equal(r.pages.clicks.down.length, 0);
  const none = analyzeImpact({ since: '2026-12-26', days: 28, before: side('2026-11-28', '2026-12-25', 80, 2000, 1, 1), after: { window: { start: '2026-12-26', end: '2026-12-24' }, totals: [], pages: [], queries: [] } });
  assert.equal(none.change, null);
  assert.ok(none.warnings.some((w) => /no finished numbers/.test(w)));
});

const thin = () => {
  const s = load('full');
  s.sets['totals.current'].rows = [row([], 31, 400, 12)];
  s.sets['totals.previous'].rows = [row([], 2, 30, 20)];
  return s;
};
// Google first showed the site inside the earlier window.
const partial = () => {
  const s = load('full');
  s.sets['daily.long'].rows = s.sets['daily.long'].rows.filter((r) => r.keys[0] >= '2026-11-20');
  return s;
};

test('an earlier window that is too thin or only partly covered is not compared', () => {
  for (const [name, s] of [['thin', thin()], ['partial', partial()]]) {
    const a = analyze(s);
    assert.deepEqual([a.comparable, a.overview.trend, a.movers.queries, a.movers.pages], [false, null, null, null], name);
    assert.deepEqual([a.overview.change.clicks.pct, a.overview.change.impressions.pct], [null, null], name);
    assert.deepEqual([a.keywords.new, a.keywords.lost, a.keywords.top[0].change, a.pages.top[0].change], [[], [], null, null], name);
    assert.match(headline(a).join('\n'), /not enough to compare/, name);
    assert.ok(!/\b(up|down) \d/.test(headline(a).join('\n')), name);
    assert.ok(!a.nextSteps.some((x) => /Visits from Google fell/.test(x)), name);
  }
  assert.equal(analyze(load('full')).comparable, true);
  assert.equal(analyze(partial()).ai.previous, null, 'the AI numbers share the gap');
});

test('a short history that was pulled on purpose does not make the earlier window partial', () => {
  const s = partial();
  s.windows.long.start = '2026-11-20'; // --months=1
  assert.equal(analyze(s).comparable, true);
});

test('a big fall is still called: only the earlier window needs the floor', () => {
  const s = load('full');
  s.sets['totals.current'].rows = [row([], 2, 300, 20)];
  assert.equal(analyze(s).overview.trend, 'down');
});

test('quick wins stop at position 20', () => {
  const s = load('full');
  s.sets['queries.current'].rows.push(row(['stretching'], 0, 60, 46), row(['gentle stretching'], 0, 60, 2));
  const wins = analyze(s).quickWins;
  assert.ok(wins.every((w) => w.position <= 20));
  assert.ok(wins.some((w) => w.query === 'gentle stretching'));
});

test('AI: no rows now but some before is "no numbers", never zero', () => {
  const s = load('full');
  s.sets['ai.totals.current'].rows = [];
  const { ai } = analyze(s);
  assert.equal(ai.available, false);
  assert.match(ai.reason, /no AI answer numbers for these dates.*4 clicks/);
  assert.ok(!/\b0\b/.test(ai.reason));
});

test('AI: an earlier window that is too thin gives counts, never a percentage, even in the data', () => {
  const s = load('full'); // the site as a whole compares fairly: 80 clicks then 120
  Object.assign(s.sets['ai.totals.previous'].rows[0], { clicks: 2, impressions: 40 });
  Object.assign(s.sets['ai.totals.current'].rows[0], { clicks: 31, impressions: 400 });
  const a = analyze(s);
  assert.equal(a.comparable, true);
  assert.deepEqual(a.ai.change.clicks, { abs: 29, pct: null }); // not "+1,450%"
  assert.equal(a.ai.change.impressions.pct, null);
  assert.equal(a.ai.smallData, true);
});

test('notes saved with the snapshot are among the warnings', () => {
  const s = load('full');
  s.notes = ['The property also counts pages that are not part of https://example.com/a/'];
  assert.ok(analyze(s).warnings.includes(s.notes[0]));
  const r = analyzeImpact({ since: '2026-11-27', days: 28, before: side('2026-10-30', '2026-11-26', 80, 2000, 10, 5), after: side('2026-11-27', '2026-12-24', 120, 2400, 30, 6), notes: s.notes });
  assert.ok(r.warnings.includes(s.notes[0]));
});

test('impact: a thin earlier side gives counts only', () => {
  const r = analyzeImpact({ since: '2026-11-27', days: 28, before: side('2026-10-30', '2026-11-26', 2, 30, 2, 1), after: side('2026-11-27', '2026-12-24', 31, 400, 31, 12) });
  assert.deepEqual([r.smallData, r.trend, r.change.clicks.pct], [true, null, null]);
  assert.deepEqual([r.pages.clicks.up, r.queries.clicks.up], [[], []]);
});
