// The fixture course (B) requiring claude-code-101 (A): the pair the
// course-access and invite tests use. The real registry's own pair
// (marketing-pro requiring marketing-basics) rides along unchanged.

import assert from 'node:assert/strict';
import { setup } from './fake-backend.mjs';
import { fixtureRegistry, FIXTURE_COURSE } from './fixture-registry.mjs';

export const A = 'claude-code-101';
export const B = FIXTURE_COURSE.key;
export const COACH_PW = 'fake-coach-password';

export function gatedRegistry() {
  const reg = fixtureRegistry({ live: true });
  reg.courses.find((c) => c.key === B).requires = A;
  return reg;
}

export function withGatedApi(t, opts = {}) {
  const h = setup({ registry: gatedRegistry(), ...opts });
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}
