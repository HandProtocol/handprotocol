// Round 4 on the API (fake PostgREST): the stuck form, "I figured it out",
// review rounds, intent and plan, the coach's Gone quiet list and "I reached
// out", graduation through core grading, and every one of them without
// migration 067 (degrade, never a 500).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, pingsMatching } from './helpers/fake-backend.mjs';
import { fixtureRegistry, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';

const FX = FIXTURE_COURSE.key;
const PW = 'fake-coach-password';

function withApi(t, { env } = {}) {
  const h = setup({ registry: fixtureRegistry({ live: true }), env });
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}

// A database where migration 067 has not been applied.
function without067(h) {
  delete h.backend.tables.course_stuck;
  delete h.backend.tables.course_followups;
  h.backend.no067Columns = true;
}

const STUCK = { action: 'stuck', v: 2, course: FX, lesson: 'start', reason: 'setup', doing: 'Install the app', happened: 'It asked for a password', tried: 'nothing', section: 'first-steps', last_answer: 'b' };

describe('the round 4 stuck form', () => {
  test('saves a stuck row with reason, tried and where they were; the alert names the reason', async (t) => {
    const h = withApi(t);
    const { token, learner } = await h.signup();
    const res = await h.call({ ...STUCK, token });
    assert.equal(res.status, 200);
    const row = h.backend.tables.course_stuck[0];
    assert.equal(row.learner_id, learner.id);
    assert.deepEqual([row.reason, row.doing, row.happened, row.tried, row.section, row.last_answer],
      ['setup', 'Install the app', 'It asked for a password', 'nothing', 'first-steps', 'b']);
    assert.equal(res.json.stuck_id, row.id);
    assert.equal(res.json.stuck.length, 1);
    // No help switch row yet: unknown, so the line is the paused wording (M2b).
    assert.match(res.json.stuck_response, /^Help is paused right now\. Your note is saved/);
    const alert = pingsMatching(h.backend, /stuck/)[0];
    assert.match(alert.text, /Reason: Setup/);
    assert.match(alert.text, /Tried: nothing yet/);
    assert.match(alert.text, /Trying to: Install the app/);
  });
  test('unknown reasons and unsafe sections are dropped, not refused', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    const res = await h.call({ ...STUCK, reason: 'urgent!!', section: '../x', token });
    assert.equal(res.status, 200);
    assert.equal(h.backend.tables.course_stuck[0].reason, null);
    assert.equal(h.backend.tables.course_stuck[0].section, null);
  });
  test('an old tab (note only) still works', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    const res = await h.call({ action: 'stuck', v: 2, course: FX, lesson: 'start', note: 'help', token });
    assert.equal(res.status, 200);
    assert.equal(h.backend.tables.course_stuck[0].doing, null);
  });
  test('the response line comes from LEARN_STUCK_RESPONSE_TEXT while help is open', async (t) => {
    const h = withApi(t, { env: { LEARN_STUCK_RESPONSE_TEXT: 'Someone answers by tomorrow evening' } });
    h.backend.tables.course_help.push({ id: true, state: 'open', back_on: null, note: null, changed_by: 'coach', changed_at: new Date().toISOString() });
    const { token } = await h.signup();
    const res = await h.call({ action: 'me', v: 2, course: FX, token });
    assert.equal(res.json.stuck_response, 'Someone answers by tomorrow evening');
  });
  test('"I figured it out" closes every open request in the course and the module goes back to in progress', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    await h.call({ ...STUCK, token });
    await h.call({ ...STUCK, token });
    const res = await h.call({ action: 'figured_out', v: 2, course: FX, lesson: 'start', token });
    assert.equal(res.status, 200);
    assert.ok(h.backend.tables.course_stuck.every((r) => r.resolved_at && r.resolved_by === 'learner'));
    assert.deepEqual(res.json.stuck, []);
    assert.equal(h.backend.tables.course_progress[0].status, 'in_progress');
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'figured_out'));
    assert.equal(pingsMatching(h.backend, /figured/i).length, 0, 'no alert for it');
  });
  test('without 067: stuck still alerts and saves the note; figured out still answers', async (t) => {
    const h = withApi(t);
    without067(h);
    const { token } = await h.signup();
    const res = await h.call({ ...STUCK, token });
    assert.equal(res.status, 200);
    assert.equal(res.json.stuck_id, undefined);
    assert.match(h.backend.tables.course_progress[0].checkpoint.stuck_note, /Trying to: Install the app/);
    assert.equal(pingsMatching(h.backend, /stuck/).length, 1);
    const done = await h.call({ action: 'figured_out', v: 2, course: FX, lesson: 'start', token });
    assert.equal(done.status, 200);
    assert.equal(h.backend.tables.course_progress[0].status, 'in_progress');
  });
});

