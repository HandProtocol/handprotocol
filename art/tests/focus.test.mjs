// The day's focus: the pencil note, the colour map order, the progress strip and the timelapse
// player's helpers, and the fresh and dry pools in the painting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPainter } from '../public/js/paint.js';
import { focusStrength, focusNote, deltaText, topChanges, plural, changedOf, poolKind, mapOrder, weekFocus, nameForSlug } from '../public/js/state.js';
import { cleanChanges, changesOf, entryFor, cleanEntry } from '../public/js/days.js';
import { stripColumns, columnHeight, activeProjects, frameOptions, frameAt, DAYS_PER_SECOND } from '../public/js/progress.js';

const day = {
  learn: { added: 1240, removed: 0, commits: 3 },
  kohsi: { added: 300, removed: 10, commits: 2 },
  arva: { added: 90, removed: 0, commits: 1 },
  hand: { added: 5, removed: 0, commits: 1 },
  governance: { added: 0, removed: 0, commits: 1 },
};
const names = { learn: 'Learn with HAND', kohsi: 'Kohsi', arva: 'Arva', 'private-work': 'private work' };

test('focus strength is a log scale of lines changed, 0 to 1', () => {
  assert.equal(focusStrength(0), 0);
  assert.equal(focusStrength(0, 2), 0.12, 'commits that changed no counted line: just damp');
  assert.ok(Math.abs(focusStrength(10) - 0.3) < 0.03);
  assert.ok(focusStrength(100) > focusStrength(10) && focusStrength(1000) > focusStrength(100));
  assert.equal(focusStrength(3000), 1);
  assert.equal(focusStrength(1e7), 1);
});

test('deltas, plurals and changed lines', () => {
  assert.equal(deltaText(1240, 0), '+1,240');
  assert.equal(deltaText(1877, 4601), '+1,877 −4,601');
  assert.equal(deltaText(0, 30), '−30');
  assert.equal(deltaText(0, 0), '');
  assert.equal(plural(1, 'project'), '1 project');
  assert.equal(plural(26, 'project'), '26 projects');
  assert.equal(plural(2117, 'commit'), '2,117 commits');
  assert.equal(changedOf([3, 4]), 7);
  assert.equal(changedOf({ added: 3, removed: 4 }), 7);
  assert.equal(changedOf(undefined), 0);
});

test('the pencil note: top three by lines changed, today or a past day, or a quiet day', () => {
  assert.deepEqual(topChanges(day).map(x => x.slug), ['learn', 'kohsi', 'arva']);
  assert.equal(focusNote('2026-12-12', day, names, { today: true }), 'Today: Learn with HAND +1,240 · Kohsi +300 −10 · Arva +90');
  assert.equal(focusNote('2026-03-03', day, names), 'On 3 March 2026: Learn with HAND +1,240 · Kohsi +300 −10 · Arva +90');
  assert.equal(focusNote('2026-03-03', {}, names), 'A quiet day.');
  assert.equal(focusNote('2026-03-03', { governance: day.governance }, names), 'A quiet day.', 'commits with no counted line are quiet');
  // The private pool is said as its group, a slug with no pool still gets a name.
  assert.equal(focusNote('2026-03-04', { 'private-work': { added: 9, removed: 0 }, develop: { added: 2, removed: 1 } }, names), 'On 4 March 2026: private work +9 · Develop +2 −1');
  assert.equal(nameForSlug('three-hands-healing'), 'Three hands healing');
});

test('the colour map: named projects by size, then the demo sites, private work and earlier work', () => {
  const folders = [
    { slug: 'earlier-work', name: 'earlier work', lines: 900, group: 'legacy', memberCount: 3 },
    { slug: 'private-work', name: 'private work', lines: 800, group: 'private' },
    { slug: 'demo-sites', name: '223 demo sites', lines: 700, memberCount: 223 },
    { slug: 'yuhm', name: 'yuhm', lines: 50 },
    { slug: 'kohsi', name: 'Kohsi', lines: 500, visibility: 'private' },
  ];
  assert.deepEqual(folders.map(poolKind), ['legacy', 'private', 'sites', 'named', 'named']);
  assert.deepEqual(mapOrder(folders).map(f => f.slug), ['kohsi', 'yuhm', 'demo-sites', 'private-work', 'earlier-work']);
});

