// Daily pieces: small pure helpers shared by the app, the daily page, scripts/daily.mjs and the tests.
// No DOM here. A day is a 'YYYY-MM-DD' string in America/Chicago (HAND is in Austin).

export const ZONE = 'America/Chicago';
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// A real calendar day written as YYYY-MM-DD (rejects 2026-02-30 and anything else).
export function isDay(s){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''));
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

// The date in Austin at a given moment.
export function chicagoDate(now = new Date()){
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// Each day paints with its own seed, read off the date: 2026-12-12 -> 20261212.
export function seedForDate(day){
  if (!isDay(day)) throw new Error('not a day: ' + day);
  return Number(day.replaceAll('-', ''));
}

// '2026-12-12' -> '12 December 2026'.
export function dayLabel(day){
  if (!isDay(day)) return '';
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${LONG[m - 1]} ${y}`;
}

const INT = ['lines', 'files', 'commits', 'seed'];
const FOCUS = /^[a-z0-9][a-z0-9-]{0,39}$/;

// One index entry, checked. Anything malformed is null, so a bad entry from the network never
// reaches a file path or the page.
const BUILT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
export function cleanEntry(e){
  if (!e || typeof e !== 'object' || !isDay(e.date)) return null;
  if (typeof e.commit !== 'string' || !/^[0-9a-f]{7,40}$/.test(e.commit)) return null;
  const out = { date: e.date, commit: e.commit };
  for (const k of INT){
    if (!Number.isSafeInteger(e[k]) || e[k] < 0) return null;
    out[k] = e[k];
  }
  // Data v2 counts projects, v1 counted folders; an entry has one or the other.
  const count = e.projects !== undefined ? 'projects' : 'folders';
  if (!Number.isSafeInteger(e[count]) || e[count] < 0) return null;
  out[count] = e[count];
  if (Array.isArray(e.focus)){
    if (e.focus.length > 3 || !e.focus.every(f => typeof f === 'string' && FOCUS.test(f))) return null;
    out.focus = [...e.focus];
  }
  // The day's lines changed per project, { slug: [added, removed] }: the progress strip on the Daily
  // page reads these, so it needs one small file, not every snapshot.
  if (e.changes !== undefined){
    const c = cleanChanges(e.changes);
    if (!c) return null;
    out.changes = c;
  }
  if (e.thumb === true) out.thumb = true;
  if (typeof e.builtAt === 'string' && BUILT.test(e.builtAt)) out.builtAt = e.builtAt;
  return out;
}

const isCount = n => Number.isSafeInteger(n) && n >= 0;
export function cleanChanges(c){
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const keys = Object.keys(c);
  if (keys.length > 64) return null;
  const out = {};
  for (const k of keys.sort()){
    const v = c[k];
    if (!FOCUS.test(k) || !Array.isArray(v) || v.length !== 2 || !v.every(isCount)) return null;
    out[k] = [v[0], v[1]];
  }
  return out;
}

// { slug: { added, removed, commits } } -> { slug: [added, removed] } for every project whose
// code changed that day (a day of commits that changed no counted line has no entry).
export function changesOf(dayProjects){
  const out = {};
  for (const [slug, d] of Object.entries(dayProjects || {})){
    if (!d || !isCount(d.added) || !isCount(d.removed) || d.added + d.removed === 0) continue;
    out[slug] = [d.added, d.removed];
  }
  return out;
}

// The archive index: { days: [...] }, newest first, one entry per day.
export function cleanIndex(index){
  const days = Array.isArray(index?.days) ? index.days : [];
  return mergeIndex({ days: [] }, ...days);
}

// Add or replace entries by date; the result is sorted newest first. Adding an entry that is
// already there changes nothing, so a second run on the same day leaves the index as it was.
export function mergeIndex(index, ...entries){
  const by = new Map();
  for (const e of [...(Array.isArray(index?.days) ? index.days : []), ...entries]){
    const c = cleanEntry(e);
    if (c) by.set(c.date, c);
  }
  return { days: [...by.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)) };
}

// The entry a snapshot of repo.json makes for a day.
export function entryFor(day, data, { thumb = false } = {}){
  const t = data?.totals || {};
  const e = { date: day, commit: data?.commit, lines: t.lines, files: t.files, commits: t.commits, seed: seedForDate(day) };
  if (t.projects !== undefined) e.projects = t.projects; else e.folders = t.folders;
  if (data?.day && typeof data.day === 'object'){ e.focus = focusOf(data.day.projects); e.changes = changesOf(data.day.projects); }
  if (thumb) e.thumb = true;
  if (data?.builtAt) e.builtAt = data.builtAt;
  const c = cleanEntry(e);
  if (!c) throw new Error('snapshot is missing its commit or totals');
  return c;
}

// The top three projects of a day by lines changed, then commits (ties by slug).
export function focusOf(dayProjects, n = 3){
  return Object.entries(dayProjects || {}).filter(([, d]) => d && (d.added + d.removed + d.commits) > 0)
    .sort((a, b) => (b[1].added + b[1].removed) - (a[1].added + a[1].removed) || b[1].commits - a[1].commits || (a[0] < b[0] ? -1 : 1))
    .slice(0, n).map(([slug]) => slug);
}

// A kept day is rebuilt now and then (the nightly job rebuilds the day that just ended, and a
// --force run rebuilds any day), so its files carry the index entry's version in the query string:
// the service worker keeps a day's file by that version, and a rebuilt day is fetched again.
export const dayVersion = e => e ? [e.commit, e.lines, String(e.builtAt || '').replace(/\D/g, '')].filter(x => x !== '' && x !== undefined).join('-') : '';
const versioned = (path, e) => e ? `${path}?v=${encodeURIComponent(dayVersion(e))}` : path;
export const snapshotPath = (day, e) => versioned(`/data/archive/${day}.json`, e);
export const thumbPath = (day, e) => versioned(`/data/archive/${day}.webp`, e);
