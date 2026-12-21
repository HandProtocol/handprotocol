#!/usr/bin/env node
// Builds a snapshot for every Austin day, at each source's state at the end of that day, into
// public/data/archive/YYYY-MM-DD.json plus index.json: the frames of the timelapse. Same engine
// and code path as the nightly piece (scripts/daily.mjs), with a smaller code sample per project
// (16 lines, today's piece keeps 44) and compact JSON, so the archive stays modest.
//
// Resumable and idempotent: a day already in the archive is left as it is (--force rebuilds it),
// the index is rewritten only when it changes, and it is saved as the run goes.
//
// Usage: node scripts/backfill.mjs [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--force] [--sources file] [--dir path] [--code 16]
//   --from  default: the first day anything was committed in any source
//   --to    default: yesterday in Austin (today is the nightly piece's)
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chicagoDate, entryFor, isDay, mergeIndex } from '../public/js/days.js';
import { createEngine, resolveSources, daysBetween, ARCHIVE_CODE_N } from './engine.mjs';
import { ARCHIVE, readIndex, readSnapshot, writeAtomic, writeIndex } from './daily.mjs';

const prevDay = day => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10); };

// -> { built, kept, days, bytes, index }
export function backfill({ config, dir = ARCHIVE, from, to, force = false, codeN = ARCHIVE_CODE_N, cacheDir, log = () => {} }){
  mkdirSync(dir, { recursive: true });
  const eng = createEngine(config, { log, ...(cacheDir ? { cacheDir } : {}) });
  const first = from || eng.firstDay, last = to || prevDay(chicagoDate());
  if (!isDay(first) || !isDay(last)) throw new Error(`bad range ${first}..${last}`);
  if (last >= chicagoDate() && !to) throw new Error('backfill stops at yesterday');
  let index = readIndex(dir), built = 0, kept = 0, bytes = 0, since = 0;
  const days = daysBetween(first, last);
  try {
    for (const day of days){
      const file = join(dir, day + '.json');
      // A day file that does not read back (a run killed mid-write before writes were atomic) is built again.
      let data = !force && existsSync(file) ? readSnapshot(file) : null;
      if (data) kept++;
      else {
        data = { ...eng.snapshot(day, { codeN }), builtAt: new Date().toISOString() };
        writeAtomic(file, JSON.stringify(data) + '\n');
        built++;
      }
      bytes += statSync(file).size;
      index = mergeIndex(index, { ...entryFor(day, data), ...(existsSync(join(dir, day + '.webp')) ? { thumb: true } : {}) });
      if (++since >= 30){ writeIndex(dir, index); eng.flush(); since = 0; log(`backfill: up to ${day}`); }
    }
  } finally {
    writeIndex(dir, index);
    eng.flush();
  }
  return { built, kept, days: days.length, bytes, index, cache: { loaded: eng.cache.loaded, hits: eng.cache.hits, misses: eng.cache.misses } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
  const t0 = Date.now();
  try {
    const { config } = resolveSources(arg('sources'), m => console.log('backfill: ' + m));
    const r = backfill({ config, dir: arg('dir') || ARCHIVE, from: arg('from'), to: arg('to'), force: process.argv.includes('--force'),
      codeN: Number(arg('code') || ARCHIVE_CODE_N), log: m => console.log(m) });
    console.log(`backfill: ${r.days} days (${r.built} built, ${r.kept} already kept), ${(r.bytes / 1e6).toFixed(1)} MB of snapshots, ${r.index.days.length} days in the index; blob cache ${r.cache.loaded} loaded, ${r.cache.hits} hits, ${r.cache.misses} new; ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (err) { console.error('backfill: FAILED: ' + err.message); process.exit(1); }
}
