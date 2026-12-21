// M1 of the digital marketing track: a course may require another course.
// Reading never locks; the certification track (enroll, saved progress,
// baseline, review, graded quiz and graduation) opens once the learner
// graduated the required course or holds a live clearance. The pair here is
// the fixture course (B) requiring claude-code-101 (A). The real registry
// gates marketing-pro on marketing-basics; the tests that need a registry with
// no requires strip them (ungatedRegistry below).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import core from '../lib/core-esm.mjs';
import { validateRegistry } from '../lib/registry.mjs';
import { buildOutputs } from '../build.mjs';
import { setup } from './helpers/fake-backend.mjs';
import { fixtureRegistry, fixtureRoot } from './helpers/fixture-registry.mjs';
import { A, B, COACH_PW, gatedRegistry, withGatedApi } from './helpers/gated-registry.mjs';

const PW = COACH_PW;

// The fixture registry with every requires taken out: what the API saw before
// any course was gated.
function ungatedRegistry() {
  const reg = fixtureRegistry({ live: true });
  for (const c of reg.courses) delete c.requires;
  return reg;
}

const addr = () => `learner-${crypto.randomUUID().slice(0, 8)}@handprotocol.org`;

describe('core.courseAccess', () => {
  const course = { key: 'b', requires: 'a' };
  test('no requirement: open', () => {
    assert.deepEqual(core.courseAccess({ course: { key: 'a' } }), { open: true, why: 'no_requirement', requires: null });
    assert.deepEqual(core.courseAccess({ course: { key: 'a', requires: '' } }).why, 'no_requirement');
    assert.equal(core.courseAccess({}).open, true);
  });
  test('graduated the required course: open, from either enrollment shape', () => {
    const at = '2026-12-01T00:00:00Z';
    assert.deepEqual(core.courseAccess({ course, enrollments: { a: { graduated_at: at } } }), { open: true, why: 'graduated', requires: 'a' });
    assert.equal(core.courseAccess({ course, enrollments: [{ course_key: 'a', graduated_at: at }] }).why, 'graduated');
    assert.equal(core.courseAccess({ course, enrollments: { a: { graduated_at: null } } }).open, false);
    assert.equal(core.courseAccess({ course, enrollments: { b: { graduated_at: at } } }).open, false, 'graduating B itself does not count');
  });
  test('a live clearance for this course: open; one for another course: not', () => {
    assert.deepEqual(core.courseAccess({ course, clearances: [{ course_key: 'b' }] }), { open: true, why: 'cleared', requires: 'a' });
    assert.equal(core.courseAccess({ course, clearances: [{ course_key: 'c' }] }).open, false);
  });
  test('a clearance taken back: locked; taken back later than now: still open', () => {
    const now = Date.parse('2026-12-06T12:00:00Z');
    assert.equal(core.courseAccess({ course, clearances: [{ course_key: 'b', revoked_at: '2026-12-06T11:00:00Z' }], now }).open, false);
    assert.equal(core.courseAccess({ course, clearances: [{ course_key: 'b', revoked_at: '2026-12-06T13:00:00Z' }], now }).open, true);
  });
  test('neither: locked, and says what it requires', () => {
    assert.deepEqual(core.courseAccess({ course, enrollments: {}, clearances: [] }), { open: false, why: 'locked', requires: 'a' });
    assert.deepEqual(core.ACCESS_WHY, ['no_requirement', 'graduated', 'cleared', 'locked']);
  });
});

