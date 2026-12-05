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
  const attrs = {};
  return {
    attrs,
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
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    hasAttribute: (k) => k in attrs,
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
  storage, bodyAttrs = {}, selectors = {}, selectorsAll = {}, respond, withCore = true, withRegistry = true,
  registryJs = REGISTRY_JS,
}) {
  const calls = [];
  const created = [];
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
    querySelectorAll: (sel) => selectorsAll[sel] || [],
    getElementById: (id) => selectors[`#${id}`] || null,
    createElement: () => { const n = stubEl(); created.push(n); return n; },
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
  return { ctx, calls, created, toasts, headScripts, store: () => JSON.parse(storage[STORE_KEY] || '{}') };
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

describe('skip ahead and the Start here check (Phase 3)', () => {
  const FX = FIXTURE_COURSE.key;
  const fixtureRegistryJs = (t) => buildOutputs(fixtureRoot(t)).get('web/learn/registry.js');

  function skipBarDom() {
    const skip = stubEl();
    const jump = stubEl();
    const note = stubEl();
    const lead = stubEl();
    const bar = stubEl({
      querySelector: (sel) => ({
        '[data-skip-module]': skip, '[data-jump-checkpoint]': jump, '[data-skip-status]': note, '.skip-bar__lead': lead,
      })[sel] || null,
    });
    return { bar, skip, jump, note };
  }

  // A login through the auth card on a course home.
  function loginDom() {
    const submit = stubEl();
    const login = stubEl({
      email: { value: 't@example.com' }, passcode: { value: 'secret1' },
      querySelector: (sel) => (sel === 'button[type=submit]' ? submit : null),
    });
    const card = stubEl({ querySelector: (sel) => (sel === '[data-login-form]' ? login : null) });
    return { card, login };
  }

  test('Skip for now saves skipped, says so plainly and offers the next module', async () => {
    const dom = skipBarDom();
    const page = bootPage({
      storage: signedInStore(),
      bodyAttrs: { 'data-lesson': '02-set-up', 'data-course': LEGACY },
      selectors: { '[data-skip-bar]': dom.bar },
      respond: (b) => okState(b.action === 'progress' ? [{ course_key: LEGACY, lesson_key: '02-set-up', status: 'skipped' }] : []),
    });
    await settle();
    assert.equal(dom.skip.textContent, 'Skip for now');
    dom.skip.handlers.click();
    await settle();
    const sent = page.calls.find((c) => c.action === 'progress');
    assert.deepEqual([sent.lesson, sent.status, sent.course], ['02-set-up', 'skipped', LEGACY]);
    assert.equal(dom.note.textContent, 'Saved as skipped. Come back any time: it stays on your course map. ');
    assert.equal(dom.skip.textContent, 'Take it off skipped', 'reversible');
  });

  test('signed out, a skip is kept on this device', async () => {
    const dom = skipBarDom();
    const page = bootPage({
      storage: {}, bodyAttrs: { 'data-lesson': '02-set-up', 'data-course': LEGACY },
      selectors: { '[data-skip-bar]': dom.bar }, respond: () => okState(),
    });
    await settle();
    dom.skip.handlers.click();
    await settle();
    assert.equal(page.store().local[LEGACY].lessons['02-set-up'].status, 'skipped');
    assert.match(dom.note.textContent, /^Saved as skipped on this device\./);
    assert.equal(page.calls.length, 0);
  });

  test('passing after "Jump to the checkpoint" completes the module by test-out', async () => {
    const dom = skipBarDom();
    const quiz = (name, value) => {
      const label = stubEl();
      return stubEl({
        getAttribute: (n) => (n === 'data-correct' ? value : null),
        querySelector: (sel) => (sel === 'input:checked' ? { name, value, closest: () => label } : null),
        querySelectorAll: () => [label],
      });
    };
    const button = stubEl();
    const result = stubEl();
    const box = stubEl({
      querySelectorAll: (sel) => (sel === '.quiz-q' ? [quiz('q1', 'b'), quiz('q2', 'c')] : []),
      querySelector: (sel) => (sel === '[data-check]' ? button : sel === '.checkpoint__result' ? result : null),
    });
    const page = bootPage({
      storage: signedInStore(),
      bodyAttrs: { 'data-lesson': '01-what-is-claude-code', 'data-course': LEGACY },
      selectors: { '[data-skip-bar]': dom.bar, '[data-checkpoint]': box },
      respond: () => okState(),
    });
    await settle();
    dom.jump.handlers.click();
    button.handlers.click();
    await settle();
    const sent = page.calls.find((c) => c.action === 'progress');
    assert.equal(sent.status, 'complete');
    assert.deepEqual(sent.checkpoint, { quiz: { q1: 'b', q2: 'c' }, tasks_done: 0, via: 'testout' });
    assert.equal(result.textContent, 'Checkpoint passed. You tested out of this module!');
  });

  test('a module without testOut never saves via testout, even after a jump', async () => {
    const dom = skipBarDom();
    const button = stubEl();
    const box = stubEl({
      querySelectorAll: () => [],
      querySelector: (sel) => (sel === '[data-check]' ? button : sel === '.checkpoint__result' ? stubEl() : null),
    });
    const page = bootPage({
      storage: signedInStore(),
      bodyAttrs: { 'data-lesson': '00-welcome', 'data-course': LEGACY },
      selectors: { '[data-skip-bar]': dom.bar, '[data-checkpoint]': box },
      respond: () => okState(),
    });
    await settle();
    dom.jump.handlers.click();
    button.handlers.click();
    await settle();
    assert.equal(page.calls.find((c) => c.action === 'progress').checkpoint.via, undefined);
  });

  test('signed out, a baseline and a door are sent after sign-in, then cleared from the device', async (t) => {
    const registryJs = fixtureRegistryJs(t);
    const storage = {};
    const out = bootPage({ storage, registryJs, bodyAttrs: { 'data-page': 'review' }, respond: () => okState() });
    await settle();
    await out.ctx.HandLearnClient.enroll(FX, 'helper');
    await out.ctx.HandLearnClient.saveBaseline(FX, { answers: { b1: 'a' }, known: ['start'], start: 'wrap-up' });
    assert.ok(out.store().local[FX].baseline_at, 'the device notes when');

    const dom = loginDom();
    const page = bootPage({
      storage, registryJs, bodyAttrs: { 'data-page': 'home', 'data-course': FX },
      selectors: { '[data-auth-card]': dom.card },
      respond: (b) => ({ status: 200, json: { ok: true, token: 'tok', learner: LEARNER, progress: [], pins: [], enrollments: {} } }),
    });
    await settle();
    dom.login.handlers.submit({ preventDefault() {} });
    await settle();
    const enroll = page.calls.find((c) => c.action === 'enroll');
    const baseline = page.calls.find((c) => c.action === 'baseline');
    assert.deepEqual([enroll.course, enroll.door, enroll.token], [FX, 'helper', 'tok']);
    assert.deepEqual([baseline.course, baseline.answers, baseline.known, baseline.start], [FX, { b1: 'a' }, ['start'], 'wrap-up']);
    const s = page.store();
    assert.equal(s.local[FX].door, null);
    assert.equal(s.local[FX].baseline, null);
  });

  test('a signed-in account that already has a newer baseline keeps it', async (t) => {
    const registryJs = fixtureRegistryJs(t);
    const storage = {
      [STORE_KEY]: JSON.stringify({
        v: 2, token: null, learner: null, enrollments: {}, progress: [], pins: [], outbox: [], lastCourse: FX,
        local: { [FX]: { door: null, baseline: { answers: {}, known: [], start: 'start' }, baseline_at: '2026-01-01T00:00:00Z', lessons: {} } },
      }),
    };
    const dom = loginDom();
    const page = bootPage({
      storage, registryJs, bodyAttrs: { 'data-page': 'home', 'data-course': FX },
      selectors: { '[data-auth-card]': dom.card },
      respond: () => ({ status: 200, json: { ok: true, token: 'tok', learner: LEARNER, progress: [], pins: [],
        enrollments: { [FX]: { baseline: { answers: {}, known: ['start'], start: 'wrap-up' }, baseline_at: '2026-06-01T00:00:00Z' } } } }),
    });
    await settle();
    dom.login.handlers.submit({ preventDefault() {} });
    await settle();
    assert.equal(page.calls.filter((c) => c.action === 'baseline').length, 0);
  });

  test('signed-out skips and known sections are sent after sign-in', async (t) => {
    const registryJs = fixtureRegistryJs(t);
    const storage = {
      [STORE_KEY]: JSON.stringify({
        v: 2, token: null, learner: null, enrollments: {}, progress: [], pins: [], outbox: [], lastCourse: FX,
        local: { [FX]: { door: null, baseline: null, lessons: {
          start: { status: 'skipped', checkpoint: { known: ['first-idea'] }, at: 'a' },
          'wrap-up': { status: 'in_progress', checkpoint: { known: ['last-idea'] }, at: 'a' },
        } } },
      }),
    };
    const dom = loginDom();
    const page = bootPage({
      storage, registryJs, bodyAttrs: { 'data-page': 'home', 'data-course': FX },
      selectors: { '[data-auth-card]': dom.card },
      respond: () => ({ status: 200, json: { ok: true, token: 'tok', learner: LEARNER, progress: [], pins: [], enrollments: {} } }),
    });
    await settle();
    dom.login.handlers.submit({ preventDefault() {} });
    await settle();
    const sent = page.calls.filter((c) => c.action === 'progress').map((c) => [c.lesson, c.status, c.checkpoint]);
    assert.deepEqual(sent, [
      ['start', 'skipped', { known: ['first-idea'] }],
      ['wrap-up', undefined, { known: ['last-idea'] }],
    ]);
  });
});

describe('the Start here check on the fixture course home, end to end on the device', () => {
  const FX = FIXTURE_COURSE.key;
  test('scores the answers, saves on this device, shows one start and marks known modules on the map', async (t) => {
    const radios = [['b1', 'a', true], ['b1', 'b', false], ['b2', 'yes', false], ['b2', 'no', true]]
      .map(([name, value, checked]) => ({ name, value, checked, focus() {} }));
    const submit = stubEl();
    const form = stubEl({
      hidden: true,
      querySelectorAll: (sel) => (sel === 'input[type=radio]' ? radios : []),
      querySelector: (sel) => (sel === 'button[type=submit]' ? submit : sel === 'input' ? radios[0] : null),
    });
    const startBtn = stubEl();
    const result = stubEl();
    const box = stubEl({
      querySelector: (sel) => ({ '[data-baseline-start]': startBtn, '[data-baseline-form]': form, '[data-baseline-result]': result })[sel] || null,
    });
    const cards = FIXTURE_COURSE.modules.map((m) => {
      const state = stubEl();
      const card = stubEl({ querySelector: (sel) => (sel === '.module-card__state' ? state : null) });
      card.setAttribute('data-lesson', m.key);
      card.setAttribute('href', `/learn/${FX}/${m.key}/`);
      return { card, state };
    });
    const page = bootPage({
      storage: {},
      registryJs: buildOutputs(fixtureRoot(t)).get('web/learn/registry.js'),
      bodyAttrs: { 'data-page': 'home', 'data-course': FX },
      selectors: { '[data-baseline]': box },
      selectorsAll: { '.module-card[data-lesson]': cards.map((c) => c.card) },
      respond: () => okState(),
    });
    await settle();
    startBtn.handlers.click();
    assert.equal(form.hidden, false);
    assert.equal(startBtn.getAttribute('aria-expanded'), 'true');
    form.handlers.submit({ preventDefault() {} });
    await settle();
    const local = page.store().local[FX];
    assert.deepEqual(local.baseline, { answers: { b1: 'a', b2: 'no' }, known: ['start'], start: 'wrap-up' });
    assert.equal(page.calls.length, 0, 'signed out: nothing sent yet');
    assert.equal(result.hidden, false);
    const texts = page.created.map((n) => n.textContent);
    assert.ok(texts.includes('Start with Module 01 · Wrap up →'));
    assert.ok(texts.includes('You likely know this'));
    assert.ok(texts.includes('Start here'));
    assert.ok(texts.includes('Redo the check'));
    // The map: "start" is known and offers test-out, so it links to its checkpoint.
    assert.equal(cards[0].state.textContent, 'You likely know this: try the checkpoint');
    assert.equal(cards[0].card.getAttribute('href'), `/learn/${FX}/start/#checkpoint`);
    assert.ok(!cards[0].card.classList.has('is-complete') && !cards[0].card.classList.has('is-skipped'), 'never marks anything by itself');
  });
});

describe('"I know this" on a section', () => {
  function sectionDom(id) {
    const heading = stubEl({ textContent: `Title ${id}` });
    heading.insertAdjacentElement = () => {};
    return stubEl({ id, querySelector: (sel) => (sel === 'h2, h3' ? heading : null) });
  }

  test('collapses the section, moves on, and saves the whole known list each time', async () => {
    const one = sectionDom('s1');
    const two = sectionDom('s2');
    let scrolled = 0;
    two.scrollIntoView = () => { scrolled++; };
    const page = bootPage({
      storage: signedInStore(),
      bodyAttrs: { 'data-lesson': '04-core-skills', 'data-course': LEGACY },
      selectorsAll: { '.lesson section[data-pin]': [one, two] },
      respond: (b) => okState(b.action === 'progress'
        ? [{ course_key: LEGACY, lesson_key: '04-core-skills', status: 'in_progress', checkpoint: b.checkpoint }] : []),
    });
    await settle();
    const knows = page.created.filter((n) => n.textContent === 'I know this');
    const opens = page.created.filter((n) => n.textContent === 'Open');
    assert.equal(knows.length, 2);
    assert.equal(knows[0].getAttribute('aria-pressed'), 'false');
    assert.equal(opens[0].getAttribute('aria-expanded'), 'false');

    knows[0].handlers.click();
    knows[1].handlers.click(); // a quick second tap, before the first save returns
    await settle();
    assert.ok(one.classList.has('is-collapsed'));
    assert.equal(knows[0].getAttribute('aria-pressed'), 'true');
    assert.equal(opens[0].hidden, false);
    assert.equal(scrolled, 1, 'moved on to the next section');
    const sent = page.calls.filter((c) => c.action === 'progress');
    assert.deepEqual(sent.map((c) => [c.status, c.checkpoint]), [
      [undefined, { known: ['s1'] }],
      [undefined, { known: ['s1', 's2'] }],
    ]);

    opens[0].handlers.click();
    assert.equal(one.classList.has('is-collapsed'), false);
    assert.equal(opens[0].getAttribute('aria-expanded'), 'true');
    assert.equal(opens[0].textContent, 'Close');

    knows[0].handlers.click(); // undo
    await settle();
    assert.equal(knows[0].getAttribute('aria-pressed'), 'false');
    assert.equal(opens[0].hidden, true);
    assert.deepEqual(page.calls.filter((c) => c.action === 'progress').pop().checkpoint, { known: ['s2'] });
  });

  test('signed out, known sections are kept on this device', async () => {
    const one = sectionDom('s1');
    const page = bootPage({
      storage: {},
      bodyAttrs: { 'data-lesson': '04-core-skills', 'data-course': LEGACY },
      selectorsAll: { '.lesson section[data-pin]': [one] },
      respond: () => okState(),
    });
    await settle();
    page.created.find((n) => n.textContent === 'I know this').handlers.click();
    await settle();
    const entry = page.store().local[LEGACY].lessons['04-core-skills'];
    assert.deepEqual([entry.status, entry.checkpoint], ['in_progress', { known: ['s1'] }]);
    assert.equal(page.calls.length, 0);
  });
});

describe('coach view: skipped, tested out and the baseline line', () => {
  const FX = FIXTURE_COURSE.key;
  test('dots show skipped and tested out; the card names the baseline and its date', async (t) => {
    const learnersOut = [];
    const legend = [];
    const cards = stubEl({ appendChild(n) { learnersOut.push(n); } });
    cards.parentNode = { insertBefore(n) { legend.push(n); } };
    const nodes = {
      '[data-coach-form]': stubEl({ password: { value: 'pw' }, querySelector: () => stubEl() }),
      '[data-coach-dash]': stubEl(), '[data-coach-summary]': stubEl(), '[data-coach-learners]': cards, '[data-coach-events]': stubEl(),
    };
    const pageNode = stubEl({ querySelector: (sel) => nodes[sel] || null });
    bootPage({
      storage: signedInStore({ lastCourse: FX }),
      registryJs: buildOutputs(fixtureRoot(t)).get('web/learn/registry.js'),
      bodyAttrs: { 'data-page': 'coach' },
      selectors: { '[data-coach]': pageNode },
      respond: () => ({ status: 200, json: {
        learners: [{ id: 'b', name: 'Bo', email: 'b@example.com', mode: 'solo', created_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-01T00:00:00Z' }],
        enrollments: [{ learner_id: 'b', course_key: FX, baseline: { answers: {}, known: ['start'], start: 'wrap-up' }, baseline_at: '2026-12-04T12:00:00Z' }],
        progress: [
          { learner_id: 'b', course_key: FX, lesson_key: 'start', status: 'complete', checkpoint: { via: 'testout' } },
          { learner_id: 'b', course_key: FX, lesson_key: 'wrap-up', status: 'skipped', checkpoint: null },
        ],
        pins: [], events: [],
      } }),
    });
    await settle();
    nodes['[data-coach-form]'].handlers.submit({ preventDefault() {} });
    await settle();
    const card = learnersOut[0].innerHTML;
    assert.match(card, /class="mod-dot mod-dot--testout" title="Start here: tested out"/);
    assert.match(card, /class="mod-dot mod-dot--skipped" title="Wrap up: skipped for now"/);
    assert.match(card, /Baseline: knows 1 of 2, suggested start: <strong>Wrap up<\/strong> \(/);
    assert.equal(legend.length, 1);
    assert.match(legend[0].innerHTML, /mod-dot--skipped[\s\S]*skipped for now/);
  });
});
