// Runs web/learn/learn.js (with learn-core.js) in a vm against a tiny DOM
// stub and a faked fetch, to check the outbox retry, the checkpoint wiring,
// the v2 store and the course each page is about. No browser, no network.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers/fake-backend.mjs';
import { fixtureRoot, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';
import { buildOutputs } from '../build.mjs';

const LEARN_JS = fs.readFileSync(path.join(REPO, 'web/learn/learn.js'), 'utf8');
const CORE_JS = fs.readFileSync(path.join(REPO, 'web/learn/learn-core.js'), 'utf8');
const REGISTRY_JS = fs.readFileSync(path.join(REPO, 'web/learn/registry.js'), 'utf8');
const STORE_KEY = 'hand_learn_v2';
const V1_KEY = 'hand_learn_v1';
const LEGACY = 'claude-code-101';
const LEARNER = { id: 'learner-1', name: 'Test Learner', email: 't@example.com', mode: 'solo' };

function stubEl(extra = {}) {
  const classes = new Set();
  const handlers = {};
  return {
    style: {},
    textContent: '',
    className: '',
    handlers,
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, on) => ((on === undefined ? !classes.has(c) : on) ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
      has: (c) => classes.has(c),
    },
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    addEventListener(type, fn) { handlers[type] = fn; },
    querySelector: () => null,
    querySelectorAll: () => [],
    focus() {},
    insertAdjacentElement() {},
    closest() { return stubEl(); },
    ...extra,
  };
}

function flush() {
  return new Promise((r) => setImmediate(r));
}
async function settle() {
  for (let i = 0; i < 20; i++) await flush();
}

// Boots learn.js on a page. `responses` is (body) => { status, json } or throws.
function bootPage({
  storage, bodyAttrs = {}, selectors = {}, respond, withCore = true, withRegistry = true, registryJs = REGISTRY_JS,
}) {
  const calls = [];
  const toasts = [];
  const docHandlers = {};
  const headScripts = [];
  const body = stubEl({
    getAttribute: (n) => (n in bodyAttrs ? bodyAttrs[n] : null),
    appendChild(node) { if (node.className === 'toast') toasts.push(node); },
  });
  const document = {
    body,
    head: { appendChild(s) { headScripts.push(s); } },
    addEventListener(type, fn) { docHandlers[type] = fn; },
    querySelector: (sel) => selectors[sel] || null,
    querySelectorAll: () => [],
    createElement: () => stubEl(),
  };
  const ctx = {
    document,
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
    },
    sessionStorage: { getItem: () => null, setItem() {} },
    navigator: {},
    console,
    setTimeout,
    clearTimeout,
    Promise,
    fetch: async (url, init) => {
      const b = JSON.parse(init.body);
      calls.push(b);
      const r = respond(b); // may throw to simulate a network failure
      return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.json || {} };
    },
  };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  if (withRegistry) vm.runInContext(registryJs, ctx);
  if (withCore) vm.runInContext(CORE_JS, ctx);
  vm.runInContext(LEARN_JS, ctx);
  docHandlers.DOMContentLoaded();
  return { ctx, calls, toasts, headScripts, store: () => JSON.parse(storage[STORE_KEY] || '{}') };
}

function signedInStore(extra = {}) {
  return {
    [STORE_KEY]: JSON.stringify({
      v: 2, token: 'fake-token', learner: LEARNER, enrollments: {}, progress: [], pins: [], local: {},
      outbox: [], lastCourse: null, ...extra,
    }),
  };
}

// A queued progress save in the v2 outbox.
const queued = (lesson, data = {}, learnerId = 'learner-1') => ({
  action: 'progress', learner_id: learnerId, data: { course: LEGACY, lesson, status: 'complete', ...data }, at: 'a',
});

const okState = (progress = []) => ({ status: 200, json: { ok: true, learner: LEARNER, progress, pins: [] } });

