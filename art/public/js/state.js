// Small pure helpers shared by the app and the tests. No DOM here.
import { isDay, seedForDate } from './days.js';

export const DEFAULT_SEED = 426558;
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// "2026-02" -> "February 2026"; short: "Feb 2026".
export function monthName(key, { short = false } = {}){
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!m) return '';
  const name = LONG[Number(m[2]) - 1];
  if (!name) return '';
  return (short ? name.slice(0, 3) : name) + ' ' + m[1];
}

// "#day=2026-12-12" -> the day whose archived snapshot to paint, or null.
export function parseDay(hash){
  const d = new URLSearchParams(String(hash || '').replace(/^#/, '')).get('day');
  return isDay(d) ? d : null;
}

// "#seed=426558&month=2026-12" -> { seed, month, day }. Anything unknown or
// malformed falls back to the default seed (a day's own seed for a daily
// piece) and the latest month.
export function parseHash(hash, monthKeys = []){
  const p = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  const latest = monthKeys.length ? monthKeys[monthKeys.length - 1] : null;
  const day = parseDay(hash);
  const rawSeed = p.get('seed');
  const n = rawSeed !== null && /^\d{1,9}$/.test(rawSeed) ? Number(rawSeed) : NaN;
  const seed = Number.isSafeInteger(n) ? n : day ? seedForDate(day) : DEFAULT_SEED;
  const rawMonth = p.get('month');
  const month = rawMonth && monthKeys.includes(rawMonth) ? rawMonth : latest;
  return { seed, month, day };
}

export function formatHash({ seed, month, day = null }){
  const p = new URLSearchParams();
  if (day) p.set('day', day);
  p.set('seed', String(seed >>> 0));
  if (month) p.set('month', month);
  return '#' + p.toString();
}

export const fmt = n => Number(n || 0).toLocaleString('en-US');

// Lines per folder at a month end (latest month or unknown = today).
export function linesFor(data, folder, month){
  const h = data.history && month && data.history[month];
  if (!h || typeof h[folder.name] !== 'number') return folder.lines;
  return h[folder.name];
}

// The first month in which any folder has painted lines.
export function firstPaintedIndex(data){
  const keys = (data.months || []).map(m => m.key);
  const i = keys.findIndex(k => data.folders.some(f => linesFor(data, f, k) > 0));
  return i < 0 ? 0 : i;
}

export function joinsFor(data, name){
  return (data.links || [])
    .filter(([a, b]) => a === name || b === name)
    .map(([a, b, w]) => ({ name: a === name ? b : a, weight: w }))
    .sort((x, y) => y.weight - x.weight);
}

export function topLangs(folder, n = 4){
  const langs = Object.entries(folder.langs || {}).sort((a, b) => b[1] - a[1]).slice(0, n);
  const total = langs.reduce((s, [, v]) => s + v, 0) || 1;
  // A language that rounds to 0% is left off the card rather than shown as "sh 0%".
  return langs.map(([ext, lines]) => ({ ext, lines, share: Math.round(lines / total * 100) }))
    .filter((l, i) => i === 0 || l.share > 0);
}

// The canvas's accessible name: what the painting shows, in words.
export function ariaLabel(data, month){
  const present = data.folders
    .map(f => ({ f, lines: linesFor(data, f, month) }))
    .filter(x => x.lines > 0);
  const when = monthName(month) || 'today';
  if (!present.length) return `A sheet of watercolour paper: none of the code had been written yet in ${when}. A test strip along the bottom shows commits by month.`;
  const total = present.reduce((s, x) => s + x.lines, 0);
  const top = present.slice().sort((a, b) => b.lines - a.lines).slice(0, 3)
    .map(x => `${x.f.name} (${fmt(x.lines)} lines, ${x.f.pigment})`).join(', ');
  return `A watercolour painting of the HAND code as it was in ${when}: ${present.length} pools of pigment, one per folder, ${fmt(total)} lines in all. The largest are ${top}. Lines of each folder's own code are written faintly inside its pool, channels join folders whose code names each other, and a test strip along the bottom shows commits by month. The colour map lists every folder.`;
}
