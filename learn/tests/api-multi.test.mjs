// learn-api.js with two courses (the real one plus the fixture course from
// fixtures/second-course), against the fake backend: course resolution,
// every action scoped per course, enroll, baseline, skipped, graduation per
// course, the coach payload old and new, and a database without 064.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, progressRow, pingsMatching } from './helpers/fake-backend.mjs';
import { passingCheckpoint } from './helpers/final-quiz.mjs';
import { fixtureRegistry, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';
import { courseHomeUrl } from '../lib/registry.mjs';

const LEGACY = 'claude-code-101';
const FX = FIXTURE_COURSE.key;
const FX_TITLE = FIXTURE_COURSE.title;

function withApi(t, { live = false, env } = {}) {
  const h = setup({ registry: fixtureRegistry({ live }), env });
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}

const enrollment = (h, learnerId, course) =>
  h.backend.tables.course_enrollments.find((e) => e.learner_id === learnerId && e.course_key === course);
const rowIn = (h, learnerId, course, lesson) =>
  h.backend.tables.course_progress.find((r) => r.learner_id === learnerId && r.course_key === course && r.lesson_key === lesson);

describe('resolveCourse', () => {
  test('an unknown or malformed course is a 400 on every action', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    for (const course of ['nope', '', 42, ['claude-code-101'], { key: FX }]) {
      for (const action of ['me', 'view', 'progress', 'enroll', 'coach', 'signup', 'login']) {
        const res = await h.call({ action, course, token, v: 2 });
        assert.equal(res.status, 400, `${action} ${JSON.stringify(course)}`);
        assert.equal(res.json.error, 'Unknown course.');
      }
    }
  });
  test('no course means the legacy course; a draft course is accepted by key', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    assert.equal((await h.call({ action: 'view', lesson: '00-welcome', token })).status, 200);
    assert.ok(rowIn(h, learner.id, LEGACY, '00-welcome'));
    assert.equal((await h.call({ action: 'view', lesson: '00-welcome', course: FX, token })).status, 400);
    assert.equal((await h.call({ action: 'view', lesson: 'start', token })).status, 400);
    assert.equal((await h.call({ action: 'view', lesson: 'start', course: FX, token })).status, 200);
    assert.ok(rowIn(h, learner.id, FX, 'start'));
  });
});

describe('signup', () => {
  test('into the second course with a door: enrollment, copy and links name that course', async (t) => {
    const h = withApi(t);
    const res = await h.call({
      action: 'signup', v: 2, course: FX, door: 'owner', name: 'Ada', email: 'ada@example.com',
      passcode: 'fake-pass-1', mode: 'solo', website: '',
    });
    assert.equal(res.status, 200);
    const id = res.json.learner.id;
    assert.equal(enrollment(h, id, FX).door, 'owner');
    assert.equal(enrollment(h, id, LEGACY), undefined, 'not enrolled in the other course');
    assert.deepEqual(Object.keys(res.json.enrollments), [FX]);
    assert.equal(res.json.enrollments[FX].door, 'owner');
    const alert = pingsMatching(h.backend, /New course learner/)[0].text;
    assert.match(alert, new RegExp(`Course: ${FX_TITLE}`));
    assert.match(alert, /Door: I(&#39;|')?.*run the business/);
    const welcome = h.backend.emails.find((e) => /Welcome/.test(e.subject));
    assert.equal(welcome.subject, `Welcome to HAND Academy: your ${FIXTURE_COURSE.short} course`);
    assert.match(welcome.text, new RegExp(`"${FX_TITLE}\\."`));
    assert.match(welcome.text, new RegExp(`https://handprotocol\\.org/academy/${FX}/\\n`));
  });
  test('an unknown door, or a door on a course without doors, is a 400 and makes no account', async (t) => {
    const h = withApi(t);
    const base = { action: 'signup', name: 'B', email: 'b@example.com', passcode: 'fake-pass-1' };
    assert.equal((await h.call({ ...base, course: FX, door: 'nope' })).status, 400);
    assert.equal((await h.call({ ...base, door: 'owner' })).status, 400);
    assert.equal(h.backend.tables.course_learners.length, 0);
  });
  test('an old-client signup enrolls in the legacy course and answers in the old shape', async (t) => {
    const h = withApi(t);
    const res = await h.call({ action: 'signup', name: 'Old', email: 'old@example.com', passcode: 'fake-pass-1', mode: 'guided', website: '' });
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.json), ['token', 'learner', 'progress', 'pins']);
    assert.ok(enrollment(h, res.json.learner.id, LEGACY));
    const welcome = h.backend.emails.find((e) => /Welcome/.test(e.subject));
    assert.match(welcome.text, /https:\/\/handprotocol\.org\/academy\/\n/);
  });
});

