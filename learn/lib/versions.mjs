// Chapter versions (phase M8). A course with versioned: true keeps, for every
// module, the date a person last read it against its sources and a list of
// what changed:
//
//   first line of the fragment   <!-- checked: 2026-12-06 -->
//   learn/content/<course>/changes.json
//     { "<module key>": [ { "version": 1, "date": "2026-12-06", "what": "First published." }, ... ] }
//
// Entries run oldest first, versions 1, 2, 3 with no gaps, dates never going
// back. "suggestion" (a number) names the accepted suggestion behind a change
// (M9). The build fails when a chapter was last checked more than
// FRESH_MONTHS ago: re-read it against its sources and set a new date.

export const CHANGES_FILE = 'changes.json';
export const FRESH_MONTHS = 6;
export const WHAT_MAX = 300;
export const HISTORY_BASE = 'https://github.com/HandProtocol/handprotocol/commits/main/';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const CHECKED_RE = /^<!-- checked: (\S+) -->\n/;

export function isDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// The date on the fragment's first line, or null.
export function checkedDate(source) {
  const m = CHECKED_RE.exec(source);
  return m ? m[1] : null;
}

// The fragment without its checked line (the page shows the date its own way).
export const withoutChecked = (source) => source.replace(CHECKED_RE, '');

// today: YYYY-MM-DD. The last day a chapter checked on `date` is still fresh.
export function freshUntil(date) {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + FRESH_MONTHS);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

export const todayIso = (now = new Date()) => now.toISOString().slice(0, 10);

// Problems with one course's changes.json and checked lines.
//   def      the parsed changes.json
//   checked  { <module key>: date or null } from the fragments
//   today    YYYY-MM-DD
export function validateChanges(def, course, checked, today) {
  const errors = [];
  if (!def || typeof def !== 'object' || Array.isArray(def)) return ['must be an object of { <module key>: [changes] }'];
  const keys = new Set(course.modules.map((m) => m.key));
  for (const k of Object.keys(def)) if (!keys.has(k)) errors.push(`"${k}" is not a module of ${course.key}`);
  for (const mod of course.modules) {
    const list = def[mod.key];
    const date = checked[mod.key];
    if (!Array.isArray(list) || !list.length) {
      errors.push(`${mod.key}: needs a list of changes, the first { "version": 1, "date": ..., "what": "First published." }`);
      continue;
    }
    let prev = null;
    list.forEach((c, i) => {
      const at = `${mod.key} change ${i + 1}`;
      if (!c || typeof c !== 'object' || Array.isArray(c)) { errors.push(`${at}: must be an object`); return; }
      const extra = Object.keys(c).filter((k) => !['version', 'date', 'what', 'suggestion'].includes(k));
      if (extra.length) errors.push(`${at}: unknown field ${extra.join(', ')}`);
      if (c.version !== i + 1) errors.push(`${at}: version must be ${i + 1} (versions count up from 1 with no gaps)`);
      if (!isDate(c.date)) errors.push(`${at}: date must be a real YYYY-MM-DD`);
      else {
        if (prev && c.date < prev) errors.push(`${at}: date ${c.date} is before the change above it (${prev})`);
        if (c.date > today) errors.push(`${at}: date ${c.date} is in the future`);
        prev = c.date;
      }
      if (typeof c.what !== 'string' || !c.what.trim()) errors.push(`${at}: what must say what changed`);
      else if ([...c.what].length > WHAT_MAX) errors.push(`${at}: what is longer than ${WHAT_MAX} characters`);
      else if (/[<>]/.test(c.what)) errors.push(`${at}: what is plain text (no < or >)`);
      if (c.suggestion !== undefined && !(Number.isInteger(c.suggestion) && c.suggestion > 0)) {
        errors.push(`${at}: suggestion must be the number of the accepted suggestion`);
      }
    });
    if (!date) {
      errors.push(`${mod.key}: the fragment's first line must be <!-- checked: YYYY-MM-DD -->`);
    } else if (!isDate(date)) {
      errors.push(`${mod.key}: checked date "${date}" is not a real YYYY-MM-DD`);
    } else {
      if (date > today) errors.push(`${mod.key}: checked date ${date} is in the future`);
      if (prev && date < prev) errors.push(`${mod.key}: checked ${date}, before its last change (${prev}); a change is checked when it lands`);
      if (freshUntil(date) < today) {
        errors.push(`${mod.key}: last checked ${date}, more than ${FRESH_MONTHS} months ago. Read it against its sources, fix what changed (add a change), then set <!-- checked: ${today} -->`);
      }
    }
  }
  return errors;
}

// { <module key>: { version, checked, changes (newest first), history } }
export function chapterVersions(def, course, checked) {
  const out = {};
  for (const mod of course.modules) {
    const list = def[mod.key];
    out[mod.key] = {
      version: list.length,
      checked: checked[mod.key],
      changes: list.slice().reverse(),
      history: `${HISTORY_BASE}learn/content/${course.key}/${mod.key}.html`,
    };
  }
  return out;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function longDate(date) {
  const [y, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
