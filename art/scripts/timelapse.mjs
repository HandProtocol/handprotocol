#!/usr/bin/env node
// The timelapse: one frame per archived day (public/data/archive/), a run of quiet days folded
// to at most MAX_QUIET frames (pace), painted with one fixed seed
// and one pinned layout so every pool stays where it is and grows in place, then stitched with
// ffmpeg into public/video/ (git-ignored, deployed with the site):
//   timelapse.mp4           1920x1080, 12 fps, H.264 yuv420p, faststart, the last day held 2 s
//   timelapse-vertical.mp4  1080x1920, the same days painted on a portrait sheet (PORTRAIT), with
//                           the title, date and focus above it
//   timelapse-poster.jpg    the last frame (timelapse-vertical-poster.jpg, the vertical cut's)
//
// Frames are cached as JPEG (q86) in $ART_FRAMES (default ~/.cache/hand-art/frames), named by
// the date and a hash of everything that goes into the frame (snapshot as laid out, paint options,
// seed, the pencilled text, and the painting code and fonts: rendererHash), so a nightly run
// paints only the new day. The layout
// is pinned in layout.json there, taken from the latest snapshot; it is laid out again (and every
// frame repainted) only when a project appears that it does not hold, when a pool has outgrown
// its place (GROW), or with --relayout.
//
// The frames only paint what the snapshots ship: names, sizes, pigments and the code lines the
// scrub already let through. Nothing is read from any repo here.
//
// Usage: node scripts/timelapse.mjs [--archive dir] [--frames dir] [--out dir] [--from YYYY-MM-DD]
//          [--to YYYY-MM-DD] [--quality full|draft] [--seed n] [--fps 12] [--crf 22] [--hold 2]
//          [--jobs n] [--relayout] [--no-stitch] [--no-vertical] [--keep-old]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dayLabel, focusOf, isDay } from '../public/js/days.js';
import { radiusFor } from '../public/js/paint.js';
import { DEFAULT_SEED, monthName, focusStrength, changedOf } from '../public/js/state.js';

const here = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(here, '..', 'public');
export const RENDERER = 'tl3'; // bump when the frame data changes how a frame looks

// A hash of the code that paints a frame: scripts/frame.js, public/js/paint.js and every module it
// imports, and the fonts. It is part of every frame's key, so a change to the painting repaints
// every frame on the next run without anyone having to remember to bump RENDERER.
export function rendererHash(root = PUBLIC){
  const h = createHash('sha256').update(RENDERER);
  const seen = new Set();
  const walk = rel => {
    if (seen.has(rel)) return; seen.add(rel);
    const text = readFileSync(join(root, rel), 'utf8');
    h.update(rel + '\0' + text);
    for (const m of text.matchAll(/^import\s[^;]*?from\s+'\.\/([\w.-]+\.js)'/gm)) walk(join(dirname(rel), m[1]));
  };
  walk('js/paint.js');
  h.update(readFileSync(join(here, 'frame.js')));
  for (const f of readdirSync(join(root, 'fonts')).filter(f => f.endsWith('.woff2')).sort()) h.update(f + '\0').update(readFileSync(join(root, 'fonts', f)));
  return h.digest('hex').slice(0, 16);
}
export const GROW = 1.25;      // a pool whose radius grows past this, against its pinned one, is laid out again
export const DRY = 0.6;        // how much of a pool's wetness is left the next day: it dries over 3 to 4 frames
export const MAX_QUIET = 3;    // a run of quiet days (no line changed anywhere) gets at most this many frames
export const PORTRAIT = { width: 1560, height: 2080, labelScale: 1.3 }; // the vertical cut's paper
export const MARK = 'HAND · art.handprotocol.org';
export const TITLE = 'HAND, in watercolour';
export const defaultFramesDir = () => process.env.ART_FRAMES || join(homedir(), '.cache', 'hand-art', 'frames');
const FRAME_RE = /^(\d{4}-\d{2}-\d{2})\.([0-9a-f]{16})(\.v)?\.jpg$/;

// Archived days, oldest first, within [from, to].
export function listDays(dir, { from = null, to = null } = {}){
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map(f => /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f)?.[1]).filter(d => d && isDay(d))
    .filter(d => (!from || d >= from) && (!to || d <= to)).sort();
}