describe('state shape: v2 gets every course, an old caller gets today\'s', () => {
  async function twoCourses(h) {
    const s = await h.signup({ v: 2 });
    await h.call({ action: 'progress', v: 2, lesson: '00-welcome', status: 'complete', token: s.token });
    await h.call({ action: 'progress', v: 2, course: FX, lesson: 'start', status: 'complete', token: s.token });
    await h.call({ action: 'pin', v: 2, lesson: '03-first-conversation', anchor: 'say-no', token: s.token });
    await h.call({ action: 'pin', v: 2, course: FX, lesson: 'start', anchor: 'first-idea', token: s.token });
    return s;
  }
  test('me with v: 2 returns rows of both courses with course_key, and enrollments', async (t) => {
    const h = withApi(t);
    const s = await twoCourses(h);
    const me = await h.call({ action: 'me', v: 2, course: FX, token: s.token });
    assert.equal(me.status, 200);
    assert.deepEqual(me.json.progress.map((r) => [r.course_key, r.lesson_key]).sort(), [[LEGACY, '00-welcome'], [FX, 'start']]);
    assert.deepEqual(me.json.pins.map((p) => [p.course_key, p.anchor]).sort(), [[LEGACY, 'say-no'], [FX, 'first-idea']]);
    assert.deepEqual(Object.keys(me.json.enrollments).sort(), [LEGACY, FX].sort());
    for (const e of Object.values(me.json.enrollments)) {
      assert.deepEqual(Object.keys(e), ['door', 'baseline', 'baseline_at', 'started_at', 'graduated_at', 'intent', 'plan', 'review']);
    }
  });
  test('me and login without v: only the legacy course, exactly today\'s keys', async (t) => {
    const h = withApi(t);
    const s = await twoCourses(h);
    const email = h.backend.tables.course_learners[0].email;
    for (const res of [
      await h.call({ action: 'me', token: s.token }),
      await h.call({ action: 'login', email, passcode: 'fake-passcode-123' }),
    ]) {
      assert.equal(res.status, 200);
      assert.ok(!('enrollments' in res.json));
      assert.deepEqual(res.json.progress.map((r) => Object.keys(r)), [['lesson_key', 'status', 'checkpoint', 'updated_at']]);
      assert.equal(res.json.progress[0].lesson_key, '00-welcome');
      assert.deepEqual(res.json.pins.map((r) => Object.keys(r)), [['lesson_key', 'anchor', 'title', 'note', 'created_at', 'resolved_at']]);
    }
  });
});