describe('registry: requires', () => {
  test('a valid pair passes', () => {
    assert.deepEqual(validateRegistry(gatedRegistry()), []);
  });
  test('an unknown course, the course itself, a retired course and a circle are refused', () => {
    const unknown = gatedRegistry();
    unknown.courses.find((c) => c.key === B).requires = 'no-such-course';
    assert.match(validateRegistry(unknown).join('\n'), /requires must name another course/);

    const self = gatedRegistry();
    self.courses.find((c) => c.key === B).requires = B;
    assert.match(validateRegistry(self).join('\n'), /requires names the course itself/);

    const retired = gatedRegistry();
    const old = retired.courses.find((c) => c.status === 'retired');
    if (old) {
      retired.courses.find((c) => c.key === B).requires = old.key;
      assert.match(validateRegistry(retired).join('\n'), /which is retired/);
    }
    const r2 = gatedRegistry();
    r2.courses.find((c) => c.key === B).status = 'retired';
    r2.courses.find((c) => c.key === A).requires = B;
    assert.match(validateRegistry(r2).join('\n'), /which is retired/);

    const circle = gatedRegistry();
    circle.courses.find((c) => c.key === A).requires = B;
    assert.match(validateRegistry(circle).join('\n'), /goes round in a circle/);
  });
  test('the real registry gates marketing-pro on marketing-basics, and nothing else', () => {
    const real = JSON.parse(fs.readFileSync(new URL('../courses.json', import.meta.url), 'utf8'));
    assert.deepEqual(real.courses.filter((c) => c.requires !== undefined).map((c) => [c.key, c.requires]), [['marketing-pro', 'marketing-basics']]);
    assert.deepEqual(validateRegistry(real), []);
  });
});