// The pinned layout: every project's slug, look and size, in the latest snapshot's order (the
// order the painting places pools in), then any project only older days have, by its largest
// size; and the latest snapshot's months, the axis of the commits strip. Positions come from these
// sizes (paint.js lays out from a project's own `lines`), so they stay put from frame to frame.
export function pinLayout(latest, older = []){
  const pick = p => ({ slug: p.slug, name: p.name, color: p.color, pigment: p.pigment, lines: p.lines });
  const projects = latest.projects.map(pick);
  const have = new Set(projects.map(p => p.slug)), extra = new Map();
  for (const s of older) for (const p of s.projects || []){
    if (have.has(p.slug)) continue;
    const e = extra.get(p.slug);
    if (!e || p.lines > e.lines) extra.set(p.slug, pick(p));
  }
  projects.push(...[...extra.values()].sort((a, b) => b.lines - a.lines || (a.slug < b.slug ? -1 : 1)));
  return { from: dateOf(latest), projects, months: monthsOf(latest).map(({ key, label, commits }) => ({ key, label, commits: commits || 0 })) };
}

const dateOf = snap => snap.day?.date || snap.generatedAt;
// A snapshot's months, or the one month of its day when it has none.
const monthsOf = snap => snap.months?.length ? snap.months
  : [{ key: dateOf(snap).slice(0, 7), label: monthName(dateOf(snap).slice(0, 7), { short: true }), commits: 0 }];
const maxCommits = months => Math.max(1, ...(months || []).map(m => m.commits || 0));

// Why the pinned layout no longer fits the latest snapshot, or null when it still does: a new
// project, a pool that outgrew its place, a new month on the strip, or a month whose commits
// outgrew the strip's scale.
export function relayoutReason(pinned, latest, grow = GROW){
  if (!pinned?.projects?.length || !pinned.months?.length) return 'no layout yet';
  const by = new Map(pinned.projects.map(p => [p.slug, p]));
  for (const p of latest.projects){
    const b = by.get(p.slug);
    if (!b) return `a new project (${p.name})`;
    if (radiusFor(p.lines) > radiusFor(b.lines) * grow) return `${p.name} outgrew its place`;
  }
  const keys = new Set(pinned.months.map(m => m.key));
  const m = monthsOf(latest).find(x => !keys.has(x.key));
  if (m) return `a new month (${m.key})`;
  if (maxCommits(monthsOf(latest)) > maxCommits(pinned.months) * grow) return 'the commits strip outgrew its scale';
  return null;
}

// What paint.js is given for one day: the painter's data, which is the pinned layout (its order,
// sizes and months, so nothing moves) with the day's own names, pigments, files and code; and the
// paint options of a timelapse frame (paint.js paintSteps): the day's sizes, its focus, its
// commits on the strip, its signature.
export function frameData(snap, pinned){
  const by = new Map((snap.projects || []).map(p => [p.slug, p]));
  const projects = pinned.projects.map(b => {
    const p = by.get(b.slug);
    return { slug: b.slug, name: p?.name ?? b.name, color: p?.color ?? b.color, pigment: p?.pigment ?? b.pigment, lines: b.lines, files: p?.files ?? 0, code: Array.isArray(p?.code) ? p.code : [] };
  });
  const slugs = new Set(projects.map(p => p.slug));
  return {
    generatedAt: snap.generatedAt, ref: snap.ref, commit: snap.commit, totals: snap.totals,
    scaleTotal: pinned.projects.reduce((n, p) => n + (p.lines || 0), 0), // one size scale for every frame
    projects,
    links: (snap.links || []).filter(([a, b]) => slugs.has(a) && slugs.has(b)),
    months: pinned.months.map(m => ({ ...m })),
    history: {},
  };
}

export function frameOptions(snap, { quality = 'full', wet = null } = {}){
  const date = dateOf(snap);
  const lines = {};
  for (const p of snap.projects || []) if (p.lines > 0) lines[p.slug] = p.lines;
  const commits = Object.fromEntries(monthsOf(snap).map(m => [m.key, m.commits || 0]));
  return {
    quality, lines, commits, today: false, steady: true, pinLabels: true,
    ...(wet ? { fresh: wet } : {}),
    day: snap.day && typeof snap.day === 'object' ? snap.day : { date, projects: {} },
    asOf: date.slice(0, 7),
    sign: { commit: String(snap.commit || ''), date },
  };
}