describe('actions per course', () => {
  test('view enrolls once and never overwrites the door', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'enroll', v: 2, course: FX, door: 'helper', token });
    await h.call({ action: 'view', v: 2, course: FX, lesson: 'start', token });
    assert.equal(enrollment(h, learner.id, FX).door, 'helper');
    assert.equal(h.backend.tables.course_enrollments.filter((e) => e.learner_id === learner.id).length, 2);
  });
  test('the same lesson key and anchor in two courses are two rows', async (t) => {
    const reg = fixtureRegistry();
    reg.courses.at(-1).modules[0].key = '00-welcome';
    const h2 = setup({ registry: reg });
    t.after(h2.restore);
    const s = await h2.signup();
    await h2.call({ action: 'stuck', v: 2, lesson: '00-welcome', note: 'a', token: s.token });
    await h2.call({ action: 'progress', v: 2, course: FX, lesson: '00-welcome', status: 'complete', token: s.token });
    assert.equal(rowIn(h2, s.learner.id, LEGACY, '00-welcome').status, 'stuck');
    assert.equal(rowIn(h2, s.learner.id, FX, '00-welcome').status, 'complete');
    await h2.call({ action: 'pin', v: 2, lesson: '00-welcome', anchor: 'x', token: s.token });
    await h2.call({ action: 'pin', v: 2, course: FX, lesson: '00-welcome', anchor: 'x', token: s.token });
    await h2.call({ action: 'unpin', v: 2, course: FX, lesson: '00-welcome', anchor: 'x', token: s.token });
    const pins = h2.backend.tables.course_pins;
    assert.equal(pins.length, 2);
    assert.equal(pins.find((p) => p.course_key === LEGACY).resolved_at, null);
    assert.ok(pins.find((p) => p.course_key === FX).resolved_at);
  });
  test('stuck in the second course alerts with its course and lesson titles', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    const res = await h.call({ action: 'stuck', v: 2, course: FX, lesson: 'wrap-up', note: 'hm', token });
    assert.equal(res.status, 200);
    const alert = pingsMatching(h.backend, /learner is stuck/)[0].text;
    assert.match(alert, new RegExp(`Course: ${FX_TITLE}`));
    assert.match(alert, /Lesson: Wrap up/);
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'stuck' && e.course_key === FX));
  });
  test('events carry the course they happened in', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    await h.call({ action: 'view', v: 2, course: FX, lesson: 'start', token });
    await h.call({ action: 'view', v: 2, lesson: '00-welcome', token });
    const views = h.backend.tables.course_events.filter((e) => e.kind === 'lesson_view');
    assert.deepEqual(views.map((e) => e.course_key), [FX, LEGACY]);
  });
});

describe('skipped', () => {
  const L = 'start';
  test('skipped is stored and logged once; it can move on to in_progress or complete', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const call = (status) => h.call({ action: 'progress', v: 2, course: FX, lesson: L, status, token });
    assert.equal((await call('skipped')).status, 200);
    assert.equal(rowIn(h, learner.id, FX, L).status, 'skipped');
    await call('skipped');
    assert.equal(h.backend.tables.course_events.filter((e) => e.kind === 'skipped').length, 1);
    await call(undefined);
    assert.equal(rowIn(h, learner.id, FX, L).status, 'skipped', 'an omitted status keeps skipped');
    await call('in_progress');
    assert.equal(rowIn(h, learner.id, FX, L).status, 'in_progress');
    await call('skipped');
    await call('complete');
    assert.equal(rowIn(h, learner.id, FX, L).status, 'complete');
    await call('skipped');
    assert.equal(rowIn(h, learner.id, FX, L).status, 'complete', 'complete stays terminal');
  });
  test('skipping a stuck lesson logs skipped and unstuck', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    await h.call({ action: 'stuck', v: 2, course: FX, lesson: L, note: '', token });
    await h.call({ action: 'progress', v: 2, course: FX, lesson: L, status: 'skipped', token });
    const kinds = h.backend.tables.course_events.map((e) => e.kind);
    assert.ok(kinds.includes('skipped') && kinds.includes('unstuck'));
  });
});

