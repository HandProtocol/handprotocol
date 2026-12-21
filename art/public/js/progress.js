// The Daily page's progress strip and timelapse: small pure helpers, no DOM, so node tests can
// check them. A column is one day of the archive index; a frame is one day's snapshot painted in
// today's layout.
import { changedOf } from './state.js';

// Index days (any order) -> columns oldest first: { date, seed, total, segs: [{ slug, n }] }, the
// segments largest first. With only, a column keeps just that project's segment.
export function stripColumns(days, { only = null } = {}){
  return (days || []).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map(e => {
    const segs = Object.entries(e.changes || {})
      .filter(([slug]) => !only || slug === only)
      .map(([slug, c]) => ({ slug, n: changedOf(c) }))
      .filter(s => s.n > 0)
      .sort((a, b) => b.n - a.n || (a.slug < b.slug ? -1 : 1));
    return { date: e.date, seed: e.seed, total: segs.reduce((t, s) => t + s.n, 0), segs };
  });
}

// A column's height in px: a log scale of its lines changed against the busiest column shown, so
// one huge day does not flatten every other. 0 for a day with no change.
export function columnHeight(total, max, { min = 6, span = 120 } = {}){
  if (!(total > 0) || !(max > 0)) return 0;
  return Math.round(min + span * Math.log1p(total) / Math.log1p(max));
}

// Every project with a change somewhere in the index, by total lines changed. -> [{ slug, n }]
export function activeProjects(days){
  const sum = {};
  for (const e of days || []) for (const [slug, c] of Object.entries(e.changes || {})) sum[slug] = (sum[slug] || 0) + changedOf(c);
  return Object.entries(sum).filter(([, n]) => n > 0).map(([slug, n]) => ({ slug, n }))
    .sort((a, b) => b.n - a.n || (a.slug < b.slug ? -1 : 1));
}

// A day's snapshot -> the paint options of its timelapse frame (see paint.js paintSteps).
export function frameOptions(snap, { today = false } = {}){
  const date = snap?.day?.date || null;
  const lines = {};
  for (const p of snap?.projects || []) if (p && typeof p.slug === 'string' && p.lines > 0) lines[p.slug] = p.lines;
  const commits = {};
  for (const m of snap?.months || []) if (m && typeof m.key === 'string') commits[m.key] = m.commits || 0;
  return {
    quality: 'draft', lines, commits, today, steady: true, pinLabels: true,
    day: snap?.day && typeof snap.day === 'object' ? snap.day : null,
    asOf: date ? date.slice(0, 7) : null,
    sign: { commit: String(snap?.commit || ''), date: date || String(snap?.generatedAt || '') },
  };
}

// Timelapse speeds: 1x is about 8 days a second.
export const DAYS_PER_SECOND = 8;
// The frame index a clock reached: playback drops days rather than falling behind the clock.
export const frameAt = (startIdx, elapsedMs, speed, last) => Math.min(last, startIdx + Math.floor(elapsedMs * DAYS_PER_SECOND * speed / 1000));
