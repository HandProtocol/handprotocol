// Loads and checks learn/courses.json, the one list of courses and modules.
// Module number is the array position; nothing else stores it.

import fs from 'node:fs';
import path from 'node:path';
import core from './core-esm.mjs';

export const REGISTRY_FILE = 'learn/courses.json';
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
// Same shapes the course_enrollments checks allow (migration 064).
export const COURSE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
export const DOOR_KEY_RE = /^[a-z][a-z0-9-]{0,30}$/;
// retired: replaced by another course (the one whose legacy.course names
// it). Not built and not listed; its old URLs redirect to the new modules.
export const COURSE_STATUSES = ['live', 'draft', 'retired'];
const COURSE_TEXT = ['key', 'slug', 'title', 'short', 'summary', 'final', 'mapTagline'];
const MODULE_TEXT = ['key', 'title', 'desc', 'summary', 'minutesLabel', 'tagline'];
const MODULE_OPTIONAL_TEXT = ['stuckIntro', 'stuckDone', 'canNow'];
// A video id names <media.base><course>/<id>.mp4 (and .jpg for the poster).
export const VIDEO_ID_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
// Test-out ("Jump to the checkpoint") needs a real quiz: a checklist alone is
// the learner's own word.
export const TEST_OUT_MIN_QUESTIONS = 2;
// A section id, as fragment.mjs reads it from <section data-pin id="...">.
const SECTION_ID_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
const HTTPS_URL_RE = /^https:\/\/[^\s"'<>]+$/;

const isText = (v) => typeof v === 'string' && v.trim() !== '';

// Returns a list of problems; empty means the registry is usable.
export function validateRegistry(reg) {
  const errors = [];
  if (!reg || typeof reg !== 'object' || Array.isArray(reg)) return ['registry: must be a JSON object'];

  let reserved = [];
  if (!Array.isArray(reg.reservedSlugs) || !reg.reservedSlugs.every(isText)) {
    errors.push('registry: reservedSlugs must be a list of strings');
  } else {
    reserved = reg.reservedSlugs;
  }
  if (!Array.isArray(reg.courses) || !reg.courses.length) {
    errors.push('registry: courses must be a non-empty list');
    return errors;
  }

  const courseKeys = new Set();
  const slugs = new Set();
  const flatKeys = new Map(); // module keys that live directly under /academy/
  reg.courses.forEach((c, ci) => {
    const where = `course ${c && isText(c.key) ? c.key : '#' + ci}`;
    if (!c || typeof c !== 'object') { errors.push(`${where}: must be an object`); return; }
    for (const f of COURSE_TEXT) if (!isText(c[f])) errors.push(`${where}: ${f} is required`);
    if (isText(c.key)) {
      if (!COURSE_KEY_RE.test(c.key)) errors.push(`${where}: key "${c.key}" must be lowercase letters, digits and hyphens (41 at most)`);
      if (courseKeys.has(c.key)) errors.push(`${where}: course key "${c.key}" is used twice`);
      courseKeys.add(c.key);
    }
    if (isText(c.slug)) {
      if (!KEY_RE.test(c.slug)) errors.push(`${where}: slug "${c.slug}" must be lowercase letters, digits and hyphens`);
      if (reserved.includes(c.slug)) errors.push(`${where}: slug "${c.slug}" is reserved (${reserved.join(', ')})`);
      if (slugs.has(c.slug)) errors.push(`${where}: slug "${c.slug}" is used twice`);
      slugs.add(c.slug);
    }
    // A chip that promises human help is { open, paused } (the help switch).
    const isChip = (x) => isText(x) || (x && typeof x === 'object' && isText(x.open) && isText(x.paused) && Object.keys(x).length === 2);
    if (c.homeChips !== undefined && (!Array.isArray(c.homeChips) || !c.homeChips.every(isChip))) {
      errors.push(`${where}: homeChips must be a list of strings (or { open, paused } for a help promise)`);
    }
    if (!COURSE_STATUSES.includes(c.status)) errors.push(`${where}: status must be "live" or "draft" (or "retired" once another course replaces it)`);
    if (typeof c.baseline !== 'boolean') errors.push(`${where}: baseline must be true or false`);
    // versioned: every module carries a checked date and a change list (lib/versions.mjs).
    if (c.versioned !== undefined && typeof c.versioned !== 'boolean') errors.push(`${where}: versioned must be true or false`);
    // nuggets: modules are written as bite-size nuggets (lib/nuggets.mjs); needs versioned.
    if (c.nuggets !== undefined && typeof c.nuggets !== 'boolean') errors.push(`${where}: nuggets must be true or false`);
    if (c.nuggets === true && c.versioned !== true) errors.push(`${where}: nuggets needs versioned: true (nuggets.json carries the chapter versions)`);
    if (c.doors !== undefined && c.doors !== null) {
      if (!Array.isArray(c.doors) || !c.doors.length) {
        errors.push(`${where}: doors must be a non-empty list of { key, label }, or null`);
      } else {
        const doorKeys = new Set();
        c.doors.forEach((d, di) => {
          const dw = `${where} door ${d && isText(d.key) ? d.key : '#' + di}`;
          if (!d || typeof d !== 'object' || !isText(d.key) || !isText(d.label)) {
            errors.push(`${dw}: needs a key and a label`);
            return;
          }
          if (!DOOR_KEY_RE.test(d.key)) errors.push(`${dw}: key must start with a letter; lowercase letters, digits and hyphens (31 at most)`);
          if (doorKeys.has(d.key)) errors.push(`${dw}: door key "${d.key}" is used twice`);
          doorKeys.add(d.key);
        });
      }
    }
    if (!Array.isArray(c.modules) || !c.modules.length) {
      errors.push(`${where}: modules must be a non-empty list`);
      return;
    }
    const keys = new Set();
    c.modules.forEach((m, mi) => {
      const mw = `${where} module ${m && isText(m.key) ? m.key : '#' + mi}`;
      if (!m || typeof m !== 'object') { errors.push(`${mw}: must be an object`); return; }
      for (const f of MODULE_TEXT) if (!isText(m[f])) errors.push(`${mw}: ${f} is required`);
      for (const f of MODULE_OPTIONAL_TEXT) {
        if (m[f] !== undefined && !isText(m[f])) errors.push(`${mw}: ${f} must be text when set`);
      }
      if (!Number.isInteger(m.minutes) || m.minutes <= 0) errors.push(`${mw}: minutes must be a positive whole number`);
      if (m.testOut !== undefined && typeof m.testOut !== 'boolean') errors.push(`${mw}: testOut must be true or false`);
      if (m.scorecard !== undefined && typeof m.scorecard !== 'boolean') errors.push(`${mw}: scorecard must be true or false`);
      // A chapter of an outside video that follows this module; the fragment
      // carries the link (watchHref), and the build checks the two agree.
      if (m.watch !== undefined) {
        const w = m.watch;
        if (!w || typeof w !== 'object' || Array.isArray(w)) errors.push(`${mw}: watch must be { label, url, seconds }`);
        else {
          if (!isText(w.label)) errors.push(`${mw}: watch.label is required`);
          if (typeof w.url !== 'string' || !HTTPS_URL_RE.test(w.url)) errors.push(`${mw}: watch.url must be an https URL`);
          if (!Number.isInteger(w.seconds) || w.seconds < 0) errors.push(`${mw}: watch.seconds must be a whole number, 0 or more`);
        }
      }
      // A module the outside video has no chapter for says why, so the
      // missing link is a decision, not an oversight.
      if (m.watchNone !== undefined) {
        if (!isText(m.watchNone)) errors.push(`${mw}: watchNone must be the reason the video has no chapter for this module`);
        if (m.watch !== undefined) errors.push(`${mw}: has both watch and watchNone; keep one`);
      }
      if (m.video !== undefined && m.video !== null) {
        if (typeof m.video !== 'string' || !VIDEO_ID_RE.test(m.video)) {
          errors.push(`${mw}: video must be null or an id of lowercase letters, digits and hyphens`);
        } else if (!(reg.media && isText(reg.media.base))) {
          errors.push(`${mw}: has a video, so the registry needs media.base`);
        }
      }
      if (!isText(m.key)) return;
      if (!KEY_RE.test(m.key)) errors.push(`${mw}: key must be lowercase letters, digits and hyphens`);
      if (keys.has(m.key)) errors.push(`${mw}: module key "${m.key}" is used twice in this course`);
      keys.add(m.key);
      if (c.legacyFlatUrls) {
        if (reserved.includes(m.key)) errors.push(`${mw}: key "${m.key}" is reserved (${reserved.join(', ')})`);
        const other = flatKeys.get(m.key);
        if (other && other !== c.key) errors.push(`${mw}: key "${m.key}" clashes with course ${other} at /academy/${m.key}/`);
        flatKeys.set(m.key, c.key);
      }
    });
    if (isText(c.final) && !keys.has(c.final)) errors.push(`${where}: final "${c.final}" is not one of its modules`);
    // In a course that follows a video, every numbered module has a chapter
    // (watch) or the reason it has none (watchNone). The welcome is exempt.
    if (c.modules.some((m) => m && m.watch !== undefined)) {
      c.modules.slice(1).forEach((m, mi) => {
        if (m && typeof m === 'object' && m.watch === undefined && m.watchNone === undefined) {
          errors.push(`${where} module ${isText(m.key) ? m.key : '#' + (mi + 1)}: the other modules link a chapter of the video; give this one watch, or watchNone with the reason it has none`);
        }
      });
    }
    // One saved scorecard per learner and course (learn/content/<course>/scorecard.json).
    if (c.modules.filter((m) => m && m.scorecard === true).length > 1) {
      errors.push(`${where}: only one module may have scorecard: true`);
    }
  });

  // requires: the course a learner finishes (or holds a clearance for)
  // before this course's certification track opens. Reading never locks.
  const byKey = new Map(reg.courses.filter((c) => c && isText(c.key)).map((c) => [c.key, c]));
  reg.courses.forEach((c) => {
    if (!c || typeof c !== 'object' || c.requires === undefined) return;
    const where = `course ${c.key}`;
    const req = byKey.get(c.requires);
    if (!isText(c.requires) || !req) errors.push(`${where}: requires must name another course in the registry`);
    else if (c.requires === c.key) errors.push(`${where}: requires names the course itself`);
    else if (req.status === 'retired') errors.push(`${where}: requires ${c.requires}, which is retired`);
  });
  reg.courses.forEach((c) => {
    if (!c || c.requires === undefined) return;
    const seen = new Set([c.key]);
    let at = byKey.get(c.requires);
    while (at && isText(at.requires)) {
      if (seen.has(at.key)) { errors.push(`course ${c.key}: requires goes round in a circle (${[...seen].join(' -> ')})`); break; }
      seen.add(at.key);
      at = byKey.get(at.requires);
    }
  });

  // legacy: how an older course's lessons and section ids map onto this one
  // (used when learners move over from it). Checked once every course is known.
  reg.courses.forEach((c) => {
    if (!c || typeof c !== 'object' || c.legacy === undefined) return;
    errors.push(...validateLegacy(reg, c));
  });
  reg.courses.forEach((c) => {
    if (!c || c.status !== 'retired') return;
    const by = replacementOf(reg, c.key);
    if (!by) errors.push(`course ${c.key}: is retired, but no course has legacy.course "${c.key}" to send its learners to`);
    else if (by.status === 'retired') errors.push(`course ${c.key}: is replaced by ${by.key}, which is retired too`);
  });

  for (const [key, owner] of flatKeys) {
    if (slugs.has(key) && !reg.courses.some((c) => c.key === owner && c.slug === key)) {
      errors.push(`course ${owner} module ${key}: clashes with a course slug at /academy/${key}/`);
    }
  }
  if (!isText(reg.defaultCourse) || !courseKeys.has(reg.defaultCourse)) {
    errors.push('registry: defaultCourse must name one of the courses');
  } else if (reg.courses.find((c) => c && c.key === reg.defaultCourse).status !== 'live') {
    errors.push('registry: defaultCourse must be a live course');
  }
  if (reg.media !== undefined) {
    if (!reg.media || typeof reg.media !== 'object' || !isText(reg.media.base) ||
        !/^https:\/\/[^\s"'<>]+\/$/.test(reg.media.base)) {
      errors.push('registry: media.base must be an https URL ending in "/"');
    }
  }
  // The course a request without a `course` field means (a tab left open on
  // the client from before there was more than one course).
  if (!isText(reg.legacyDefaultCourse) || !courseKeys.has(reg.legacyDefaultCourse)) {
    errors.push('registry: legacyDefaultCourse must name one of the courses');
  } else if (reg.courses.find((c) => c && c.key === reg.legacyDefaultCourse).status === 'retired') {
    errors.push('registry: legacyDefaultCourse is retired; name the course that replaced it');
  }
  return errors;
}

function validateLegacy(reg, c) {
  const where = `course ${c.key} legacy`;
  const L = c.legacy;
  const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isMap(L)) return [`${where}: must be { course, lessons, anchors }`];
  const errors = [];
  const keys = new Set((Array.isArray(c.modules) ? c.modules : []).map((m) => m && m.key));
  const old = reg.courses.find((o) => o && o.key === L.course);
  if (!isText(L.course) || !old || L.course === c.key) {
    errors.push(`${where}: course must name another course in the registry`);
  }
  if (!isMap(L.lessons)) errors.push(`${where}: lessons must map each old module key to a module key`);
  else {
    for (const [from, to] of Object.entries(L.lessons)) {
      if (!keys.has(to)) errors.push(`${where}: lessons.${from} is "${to}", not a module of ${c.key}`);
    }
    if (old && Array.isArray(old.modules)) {
      const oldKeys = old.modules.map((m) => m && m.key);
      for (const k of oldKeys) if (!(k in L.lessons)) errors.push(`${where}: lessons has no entry for ${old.key} module ${k}`);
      for (const k of Object.keys(L.lessons)) if (!oldKeys.includes(k)) errors.push(`${where}: lessons.${k} is not a module of ${old.key}`);
    }
  }
  if (L.anchors !== undefined) {
    if (!isMap(L.anchors)) errors.push(`${where}: anchors must map a section id to a module key`);
    else {
      for (const [id, to] of Object.entries(L.anchors)) {
        if (!SECTION_ID_RE.test(id)) errors.push(`${where}: anchors key "${id}" is not a section id`);
        if (!keys.has(to)) errors.push(`${where}: anchors.${id} is "${to}", not a module of ${c.key}`);
      }
    }
  }
  return errors;
}

// The link a fragment carries for a module's watch: the video at its chapter.
export function watchHref(watch) {
  return `${watch.url}${watch.url.includes('?') ? '&' : '?'}t=${watch.seconds}s`;
}

export function loadRegistry(root) {
  const file = path.join(root, REGISTRY_FILE);
  let reg;
  try {
    reg = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${REGISTRY_FILE} could not be read: ${err.message}`);
  }
  const errors = validateRegistry(reg);
  if (errors.length) throw new Error(`${REGISTRY_FILE} is invalid:\n  - ${errors.join('\n  - ')}`);
  return reg;
}

// Numbering lives in learn/lib/core.js (the browser and the functions use
// the same rule): the first module is the welcome, with no number; the rest
// are Module 1 to Module N.
export const moduleNumber = (index) => core.moduleNumber(index);
export const moduleLabel = (index) => core.moduleLabel(index);
export const moduleName = (course, index) => core.moduleName(index, course.modules[index].title);
export const numberedCount = (course) => core.numberedCount(course.modules.length);
export const numberWord = (n) => core.numberWord(n);
// "A welcome and 8 modules", "A welcome and 1 module", "One lesson"; words: "eight".
export const courseSize = (course, words = false) => core.courseSizeText(course.modules.length, words);
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Cross-references in lesson prose and course data are tokens, so moving or
// inserting a module never leaves a stale number:
//   {{module:<key>}}   "Module 6", or "the welcome" for the first module
//   {{Module:<key>}}   the same to start a sentence ("The welcome")
//   {{module_count}}   "eight" (numbered modules), {{Module_count}} "Eight"
// Returns { text, errors }; an unknown key or token is an error.
export const MODULE_TOKEN_RE = /\{\{\s*([A-Za-z_]+)(?::([a-z0-9-]+))?\s*\}\}/g;
export function resolveModuleTokens(text, course) {
  const errors = [];
  const out = String(text).replace(MODULE_TOKEN_RE, (all, name, key) => {
    if ((name === 'module' || name === 'Module') && key) {
      const i = course.modules.findIndex((m) => m.key === key);
      if (i === -1) { errors.push(`${all}: "${key}" is not a module of ${course.key}`); return all; }
      if (i > 0) return moduleLabel(i);
      return name === 'Module' ? 'The welcome' : 'the welcome';
    }
    if (!key && (name === 'module_count' || name === 'Module_count')) {
      const w = numberWord(numberedCount(course));
      return name === 'Module_count' ? capital(w) : w;
    }
    errors.push(`${all}: unknown token (use {{module:<key>}} or {{module_count}})`);
    return all;
  });
  return { text: out, errors };
}

// Every string in a JSON value, tokens resolved (scorecard fixes, baseline
// intros). errors collects the problems.
export function resolveTokensDeep(value, course, errors) {
  if (typeof value === 'string') {
    const typed = HARD_MODULE_NUMBER_RE.exec(value);
    if (typed) errors.push(`"${typed[0]}" is typed in; write {{module:<key>}} so the number follows the registry`);
    const r = resolveModuleTokens(value, course);
    errors.push(...r.errors);
    return r.text;
  }
  if (Array.isArray(value)) return value.map((v) => resolveTokensDeep(v, course, errors));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveTokensDeep(v, course, errors)]));
  }
  return value;
}

// A number written into prose or a button instead of a token or "Complete
// this module". "Module 3", "Module 03", "Module 0".
export const HARD_MODULE_NUMBER_RE = /\bModule\s+\d/;

export function defaultCourse(reg) {
  return reg.courses.find((c) => c.key === reg.defaultCourse);
}

export function liveCourses(reg) {
  return reg.courses.filter((c) => c.status === 'live');
}

// Every course that has pages: live and draft ones.
export function builtCourses(reg) {
  return reg.courses.filter((c) => c.status !== 'retired');
}

// The course that took over `key` (its legacy.course is key), or null.
export function replacementOf(reg, key) {
  return reg.courses.find((c) => c && c.legacy && typeof c.legacy === 'object' && c.legacy.course === key) || null;
}

// /academy/ lists the courses only once two or more are live; until then it is
// the default course's home, exactly as before.
export function hasPicker(reg) {
  return liveCourses(reg).length >= 2;
}

// learn-api.js keeps a copy of this rule (courseHomeUrl); a test keeps them equal.
export function courseHomeUrl(reg, course) {
  return !hasPicker(reg) && course.key === reg.defaultCourse ? '/academy/' : `/academy/${course.slug}/`;
}

export function courseHomePath(reg, course) {
  return `web${courseHomeUrl(reg, course)}index.html`;
}

// Today's course keeps its flat URLs (/academy/<key>/); later courses nest.
export function moduleUrl(course, mod) {
  return course.legacyFlatUrls ? `/academy/${mod.key}/` : `/academy/${course.slug}/${mod.key}/`;
}

// Output path relative to the repo root.
export function modulePagePath(course, mod) {
  return `web${moduleUrl(course, mod)}index.html`;
}

export function fragmentPath(course, mod) {
  return `learn/content/${course.key}/${mod.key}.html`;
}

export function baselinePath(course) {
  return `learn/content/${course.key}/baseline.json`;
}

export function achievementsPath(course) {
  return `learn/content/${course.key}/achievements.json`;
}

export function scorecardPath(course) {
  return `learn/content/${course.key}/scorecard.json`;
}

// Captions are kept in git beside the fragment and served same-origin.
export function captionsPath(course, mod) {
  return `learn/content/${course.key}/${mod.key}.vtt`;
}

export function captionsUrl(course, mod) {
  return `/academy/media/${course.key}/${mod.key}.vtt`;
}
