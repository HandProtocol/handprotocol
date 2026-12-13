#!/usr/bin/env node
// Keeps today's painting: the daily piece for art.handprotocol.org.
//
// The live site is the store, so any machine can run this without growing the git repo:
//   1. download the live archive index and every kept day missing here, into public/data/archive/
//      (any failure stops the run, so a deploy never ships a site with days missing; a 404 on the
//      index is allowed only with --first-run, or when this machine holds days to put back);
//   2. rebuild public/data/repo.json from origin/main (for a past --date, a separate snapshot of
//      origin/main as it stood at the end of that day in Austin; repo.json is left alone);
//   3. copy it to public/data/archive/YYYY-MM-DD.json (the date in Austin) and add the day to
//      index.json, with a seed read off the date; a day already kept is left as it is;
//   4. paint a 640px WebP thumbnail with Playwright, if it is installed (a failure here is logged
//      and the day is kept without one: the page paints a draft instead);
//   5. run the stamp and the tests.
// It never deploys: scripts/daily.sh and scripts/deploy.sh do that. Nothing here is committed
// (art/.gitignore).
//
// Usage: node scripts/daily.mjs [--date YYYY-MM-DD] [--force] [--first-run] [--drop-missing]
//          [--pull-only] [--no-fetch] [--no-build] [--no-thumb] [--no-test]
//   --pull-only     only download the live archive (scripts/deploy.sh runs this before a deploy)
//   --first-run     the live site has no archive yet: start one
//   --drop-missing  a day the live index lists but whose snapshot is gone is dropped from the index
//   ART_BASE        where the live site is (default https://art.handprotocol.org)
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chicagoDate, cleanIndex, entryFor, isDay, mergeIndex } from '../public/js/days.js';

const here = dirname(fileURLToPath(import.meta.url));
export const ART = join(here, '..');
export const PUBLIC = join(ART, 'public');
export const ARCHIVE = join(PUBLIC, 'data', 'archive');

const has = name => process.argv.includes('--' + name);
const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined; };

// A snapshot is worth keeping only if it is the builder's output: commit, totals, folders, months.
export function checkSnapshot(d){
  if (!d || typeof d !== 'object' || typeof d.commit !== 'string' || !d.totals || !Array.isArray(d.folders) || !Array.isArray(d.months))
    throw new Error('not a repo.json snapshot');
  return d;
}

export function readIndex(dir){
  const p = join(dir, 'index.json');
  if (!existsSync(p)) return { days: [] };
  try { return cleanIndex(JSON.parse(readFileSync(p, 'utf8'))); }
  catch { return { days: [] }; }
}

export const indexText = index => JSON.stringify(cleanIndex(index), null, 1) + '\n';

// Writes index.json only when it changes. -> true if written.
export function writeIndex(dir, index){
  const p = join(dir, 'index.json'), text = indexText(index);
  if (existsSync(p) && readFileSync(p, 'utf8') === text) return false;
  writeFileSync(p, text);
  return true;
}