// How wet each pool is on each day, oldest first: the day's own focus, or what is left of the
// days before (DRY a day), whichever is more, so a pool dries over a few frames instead of
// snapping from fresh to dry. -> Map day -> { slug: s } (pools under 0.05 are left out: dry).
export function wetness(days, snaps, dry = DRY){
  const out = new Map();
  let prev = {};
  for (const day of days){
    const dp = snaps.get(day)?.day?.projects || {}, now = {};
    for (const slug of new Set([...Object.keys(prev), ...Object.keys(dp)])){
      const d = dp[slug], s = Math.max(d ? focusStrength(changedOf(d), d.commits || 0) : 0, (prev[slug] || 0) * dry);
      if (s >= 0.05) now[slug] = Math.round(s * 1000) / 1000;
    }
    out.set(day, now); prev = now;
  }
  return out;
}

// A quiet day: no line changed in any project.
export const quietDay = snap => !Object.values(snap?.day?.projects || {}).some(d => changedOf(d) > 0);

// The days that make the film: every day something changed, and from each run of quiet days at
// most `max` (its first, middle and last), so the date still moves on but the film does not stand
// still for months. The newest day is always in.
export function pace(days, snaps, max = MAX_QUIET){
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length <= max) out.push(...run);
    else for (let i = 0; i < max; i++) out.push(run[Math.round(i * (run.length - 1) / (max - 1))]);
    run = [];
  };
  for (const d of days){ if (quietDay(snaps.get(d))) run.push(d); else { flush(); out.push(d); } }
  flush();
  return [...new Set(out)];
}

// 'focus: Learn with HAND · HAND Protocol · private work', from the day's busiest projects.
export function focusNote(snap){
  const top = focusOf(snap.day?.projects);
  if (!top.length) return 'a quiet day';
  const names = new Map((snap.projects || []).map(p => [p.slug, p.name]));
  const nameOf = s => names.get(s) || s.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  return 'focus: ' + top.map(nameOf).join(' · ');
}

// Everything that decides how a frame looks, and its cache key.
export function frameJob(day, snap, pinned, { seed = DEFAULT_SEED, quality = 'full', renderer = RENDERER, wet = null } = {}){
  const job = { day, seed, renderer, date: dayLabel(day), focus: focusNote(snap), mark: MARK, title: TITLE, portrait: PORTRAIT, data: frameData(snap, pinned), opts: frameOptions(snap, { quality, wet }) };
  job.key = frameKey(job);
  return job;
}

export function frameKey({ day, seed, renderer = RENDERER, date, focus, mark, title, portrait = null, data, opts }){
  return createHash('sha256').update(JSON.stringify({ v: renderer, day, seed, date, focus, mark, title, portrait, data, opts })).digest('hex').slice(0, 16);
}

export const frameFiles = (dir, job) => ({ h: join(dir, `${job.day}.${job.key}.jpg`), v: join(dir, `${job.day}.${job.key}.v.jpg`) });

// Frame files of the jobs' days that no job names (an older key). Days outside the jobs (a narrower
// --from/--to) are left alone. -> file names.
// A day in `days` that no job paints (a quiet day left out of the film) has every frame stale.
export function staleFrames(names, jobs, days = []){
  const keep = new Set(jobs.flatMap(j => [`${j.day}.${j.key}.jpg`, `${j.day}.${j.key}.v.jpg`]));
  days = new Set([...jobs.map(j => j.day), ...days]);
  return names.filter(n => { const m = FRAME_RE.exec(n); return m && days.has(m[1]) && !keep.has(n); });
}

// The ffmpeg arguments that stitch a numbered JPEG sequence (pattern like dir/%06d.jpg) into an
// H.264 MP4 that plays in every browser: yuv420p, faststart, the last frame held `hold` seconds.
export function ffmpegArgs({ pattern, out, fps = 12, crf = 22, hold = 2, preset = 'slow' }){
  return ['-hide_banner', '-loglevel', 'error', '-y',
    '-framerate', String(fps), '-i', pattern,
    '-vf', `tpad=stop_mode=clone:stop_duration=${hold},format=yuv420p`,
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-r', String(fps),
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out];
}