describe('outbox', () => {
  test('a queued save is sent after me on boot and cleared when the server confirms', async () => {
    const storage = signedInStore({ outbox: [queued('02-set-up', { checkpoint: { manual: true } })] });
    const page = bootPage({
      storage,
      bodyAttrs: { 'data-lesson': '02-set-up' },
      respond: (b) => okState(b.action === 'progress' ? [{ lesson_key: '02-set-up', status: 'complete' }] : []),
    });
    await settle();
    const actions = page.calls.map((c) => c.action);
    assert.deepEqual(actions, ['view', 'me', 'progress']);
    assert.deepEqual(page.calls[2], {
      action: 'progress', course: LEGACY, lesson: '02-set-up', status: 'complete', checkpoint: { manual: true },
      v: 2, token: 'fake-token',
    });
    assert.deepEqual(page.store().outbox, []);
    assert.equal(page.store().progress[0].status, 'complete');
  });

  test('a server error keeps it queued; a refusal (400) drops it', async () => {
    for (const [status, kept] of [[500, 1], [503, 1], [429, 1], [400, 0], [413, 0]]) {
      const storage = signedInStore({ outbox: [queued('02-set-up')] });
      const page = bootPage({
        storage,
        bodyAttrs: { 'data-page': 'review' },
        respond: (b) => (b.action === 'progress' ? { status, json: { error: 'nope' } } : okState()),
      });
      await settle();
      assert.equal(page.store().outbox.length, kept, `status ${status}`);
    }
  });

  test('entries queued by another learner on this device are not sent', async () => {
    const storage = signedInStore({ outbox: [queued('02-set-up', {}, 'someone-else')] });
    const page = bootPage({ storage, bodyAttrs: { 'data-page': 'review' }, respond: () => okState() });
    await settle();
    assert.equal(page.calls.filter((c) => c.action === 'progress').length, 0);
    assert.equal(page.store().outbox.length, 1);
  });

  test('a failed save is queued, shown as complete, and sent on the next visit', async () => {
    const storage = signedInStore();
    const button = stubEl();
    const chip = stubEl();
    const page = bootPage({
      storage,
      bodyAttrs: { 'data-lesson': '02-set-up' },
      selectors: { '[data-mark-complete]': button, '[data-lesson-status]': chip },
      respond: (b) => {
        if (b.action === 'progress') throw new TypeError('Failed to fetch');
        return okState();
      },
    });
    await settle();
    button.handlers.click();
    await settle();
    const outbox = page.store().outbox;
    assert.equal(outbox.length, 1);
    assert.equal(outbox[0].learner_id, 'learner-1');
    assert.equal(outbox[0].action, 'progress');
    assert.deepEqual(outbox[0].data, { course: LEGACY, lesson: '02-set-up', status: 'complete', checkpoint: { manual: true } });
    assert.equal(page.toasts[0].textContent, 'Saved on this device; syncing failed. It will retry next visit.');
    assert.equal(chip.textContent, 'Complete ✓', 'display overlays the queued save');

    const next = bootPage({
      storage,
      bodyAttrs: { 'data-lesson': '02-set-up' },
      respond: (b) => okState(b.action === 'progress' ? [{ lesson_key: '02-set-up', status: 'complete' }] : []),
    });
    await settle();
    const sent = next.calls.find((c) => c.action === 'progress');
    assert.deepEqual(sent.checkpoint, { manual: true });
    assert.deepEqual(next.store().outbox, []);
  });

  test('a 401 while saving keeps the save queued for after sign-in', async () => {
    const storage = signedInStore();
    const button = stubEl();
    const page = bootPage({
      storage,
      bodyAttrs: { 'data-lesson': '02-set-up' },
      selectors: { '[data-mark-complete]': button },
      respond: (b) => (b.action === 'progress' ? { status: 401, json: { error: 'Please sign in again.' } } : okState()),
    });
    await settle();
    button.handlers.click();
    await settle();
    const s = page.store();
    assert.equal(s.token, null, 'signed out by the 401');
    assert.equal(s.outbox.length, 1);
  });

  test('the store key is hand_learn_v2', () => {
    assert.match(LEARN_JS, /var STORE_KEY = 'hand_learn_v2';/);
  });
});

