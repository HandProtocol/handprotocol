import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepDay, readIndex, writeIndex, pullArchive, checkSnapshot, endOfDay } from '../scripts/daily.mjs';
import { mergeIndex } from '../public/js/days.js';

const snap = (commit, lines) => ({ commit, generatedAt: '2026-12-12', totals: { lines, files: 3, folders: 2, commits: 9 }, folders: [], months: [] });
const scratch = () => mkdtempSync(join(tmpdir(), 'hand-art-daily-'));

test('keeping a day is idempotent: a second run leaves the snapshot and index as they were', () => {
  const dir = scratch(), repo = join(dir, 'repo.json');
  try {
    writeFileSync(repo, JSON.stringify(snap('aaaaaaa', 100)));
    const one = keepDay({ dir, repoJson: repo, day: '2026-12-12' });
    assert.equal(one.kept, true);
    assert.deepEqual(one.entry, { date: '2026-12-12', commit: 'aaaaaaa', lines: 100, files: 3, folders: 2, commits: 9, seed: 20261212 });
    assert.equal(writeIndex(dir, mergeIndex(readIndex(dir), one.entry)), true);
    const before = readFileSync(join(dir, 'index.json'), 'utf8');

    // Later the same day the code has moved on: the day keeps its first snapshot.
    writeFileSync(repo, JSON.stringify(snap('bbbbbbb', 120)));
    const two = keepDay({ dir, repoJson: repo, day: '2026-12-12' });
    assert.equal(two.kept, false);
    assert.deepEqual(two.entry, one.entry);
    assert.equal(writeIndex(dir, mergeIndex(readIndex(dir), two.entry)), false, 'index.json not rewritten');
    assert.equal(readFileSync(join(dir, 'index.json'), 'utf8'), before);

    // --force takes the new one.
    const three = keepDay({ dir, repoJson: repo, day: '2026-12-12', force: true });
    assert.equal(three.kept, true); assert.equal(three.entry.commit, 'bbbbbbb');

    // The next day is added, newest first.
    keepDay({ dir, repoJson: repo, day: '2026-12-13' });
    writeIndex(dir, mergeIndex(readIndex(dir), keepDay({ dir, repoJson: repo, day: '2026-12-13' }).entry));
    assert.deepEqual(readIndex(dir).days.map(d => d.date), ['2026-12-13', '2026-12-12']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('keepDay refuses bad days and bad snapshots', () => {
  const dir = scratch(), repo = join(dir, 'repo.json');
  try {
    writeFileSync(repo, '{"not":"a snapshot"}');
    assert.throws(() => keepDay({ dir, repoJson: repo, day: '../x' }), /not a day/);
    assert.throws(() => keepDay({ dir, repoJson: repo, day: '2026-12-12' }), /snapshot/);
    assert.ok(!existsSync(join(dir, '2026-12-12.json')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A stand-in for the live site.
function fakeLive(files){
  const calls = [];
  const f = async url => {
    calls.push(url);
    const path = new URL(url).pathname;
    if (!(path in files)) return new Response('not found', { status: 404 });
    const v = files[path];
    if (typeof v === 'number') return new Response('oops', { status: v });
    return new Response(v, { status: 200 });
  };
  return { f, calls };
}
const BASE = 'https://art.example';

test('pulling the archive: 404 is allowed only on a first run, missing days are fetched, kept days are not', async () => {
  const dir = scratch();
  try {
    await assert.rejects(pullArchive({ base: BASE, dir, fetchImpl: fakeLive({}).f }), /--first-run/, 'a site deployed without its archive does not start a new one');
    const empty = await pullArchive({ base: BASE, dir, fetchImpl: fakeLive({}).f, allowMissing: true });
    assert.deepEqual(empty, { index: { days: [] }, fetched: 0, dropped: [], missing: true });

    const index = { days: [
      { date: '2026-12-11', commit: 'aaaaaaa', lines: 1, files: 1, folders: 1, commits: 1, seed: 20261211, thumb: true },
      { date: '2026-12-10', commit: 'aaaaaaa', lines: 1, files: 1, folders: 1, commits: 1, seed: 20261210, thumb: true },
      { date: '../../evil', commit: 'aaaaaaa', lines: 1, files: 1, folders: 1, commits: 1, seed: 1 }
    ] };
    writeFileSync(join(dir, '2026-12-10.json'), JSON.stringify(snap('aaaaaaa', 1)));
    writeFileSync(join(dir, '2026-12-10.webp'), 'old');
    const live = fakeLive({
      '/data/archive/index.json': JSON.stringify(index),
      '/data/archive/2026-12-11.json': JSON.stringify(snap('aaaaaaa', 1))
      // 2026-12-11.webp is missing on the live site
    });
    const got = await pullArchive({ base: BASE, dir, fetchImpl: live.f });
    assert.equal(got.fetched, 1);
    assert.deepEqual(got.index.days.map(d => d.date), ['2026-12-11', '2026-12-10'], 'the bad date is dropped');
    assert.equal(got.index.days[0].thumb, undefined, 'a thumbnail that would not download is dropped from the entry');
    assert.equal(got.index.days[1].thumb, true);
    assert.ok(existsSync(join(dir, '2026-12-11.json')));
    assert.ok(!live.calls.some(u => u.includes('2026-12-10')), 'days already here are not fetched again');
    assert.ok(!live.calls.some(u => u.includes('evil')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('pulling the archive fails loudly when the live site errors, so nothing is deployed with holes', async () => {
  const dir = scratch();
  try {
    await assert.rejects(pullArchive({ base: BASE, dir, fetchImpl: fakeLive({ '/data/archive/index.json': 503 }).f }), /HTTP 503/);
    const idx = JSON.stringify({ days: [{ date: '2026-12-11', commit: 'aaaaaaa', lines: 1, files: 1, folders: 1, commits: 1, seed: 20261211 }] });
    await assert.rejects(pullArchive({ base: BASE, dir, fetchImpl: fakeLive({ '/data/archive/index.json': idx }).f }), /lists 2026-12-11 .*--drop-missing/);
    const dropped = await pullArchive({ base: BASE, dir, fetchImpl: fakeLive({ '/data/archive/index.json': idx }).f, dropMissing: true });
    assert.deepEqual(dropped.index.days, [], '--drop-missing drops the day whose snapshot is gone');
    assert.deepEqual(dropped.dropped, ['2026-12-11']);
    await assert.rejects(pullArchive({ base: BASE, dir, fetchImpl: fakeLive({ '/data/archive/index.json': idx, '/data/archive/2026-12-11.json': '{"x":1}' }).f }), /snapshot/);
    assert.ok(!existsSync(join(dir, '2026-12-11.json')), 'a bad snapshot is not written');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('checkSnapshot wants the builder contract', () => {
  assert.ok(checkSnapshot(snap('abc1234', 1)));
  assert.throws(() => checkSnapshot({ commit: 'x' }));
  assert.throws(() => checkSnapshot(null));
});

test('endOfDay is the last second of the day in Austin, winter and summer', () => {
  assert.equal(endOfDay('2026-12-12'), '2026-12-13T05:59:59Z');
  assert.equal(endOfDay('2026-07-04'), '2026-07-05T04:59:59Z');
  assert.equal(endOfDay('2026-03-08'), '2026-03-09T04:59:59Z', 'the day the clocks go forward');
  assert.equal(endOfDay('2026-11-01'), '2026-11-02T05:59:59Z', 'the day the clocks go back');
  assert.throws(() => endOfDay('2026-02-30'));
});