describe('review rounds, intent and plan', () => {
  const review = { m: { start: { d: '2026-12-01T00:00:00.000Z', s: 1, at: '2026-12-02T00:00:00.000Z', r: 3, t: 4 } } };
  test('a review round is saved, merged and returned', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    const res = await h.call({ action: 'review', v: 2, course: FX, review, round: { right: 3, total: 4 }, token });
    assert.equal(res.status, 200);
    assert.equal(res.json.saved, true);
    assert.deepEqual(res.json.enrollments[FX].review, review);
    // An older device's copy does not undo it.
    const older = { m: { start: { d: '2026-12-01T00:00:00.000Z', s: 0 } } };
    const again = await h.call({ action: 'review', v: 2, course: FX, review: older, token });
    assert.equal(again.json.enrollments[FX].review.m.start.s, 1);
    assert.ok(h.backend.tables.course_events.some((e) => e.kind === 'review' && e.detail.right === 3));
    assert.equal(pingsMatching(h.backend, /review/i).length, 0, 'no alert, no reminder');
  });
  test('intent and plan are stored on the enrollment; an unknown intent is refused', async (t) => {
    const h = withApi(t);
    const { token } = await h.signup();
    const res = await h.call({ action: 'enroll', v: 2, course: FX, intent: 'finish', plan: 'Saturday mornings\n', token });
    assert.equal(res.status, 200);
    assert.equal(res.json.enrollments[FX].intent, 'finish');
    assert.equal(res.json.enrollments[FX].plan, 'Saturday mornings');
    assert.equal((await h.call({ action: 'enroll', v: 2, course: FX, intent: 'maybe', token })).status, 400);
    const cleared = await h.call({ action: 'enroll', v: 2, course: FX, plan: '', token });
    assert.equal(cleared.json.enrollments[FX].plan, null);
    assert.equal(cleared.json.enrollments[FX].intent, 'finish', 'intent kept');
  });
  test('without 067: review says saved false, enroll still enrolls, state still loads', async (t) => {
    const h = withApi(t);
    without067(h);
    const { token } = await h.signup();
    const r = await h.call({ action: 'review', v: 2, course: FX, review, token });
    assert.equal(r.status, 200);
    assert.equal(r.json.saved, false);
    const e = await h.call({ action: 'enroll', v: 2, course: FX, intent: 'looking', plan: 'Sundays', token });
    assert.equal(e.status, 200);
    assert.ok(e.json.enrollments[FX]);
    assert.equal(e.json.enrollments[FX].intent, null);
    const me = await h.call({ action: 'me', v: 2, course: FX, token });
    assert.equal(me.status, 200);
    assert.deepEqual(me.json.stuck, []);
  });
});

describe('coach: Gone quiet, I reached out, measures', () => {
  const DAY = 24 * 60 * 60 * 1000;
  async function seed(h) {
    const a = await h.signup({ name: 'Quiet Stuck' });
    const b = await h.signup({ name: 'Paused Mid' });
    const c = await h.signup({ name: 'Active One' });
    for (const x of [a, b, c]) await h.call({ action: 'enroll', v: 2, course: FX, intent: 'finish', token: x.token });
    await h.call({ ...STUCK, token: a.token });
    await h.call({ action: 'progress', v: 2, course: FX, lesson: 'start', status: 'in_progress', token: b.token });
    await h.call({ action: 'progress', v: 2, course: FX, lesson: 'start', status: 'in_progress', token: c.token });
    const learners = h.backend.tables.course_learners;
    learners.find((l) => l.id === a.learner.id).last_seen_at = new Date(Date.now() - 3 * DAY).toISOString();
    learners.find((l) => l.id === b.learner.id).last_seen_at = new Date(Date.now() - 6 * DAY).toISOString();
    return { a, b, c };
  }
  test('the list names who went quiet and why; the measures count intent and stuck reasons', async (t) => {
    const h = withApi(t);
    const { a, b } = await seed(h);
    const res = await h.call({ action: 'coach', v: 2, course: FX, password: PW });
    assert.equal(res.status, 200);
    const quiet = Object.fromEntries(res.json.quiet.map((q) => [q.learner_id, q.reason]));
    assert.deepEqual(quiet, { [a.learner.id]: 'stuck', [b.learner.id]: 'paused' });
    assert.equal(res.json.measure.intent.finish, 3);
    assert.deepEqual(res.json.measure.reasons, { start: { setup: 1 } });
    assert.equal(res.json.measure.stuck.open, 1);
    assert.equal(res.json.stuck[0].doing, 'Install the app');
    assert.ok(res.json.enrollments.every((e) => e.intent === 'finish'));
  });
  test('"I reached out" is saved once per press, shows on the list and starts the response clock', async (t) => {
    const h = withApi(t);
    const { a } = await seed(h);
    const res = await h.call({ action: 'coach_reached_out', v: 2, course: FX, password: PW, learner_id: a.learner.id });
    assert.equal(res.status, 200);
    assert.ok(res.json.coach_token);
    assert.equal(h.backend.tables.course_followups.length, 1);
    assert.ok(h.backend.tables.course_stuck[0].first_response_at);
    const view = await h.call({ action: 'coach', v: 2, course: FX, coach_token: res.json.coach_token });
    assert.ok(view.json.quiet.find((q) => q.learner_id === a.learner.id).reached_out_at);
    assert.equal(typeof view.json.measure.stuck.first_response_min, 'number');
  });
  test('"I reached out" needs the coach password and a real learner id', async (t) => {
    const h = withApi(t);
    const { a } = await seed(h);
    assert.equal((await h.call({ action: 'coach_reached_out', v: 2, course: FX, password: 'wrong', learner_id: a.learner.id })).status, 401);
    assert.equal((await h.call({ action: 'coach_reached_out', v: 2, course: FX, password: PW, learner_id: 'x' })).status, 400);
    assert.equal(h.backend.tables.course_followups.length, 0);
  });
  test('without 067 the coach view still loads, and "I reached out" says it needs the update', async (t) => {
    const h = withApi(t);
    const { a } = await seed(h);
    without067(h);
    const view = await h.call({ action: 'coach', v: 2, course: FX, password: PW });
    assert.equal(view.status, 200);
    assert.deepEqual(view.json.stuck, []);
    const res = await h.call({ action: 'coach_reached_out', v: 2, course: FX, password: PW, learner_id: a.learner.id });
    assert.equal(res.status, 503);
    assert.equal(res.json.code, 'needs_067');
  });
});