describe('checkpoint wiring', () => {
  function checkpointDom({ chosen, checked }) {
    const labels = [];
    const quizzes = [['q1', 'b', chosen[0]], ['q2', 'c', chosen[1]]].map(([name, correct, value]) => {
      const label = stubEl();
      labels.push(label);
      const input = value == null ? null : { name, value, closest: () => label };
      return stubEl({
        getAttribute: (n) => (n === 'data-correct' ? correct : null),
        querySelector: (sel) => (sel === 'input:checked' ? input : null),
        querySelectorAll: () => [label],
      });
    });
    const checks = checked.map((c) => stubEl({ checked: c }));
    const button = stubEl();
    const result = stubEl();
    const box = stubEl({
      querySelectorAll: (sel) => (sel === '.quiz-q' ? quizzes : sel.includes('checkbox') ? checks : []),
      querySelector: (sel) => (sel === '[data-check]' ? button : sel === '.checkpoint__result' ? result : null),
    });
    return { box, button, result, quizzes };
  }

  test('a pass saves the same checkpoint body the old client sent', async () => {
    const dom = checkpointDom({ chosen: ['b', 'c'], checked: [true, true, true] });
    const page = bootPage({
      storage: signedInStore(),
      bodyAttrs: { 'data-lesson': '01-what-is-claude-code' },
      selectors: { '[data-checkpoint]': dom.box },
      respond: () => okState(),
    });
    await settle();
    dom.button.handlers.click();
    await settle();
    assert.equal(dom.result.textContent, 'Checkpoint passed!');
    const sent = page.calls.find((c) => c.action === 'progress');
    // The old client's body, plus v and course.
    assert.deepEqual(sent, {
      action: 'progress', lesson: '01-what-is-claude-code', status: 'complete',
      checkpoint: { quiz: { q1: 'b', q2: 'c' }, tasks_done: 3 }, v: 2, course: LEGACY, token: 'fake-token',
    });
    assert.ok(dom.quizzes.every((q) => q.classList.has('is-right')));
  });

  test('a wrong answer marks it and saves nothing', async () => {
    const dom = checkpointDom({ chosen: ['a', null], checked: [true] });
    const page = bootPage({
      storage: signedInStore(),
      bodyAttrs: { 'data-lesson': '01-what-is-claude-code' },
      selectors: { '[data-checkpoint]': dom.box },
      respond: () => okState(),
    });
    await settle();
    dom.button.handlers.click();
    await settle();
    assert.match(dom.result.textContent, /look at the highlighted answers/i);
    assert.ok(dom.quizzes[0].classList.has('is-wrong'));
    assert.ok(dom.quizzes[1].classList.has('is-wrong'));
    assert.equal(page.calls.filter((c) => c.action === 'progress').length, 0);
  });

  test('right answers with an unticked task asks for the tasks', async () => {
    const dom = checkpointDom({ chosen: ['b', 'c'], checked: [true, false] });
    bootPage({
      storage: signedInStore(),
      bodyAttrs: { 'data-lesson': '01-what-is-claude-code' },
      selectors: { '[data-checkpoint]': dom.box },
      respond: () => okState(),
    });
    await settle();
    dom.button.handlers.click();
    assert.match(dom.result.textContent, /tick off each task/i);
  });
});

describe('core loading', () => {
  test('an old cached page without the learn-core tag still boots by fetching it', async () => {
    const page = bootPage({
      storage: {},
      bodyAttrs: { 'data-page': 'review' },
      respond: () => okState(),
      withCore: false,
    });
    assert.equal(page.headScripts.length, 1);
    assert.equal(page.headScripts[0].src, '/learn/learn-core.js');
    vm.runInContext(CORE_JS, page.ctx);
    page.headScripts[0].onload();
    await settle();
  });
  test('an old cached page without the registry tag fetches registry.js, then both', async () => {
    const page = bootPage({
      storage: {},
      bodyAttrs: { 'data-page': 'review' },
      respond: () => okState(),
      withCore: false,
      withRegistry: false,
    });
    assert.deepEqual(page.headScripts.map((s) => s.src), ['/learn/learn-core.js']);
    vm.runInContext(CORE_JS, page.ctx);
    page.headScripts[0].onload();
    assert.deepEqual(page.headScripts.map((s) => s.src), ['/learn/learn-core.js', '/learn/registry.js']);
    vm.runInContext(REGISTRY_JS, page.ctx);
    page.headScripts[1].onload();
    await settle();
    assert.equal(page.ctx.HAND_LEARN.courses[0].modules.length, 9);
  });
  test('learn.js parses', () => {
    assert.doesNotThrow(() => new vm.Script(LEARN_JS));
  });
});

