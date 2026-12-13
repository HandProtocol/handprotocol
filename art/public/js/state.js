// Small pure helpers shared by the app and the tests. No DOM here.
import { isDay, seedForDate, dayLabel } from './days.js';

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
  return `A watercolour painting of the HAND code as it was in ${when}: ${plural(present.length, 'pool')} of pigment, one per project, ${fmt(total)} lines in all. The largest are ${top}. Lines of each public project's own code are written faintly inside its pool, channels join projects whose code names each other, and a test strip along the bottom shows commits by month. The colour map lists every project.`;
}

// ---------- a day's focus ----------
// "3 projects", "1 project".
export const plural = (n, one, many = one + 's') => `${fmt(n)} ${n === 1 ? one : many}`;

// Lines changed: { added, removed } from a snapshot's day, or [added, removed] from the index.
export const changedOf = d => !d ? 0 : Array.isArray(d) ? (d[0] || 0) + (d[1] || 0) : (d.added || 0) + (d.removed || 0);

// '+1,240', '+1,877 −4,601', '−30'; '' when nothing changed.
export function deltaText(added = 0, removed = 0){
  const parts = [];
  if (added > 0 || !removed) parts.push('+' + fmt(added));
  if (removed > 0) parts.push('−' + fmt(removed));
  return added || removed ? parts.join(' ') : '';
}

// How fresh a pool paints, 0..1, on a log scale of lines changed: 10 lines about .3, 100 about .55,
// 1,000 about .85, 3,000 and more 1. A day of commits that changed no counted line is just damp.
export const FULL_FOCUS = 3000;
export function focusStrength(changed, commits = 0){
  if (changed > 0) return Math.min(1, Math.log10(1 + changed) / Math.log10(1 + FULL_FOCUS));
  return commits > 0 ? 0.12 : 0;
}

// A slug with no pool (Develop has commits but no code lines yet) still needs a name.
export const nameForSlug = (slug, nameOf = {}) => nameOf[slug] || (slug.charAt(0).toUpperCase() + slug.slice(1)).replace(/-/g, ' ');

// The day's projects with changed lines, most first (ties by commits, then slug).
export function topChanges(dayProjects, n = 3){
  return Object.entries(dayProjects || {})
    .map(([slug, d]) => ({ slug, added: d?.added || 0, removed: d?.removed || 0, commits: d?.commits || 0, changed: changedOf(d) }))
    .filter(x => x.changed > 0)
    .sort((a, b) => b.changed - a.changed || b.commits - a.commits || (a.slug < b.slug ? -1 : 1))
    .slice(0, n);
}

// The pencil note on the paper: 'Today: Learn +1,240 · Kohsi +310', 'On 3 March 2026: ...', or
// 'A quiet day.' when no code changed.
export function focusNote(date, dayProjects, nameOf = {}, { today = false } = {}){
  const top = topChanges(dayProjects, 3);
  if (!top.length) return 'A quiet day.';
  const lead = today ? 'Today' : `On ${dayLabel(date) || 'this day'}`;
  return `${lead}: ` + top.map(x => `${nameForSlug(x.slug, nameOf)} ${deltaText(x.added, x.removed)}`).join(' · ');
}

// Which kind of pool: a named project, the demo sites, the private pool or the earlier work.
export function poolKind(f){
  if (f.group === 'private') return 'private';
  if (f.group === 'legacy') return 'legacy';
  if (f.memberCount && !f.group) return 'sites';
  return 'named';
}

// The colour map's order: named projects by size, then the demo sites, private work, earlier work.
const POOL_ORDER = { named: 0, sites: 1, private: 2, legacy: 3 };
export function mapOrder(folders){
  return folders.slice().sort((a, b) => POOL_ORDER[poolKind(a)] - POOL_ORDER[poolKind(b)] || b.lines - a.lines || (a.name < b.name ? -1 : 1));
}

// The top projects by lines changed over the seven days ending on `last` (index entries carry
// `changes`). -> slugs.
export function weekFocus(days, last, n = 3){
  if (!last) return [];
  const [y, m, d] = last.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, d - 6)).toISOString().slice(0, 10);
  const sum = {};
  for (const e of days || []){
    if (e.date < first || e.date > last || !e.changes) continue;
    for (const [slug, c] of Object.entries(e.changes)) sum[slug] = (sum[slug] || 0) + changedOf(c);
  }
  return Object.entries(sum).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map(([s]) => s);
}