describe('graduation per course', () => {
  test('the second course graduates on its own enrollment only', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', v: 2, course: FX, lesson: 'wrap-up', status: 'complete', token });
    assert.ok(enrollment(h, learner.id, FX).graduated_at);
    assert.equal(h.backend.tables.course_learners[0].graduated_at, null, 'legacy column is for the legacy course');
    assert.equal(enrollment(h, learner.id, LEGACY).graduated_at, null);
    const alerts = pingsMatching(h.backend, /Course graduate/);
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].text, new RegExp(`Finished: ${FX_TITLE}`));
  });
  test('the legacy course writes both its enrollment and course_learners.graduated_at, once', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    await h.call({ action: 'progress', v: 2, lesson: '08-level-up', status: 'complete', checkpoint: passingCheckpoint('claude-code-101', '08-level-up'), token });
    await h.call({ action: 'progress', lesson: '08-level-up', status: 'in_progress', token });
    assert.ok(enrollment(h, learner.id, LEGACY).graduated_at);
    assert.equal(h.backend.tables.course_learners[0].graduated_at, enrollment(h, learner.id, LEGACY).graduated_at);
    assert.equal(pingsMatching(h.backend, /Course graduate/).length, 1);
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'graduated' && e.course_key === LEGACY));
  });
  test('a learner who graduated before 064 keeps the date and gets no second alert', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const before = '2026-11-01T00:00:00.000Z';
    h.backend.tables.course_learners[0].graduated_at = before;
    await h.call({ action: 'progress', lesson: '08-level-up', status: 'complete', checkpoint: passingCheckpoint('claude-code-101', '08-level-up'), token });
    assert.equal(enrollment(h, learner.id, LEGACY).graduated_at, before);
    assert.equal(pingsMatching(h.backend, /Course graduate/).length, 0);
  });
});

describe('enroll', () => {
  test('joins a course with one activity line and no email; repeat is quiet; a new door pings', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const emails = h.backend.emails.length;
    const res = await h.call({ action: 'enroll', v: 2, course: FX, door: 'owner', token });
    assert.equal(res.status, 200);
    assert.equal(res.json.enrollments[FX].door, 'owner');
    assert.equal(enrollment(h, learner.id, FX).door, 'owner');
    const lines = () => h.backend.telegram.filter((m) => /Course (enrollment|door)/.test(m.text));
    assert.equal(lines().length, 1);
    assert.match(lines()[0].text, new RegExp(`Joined: ${FX_TITLE}`));
    await h.call({ action: 'enroll', v: 2, course: FX, token });
    await h.call({ action: 'enroll', v: 2, course: FX, door: 'owner', token });
    assert.equal(lines().length, 1);
    assert.equal(enrollment(h, learner.id, FX).door, 'owner', 'an omitted door keeps the saved one');
    await h.call({ action: 'enroll', v: 2, course: FX, door: 'helper', token });
    assert.equal(lines().length, 2);
    assert.equal(h.backend.emails.length, emails, 'enroll never sends email');
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'enroll' && e.course_key === FX));
  });
  test('a bad door is a 400 and writes nothing', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    for (const door of ['nope', 7, 'Owner']) {
      assert.equal((await h.call({ action: 'enroll', v: 2, course: FX, door, token })).status, 400);
    }
    assert.equal((await h.call({ action: 'enroll', v: 2, door: 'owner', token })).status, 400);
    assert.equal(enrollment(h, learner.id, FX), undefined);
  });
  test('needs a session', async (t) => {
    const h = withApi(t);
    assert.equal((await h.call({ action: 'enroll', v: 2, course: FX })).status, 401);
  });
});