describe('store v2 and the page course', () => {
  const FX = FIXTURE_COURSE.key;
  const fixtureRegistryJs = (t) => buildOutputs(fixtureRoot(t)).get('web/learn/registry.js');

  test('a device with only a v1 store moves to v2 on first load and keeps v1 as it was', async () => {
    const v1 = JSON.stringify({
      token: 'fake-token', learner: LEARNER, progress: [{ lesson_key: '00-welcome', status: 'complete' }], pins: [],
      localProgress: { '01-what-is-claude-code': 'complete' },
      outbox: [{ learner_id: 'learner-1', lesson: '02-set-up', status: 'complete', queued_at: 'q' }],
    });
    const storage = { [V1_KEY]: v1 };
    const page = bootPage({
      storage,
      bodyAttrs: { 'data-lesson': '02-set-up', 'data-course': LEGACY },
      respond: (b) => okState(b.action === 'progress' ? [{ lesson_key: '02-set-up', status: 'complete' }] : []),
    });
    await settle();
    assert.equal(storage[V1_KEY], v1, 'v1 left in place for a rollback');
    const s = page.store();
    assert.equal(s.v, 2);
    assert.equal(s.token, 'fake-token');
    assert.equal(s.lastCourse, LEGACY);
    assert.equal(s.local[LEGACY].lessons['01-what-is-claude-code'].status, 'complete');
    const sent = page.calls.find((c) => c.action === 'progress');
    assert.deepEqual(sent, { action: 'progress', course: LEGACY, lesson: '02-set-up', status: 'complete', v: 2, token: 'fake-token' });
    assert.deepEqual(s.outbox, []);
    assert.equal(s.progress[0].course_key, LEGACY, 'rows from a server without course_key are stamped');
  });

  test('once v2 exists, v1 is not read again', async () => {
    const storage = {
      ...signedInStore({ lastCourse: LEGACY }),
      [V1_KEY]: JSON.stringify({ token: 'old-token', learner: LEARNER, localProgress: { '00-welcome': 'complete' } }),
    };
    const page = bootPage({
      storage, bodyAttrs: { 'data-page': 'review' }, selectors: { '[data-pin-list]': stubEl() }, respond: () => okState(),
    });
    await settle();
    assert.equal(page.calls[0].token, 'fake-token');
    assert.deepEqual(page.store().local, {});
  });

  test('every request carries v: 2 and the course from data-course', async (t) => {
    const page = bootPage({
      storage: signedInStore(),
      registryJs: fixtureRegistryJs(t),
      bodyAttrs: { 'data-lesson': 'start', 'data-course': FX },
      respond: () => okState(),
    });
    await settle();
    assert.deepEqual(page.calls.map((c) => [c.action, c.v, c.course]), [['view', 2, FX], ['me', 2, FX]]);
    assert.equal(page.store().lastCourse, FX);
  });

  test('an old cached lesson page (no data-course) is the legacy course, whatever was visited last', async (t) => {
    const page = bootPage({
      storage: signedInStore({ lastCourse: FX }),
      registryJs: fixtureRegistryJs(t),
      bodyAttrs: { 'data-lesson': '00-welcome' },
      respond: () => okState(),
    });
    await settle();
    assert.equal(page.calls[0].course, LEGACY);
    assert.equal(page.store().lastCourse, LEGACY);
  });

  test('review and coach pages use the last course visited', async (t) => {
    const registryJs = fixtureRegistryJs(t);
    const review = bootPage({
      storage: signedInStore({ lastCourse: FX }), registryJs, bodyAttrs: { 'data-page': 'review' },
      selectors: { '[data-pin-list]': stubEl() }, respond: () => okState(),
    });
    await settle();
    assert.equal(review.calls[0].course, FX);
    assert.equal(review.store().lastCourse, FX, 'a review visit does not change it');
  });

  test('signed out, completing a lesson in the second course is kept under that course only', async (t) => {
    const button = stubEl();
    const page = bootPage({
      storage: {},
      registryJs: fixtureRegistryJs(t),
      bodyAttrs: { 'data-lesson': 'start', 'data-course': FX },
      selectors: { '[data-mark-complete]': button },
      respond: () => okState(),
    });
    await settle();
    button.handlers.click();
    await settle();
    const s = page.store();
    assert.equal(s.local[FX].lessons.start.status, 'complete');
    assert.deepEqual(s.local[FX].lessons.start.checkpoint, { manual: true });
    assert.equal(s.local[LEGACY], undefined);
    assert.equal(page.calls.length, 0);
  });

  test('a 401 signs out but keeps local progress and the last course', async () => {
    const storage = signedInStore({
      lastCourse: LEGACY,
      local: { [LEGACY]: { door: null, baseline: null, lessons: { '00-welcome': { status: 'complete', checkpoint: null, at: null } } } },
    });
    const page = bootPage({
      storage, bodyAttrs: { 'data-page': 'review' }, selectors: { '[data-pin-list]': stubEl() },
      respond: () => ({ status: 401, json: { error: 'Please sign in again.' } }),
    });
    await settle();
    const s = page.store();
    assert.equal(s.token, null);
    assert.equal(s.local[LEGACY].lessons['00-welcome'].status, 'complete');
    assert.equal(s.lastCourse, LEGACY);
  });
});