test('the week\'s focus sums the seven days ending on the last', () => {
  const days = [
    { date: '2026-12-12', changes: { learn: [100, 0], kohsi: [10, 0] } },
    { date: '2026-12-08', changes: { kohsi: [200, 0] } },
    { date: '2026-12-06', changes: { arva: [50, 0] } },
    { date: '2026-12-05', changes: { arva: [9999, 0] } }, // eight days back: outside the week
    { date: '2026-12-10' },
  ];
  assert.deepEqual(weekFocus(days, '2026-12-12'), ['kohsi', 'learn', 'arva']);
  assert.deepEqual(weekFocus(days, '2026-12-12', 1), ['kohsi']);
  assert.deepEqual(weekFocus([], '2026-12-12'), []);
  assert.deepEqual(weekFocus(days, null), []);
});

test('a day entry carries its changed lines, checked like everything else in the index', () => {
  assert.deepEqual(changesOf(day), { learn: [1240, 0], kohsi: [300, 10], arva: [90, 0], hand: [5, 0] });
  assert.deepEqual(cleanChanges({ b: [1, 2], a: [0, 3] }), { a: [0, 3], b: [1, 2] });
  for (const bad of [null, [], { 'Bad Slug': [1, 1] }, { a: [1] }, { a: [-1, 0] }, { a: [1.5, 0] }, { a: '1,2' }]) assert.equal(cleanChanges(bad), null, JSON.stringify(bad));
  const data = { commit: 'deadbee', totals: { lines: 5, files: 4, projects: 3, commits: 2 }, day: { date: '2026-12-12', projects: day } };
  const e = entryFor('2026-12-12', data);
  assert.deepEqual(e.changes, { arva: [90, 0], hand: [5, 0], kohsi: [300, 10], learn: [1240, 0] });
  assert.equal(cleanEntry({ ...e, changes: { '../x': [1, 1] } }), null, 'a bad slug drops the whole entry');
});

test('the progress strip: one column a day, oldest first, segments largest first, a filter', () => {
  const days = [
    { date: '2026-12-12', seed: 20261212, changes: { learn: [100, 20], kohsi: [10, 0] } },
    { date: '2026-12-10', seed: 20261210 },
    { date: '2026-12-11', seed: 20261211, changes: { kohsi: [5, 5] } },
  ];
  const cols = stripColumns(days);
  assert.deepEqual(cols.map(c => c.date), ['2026-12-10', '2026-12-11', '2026-12-12']);
  assert.deepEqual(cols[2], { date: '2026-12-12', seed: 20261212, total: 130, segs: [{ slug: 'learn', n: 120 }, { slug: 'kohsi', n: 10 }] });
  assert.equal(cols[0].total, 0);
  assert.deepEqual(stripColumns(days, { only: 'kohsi' }).map(c => c.total), [0, 10, 10]);
  assert.equal(columnHeight(0, 100), 0);
  assert.equal(columnHeight(100, 100, { min: 6, span: 120 }), 126);
  assert.ok(columnHeight(10, 10000) > 6 && columnHeight(10, 10000) < 40, 'a log scale: a small day still shows');
  assert.deepEqual(activeProjects(days), [{ slug: 'learn', n: 120 }, { slug: 'kohsi', n: 20 }]);
});