describe('baseline', () => {
  const good = { answers: { q1: 'a', role: 'owner', tools: ['maps', 'reviews'], years: 3, ok: true }, known: ['start'], start: 'wrap-up' };
  test('stores answers, known and start on the enrollment with baseline_at', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const res = await h.call({ action: 'baseline', v: 2, course: FX, ...good, token });
    assert.equal(res.status, 200);
    const e = enrollment(h, learner.id, FX);
    assert.deepEqual(e.baseline, good);
    assert.ok(e.baseline_at);
    assert.deepEqual(res.json.enrollments[FX].baseline, good);
    assert.ok(h.backend.tables.course_events.some((ev) => ev.kind === 'baseline'));
    assert.equal(h.backend.emails.length, 1, 'only the welcome email');
  });
  test('known and start may be left out', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    assert.equal((await h.call({ action: 'baseline', v: 2, course: FX, answers: {}, token })).status, 200);
    assert.deepEqual(enrollment(h, learner.id, FX).baseline, { answers: {}, known: [], start: null });
  });
  test('validation', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const bad = async (over, re) => {
      const res = await h.call({ action: 'baseline', v: 2, course: FX, ...good, ...over, token });
      assert.equal(res.status, 400, JSON.stringify(over).slice(0, 80));
      assert.match(res.json.error, re);
    };
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`q${i}`, 'a']));
    await bad({ answers: many }, /Too many/);
    await bad({ answers: null }, /missing/);
    await bad({ answers: ['a'] }, /missing/);
    await bad({ answers: { 'bad key!': 'a' } }, /Bad baseline answer/);
    await bad({ answers: { q1: { nested: true } } }, /Bad baseline answer/);
    await bad({ known: ['00-welcome'] }, /known/);
    await bad({ known: ['start', 'start'] }, /known/);
    await bad({ known: 'start' }, /known/);
    await bad({ start: '00-welcome' }, /start/);
    await bad({ start: 3 }, /start/);
    assert.equal(enrollment(h, learner.id, FX), undefined);
    const legacy = await h.call({ action: 'baseline', v: 2, ...good, known: [], start: null, token });
    assert.equal(legacy.status, 400, 'the legacy course has baseline: false');
  });
  test('8 KB cap measured as Postgres measures jsonb, so the table check never trips', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    const pg = (v) => (Array.isArray(v) ? `[${v.map(pg).join(', ')}]`
      : v && typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${pg(x)}`).join(', ')}}`
        : JSON.stringify(v));
    const sized = (n) => ({
      answers: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, 'x'.repeat(n)])), known: [], start: null,
    });
    // The largest payload that JSON.stringify says fits, but jsonb text does not.
    let n = 300;
    while (JSON.stringify(sized(n + 1)).length <= 8192) n++;
    assert.ok(JSON.stringify(sized(n)).length <= 8192 && pg(sized(n)).length > 8192, 'found the gap');
    const over = await h.call({ action: 'baseline', v: 2, course: FX, ...sized(n), token });
    assert.equal(over.status, 400);
    assert.match(over.json.error, /too large/);
    let m = n;
    while (pg(sized(m)).length > 8192) m--;
    const fits = await h.call({ action: 'baseline', v: 2, course: FX, ...sized(m), token });
    assert.equal(fits.status, 200, 'the largest jsonb that fits is stored');
    assert.ok(!h.logs.some(([, msg]) => /baseline check violated/.test(msg)), 'never reached the table check');
  });
});