describe('API: the gate', () => {
  test('signing up on B makes the account but no B enrollment; me says B is locked', async (t) => {
    const h = withGatedApi(t);
    const res = await h.call({ action: 'signup', v: 2, course: B, name: 'Ada', email: addr(), passcode: 'fake-pass-1', mode: 'solo', website: '' });
    assert.equal(res.status, 200);
    assert.ok(!h.backend.tables.course_enrollments.some((e) => e.course_key === B), 'not enrolled in B');
    assert.deepEqual(res.json.access[B], { open: false, why: 'locked', requires: A });
    assert.deepEqual(res.json.access[A], { open: true, why: 'no_requirement', requires: null });
    assert.deepEqual(res.json.clearances, []);
    const me = await h.call({ action: 'me', v: 2, course: B, token: res.json.token });
    assert.equal(me.json.access[B].open, false);
  });

  test('every certification-track action on B is refused 403 locked with a kind sentence', async (t) => {
    const h = withGatedApi(t);
    const { token, learner } = await h.signup({ email: addr(), course: B, v: 2 });
    const before = h.backend.tables.course_progress.length;
    const calls = [
      { action: 'view', lesson: 'start' },
      { action: 'progress', lesson: 'start', status: 'complete', checkpoint: { quiz: {} } },
      { action: 'progress', lesson: 'wrap-up', status: 'complete', checkpoint: { manual: true } },
      { action: 'enroll', door: 'owner' },
      { action: 'baseline', answers: { q1: 'a' }, known: [], start: null },
      { action: 'review', review: {} },
    ];
    for (const c of calls) {
      const res = await h.call({ ...c, v: 2, course: B, token });
      assert.equal(res.status, 403, c.action);
      assert.equal(res.json.code, 'locked');
      assert.equal(res.json.requires, A);
      assert.match(res.json.error, /You can read every lesson of this course\. Saved progress and the quiz open when you finish ".+" or have an invite\. The certificate is coming and is not ready yet\./);
      assert.doesNotMatch(res.json.error, /—|--/);
    }
    assert.equal(h.backend.tables.course_progress.length, before, 'nothing saved');
    assert.ok(!h.backend.tables.course_enrollments.some((e) => e.course_key === B && e.learner_id === learner.id));
    assert.ok(!h.backend.tables.course_enrollments.some((e) => e.course_key === B && e.graduated_at), 'no graduation');
    // Help is never locked: "I'm stuck" and pins still work.
    assert.equal((await h.call({ action: 'pin', v: 2, course: B, token, lesson: 'start', anchor: 'intro', title: 'Intro' })).status, 200);
  });

  test('graduating A opens B', async (t) => {
    const h = withGatedApi(t);
    const { token, learner } = await h.signup({ email: addr(), v: 2 });
    h.backend.tables.course_enrollments.find((e) => e.learner_id === learner.id && e.course_key === A).graduated_at = new Date().toISOString();
    const res = await h.call({ action: 'progress', v: 2, course: B, token, lesson: 'start', status: 'in_progress' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.access[B], { open: true, why: 'graduated', requires: A });
    assert.equal((await h.call({ action: 'enroll', v: 2, course: B, token, door: 'owner' })).status, 200);
  });

  test('a coach gives a clearance: B opens; takes it back: B locks again', async (t) => {
    const h = withGatedApi(t);
    const { token, learner } = await h.signup({ email: addr(), v: 2 });
    const give = await h.call({ action: 'coach_clear', v: 2, course: A, password: PW, learner_id: learner.id, clear_course: B, give: true, note: 'Met at the workshop' });
    assert.equal(give.status, 200);
    assert.equal(give.json.cleared, true);
    assert.ok(give.json.coach_token);
    const row = h.backend.tables.course_clearances[0];
    assert.equal(row.source, 'admin');
    assert.equal(row.course_key, B);
    assert.equal(row.note, 'Met at the workshop');
    // Twice is still one live clearance.
    assert.equal((await h.call({ action: 'coach_clear', v: 2, password: PW, learner_id: learner.id, clear_course: B, give: true })).status, 200);
    assert.equal(h.backend.tables.course_clearances.length, 1);

    const open = await h.call({ action: 'progress', v: 2, course: B, token, lesson: 'start', status: 'in_progress' });
    assert.equal(open.status, 200);
    assert.equal(open.json.access[B].why, 'cleared');
    assert.equal(open.json.clearances.length, 1);
    assert.deepEqual(Object.keys(open.json.clearances[0]).sort(), ['course_key', 'created_at', 'source']);

    const coach = await h.call({ action: 'coach', v: 2, course: A, password: PW });
    assert.equal(coach.json.clearances.length, 1);
    assert.equal(coach.json.clearances[0].learner_id, learner.id);
    assert.equal(coach.json.courses.find((c) => c.key === B).requires, A);

    const back = await h.call({ action: 'coach_clear', v: 2, password: PW, learner_id: learner.id, clear_course: B, give: false });
    assert.equal(back.status, 200);
    assert.equal(back.json.cleared, false);
    assert.ok(h.backend.tables.course_clearances[0].revoked_at);
    assert.equal((await h.call({ action: 'progress', v: 2, course: B, token, lesson: 'start', status: 'in_progress' })).status, 403);
    const kinds = h.backend.tables.course_events.map((e) => e.kind);
    assert.ok(kinds.includes('clearance') && kinds.includes('clearance_taken_back'));
  });

  test('coach_clear refuses a wrong password, a bad learner, a course with no requirement, a missing give, another site', async (t) => {
    const h = withGatedApi(t);
    const { learner } = await h.signup({ email: addr(), v: 2 });
    const base = { action: 'coach_clear', v: 2, password: PW, learner_id: learner.id, clear_course: B, give: true };
    assert.equal((await h.call({ ...base, password: 'wrong' })).status, 401);
    assert.equal((await h.call({ ...base, learner_id: 'x' })).status, 400);
    assert.equal((await h.call({ ...base, learner_id: crypto.randomUUID() })).status, 404);
    const open = await h.call({ ...base, clear_course: A });
    assert.equal(open.status, 400);
    assert.match(open.json.error, /open to everyone already/);
    assert.equal((await h.call({ ...base, clear_course: 'nope' })).status, 400);
    assert.equal((await h.call({ ...base, give: 'yes' })).status, 400);
    assert.equal((await h.call(base, { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal(h.backend.tables.course_clearances.length, 0);
  });

  test('without migration 069: A works as before, B stays locked without a 500, coach_clear answers 503', async (t) => {
    const h = withGatedApi(t);
    for (const k of ['course_clearances', 'course_invites', 'course_invite_blocks']) delete h.backend.tables[k];
    h.backend.no069Columns = true;
    const { token, learner } = await h.signup({ email: addr(), v: 2 });
    assert.equal((await h.call({ action: 'progress', v: 2, course: A, token, lesson: '00-welcome', status: 'in_progress' })).status, 200);
    const me = await h.call({ action: 'me', v: 2, course: B, token });
    assert.equal(me.status, 200);
    assert.deepEqual(me.json.clearances, []);
    assert.equal((await h.call({ action: 'progress', v: 2, course: B, token, lesson: 'start', status: 'in_progress' })).status, 403);
    const clear = await h.call({ action: 'coach_clear', v: 2, password: PW, learner_id: learner.id, clear_course: B, give: true });
    assert.equal(clear.status, 503);
    assert.equal(clear.json.code, 'needs_069');
    assert.equal((await h.call({ action: 'coach', v: 2, course: A, password: PW })).status, 200);
    assert.ok(h.logs.some(([, line]) => /069_course_access_invites\.sql/.test(line)), 'the log names the migration');
  });
});

describe('API: a registry without requires behaves exactly as before', () => {
  test('no access or clearances fields, and no clearance reads', async (t) => {
    const registry = ungatedRegistry();
    assert.ok(registry.courses.every((c) => !('requires' in c)), 'no course is gated');
    const h = setup({ registry });
    t.after(() => h.restore());
    const { token } = await h.signup({ email: addr(), course: B, v: 2 });
    const me = await h.call({ action: 'me', v: 2, course: B, token });
    assert.equal(me.json.access, undefined);
    assert.equal(me.json.clearances, undefined);
    assert.equal((await h.call({ action: 'progress', v: 2, course: B, token, lesson: 'start', status: 'in_progress' })).status, 200);
    const coach = await h.call({ action: 'coach', v: 2, course: B, password: PW });
    assert.equal(coach.json.clearances, undefined);
    assert.ok(!coach.json.courses.some((c) => 'requires' in c));
    assert.ok(!h.backend.restCalls.some((c) => c.table === 'course_clearances'), 'never read');
  });
  test('an old (v1) tab on a gated registry gets its old shape', async (t) => {
    const h = withGatedApi(t);
    const { token } = await h.signup({ email: addr() });
    const me = await h.call({ action: 'me', token });
    assert.deepEqual(Object.keys(me.json).sort(), ['learner', 'pins', 'progress']);
  });
});

describe('build: the access note', () => {
  test('B pages and its picker card carry the note naming A; A pages do not; registry.js says requires', (t) => {
    const root = fixtureRoot(t, { live: true });
    const regFile = path.join(root, 'learn/courses.json');
    const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
    reg.courses.find((c) => c.key === B).requires = A;
    fs.writeFileSync(regFile, JSON.stringify(reg, null, 2));
    const out = buildOutputs(root);
    const page = (suffix) => [...out].find(([rel]) => rel.endsWith(suffix))[1];
    const bLesson = page(`/${B}/start/index.html`);
    assert.match(bLesson, new RegExp(`data-access-note="${B}"`));
    assert.match(bLesson, /A free account opens every lesson\. Saved progress and the graded quiz open when you finish <a href="[^"]+">Build your first app with Claude Code<\/a> or have an invite\. The certificate is coming and is not ready yet\./);
    assert.ok(bLesson.indexOf('data-access-note') < bLesson.indexOf('<article'), 'above the lesson, which stays whole');
    assert.match(page(`/${B}/index.html`), /data-access-note/);
    assert.doesNotMatch(page('/00-welcome/index.html'), /data-access-note/);
    const picker = out.get('web/academy/index.html');
    if (picker) assert.match(picker, new RegExp(`data-access-note="${B}">Free account to read`));
    assert.match(out.get('web/academy/registry.js'), /"requires": "claude-code-101"/);
  });
});
