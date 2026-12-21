// A second course that exists only in the tests (fixtures/second-course), so
// the multi-course paths run without shipping placeholder content. It is a
// draft by default; { live: true } makes it a second live course.

import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './fake-backend.mjs';
import { preSwitchRegistry } from './pre-switch.mjs';

const FIXTURE_DIR = path.join(REPO, 'learn/tests/fixtures/second-course');

export const FIXTURE_COURSE = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, 'course.json'), 'utf8'));
// The real registry, as it was before the switch (helpers/pre-switch.mjs).
export const REAL_REGISTRY = preSwitchRegistry();

export function fixtureRegistry({ live = false } = {}) {
  const reg = JSON.parse(JSON.stringify(REAL_REGISTRY));
  reg.courses.push({ ...JSON.parse(JSON.stringify(FIXTURE_COURSE)), status: live ? 'live' : 'draft' });
  return reg;
}

// A temporary repo root holding what learn/build.mjs reads, with the fixture
// course added to the registry and its content in place. Removed after the test.
export function fixtureRoot(t, opts) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'learn-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const rel of ['learn/content', 'learn/lib/core.js', 'web/academy']) {
    fs.cpSync(path.join(REPO, rel), path.join(dir, rel), { recursive: true });
  }
  fs.writeFileSync(path.join(dir, 'learn/courses.json'), JSON.stringify(fixtureRegistry(opts), null, 2));
  fs.cpSync(path.join(FIXTURE_DIR, 'content'), path.join(dir, 'learn/content', FIXTURE_COURSE.key), { recursive: true });
  return dir;
}