describe('coach', () => {
  async function seed(h) {
    const a = await h.signup({ name: 'Ann' });
    const b = await h.signup({ name: 'Bo' });
    await h.call({ action: 'progress', v: 2, lesson: '00-welcome', status: 'complete', token: a.token });
    await h.call({ action: 'enroll', v: 2, course: FX, door: 'owner', token: b.token });
    await h.call({ action: 'progress', v: 2, course: FX, lesson: 'start', status: 'complete', token: b.token });
    return { a, b };
  }
  test('an old coach tab (no course, no v) gets the legacy lessons, rows and the full event feed', async (t) => {
    const h = withApi(t);
    await seed(h);
    const res = await h.call({ action: 'coach', password: 'fake-coach-password' });
    assert.equal(res.status, 200);
    assert.ok(res.json.lessons['00-welcome']);
    assert.ok(!res.json.lessons.start);
    assert.deepEqual(res.json.progress.map((p) => p.course_key), [LEGACY]);
    assert.ok(res.json.events.some((e) => e.course_key === FX), 'event feed is not filtered');
    assert.equal(res.json.learners.length, 2);
  });
  test('naming a course returns that course, plus courses and enrollments', async (t) => {
    const h = withApi(t, { live: true });
    const { b } = await seed(h);
    const res = await h.call({ action: 'coach', v: 2, course: FX, password: 'fake-coach-password' });
    assert.equal(res.status, 200);
    assert.equal(res.json.course, FX);
    assert.deepEqual(Object.keys(res.json.lessons), ['start', 'wrap-up']);
    assert.deepEqual(res.json.progress.map((p) => [p.learner_id, p.lesson_key]), [[b.learner.id, 'start']]);
    assert.ok(res.json.events.every((e) => e.course_key === FX));
    assert.deepEqual(res.json.courses.map((c) => c.key), [LEGACY, 'local-audit', 'claude-code', 'marketing-basics', 'marketing-pro', 'ai-basics', 'design', FX]);
    // The first module is the welcome, with no number; the rest count from 1.
    assert.deepEqual(res.json.courses.at(-1).modules.map((m) => [m.num, m.label]), [[null, 'Welcome'], [1, 'Module 1']]);
    const fxEnrolled = res.json.enrollments.filter((e) => e.course_key === FX);
    assert.deepEqual(fxEnrolled.map((e) => [e.learner_id, e.door]), [[b.learner.id, 'owner']]);
    // Only the course asked about: another course's learners are not the coach's to see here.
    assert.equal(res.json.enrollments.filter((e) => e.course_key === LEGACY).length, 0);
    assert.deepEqual(res.json.learners.map((l) => l.id), [b.learner.id]);
  });
  test('carries what the Phase 3 coach view reads: baseline with its date, test-out and skipped rows', async (t) => {
    const h = withApi(t);
    const b = await h.signup({ name: 'Bo' });
    await h.call({ action: 'baseline', v: 2, course: FX, answers: { b1: 'a', b2: 'no' }, known: ['start'], start: 'wrap-up', token: b.token });
    await h.call({ action: 'progress', v: 2, course: FX, lesson: 'start', status: 'complete', checkpoint: { quiz: { q1: 'a', q2: 'b' }, tasks_done: 0, via: 'testout' }, token: b.token });
    await h.call({ action: 'progress', v: 2, course: FX, lesson: 'wrap-up', status: 'skipped', token: b.token });
    await h.call({ action: 'progress', v: 2, course: FX, lesson: 'wrap-up', checkpoint: { known: ['last-idea'] }, token: b.token });
    const res = await h.call({ action: 'coach', v: 2, course: FX, password: 'fake-coach-password' });
    assert.equal(res.status, 200);
    const enr = res.json.enrollments.find((e) => e.learner_id === b.learner.id && e.course_key === FX);
    // What the page shows (how many known, where to start); the answers stay in the database.
    assert.deepEqual(enr.baseline, { known: ['start'], start: 'wrap-up' });
    assert.ok(enr.baseline_at);
    const rows = Object.fromEntries(res.json.progress.map((p) => [p.lesson_key, p]));
    assert.equal(rows.start.status, 'complete');
    assert.equal(rows.start.checkpoint.via, 'testout');
    assert.equal(rows['wrap-up'].status, 'skipped', 'a known-sections save keeps the skip');
    // Saved checkpoint bodies are not sent; only via, the stuck note and the scorecard are.
    assert.equal(rows['wrap-up'].checkpoint, null);
    assert.deepEqual(rows.start.checkpoint, { via: 'testout' });
  });
  test('course homes in the payload follow the same rule as the build', async (t) => {
    for (const live of [false, true]) {
      const h = setup({ registry: fixtureRegistry({ live }) });
      try {
        const res = await h.call({ action: 'coach', v: 2, password: 'fake-coach-password' });
        const reg = fixtureRegistry({ live });
        assert.deepEqual(res.json.courses.map((c) => c.home), reg.courses.map((c) => courseHomeUrl(reg, c)));
      } finally {
        h.restore();
      }
    }
    assert.ok(t);
  });
});