// Fetch the live index and every day not here yet. -> { index, fetched, dropped, missing }.
// A 404 on the index means the live site has no archive: fine only when allowMissing (a first
// run, or this machine has days to put back), else it stops the run, because a deploy from here
// would start the archive over. A day whose snapshot is gone stops the run too, unless
// dropMissing, which drops it from the index.
export async function pullArchive({ base, dir, fetchImpl = fetch, allowMissing = false, dropMissing = false, log = () => {} }){
  const res = await fetchImpl(`${base}/data/archive/index.json`, { cache: 'no-store' });
  if (res.status === 404){
    if (allowMissing) return { index: { days: [] }, fetched: 0, dropped: [], missing: true };
    throw new Error('the live site has no archive index (HTTP 404). If no daily piece has ever been kept, run again with --first-run. '
      + 'Otherwise the site was deployed without its archive: deploy again from the machine that keeps it (scripts/deploy.sh), which puts the days back.');
  }
  if (!res.ok) throw new Error(`live archive index: HTTP ${res.status}`);
  const index = cleanIndex(await res.json());
  let fetched = 0;
  const days = [], dropped = [];
  for (const e of index.days){ // cleanIndex has checked every date, so it is safe in a path
    const json = join(dir, e.date + '.json');
    if (!existsSync(json)){
      const r = await fetchImpl(`${base}/data/archive/${e.date}.json`);
      if (r.status === 404 && dropMissing){ dropped.push(e.date); log(`daily: dropped ${e.date} (its snapshot is gone from the live site)`); continue; }
      if (r.status === 404) throw new Error(`the live index lists ${e.date} but ${e.date}.json is gone (HTTP 404); run again with --drop-missing to drop that day from the index`);
      if (!r.ok) throw new Error(`live archive ${e.date}.json: HTTP ${r.status}`);
      const text = await r.text();
      checkSnapshot(JSON.parse(text));
      writeFileSync(json, text);
      fetched++;
    }
    const webp = join(dir, e.date + '.webp');
    if (e.thumb && !existsSync(webp)){
      const r = await fetchImpl(`${base}/data/archive/${e.date}.webp`);
      if (r.ok){ writeFileSync(webp, Buffer.from(await r.arrayBuffer())); fetched++; }
      else delete e.thumb; // the page paints a draft instead
    }
    days.push(e);
  }
  return { index: { days }, fetched, dropped };
}

// The last moment of `day` in Austin, as an ISO time git understands (for --before).
export function endOfDay(day){
  if (!isDay(day)) throw new Error('not a day: ' + day);
  const [y, m, d] = day.split('-').map(Number);
  for (const off of [5, 6]){ // CDT, CST: midnight after `day` in Austin is that many hours past UTC midnight
    const t = Date.UTC(y, m - 1, d + 1, off);
    if (chicagoDate(new Date(t - 1000)) === day && chicagoDate(new Date(t)) !== day) return new Date(t - 1000).toISOString().replace('.000Z', 'Z');
  }
  throw new Error('cannot find the end of ' + day);
}

// Keep `day`: copy repo.json into the archive unless the day is already kept (or force).
// -> { entry, kept } where kept says whether a new snapshot was written.
export function keepDay({ dir, repoJson, day, force = false }){
  if (!isDay(day)) throw new Error('not a day: ' + day);
  const json = join(dir, day + '.json');
  const kept = force || !existsSync(json);
  if (kept){
    checkSnapshot(JSON.parse(readFileSync(repoJson, 'utf8')));
    copyFileSync(repoJson, json);
  }
  const data = checkSnapshot(JSON.parse(readFileSync(json, 'utf8')));
  return { entry: entryFor(day, data, { thumb: existsSync(join(dir, day + '.webp')) }), kept };
}

// A 640px-wide WebP of the day's painting, full quality, its own seed. -> true if written.
export async function paintThumb(dir, entry, log = console.log){
  const { open } = await import('./headless.mjs');
  const h = await open(PUBLIC);
  if (!h.page){ log(`daily: no thumbnail (${h.why})`); return false; }
  try {
    const url = await h.page.evaluate(async ({ day, seed }) => {
      const { createPainter } = await import('/js/paint.js');
      for (const [family, file] of [['JetBrains Mono', 'jetbrains-mono-latin'], ['Caveat', 'caveat-latin']])
        document.fonts.add(await new FontFace(family, `url(/fonts/${file}.woff2)`).load());
      const data = await (await fetch(`/data/archive/${day}.json`)).json();
      const sheet = document.createElement('canvas');
      for (const _ of createPainter(sheet, data).paint(seed, { quality: 'full' }));
      // Halve twice (2400 -> 1200 -> 640) so the downscale stays soft.
      const half = document.createElement('canvas'); half.width = 1200; half.height = 780;
      const hg = half.getContext('2d'); hg.imageSmoothingQuality = 'high'; hg.drawImage(sheet, 0, 0, 1200, 780);
      const out = document.createElement('canvas'); out.width = 640; out.height = 416;
      const og = out.getContext('2d'); og.imageSmoothingQuality = 'high'; og.drawImage(half, 0, 0, 640, 416);
      return out.toDataURL('image/webp', 0.86);
    }, { day: entry.date, seed: entry.seed });
    if (!url.startsWith('data:image/webp')){ log('daily: no thumbnail (this browser cannot write WebP)'); return false; }
    writeFileSync(join(dir, entry.date + '.webp'), Buffer.from(url.split(',')[1], 'base64'));
    return true;
  } finally { await h.close(); }
}

