// "Read by a person": which chapters a named person at HAND has read from
// start to finish (koH 2026-12-14: "a reviewed section to show we have
// reviewed manually"). Kept apart from the checked date in versions.mjs,
// which only says when a chapter was last compared with its sources.
//
//   learn/content/<course>/reviews.json
//     { "<module key>": [ { "by": "koH", "date": "2026-12-14", "text": "<fingerprint>" }, ... ] }
//
// "text" is a fingerprint of the chapter as it was read. When a word of the
// chapter changes, the fingerprint stops matching and the page says so: a
// review never covers words nobody read. Entries are written by
// learn/scripts/record-review.mjs, and only after that person says they read it.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fragmentPath } from './registry.mjs';
import { isDate, withoutChecked } from './versions.mjs';

export const REVIEWS_FILE = 'reviews.json';
export const BY_MAX = 40;

// source: the chapter without its checked line (versions.withoutChecked), so
// a new checked date alone does not undo a review.
export const textPrint = (source) => createHash('sha256').update(String(source).replace(/\r\n/g, '\n').trim()).digest('hex').slice(0, 16);

// The fingerprint of every chapter of a course as it is on disk now.
export const chapterPrints = (root, course) => Object.fromEntries(course.modules.map((m) => [
  m.key, textPrint(withoutChecked(fs.readFileSync(path.join(root, fragmentPath(course, m)), 'utf8'))),
]));

export function validateReviews(def, course, today) {
  if (!def || typeof def !== 'object' || Array.isArray(def)) return ['must be an object of { <module key>: [reviews] }'];
  const errors = [];
  const keys = new Set(course.modules.map((m) => m.key));
  for (const [key, list] of Object.entries(def)) {
    if (!keys.has(key)) { errors.push(`"${key}" is not a module of ${course.key}`); continue; }
    if (!Array.isArray(list) || !list.length) { errors.push(`${key}: needs a list of reviews (leave the module out when there are none)`); continue; }
    let prev = null;
    list.forEach((r, i) => {
      const at = `${key} review ${i + 1}`;
      if (!r || typeof r !== 'object' || Array.isArray(r)) { errors.push(`${at}: must be an object`); return; }
      const extra = Object.keys(r).filter((k) => !['by', 'date', 'text'].includes(k));
      if (extra.length) errors.push(`${at}: unknown field ${extra.join(', ')}`);
      if (typeof r.by !== 'string' || !r.by.trim() || [...r.by].length > BY_MAX || /[<>]/.test(r.by)) errors.push(`${at}: by must name the person who read it (plain text, ${BY_MAX} characters at most)`);
      if (!isDate(r.date)) errors.push(`${at}: date must be a real YYYY-MM-DD`);
      else {
        if (r.date > today) errors.push(`${at}: date ${r.date} is in the future`);
        if (prev && r.date < prev) errors.push(`${at}: date ${r.date} is before the review above it (${prev})`);
        prev = r.date;
      }
      if (!/^[0-9a-f]{16}$/.test(r.text || '')) errors.push(`${at}: text must be the chapter's fingerprint (use learn/scripts/record-review.mjs)`);
    });
  }
  return errors;
}

// { <module key>: { state: 'read' | 'changed' | 'none', by, date } }
// prints: { <module key>: the fingerprint of the chapter as it is now }
export function chapterReviews(def, course, prints) {
  return Object.fromEntries(course.modules.map((m) => {
    const last = ((def || {})[m.key] || []).at(-1);
    if (!last) return [m.key, { state: 'none', by: null, date: null }];
    return [m.key, { state: last.text === prints[m.key] ? 'read' : 'changed', by: last.by, date: last.date }];
  }));
}