describe('a database without migration 064', () => {
  test('fails loudly in the logs, not silently, on signup and on view', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    delete h.backend.tables.course_enrollments;
    const view = await h.call({ action: 'view', lesson: '00-welcome', token });
    assert.equal(view.status, 500);
    const signup = await h.call({ action: 'signup', name: 'C', email: 'c@example.com', passcode: 'fake-pass-1' });
    assert.equal(signup.status, 500);
    const loud = h.logs.filter(([level, m]) => level === 'error' && /missing migration 064/.test(m) && /064_course_multi\.sql/.test(m));
    assert.equal(loud.length, 2);
  });
  test('a skipped write against the old status check names 064 too', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    const real = h.backend.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/course_progress') && init && init.method === 'POST' && /"skipped"/.test(init.body)) {
        return new Response(JSON.stringify({ code: '23514', message: 'new row for relation "course_progress" violates check constraint "course_progress_status_check"' }), { status: 400 });
      }
      return real(url, init);
    };
    const res = await h.call({ action: 'progress', v: 2, course: FX, lesson: 'start', status: 'skipped', token });
    assert.equal(res.status, 500);
    assert.ok(h.logs.some(([level, m]) => level === 'error' && /missing migration 064/.test(m)));
  });
});

describe('the local-audit course on the API (Phase 4)', () => {
  const LA = 'local-audit';
  test('sign-up with a door, a saved scorecard, and the coach payload for both real courses', async (t) => {
    const h = setup();
    t.after(h.restore);
    const bad = await h.call({ action: 'signup', v: 2, course: LA, door: 'helper', name: 'X', email: 'x@example.com', passcode: 'secret1' });
    assert.equal(bad.status, 400);
    const s = await h.signup({ name: 'Ann', course: LA, door: 'owner' });
    assert.equal(enrollment(h, s.learner.id, LA).door, 'owner');
    const a = {};
    for (let i = 0; i < 22; i++) a[`item-${i}`] = ['y', 'n', 'u'][i % 3];
    const scorecard = { a, biz: 'Taco Stand', date: '2026-12-05', at: '2026-12-05T10:00:00.000Z' };
    const saved = await h.call({ action: 'progress', v: 2, course: LA, lesson: 'run-the-audit', checkpoint: { scorecard }, token: s.token });
    assert.equal(saved.status, 200);
    await h.call({ action: 'progress', v: 2, course: LA, lesson: 'run-the-audit', status: 'complete', checkpoint: { quiz: {}, tasks_done: 5 }, token: s.token });
    const row = rowIn(h, s.learner.id, LA, 'run-the-audit');
    assert.equal(row.status, 'complete');
    assert.deepEqual(row.checkpoint.scorecard, scorecard, 'completing keeps the scorecard');

    const res = await h.call({ action: 'coach', v: 2, course: LA, password: 'fake-coach-password' });
    assert.equal(res.status, 200);
    assert.equal(res.json.course, LA);
    const summaries = Object.fromEntries(res.json.courses.map((c) => [c.key, c]));
    assert.deepEqual(Object.keys(summaries), [LEGACY, LA, 'claude-code', 'marketing-basics', 'marketing-pro', 'ai-basics', 'design']);
    assert.equal(summaries[LA].status, 'draft');
    assert.equal(summaries[LA].home, '/academy/local-audit/');
    assert.equal(summaries[LEGACY].home, '/academy/');
    assert.deepEqual(summaries[LA].doors.map((d) => d.key), ['rep', 'owner']);
    assert.equal(summaries[LA].modules.length, 9);
    const enr = res.json.enrollments.find((e) => e.learner_id === s.learner.id && e.course_key === LA);
    assert.equal(enr.door, 'owner');
    assert.deepEqual(res.json.progress.map((p) => [p.lesson_key, p.checkpoint.scorecard.biz]), [['run-the-audit', 'Taco Stand']]);
    const legacy = await h.call({ action: 'coach', v: 2, course: LEGACY, password: 'fake-coach-password' });
    assert.ok(legacy.json.progress.every((p) => p.course_key === LEGACY));
  });
});