async function main(){
  const today = chicagoDate();
  const day = arg('date') || today;
  if (!isDay(day)) throw new Error('--date wants YYYY-MM-DD, got ' + day);
  if (day > today) throw new Error(`--date ${day} is in the future (today in Austin is ${today})`);
  const base = (process.env.ART_BASE || 'https://art.handprotocol.org').replace(/\/+$/, '');
  mkdirSync(ARCHIVE, { recursive: true });

  let index = readIndex(ARCHIVE), fetched = 0;
  if (!has('no-fetch')){
    const local = index.days.length;
    const live = await pullArchive({ base, dir: ARCHIVE, allowMissing: has('first-run') || local > 0, dropMissing: has('drop-missing'), log: console.log });
    if (live.missing && local) console.log(`daily: the live site has no archive; putting back the ${local} ${local === 1 ? 'day' : 'days'} kept here`);
    fetched = live.fetched;
    index = mergeIndex(live.index, ...index.days.filter(e => !live.dropped.includes(e.date))); // what is here wins for the same day
  }

  if (has('pull-only')){
    writeIndex(ARCHIVE, index);
    console.log(`daily: pulled ${fetched} files; ${index.days.length} ${index.days.length === 1 ? 'day' : 'days'} in the archive`);
    return;
  }

  // Today is painted from origin/main as it is now, written to the site's repo.json. A past day is
  // painted from origin/main as it stood at the end of that day, in a scratch file, so the site's
  // repo.json stays today's.
  let repoJson = join(PUBLIC, 'data', 'repo.json'), scratch = null;
  if (day !== today){
    if (has('no-build')) throw new Error(`--date ${day} needs a build of that day's code; drop --no-build`);
    const ref = execFileSync('git', ['rev-list', '-1', '--first-parent', `--before=${endOfDay(day)}`, 'origin/main'], { cwd: ART }).toString().trim();
    if (!ref) throw new Error(`origin/main has no commit on or before ${day}`);
    scratch = mkdtempSync(join(tmpdir(), 'hand-art-day-'));
    repoJson = join(scratch, 'repo.json');
    execFileSync(process.execPath, [join(here, 'build-data.mjs'), '--ref', ref, '--out', repoJson], { cwd: ART, stdio: 'inherit' });
  } else if (!has('no-build')) execFileSync(process.execPath, [join(here, 'build-data.mjs')], { cwd: ART, stdio: 'inherit' });

  let entry, kept;
  try { ({ entry, kept } = keepDay({ dir: ARCHIVE, repoJson, day, force: has('force') })); }
  finally { if (scratch) rmSync(scratch, { recursive: true, force: true }); }

  if (!has('no-thumb') && (kept || !entry.thumb)){
    // The thumbnail is optional: a failure is logged and the day is kept without one.
    try { if (await paintThumb(ARCHIVE, entry)) entry = { ...entry, thumb: true }; }
    catch (err) { console.log(`daily: no thumbnail (${String(err?.message || err).split('\n')[0]})`); }
  }
  index = mergeIndex(index, entry);
  writeIndex(ARCHIVE, index);

  if (!has('no-test')){
    execFileSync(process.execPath, [join(here, 'stamp.mjs')], { cwd: ART, stdio: 'inherit' });
    execFileSync(process.execPath, ['--test', 'tests/*.test.mjs'], { cwd: ART, stdio: 'inherit' });
  }
  // The last line is the run's one-line result (scripts/daily.sh logs it).
  console.log(`daily: ${day} ${kept ? 'kept' : 'already kept'}, commit ${entry.commit}, ${entry.lines} lines, seed ${entry.seed}, thumbnail ${entry.thumb ? 'yes' : 'no'}; ${fetched} files fetched; ${index.days.length} ${index.days.length === 1 ? "day" : "days"} in the archive`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  main().catch(err => { console.error('daily: FAILED: ' + err.message); process.exit(1); });
}
