// The registry as it was before the switch (claude-code-101 live and the
// default, claude-code a draft), whatever learn/courses.json says today.
// Tests about the API, the client and the build engine that were written
// against the first course run on this, so they pass before and after
// learn/scripts/switch-to-rebuilt-course.mjs is applied. Before the switch it
// is the real registry, unchanged.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const LEGACY_KEY = 'claude-code-101';
const REAL = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'));

// True once the switch is applied to the committed registry.
export const LEGACY_RETIRED = REAL.courses.some((c) => c.key === LEGACY_KEY && c.status === 'retired');

export function preSwitchRegistry() {
  const reg = JSON.parse(JSON.stringify(REAL));
  if (!LEGACY_RETIRED) return reg;
  for (const c of reg.courses) {
    // It was the only live course then; courses opened since were drafts.
    c.status = c.key === LEGACY_KEY ? 'live' : 'draft';
  }
  reg.defaultCourse = LEGACY_KEY;
  reg.legacyDefaultCourse = LEGACY_KEY;
  return reg;
}
