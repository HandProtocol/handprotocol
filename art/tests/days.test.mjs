import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDay, chicagoDate, seedForDate, dayLabel, cleanEntry, cleanIndex, mergeIndex, entryFor } from '../public/js/days.js';
import { parseHash, parseDay, formatHash, DEFAULT_SEED } from '../public/js/state.js';

const E = (date, extra = {}) => ({ date, commit: 'abc1234', lines: 10, files: 2, folders: 1, commits: 5, seed: isDay(date) ? seedForDate(date) : 1, ...extra });

test('days are real calendar dates', () => {
  for (const d of ['2026-12-12', '2028-02-29', '2026-01-31']) assert.ok(isDay(d), d);
  for (const d of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-1-1', '../etc', '', null, '2026-12-12x']) assert.ok(!isDay(d), String(d));
});

test('the day is the date in Austin, across midnight and daylight saving', () => {
  assert.equal(chicagoDate(new Date('2026-12-13T05:59:00Z')), '2026-12-12', 'CST is UTC-6');
  assert.equal(chicagoDate(new Date('2026-12-13T06:00:00Z')), '2026-12-13');
  assert.equal(chicagoDate(new Date('2026-07-01T04:59:00Z')), '2026-06-30', 'CDT is UTC-5');
  assert.equal(chicagoDate(new Date('2026-07-01T05:00:00Z')), '2026-07-01');
});

test('a day seeds itself and labels itself', () => {
  assert.equal(seedForDate('2026-12-12'), 20261212);
  assert.ok(seedForDate('2026-12-12') !== seedForDate('2026-12-13'));
  assert.throws(() => seedForDate('2026-02-30'));
  assert.equal(dayLabel('2026-12-02'), '2 December 2026');
  assert.equal(dayLabel('nope'), '');
});

test('index entries are checked before they touch a path or the page', () => {
  assert.deepEqual(cleanEntry(E('2026-12-12', { thumb: true, extra: 'x' })), E('2026-12-12', { thumb: true }));
  assert.equal(cleanEntry(E('../../x')), null);
  assert.equal(cleanEntry(E('2026-12-12', { commit: 'not hex' })), null);
  assert.equal(cleanEntry(E('2026-12-12', { lines: -1 })), null);
  assert.equal(cleanEntry(E('2026-12-12', { seed: 1.5 })), null);
  assert.equal(cleanEntry(E('2026-12-12', { thumb: 'yes' })).thumb, undefined);
  assert.deepEqual(cleanIndex({ days: [E('2026-12-10'), { date: 'bad' }, E('2026-12-11')] }).days.map(d => d.date), ['2026-12-11', '2026-12-10']);
  assert.deepEqual(cleanIndex(null), { days: [] });
});

test('merging: newest first, one per day, later entries win, idempotent', () => {
  const a = mergeIndex({ days: [] }, E('2026-12-10'), E('2026-12-12'), E('2026-12-11'));
  assert.deepEqual(a.days.map(d => d.date), ['2026-12-12', '2026-12-11', '2026-12-10']);
  const b = mergeIndex(a, E('2026-12-11', { lines: 99, thumb: true }));
  assert.equal(b.days.length, 3);
  assert.equal(b.days[1].lines, 99); assert.equal(b.days[1].thumb, true);
  assert.deepEqual(mergeIndex(b, E('2026-12-11', { lines: 99, thumb: true })), b, 'adding it again changes nothing');
  assert.deepEqual(mergeIndex(mergeIndex(b)), b);
});

test('a snapshot makes its day entry', () => {
  const data = { commit: 'deadbee', totals: { lines: 5, files: 4, folders: 3, commits: 2 } };
  assert.deepEqual(entryFor('2026-12-12', data), { date: '2026-12-12', commit: 'deadbee', lines: 5, files: 4, folders: 3, commits: 2, seed: 20261212 });
  assert.equal(entryFor('2026-12-12', data, { thumb: true }).thumb, true);
  assert.throws(() => entryFor('2026-12-12', { commit: 'deadbee' }));
});

test('#day= in the hash', () => {
  const keys = ['2026-11', '2026-12'];
  assert.equal(parseDay('#day=2026-12-12&seed=4'), '2026-12-12');
  assert.equal(parseDay('#day=2026-02-30'), null);
  assert.deepEqual(parseHash('#day=2026-12-12', keys), { seed: 20261212, month: '2026-12', day: '2026-12-12' }, 'a day paints with its own seed');
  assert.deepEqual(parseHash('#day=2026-12-12&seed=7&month=2026-11', keys), { seed: 7, month: '2026-11', day: '2026-12-12' });
  assert.equal(parseHash('#day=bad', keys).seed, DEFAULT_SEED);
  assert.equal(formatHash({ day: '2026-12-12', seed: 20261212, month: '2026-12' }), '#day=2026-12-12&seed=20261212&month=2026-12');
  assert.deepEqual(parseHash(formatHash({ day: '2026-12-12', seed: 3, month: '2026-11' }), keys), { seed: 3, month: '2026-11', day: '2026-12-12' });
});
