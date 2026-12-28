import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyze, headline } from '../lib/gsc/analyze.mjs';
import { loadUpdates, overlapping, UPDATES_URL } from '../lib/gsc/updates.mjs';

const FEED = [
  { external_desc: 'Example spam update', begin: '2026-12-08T17:00:00+00:00', end: '2026-12-09T20:00:00+00:00', service_name: 'Ranking', affected_products: [{ title: 'Ranking' }] },
  { external_desc: 'Example core update', begin: '2026-11-10T17:00:00+00:00', end: '2026-11-24T20:00:00+00:00', service_name: 'Ranking' },
  { external_desc: 'Still going core update', begin: '2026-12-20T17:00:00+00:00', affected_products: [{ title: 'Ranking' }] },
  { external_desc: 'Delayed sitemap update processing', begin: '2026-12-01T00:00:00+00:00', end: '2026-12-02T00:00:00+00:00', service_name: 'Indexing' },
  { external_desc: 'A ranking fault', begin: '2026-12-03T00:00:00+00:00', end: '2026-12-03T00:00:00+00:00', service_name: 'Ranking' },
];
const reply = (body, ok = true) => {
  const f = async (url) => {
    f.calls.push(url);
    return { ok, json: async () => body };
  };
  f.calls = [];
  return f;
};
const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gsc-updates-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'sub', 'updates.json');
};

test('loadUpdates keeps ranking updates only, oldest first, as plain dates', async () => {
  const f = reply(FEED);
  assert.deepEqual(await loadUpdates({ fetchImpl: f }), [
    { name: 'Example core update', begin: '2026-11-10', end: '2026-11-24' },
    { name: 'Example spam update', begin: '2026-12-08', end: '2026-12-09' },
    { name: 'Still going core update', begin: '2026-12-20', end: null },
  ]);
  assert.deepEqual(f.calls, [UPDATES_URL]);
});

test('loadUpdates returns [] on any failure and never throws', async (t) => {
  const file = temp(t);
  assert.deepEqual(await loadUpdates({ fetchImpl: async () => { throw new Error('offline'); }, cacheFile: file }), []);
  assert.deepEqual(await loadUpdates({ fetchImpl: reply(FEED, false), cacheFile: file }), []);
  assert.deepEqual(await loadUpdates({ fetchImpl: async () => ({ ok: true, json: async () => JSON.parse('<html>') }), cacheFile: file }), []);
  assert.deepEqual(await loadUpdates({ fetchImpl: reply({ not: 'a list' }), cacheFile: file }), []);
  assert.deepEqual(await loadUpdates({ fetchImpl: reply([null, 3, {}]), cacheFile: file }), []);
  assert.equal(existsSync(file), false, 'a failure is never cached');
});

test('the cache is used while fresh, refreshed when old, ignored when broken', async (t) => {
  const file = temp(t);
  const f = reply(FEED);
  await loadUpdates({ fetchImpl: f, cacheFile: file, now: '2026-12-27T00:00:00Z' });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).updates.length, 3);
  assert.equal((await loadUpdates({ fetchImpl: f, cacheFile: file, now: '2026-12-27T23:00:00Z' })).length, 3);
  assert.equal(f.calls.length, 1);
  await loadUpdates({ fetchImpl: f, cacheFile: file, now: '2026-12-28T01:00:00Z' });
  assert.equal(f.calls.length, 2);
  writeFileSync(file, 'not json');
  assert.equal((await loadUpdates({ fetchImpl: f, cacheFile: file, now: '2026-12-28T01:00:00Z' })).length, 3);
  assert.equal(f.calls.length, 3);
});

test('overlapping counts both end days and treats no end as still running', () => {
  const u = [{ name: 'a', begin: '2026-11-10', end: '2026-11-24' }, { name: 'b', begin: '2026-12-20', end: null }];
  const names = (s, e) => overlapping(u, s, e).map((x) => x.name);
  assert.deepEqual(names('2026-11-24', '2026-12-19'), ['a']);
  assert.deepEqual(names('2026-11-01', '2026-11-10'), ['a']);
  assert.deepEqual(names('2026-11-25', '2026-12-19'), []);
  assert.deepEqual(names('2027-01-01', '2027-01-28'), ['b']);
  assert.deepEqual(overlapping(null, '2026-01-01', '2026-01-02'), []);
});

test('the real feed shape: only released web ranking updates, from the day they were released', async () => {
  const feed = JSON.parse(readFileSync(new URL('./fixtures/gsc/incidents.json', import.meta.url), 'utf8'));
  const updates = await loadUpdates({ fetchImpl: reply(feed) });
  assert.deepEqual(updates, [
    { name: 'Made-up core update', begin: '2026-12-02', end: '2026-12-18' }, // listed since Nov 24, when it was only announced
    { name: 'Made-up spam update', begin: '2026-12-08', end: '2026-12-09' },
  ]);
  const snapshot = JSON.parse(readFileSync(new URL('./fixtures/gsc/snapshot-full.json', import.meta.url), 'utf8'));
  const a = analyze(snapshot, { updates });
  const named = a.warnings.filter((w) => /Google changed how it ranks/.test(w));
  assert.equal(named.length, 2);
  assert.ok(!/Next month|Discover|still running/.test([...a.warnings, ...headline(a)].join('\n')));
});

test('announced first, and the post that says it is out never says "released": it begins with that post', async () => {
  const feed = [{
    external_desc: 'Made-up core update',
    begin: '2026-11-24T15:00:00+00:00',
    end: '2026-12-18T10:00:00+00:00',
    service_name: 'Ranking',
    updates: [
      { when: '2026-12-18T10:00:00+00:00', text: 'The rollout was complete as of December 18, 2026.' },
      { when: '2026-12-02T16:00:00+00:00', text: 'The made-up core update is now rolling out.' },
      { when: '2026-11-24T15:00:00+00:00', text: 'Preannounced the made-up core update, scheduled to be released on December 2.' },
    ],
  }];
  const updates = await loadUpdates({ fetchImpl: reply(feed) });
  assert.deepEqual(updates, [{ name: 'Made-up core update', begin: '2026-12-02', end: '2026-12-18' }]);
  assert.deepEqual(overlapping(updates, '2026-11-24', '2026-12-01'), []); // the announcement days are not the update
});

test('a list cached under older rules is read again', async (t) => {
  const file = temp(t);
  const now = '2026-12-27T00:00:00Z';
  await loadUpdates({ fetchImpl: reply(FEED), cacheFile: file, now });
  writeFileSync(file, JSON.stringify({ fetchedAt: now, updates: [{ name: 'Only announced', begin: '2026-12-16', end: null }] }));
  assert.equal((await loadUpdates({ fetchImpl: reply(FEED), cacheFile: file, now })).length, 3);
});