describe('enroll and baseline against an old or new server', () => {
  const FX = FIXTURE_COURSE.key;
  const fixtureRegistryJs = (t) => buildOutputs(fixtureRoot(t)).get('web/learn/registry.js');

  test('an old server\'s "Unknown action." is queued quietly, then sent once the server knows it', async (t) => {
    const registryJs = fixtureRegistryJs(t);
    const storage = signedInStore();
    const page = bootPage({
      storage, registryJs, bodyAttrs: { 'data-page': 'review' },
      respond: (b) => (b.action === 'enroll' || b.action === 'baseline'
        ? { status: 400, json: { error: 'Unknown action.' } } : okState()),
    });
    await settle();
    const r1 = await page.ctx.HandLearnClient.enroll(FX, 'owner');
    const r2 = await page.ctx.HandLearnClient.saveBaseline(FX, { answers: { q1: 'a' }, known: [], start: 'start' });
    assert.deepEqual([r1.queued, r2.queued], [true, true]);
    assert.equal(page.toasts.length, 0, 'no error shown');
    assert.deepEqual(page.store().outbox.map((e) => [e.action, e.data.course]), [['enroll', FX], ['baseline', FX]]);

    const next = bootPage({ storage, registryJs, bodyAttrs: { 'data-page': 'review' }, respond: () => okState() });
    await settle();
    const sent = next.calls.filter((c) => c.action === 'enroll' || c.action === 'baseline');
    assert.deepEqual(sent.map((c) => [c.action, c.course, c.v]), [['enroll', FX, 2], ['baseline', FX, 2]]);
    assert.equal(sent[0].door, 'owner');
    assert.deepEqual(next.store().outbox, []);
  });

  test('a real refusal (unknown door) is an error and is not queued', async (t) => {
    const page = bootPage({
      storage: signedInStore(), registryJs: fixtureRegistryJs(t), bodyAttrs: { 'data-page': 'review' },
      respond: (b) => (b.action === 'enroll' ? { status: 400, json: { error: 'Unknown door.' } } : okState()),
    });
    await settle();
    await assert.rejects(page.ctx.HandLearnClient.enroll(FX, 'nope'), /Unknown door/);
    assert.deepEqual(page.store().outbox, []);
  });

  test('signed out, the door and baseline stay on this device', async (t) => {
    const page = bootPage({ storage: {}, registryJs: fixtureRegistryJs(t), bodyAttrs: { 'data-page': 'review' }, respond: () => okState() });
    await settle();
    await page.ctx.HandLearnClient.enroll(FX, 'helper');
    await page.ctx.HandLearnClient.saveBaseline(FX, { answers: {}, known: [], start: null });
    const s = page.store();
    assert.equal(s.local[FX].door, 'helper');
    assert.deepEqual(s.local[FX].baseline, { answers: {}, known: [], start: null });
    assert.equal(page.calls.length, 0);
  });
});