test('the timelapse player: frames from snapshots, a clock that drops days', () => {
  assert.equal(DAYS_PER_SECOND, 8);
  assert.equal(frameAt(0, 1000, 1, 500), 8);
  assert.equal(frameAt(0, 1000, 4, 500), 32);
  assert.equal(frameAt(490, 5000, 4, 500), 500, 'never past the last day');
  const snap = {
    commit: 'abc1234', generatedAt: '2026-03-03T23:59:59Z',
    projects: [{ slug: 'learn', lines: 40 }, { slug: 'gone', lines: 0 }, { name: 'no slug', lines: 3 }],
    months: [{ key: '2026-02', commits: 4 }, { key: '2026-03', commits: 2 }],
    day: { date: '2026-03-03', projects: { learn: { added: 4, removed: 0, commits: 1 } } },
  };
  const o = frameOptions(snap);
  assert.deepEqual(o.lines, { learn: 40 });
  assert.deepEqual(o.commits, { '2026-02': 4, '2026-03': 2 });
  assert.equal(o.asOf, '2026-03');
  assert.equal(o.quality, 'draft');
  assert.deepEqual(o.sign, { commit: 'abc1234', date: '2026-03-03' });
  assert.equal(o.day, snap.day);
});

// A context that records which pigment each fill and stroke used, and the pencilled text.
function stub(){
  const log = { text: [], styles: [] };
  const ctx = new Proxy({}, {
    get(t, k){
      if (k in t) return t[k];
      if (k === 'measureText') return s => ({ width: String(s).length * 10 });
      if (k === 'fillText') return s => log.text.push(String(s));
      if (k === 'fill' || k === 'stroke') return () => log.styles.push(k === 'fill' ? t.fillStyle : t.strokeStyle);
      return () => {};
    },
    set(t, k, v){ t[k] = v; return true; }
  });
  return { canvas: { width: 0, height: 0, getContext: () => ctx }, log };
}
const P = (slug, color, lines) => ({ slug, name: slug.toUpperCase(), color, pigment: 'ink', lines, files: 20, code: [], langs: {} });
const data = {
  generatedAt: '2026-03-03', ref: 'origin/main', commit: 'abc1234', totals: { lines: 3000, files: 60, projects: 3, commits: 9 },
  projects: [P('aa', '#102030', 1000), P('bb', '#405060', 1000), P('cc', '#708090', 1000)],
  links: [], months: [{ key: '2026-03', label: 'Mar', commits: 9 }], history: { '2026-03': { AA: 1000, BB: 1000, CC: 1000 } },
};
const uses = (log, hex) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return log.styles.filter(s => typeof s === 'string' && s.startsWith(`rgba(${r},${g},${b},`)).length;
};

test('a worked pool paints fresh, an untouched one dry, and the note is pencilled on the paper', () => {
  const plain = stub();
  for (const _ of createPainter(plain.canvas, data).paint(7, { quality: 'draft' }));
  assert.ok(!plain.log.text.some(t => /^Today|^On |quiet day/.test(t)), 'no day: no note');

  const focused = stub();
  const withDay = { ...data, day: { date: '2026-03-03', projects: { aa: { added: 2000, removed: 100, commits: 4 } } } };
  for (const _ of createPainter(focused.canvas, withDay).paint(7, { quality: 'draft' }));
  assert.ok(focused.log.text.includes('On 3 March 2026: AA +2,000 −100'), focused.log.text.join(' | '));
  assert.ok(uses(focused.log, '#102030') > uses(plain.log, '#102030'), 'the worked pool lays more: a bloom ring, a tide line, new drops');
  assert.ok(uses(focused.log, '#405060') < uses(plain.log, '#405060'), 'an untouched pool lays fewer, paler layers');

  const quiet = stub();
  for (const _ of createPainter(quiet.canvas, data).paint(7, { quality: 'draft', day: { date: '2026-03-04', projects: {} } }));
  assert.ok(quiet.log.text.includes('A quiet day.'));
  assert.ok(uses(quiet.log, '#102030') < uses(plain.log, '#102030'), 'on a quiet day every pool is dry');
});
