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

const INT = ['lines', 'files', 'folders', 'commits', 'seed'];

// One index entry, checked. Anything malformed is null, so a bad entry from the network never
// reaches a file path or the page.
export function cleanEntry(e){
  if (!e || typeof e !== 'object' || !isDay(e.date)) return null;
  if (typeof e.commit !== 'string' || !/^[0-9a-f]{7,40}$/.test(e.commit)) return null;
  const out = { date: e.date, commit: e.commit };
  for (const k of INT){
    if (!Number.isSafeInteger(e[k]) || e[k] < 0) return null;
    out[k] = e[k];
  }
  if (e.thumb === true) out.thumb = true;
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
  const e = { date: day, commit: data?.commit, lines: t.lines, files: t.files, folders: t.folders, commits: t.commits, seed: seedForDate(day) };
  if (thumb) e.thumb = true;
  const c = cleanEntry(e);
  if (!c) throw new Error('snapshot is missing its commit or totals');
  return c;
}

export const snapshotPath = day => `/data/archive/${day}.json`;
export const thumbPath = day => `/data/archive/${day}.webp`;