describe('coach view per course', () => {
  const FX = FIXTURE_COURSE.key;
  function coachDom() {
    const learnersOut = [];
    const nodes = {
      '[data-coach-form]': stubEl({ password: { value: 'fake-coach-password' } }),
      '[data-coach-dash]': stubEl(),
      '[data-coach-summary]': stubEl(),
      '[data-coach-learners]': stubEl({ appendChild(n) { learnersOut.push(n); } }),
      '[data-coach-events]': stubEl(),
    };
    nodes['[data-coach-form]'].querySelector = () => stubEl();
    const page = stubEl({ querySelector: (sel) => nodes[sel] || null });
    return { page, nodes, learnersOut };
  }
  const payload = {
    learners: [
      { id: 'a', name: 'Ann', email: 'a@example.com', mode: 'solo', created_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-01T00:00:00Z', graduated_at: '2026-12-02T00:00:00Z' },
      { id: 'b', name: 'Bo', email: 'b@example.com', mode: 'guided', created_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-01T00:00:00Z', graduated_at: null },
    ],
    enrollments: [
      { learner_id: 'a', course_key: LEGACY, graduated_at: '2026-12-02T00:00:00Z' },
      { learner_id: 'b', course_key: FX, door: 'owner', graduated_at: '2026-12-03T00:00:00Z' },
    ],
    progress: [{ learner_id: 'b', course_key: FX, lesson_key: 'start', status: 'complete', checkpoint: null }],
    pins: [],
    events: [{ learner_id: 'b', course_key: FX, lesson_key: 'start', kind: 'skipped', detail: null, created_at: '2026-12-03T00:00:00Z' }],
  };

  test('asks for the last course visited and lists only that course\'s learners, with its dots and graduation', async (t) => {
    const dom = coachDom();
    const page = bootPage({
      storage: signedInStore({ lastCourse: FX }),
      registryJs: buildOutputs(fixtureRoot(t)).get('web/learn/registry.js'),
      bodyAttrs: { 'data-page': 'coach' },
      selectors: { '[data-coach]': dom.page },
      respond: () => ({ status: 200, json: payload }),
    });
    await settle();
    dom.nodes['[data-coach-form]'].handlers.submit({ preventDefault() {} });
    await settle();
    const req = page.calls.find((c) => c.action === 'coach');
    assert.equal(req.course, FX);
    assert.equal(req.v, 2);
    assert.equal(dom.learnersOut.length, 1, 'only the learner enrolled in this course');
    const card = dom.learnersOut[0].innerHTML;
    assert.match(card, /Bo/);
    assert.match(card, /Graduated/);
    assert.equal((card.match(/class="mod-dot/g) || []).length, FIXTURE_COURSE.modules.length);
  });

  test('an older server without enrollments still lists everyone', async () => {
    const dom = coachDom();
    bootPage({
      storage: signedInStore(),
      bodyAttrs: { 'data-page': 'coach' },
      selectors: { '[data-coach]': dom.page },
      respond: () => ({ status: 200, json: { ...payload, enrollments: undefined, lessons: {} } }),
    });
    await settle();
    dom.nodes['[data-coach-form]'].handlers.submit({ preventDefault() {} });
    await settle();
    assert.equal(dom.learnersOut.length, 2);
    assert.equal((dom.learnersOut[0].innerHTML.match(/class="mod-dot/g) || []).length, 9);
  });
});