// Stitch the frames (paths, in order) into out, through a temp file renamed into place.
export function stitch(frames, out, opts = {}){
  const tmp = mkdtempSync(join(tmpdir(), 'hand-art-tl-'));
  try {
    frames.forEach((f, i) => symlinkSync(f, join(tmp, String(i + 1).padStart(6, '0') + '.jpg')));
    const part = out + '.part.mp4';
    execFileSync(opts.ffmpeg || 'ffmpeg', ffmpegArgs({ ...opts, pattern: join(tmp, '%06d.jpg'), out: part }), { stdio: ['ignore', 'inherit', 'inherit'] });
    renameSync(part, out);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const readJson = p => JSON.parse(readFileSync(p, 'utf8'));
const mb = p => existsSync(p) ? (statSync(p).size / 1048576).toFixed(1) + ' MB' : 'none';

// Paint the frames that are missing, `jobs` pages at a time. -> number painted.
async function paintFrames(todo, framesDir, { jobs = 1, log }){
  if (!todo.length) return 0;
  const { open } = await import('./headless.mjs');
  const pages = [];
  try {
    for (let i = 0; i < Math.max(1, Math.min(jobs, todo.length)); i++){
      const h = await open(PUBLIC, { extra: { '/__frame.js': join(here, 'frame.js') } });
      if (!h.page) throw new Error(`cannot paint frames: ${h.why}`);
      pages.push(h);
      await h.page.evaluate(async () => { const m = await import('/__frame.js'); await m.loadFonts(); });
    }
    let next = 0, done = 0;
    await Promise.all(pages.map(async ({ page }) => {
      while (next < todo.length){
        const job = todo[next++];
        const { key, day, ...arg } = job;
        const { h, v } = await page.evaluate(async a => (await import('/__frame.js')).renderFrame(a), arg);
        if (!h.startsWith('data:image/jpeg') || !v.startsWith('data:image/jpeg')) throw new Error('this browser cannot write JPEG');
        const f = frameFiles(framesDir, job);
        writeFileSync(f.v, Buffer.from(v.split(',')[1], 'base64'));
        writeFileSync(f.h, Buffer.from(h.split(',')[1], 'base64')); // written last: it marks the frame done
        if (++done % 25 === 0 || done === todo.length) log(`timelapse: painted ${done}/${todo.length}`);
      }
    }));
    return done;
  } finally { for (const h of pages) await h.close().catch(() => {}); }
}

export async function timelapse({ archive = join(PUBLIC, 'data', 'archive'), framesDir = defaultFramesDir(), out = join(PUBLIC, 'video'),
  from = null, to = null, quality = 'full', seed = DEFAULT_SEED, fps = 12, crf = 22, hold = 2, jobs = 1,
  relayout = false, doStitch = true, vertical = true, keepOld = false, log = console.log } = {}){
  const days = listDays(archive, { from, to });
  if (!days.length) throw new Error(`no archived days in ${archive}`);
  mkdirSync(framesDir, { recursive: true });
  const snaps = new Map(days.map(d => [d, readJson(join(archive, d + '.json'))]));
  const latest = snaps.get(days[days.length - 1]);

  const layoutFile = join(framesDir, 'layout.json');
  let pinned = existsSync(layoutFile) ? readJson(layoutFile) : null;
  const why = relayout ? 'asked for' : relayoutReason(pinned, latest);
  if (why){
    pinned = pinLayout(latest, [...snaps.values()]);
    writeFileSync(layoutFile, JSON.stringify(pinned, null, 1) + '\n');
    log(`timelapse: laid out again (${why}); every frame is repainted`);
  } else {
    // An older day may hold a project the pinned layout has never seen (a wider --from): add it.
    const more = pinLayout({ projects: pinned.projects, months: pinned.months }, [...snaps.values()]).projects.slice(pinned.projects.length);
    if (more.length){ pinned = { ...pinned, projects: [...pinned.projects, ...more] }; writeFileSync(layoutFile, JSON.stringify(pinned, null, 1) + '\n'); }
  }

  const renderer = rendererHash();
  const wet = wetness(days, snaps), film = pace(days, snaps);
  const all = film.map(d => frameJob(d, snaps.get(d), pinned, { seed, quality, renderer, wet: wet.get(d) }));
  const todo = all.filter(j => { const f = frameFiles(framesDir, j); return !existsSync(f.h) || !existsSync(f.v); });
  const t0 = Date.now();
  const painted = await paintFrames(todo, framesDir, { jobs, log });
  const paintS = (Date.now() - t0) / 1000;
  if (!keepOld) for (const n of staleFrames(readdirSync(framesDir), all, days)) unlinkSync(join(framesDir, n));

  const outs = { h: join(out, 'timelapse.mp4'), v: join(out, 'timelapse-vertical.mp4'), poster: join(out, 'timelapse-poster.jpg'), vposter: join(out, 'timelapse-vertical-poster.jpg') };
  let stitchS = 0, stitched = false;
  if (doStitch){
    mkdirSync(out, { recursive: true });
    const sig = createHash('sha256').update(JSON.stringify({ keys: all.map(j => j.key), fps, crf, hold, vertical })).digest('hex').slice(0, 16);
    const sigFile = join(framesDir, 'stitched.json');
    const last = existsSync(sigFile) ? readJson(sigFile) : {};
    const have = existsSync(outs.h) && existsSync(outs.poster) && (!vertical || (existsSync(outs.v) && existsSync(outs.vposter)));
    if (!have || last.sig !== sig || last.out !== out){
      const t1 = Date.now();
      stitch(all.map(j => frameFiles(framesDir, j).h), outs.h, { fps, crf, hold });
      if (vertical) stitch(all.map(j => frameFiles(framesDir, j).v), outs.v, { fps, crf, hold });
      copyFileSync(frameFiles(framesDir, all[all.length - 1]).h, outs.poster);
      if (vertical) copyFileSync(frameFiles(framesDir, all[all.length - 1]).v, outs.vposter);
      writeFileSync(sigFile, JSON.stringify({ sig, out }) + '\n');
      stitchS = (Date.now() - t1) / 1000; stitched = true;
    }
  }
  const per = painted ? ` (${(paintS / painted).toFixed(2)} s a frame)` : '';
  const line = `timelapse: ${all.length} frames for ${days.length} days ${days[0]}..${days[days.length - 1]}, ${painted} frames painted in ${paintS.toFixed(1)} s${per}; `
    + (doStitch ? (stitched ? `stitched in ${stitchS.toFixed(1)} s` : 'video already current') + `; mp4 ${mb(outs.h)}` + (vertical ? `, vertical ${mb(outs.v)}` : '') + `, poster ${mb(outs.poster)}` : 'not stitched');
  log(line);
  return { days: days.length, frames: all.length, painted, paintS, stitchS, stitched, outs };
}

async function main(){
  const argv = process.argv.slice(2);
  const has = n => argv.includes('--' + n);
  const arg = n => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : undefined; };
  const num = (n, d) => { const v = arg(n); if (v === undefined) return d; const x = Number(v); if (!Number.isFinite(x) || x < 0) throw new Error(`--${n} wants a number`); return x; };
  const quality = arg('quality') || 'full';
  if (!['full', 'draft'].includes(quality)) throw new Error('--quality is full or draft');
  for (const k of ['from', 'to']) if (arg(k) && !isDay(arg(k))) throw new Error(`--${k} wants YYYY-MM-DD`);
  const opts = {
    archive: arg('archive'), framesDir: arg('frames'), out: arg('out'), from: arg('from'), to: arg('to'),
    quality, seed: num('seed', DEFAULT_SEED) >>> 0, fps: num('fps', 12), crf: num('crf', 22), hold: num('hold', 2), jobs: Math.max(1, num('jobs', 1) | 0),
    relayout: has('relayout'), doStitch: !has('no-stitch'), vertical: !has('no-vertical'), keepOld: has('keep-old'),
  };
  await timelapse(Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  main().catch(err => { console.error('timelapse: FAILED: ' + err.message); process.exit(1); });
}
