// Loads and checks learn/courses.json, the one list of courses and modules.
// Module number is the array position; nothing else stores it.

import fs from 'node:fs';
import path from 'node:path';

export const REGISTRY_FILE = 'learn/courses.json';
const KEY_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
const COURSE_TEXT = ['key', 'slug', 'title', 'short', 'summary', 'final', 'mapTagline'];
const MODULE_TEXT = ['key', 'title', 'desc', 'summary', 'minutesLabel', 'tagline'];
const MODULE_OPTIONAL_TEXT = ['stuckIntro', 'stuckDone'];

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
  const flatKeys = new Map(); // module keys that live directly under /learn/
  reg.courses.forEach((c, ci) => {
    const where = `course ${c && isText(c.key) ? c.key : '#' + ci}`;
    if (!c || typeof c !== 'object') { errors.push(`${where}: must be an object`); return; }
    for (const f of COURSE_TEXT) if (!isText(c[f])) errors.push(`${where}: ${f} is required`);
    if (isText(c.key)) {
      if (!KEY_RE.test(c.key)) errors.push(`${where}: key "${c.key}" must be lowercase letters, digits and hyphens`);
      if (courseKeys.has(c.key)) errors.push(`${where}: course key "${c.key}" is used twice`);
      courseKeys.add(c.key);
    }
    if (isText(c.slug)) {
      if (!KEY_RE.test(c.slug)) errors.push(`${where}: slug "${c.slug}" must be lowercase letters, digits and hyphens`);
      if (reserved.includes(c.slug)) errors.push(`${where}: slug "${c.slug}" is reserved (${reserved.join(', ')})`);
      if (slugs.has(c.slug)) errors.push(`${where}: slug "${c.slug}" is used twice`);
      slugs.add(c.slug);
    }
    if (c.homeChips !== undefined && (!Array.isArray(c.homeChips) || !c.homeChips.every(isText))) {
      errors.push(`${where}: homeChips must be a list of strings`);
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
      if (!isText(m.key)) return;
      if (!KEY_RE.test(m.key)) errors.push(`${mw}: key must be lowercase letters, digits and hyphens`);
      if (keys.has(m.key)) errors.push(`${mw}: module key "${m.key}" is used twice in this course`);
      keys.add(m.key);
      if (c.legacyFlatUrls) {
        if (reserved.includes(m.key)) errors.push(`${mw}: key "${m.key}" is reserved (${reserved.join(', ')})`);
        const other = flatKeys.get(m.key);
        if (other && other !== c.key) errors.push(`${mw}: key "${m.key}" clashes with course ${other} at /learn/${m.key}/`);
        flatKeys.set(m.key, c.key);
      }
    });
    if (isText(c.final) && !keys.has(c.final)) errors.push(`${where}: final "${c.final}" is not one of its modules`);
  });

  for (const [key, owner] of flatKeys) {
    if (slugs.has(key) && !reg.courses.some((c) => c.key === owner && c.slug === key)) {
      errors.push(`course ${owner} module ${key}: clashes with a course slug at /learn/${key}/`);
    }
  }
  if (!isText(reg.defaultCourse) || !courseKeys.has(reg.defaultCourse)) {
    errors.push('registry: defaultCourse must name one of the courses');
  }
  return errors;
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

export const moduleNum = (index) => String(index).padStart(2, '0');

export function defaultCourse(reg) {
  return reg.courses.find((c) => c.key === reg.defaultCourse);
}

// Today's course keeps its flat URLs (/learn/<key>/); later courses nest.
export function moduleUrl(course, mod) {
  return course.legacyFlatUrls ? `/learn/${mod.key}/` : `/learn/${course.slug}/${mod.key}/`;
}

// Output path relative to the repo root.
export function modulePagePath(course, mod) {
  return `web${moduleUrl(course, mod)}index.html`;
}

export function fragmentPath(course, mod) {
  return `learn/content/${course.key}/${mod.key}.html`;
}
