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
import { LEGACY_RETIRED, preSwitchRegistry } from './helpers/pre-switch.mjs';
import { switchedRegistry } from '../lib/switch.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';

const LEARN_JS = fs.readFileSync(path.join(REPO, 'web/learn/learn.js'), 'utf8');
const CORE_JS = fs.readFileSync(path.join(REPO, 'web/learn/learn-core.js'), 'utf8');
// The registry as it was before the switch (helpers/pre-switch.mjs): these
// tests are about the first course's pages.
const REGISTRY_JS = LEGACY_RETIRED
  ? buildOutputs(REPO, preSwitchRegistry()).get('web/learn/registry.js')
  : fs.readFileSync(path.join(REPO, 'web/learn/registry.js'), 'utf8');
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
  registryJs = REGISTRY_JS, docExtra = {}, windowExtra = {},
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
    ...docExtra,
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
  Object.assign(ctx, windowExtra);
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  if (withRegistry) vm.runInContext(registryJs, ctx);
  if (withCore) vm.runInContext(CORE_JS, ctx);
  vm.runInContext(LEARN_JS, ctx);
  docHandlers.DOMContentLoaded();
  return { ctx, calls, created, toasts, headScripts, docHandlers, store: () => JSON.parse(storage[STORE_KEY] || '{}') };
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
    assert.equal(dom.result.textContent, 'Checkpoint passed.');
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
    assert.equal(page.toasts.filter((n) => n.textContent).length, 0, 'no error shown');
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

  test('keeps the coach token, never the password, and fetches every page before drawing (security round)', async (t) => {
    const dom = coachDom();
    const saved = { hand_learn_coach: 'old-raw-password' };
    const sessionStorage = {
      getItem: (k) => (k in saved ? saved[k] : null),
      setItem: (k, v) => { saved[k] = String(v); },
      removeItem: (k) => { delete saved[k]; },
    };
    const page2 = { ...payload, learners: [{ ...payload.learners[1], id: 'c', name: 'Cy' }], enrollments: [{ learner_id: 'c', course_key: FX, door: 'owner' }], progress: [], events: [] };
    const page = bootPage({
      storage: signedInStore({ lastCourse: FX }),
      registryJs: buildOutputs(fixtureRoot(t)).get('web/learn/registry.js'),
      bodyAttrs: { 'data-page': 'coach' },
      selectors: { '[data-coach]': dom.page },
      windowExtra: { sessionStorage },
      respond: (b) => ({ status: 200, json: b.page === 0 ? { ...payload, more: true, page: 0, coach_token: 'coach-tok-1' } : { ...page2, more: false, page: 1, coach_token: 'coach-tok-2' } }),
    });
    await settle();
    assert.equal(saved.hand_learn_coach, undefined, 'a raw password left by an older page is removed');
    dom.nodes['[data-coach-form]'].handlers.submit({ preventDefault() {} });
    await settle();
    const reqs = page.calls.filter((c) => c.action === 'coach');
    assert.deepEqual(reqs.map((r) => [r.page, !!r.password, r.coach_token || null]), [[0, true, null], [1, false, 'coach-tok-1']]);
    assert.equal(saved.hand_learn_coach_token, 'coach-tok-2');
    assert.ok(!Object.values(saved).includes('fake-coach-password'), 'the password is never stored');
    assert.equal(dom.learnersOut.length, 2, 'learners from both pages');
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
    assert.equal(result.textContent, 'Checkpoint passed. You tested out of this module.');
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

  test('signed-out pins are sent after sign-in with their notes, then cleared from the device', async (t) => {
    const registryJs = fixtureRegistryJs(t);
    const storage = {
      [STORE_KEY]: JSON.stringify({
        v: 2, token: null, learner: null, enrollments: {}, progress: [], pins: [], outbox: [], lastCourse: FX,
        local: { [FX]: { door: null, baseline: null, lessons: {}, pins: {
          'start#first-idea': { lesson: 'start', anchor: 'first-idea', title: 'First idea', note: 'fuzzy', at: 'a' },
          'gone#x': { lesson: 'gone', anchor: 'x', title: 'Not a module any more', note: '', at: 'a' },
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
    const sent = page.calls.filter((c) => c.action === 'pin').map((c) => [c.course, c.lesson, c.anchor, c.title, c.note, c.token]);
    assert.deepEqual(sent, [[FX, 'start', 'first-idea', 'First idea', 'fuzzy', 'tok']]);
    assert.deepEqual(page.store().local[FX].pins, {});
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
    assert.ok(texts.includes('Start with Module 1 · Wrap up →'));
    assert.ok(texts.includes('You likely know this'));
    assert.ok(texts.includes('Start here'));
    assert.ok(texts.includes('Redo the check'));
    // The map: "start" is known and offers test-out, so it links to its checkpoint.
    assert.equal(cards[0].state.textContent, 'You likely know this: try the checkpoint');
    assert.equal(cards[0].card.getAttribute('href'), `/learn/${FX}/start/#checkpoint`);
    assert.ok(!cards[0].card.classList.has('is-complete') && !cards[0].card.classList.has('is-skipped'), 'never marks anything by itself');
  });
});

describe('the Start here result agrees with itself (real claude-code course)', () => {
  const CC = 'claude-code';
  const realRegistryJs = buildOutputs(REPO).get('web/learn/registry.js');
  const keys = (() => { const w = {}; new Function('window', realRegistryJs)(w); return w.HAND_LEARN.courses.find((c) => c.key === CC).modules.map((m) => m.key); })();
  function showSaved(known) {
    const result = stubEl();
    const box = stubEl({
      querySelector: (sel) => ({ '[data-baseline-start]': stubEl(), '[data-baseline-form]': stubEl({ hidden: true }), '[data-baseline-result]': result })[sel] || null,
    });
    const page = bootPage({
      storage: {
        [STORE_KEY]: JSON.stringify({
          v: 2, token: null, learner: null, enrollments: {}, progress: [], pins: [], outbox: [], lastCourse: CC,
          local: { [CC]: { door: null, baseline: { answers: {}, known, start: null }, baseline_at: '2026-01-01T00:00:00Z', lessons: {} } },
        }),
      },
      registryJs: realRegistryJs,
      bodyAttrs: { 'data-page': 'home', 'data-course': CC },
      selectors: { '[data-baseline]': box },
      respond: () => okState(),
    });
    return page;
  }
  test('all but start-here known: the lead points at the welcome and the list calls it a quick read', async () => {
    const page = showSaved(keys.slice(1));
    await settle();
    const texts = page.created.map((n) => n.textContent);
    assert.ok(texts.some((x) => /^You likely know every module after the welcome\. Give it a quick read/.test(x)), texts.join(' | '));
    assert.ok(texts.includes('Open the welcome →'));
    // The list names the welcome by its title, never "Module 0".
    assert.ok(texts.includes('Welcome · Start here: what you\'ll build and how this works'), texts.join(' | '));
    assert.ok(!texts.some((x) => /Module 0/.test(x)), texts.join(' | '));
    assert.ok(texts.includes('Quick read'));
    assert.ok(!texts.includes('Learn this'));
    assert.ok(!texts.some((x) => /^You likely know every module\. /.test(x)));
    assert.equal(texts.filter((x) => x === 'You likely know this').length, keys.length - 1);
  });
  test('none known: start with Module 1, start-here a quick read, the rest to learn', async () => {
    const page = showSaved([]);
    await settle();
    const texts = page.created.map((n) => n.textContent);
    assert.ok(texts.includes('Start with Module 1 · Set up your workspace →'));
    assert.equal(texts.filter((x) => x === 'Quick read').length, 1);
    assert.equal(texts.filter((x) => x === 'Start here').length, 1);
    assert.equal(texts.filter((x) => x === 'Learn this').length, keys.length - 2);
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

  test('signed out, a pin and its note are kept on this device and undone on a second press', async () => {
    const one = sectionDom('s1');
    const page = bootPage({
      storage: {},
      bodyAttrs: { 'data-lesson': '04-core-skills', 'data-course': LEGACY },
      selectorsAll: { '[data-pin]': [one], '.lesson section[data-pin]': [one] },
      respond: () => okState(),
    });
    await settle();
    const pin = page.created.find((n) => n.title === 'Pin for review later');
    assert.ok(pin, 'a pin button is made');
    pin.handlers.click();
    await settle();
    const note = page.created.find((n) => n.textContent === 'Save note');
    const input = page.created.find((n) => n.placeholder && /fuzzy/.test(n.placeholder));
    input.value = 'still fuzzy';
    note.handlers.click();
    const kept = page.store().local[LEGACY].pins['04-core-skills#s1'];
    assert.deepEqual([kept.lesson, kept.anchor, kept.title, kept.note], ['04-core-skills', 's1', 'Title s1', 'still fuzzy']);
    assert.equal(page.calls.filter((c) => c.action === 'pin').length, 0, 'nothing sent while signed out');
    pin.handlers.click();
    await settle();
    assert.equal(page.store().local[LEGACY].pins['04-core-skills#s1'], undefined);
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
    // The welcome's dot reads W (it has no number); the next is 1.
    assert.match(card, /class="mod-dot mod-dot--testout" title="Welcome · Start here: tested out">W</);
    assert.match(card, /class="mod-dot mod-dot--skipped" title="Module 1 · Wrap up: skipped for now">1</);
    assert.match(card, /Baseline: knows 1 of 2, suggested start: <strong>Wrap up<\/strong> \(/);
    assert.equal(legend.length, 1);
    assert.match(legend[0].innerHTML, /mod-dot--skipped[\s\S]*skipped for now/);
  });
});

describe('doors and the audit scorecard (Phase 4)', () => {
  const LA = 'local-audit';
  const SC_DEF = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/content/local-audit/scorecard.json'), 'utf8'));
  const ALL_IDS = SC_DEF.areas.flatMap((a) => a.items.map((i) => i.id));
  const signedOutStore = (local = {}) => ({
    [STORE_KEY]: JSON.stringify({ v: 2, token: null, learner: null, enrollments: {}, progress: [], pins: [], outbox: [], lastCourse: LA, local }),
  });
  // A node inside a door block: closest('[data-door]') finds the block.
  const inDoor = (door, extra = {}) => stubEl({ closest: (sel) => (sel === '[data-door]' && door ? stubEl({ getAttribute: (n) => (n === 'data-door' ? door : null) }) : null), ...extra });

  function doorDom() {
    const root = stubEl();
    const rep = stubEl({ getAttribute: (n) => (n === 'data-door-choice' ? 'rep' : null) });
    const owner = stubEl({ getAttribute: (n) => (n === 'data-door-choice' ? 'owner' : null) });
    const picker = stubEl({ hidden: true });
    const chip = stubEl({ hidden: true });
    const panel = stubEl({ hidden: true, querySelector: () => rep });
    rep.setAttribute = owner.setAttribute = undefined;
    for (const b of [rep, owner]) {
      const attrs = {};
      b.setAttribute = (k, v) => { attrs[k] = String(v); };
      b.getAttribute = ((key) => (n) => (n === 'data-door-choice' ? key : n in attrs ? attrs[n] : null))(b === rep ? 'rep' : 'owner');
    }
    return {
      root, rep, owner, picker, chip, panel,
      docExtra: { documentElement: Object.assign(root, { removeAttribute(k) { delete root.attrs[k]; } }) },
      selectors: { '[data-door-chip]': chip, '[data-door-switch]': panel },
      selectorsAll: { '[data-door-choice]': [rep, owner], '[data-door-picker]': [picker], '[data-door-status]': [] },
    };
  }

  test('signed out: picking a door keeps it on the device and shows it at once', async () => {
    const dom = doorDom();
    const page = bootPage({
      storage: signedOutStore(), docExtra: dom.docExtra, selectors: dom.selectors, selectorsAll: dom.selectorsAll,
      bodyAttrs: { 'data-lesson': 'start-here', 'data-course': LA }, respond: () => okState(),
    });
    await settle();
    assert.equal(dom.picker.hidden, false);
    assert.equal(dom.chip.hidden, false);
    assert.equal(dom.chip.textContent, 'Pick your door');
    dom.chip.handlers.click();
    assert.equal(dom.panel.hidden, false);
    assert.equal(dom.chip.getAttribute('aria-expanded'), 'true');
    dom.owner.handlers.click();
    await settle();
    assert.equal(page.store().local[LA].door, 'owner');
    assert.equal(dom.root.getAttribute('data-door'), 'owner');
    assert.equal(dom.owner.getAttribute('aria-pressed'), 'true');
    assert.equal(dom.rep.getAttribute('aria-pressed'), 'false');
    assert.equal(dom.chip.textContent, 'Owner door · Switch');
    assert.equal(page.calls.length, 0, 'nothing sent while signed out');
  });

  test('signed in: picking a door enrolls with it', async () => {
    const dom = doorDom();
    const page = bootPage({
      storage: signedInStore({ lastCourse: LA }), docExtra: dom.docExtra, selectors: dom.selectors, selectorsAll: dom.selectorsAll,
      bodyAttrs: { 'data-lesson': 'reviews', 'data-course': LA },
      respond: (b) => (b.action === 'enroll'
        ? { status: 200, json: { ok: true, learner: LEARNER, progress: [], pins: [], enrollments: { [LA]: { door: 'rep' } } } }
        : okState()),
    });
    await settle();
    dom.rep.handlers.click();
    await settle();
    const enroll = page.calls.find((c) => c.action === 'enroll');
    assert.deepEqual([enroll.course, enroll.door], [LA, 'rep']);
    assert.equal(dom.root.getAttribute('data-door'), 'rep');
    assert.equal(page.store().enrollments[LA].door, 'rep');
  });

  test('a course without doors shows no door chrome and sends no door', async () => {
    const dom = doorDom();
    bootPage({
      storage: signedOutStore(), docExtra: dom.docExtra, selectors: dom.selectors, selectorsAll: dom.selectorsAll,
      bodyAttrs: { 'data-lesson': '02-set-up', 'data-course': LEGACY }, respond: () => okState(),
    });
    await settle();
    assert.equal(dom.picker.hidden, true);
    assert.equal(dom.chip.hidden, true);
    assert.equal(dom.root.getAttribute('data-door'), null);
  });

  test('sign-up on a course with doors sends the door picked on this device', async () => {
    const submit = stubEl();
    const form = stubEl({
      name: { value: 'Ann' }, email: { value: 'a@example.com' }, passcode: { value: 'secret1' }, mode: { value: 'solo' },
      querySelector: (sel) => (sel === 'button[type=submit]' ? submit : null),
    });
    const card = stubEl({ querySelector: (sel) => (sel === '[data-signup-form]' ? form : null) });
    const page = bootPage({
      storage: signedOutStore({ [LA]: { door: 'owner', baseline: null, lessons: {} } }),
      bodyAttrs: { 'data-page': 'home', 'data-course': LA }, selectors: { '[data-auth-card]': card },
      respond: () => ({ status: 200, json: { ok: true, token: 'tok', learner: LEARNER, progress: [], pins: [], enrollments: { [LA]: { door: 'owner' } } } }),
    });
    await settle();
    form.handlers.submit({ preventDefault() {} });
    await settle();
    const signup = page.calls.find((c) => c.action === 'signup');
    assert.deepEqual([signup.course, signup.door], [LA, 'owner']);
    assert.equal(page.calls.filter((c) => c.action === 'enroll').length, 0, 'the account already has that door');
  });

  function gradedDom(items) {
    const quizzes = items.quiz.map(([name, correct, chosen, door]) => {
      const input = chosen == null ? null : { name, value: chosen, closest: () => stubEl() };
      return inDoor(door, {
        getAttribute: (n) => (n === 'data-correct' ? correct : null),
        querySelector: (sel) => (sel === 'input:checked' ? input : null),
        querySelectorAll: () => [],
      });
    });
    const checks = items.checks.map(([checked, door]) => inDoor(door, { checked }));
    const button = stubEl();
    const result = stubEl();
    const actions = stubEl({ querySelector: () => null });
    const box = stubEl({
      querySelectorAll: (sel) => (sel === '.quiz-q' ? quizzes : sel.includes('checkbox') ? checks : []),
      querySelector: (sel) => (sel === '[data-check]' ? button : sel === '.checkpoint__result' ? result : null),
    });
    return { box, button, result, quizzes, actions };
  }

  test('grading leaves out the other door\'s question and box', async () => {
    const dom = gradedDom({
      quiz: [['q1', 'b', 'b', null], ['q2', 'a', 'a', null], ['q3', 'c', 'c', null], ['q4', 'b', 'b', 'rep'], ['q4o', 'b', null, 'owner']],
      checks: [[true, null], [false, 'owner'], [true, 'rep']],
    });
    const page = bootPage({
      storage: signedOutStore({ [LA]: { door: 'rep', baseline: null, lessons: {} } }),
      bodyAttrs: { 'data-lesson': 'audit-to-action', 'data-course': LA },
      selectors: { '[data-checkpoint]': dom.box }, respond: () => okState(),
    });
    await settle();
    dom.button.handlers.click();
    await settle();
    assert.equal(dom.result.textContent, 'Checkpoint passed.');
    assert.ok(!dom.quizzes[4].classList.has('is-wrong'), 'the owner question is not marked');
    const saved = page.store().local[LA].lessons['audit-to-action'];
    assert.equal(saved.status, 'complete');
    assert.deepEqual(saved.checkpoint, { quiz: { q1: 'b', q2: 'a', q3: 'c', q4: 'b' }, tasks_done: 2 });
  });

  test('with no door chosen every question counts', async () => {
    const dom = gradedDom({ quiz: [['q4', 'b', 'b', 'rep'], ['q4o', 'b', null, 'owner']], checks: [] });
    bootPage({
      storage: signedOutStore(), bodyAttrs: { 'data-lesson': 'audit-to-action', 'data-course': LA },
      selectors: { '[data-checkpoint]': dom.box }, respond: () => okState(),
    });
    await settle();
    dom.button.handlers.click();
    assert.match(dom.result.textContent, /look at the highlighted answers/i);
    assert.ok(dom.quizzes[1].classList.has('is-wrong'));
  });

  function capstone(storage) {
    const dom = gradedDom({ quiz: [], checks: [[true, null]] });
    const actions = stubEl({ querySelector: () => null, appendChild(n) { actions.gate = n; } });
    const page = bootPage({
      storage, bodyAttrs: { 'data-lesson': 'run-the-audit', 'data-course': LA },
      selectors: { '[data-checkpoint]': dom.box, '[data-checkpoint] .checkpoint__actions': actions },
      respond: (b) => okState(b.action === 'progress' ? [{ course_key: LA, lesson_key: 'run-the-audit', status: 'complete' }] : []),
    });
    return { dom, actions, page };
  }

  test('the capstone cannot complete until every scorecard question has an answer, and says why', async () => {
    const a = Object.fromEntries(ALL_IDS.slice(1).map((id) => [id, 'u']));
    const { dom, actions, page } = capstone(signedInStore({
      lastCourse: LA, progress: [{ course_key: LA, lesson_key: 'run-the-audit', status: 'in_progress', checkpoint: { scorecard: { a } } }],
    }));
    await settle();
    assert.equal(actions.gate.hidden, false);
    assert.match(actions.gate.textContent, /completes once every scorecard question has an answer\. 1 question is still open\. Not sure counts as an answer\./);
    dom.button.handlers.click();
    await settle();
    assert.match(dom.result.textContent, /every scorecard question/);
    assert.equal(page.calls.filter((c) => c.action === 'progress').length, 0);
  });

  test('with every scorecard question answered the capstone completes and keeps the scorecard', async () => {
    const a = Object.fromEntries(ALL_IDS.map((id, i) => [id, ['y', 'n', 'u'][i % 3]]));
    const { dom, actions, page } = capstone(signedInStore({
      lastCourse: LA, progress: [{ course_key: LA, lesson_key: 'run-the-audit', status: 'in_progress', checkpoint: { scorecard: { a } } }],
    }));
    await settle();
    assert.equal(actions.gate.hidden, true);
    dom.button.handlers.click();
    await settle();
    const sent = page.calls.find((c) => c.action === 'progress');
    assert.equal(sent.status, 'complete');
    assert.equal(sent.checkpoint.scorecard, undefined, 'completion merges; the saved scorecard stays');
  });

  // The result part of the scorecard markup (learn/lib/scorecard.mjs) as stubs.
  function scorecardDom(radios = []) {
    const list = () => stubEl({ innerHTML: '', children: [], appendChild(n) { this.children.push(n); } });
    const fixList = list(); const laterList = list(); const firstHead = stubEl(); const laterHead = stubEl();
    const later = stubEl({ hidden: true, open: false });
    later.querySelector = (sel) => ({ '[data-scorecard-later-head]': laterHead, '[data-scorecard-later-list]': laterList }[sel] || null);
    const fixes = stubEl({ hidden: true });
    fixes.querySelector = (sel) => ({ '[data-scorecard-first]': fixList, '[data-scorecard-first-head]': firstHead, '[data-scorecard-later]': later }[sel] || null);
    const unsure = stubEl({ hidden: true }); const unsureList = list(); unsure.querySelector = () => unsureList;
    const nodes = {
      '[data-scorecard-total]': stubEl(), '[data-scorecard-total-note]': stubEl(), '[data-scorecard-areas]': list(), '[data-scorecard-fixes]': fixes,
      '[data-scorecard-unsure]': unsure, '[data-scorecard-result]': stubEl({ hidden: true }),
      '[data-scorecard-saved]': stubEl(), '[data-scorecard-biz]': stubEl({ value: '' }), '[data-scorecard-date]': stubEl({ value: '' }),
    };
    const box = stubEl({
      querySelector: (sel) => nodes[sel] || null,
      querySelectorAll: (sel) => (sel === 'input[type=radio]' ? radios : []),
    });
    return { box, nodes, fixes, fixList, firstHead, later, laterHead, laterList, unsure, unsureList };
  }
  const bootScorecard = (a, radios) => {
    const dom = scorecardDom(radios);
    const storage = signedOutStore({ [LA]: { door: null, baseline: null, lessons: {
      'run-the-audit': { status: 'in_progress', checkpoint: { scorecard: { a, biz: 'Taco Stand' } }, at: 'a' },
    } } });
    const page = bootPage({
      storage, bodyAttrs: { 'data-lesson': 'run-the-audit', 'data-course': LA },
      selectors: { '[data-scorecard]': dom.box }, respond: () => okState(),
    });
    return { ...dom, page };
  };

  test('the result leads with three fixes; the rest wait under "After that", which prints open', async () => {
    // A brand-new business: nothing online yet (Module 08 promises a list of three).
    const a = { 'gbp-exists': 'n', 'biz-visit': 'n', 'site-exists': 'n', 'list-match': 'n', 'list-social': 'y', 'list-bing-apple': 'n', 'list-apple': 'n' };
    const r = loadCjs(path.join(REPO, 'learn/lib/core.js')).scoreScorecard(SC_DEF, a);
    assert.ok(r.fixes.length > 3, `${r.fixes.length} fixes`);
    const dom = bootScorecard(a);
    await settle();
    assert.equal(dom.firstHead.textContent, 'Start with these three');
    assert.equal(dom.fixList.children.length, 3);
    assert.equal(dom.later.hidden, false);
    assert.equal(dom.later.open, false, '"After that" starts closed');
    const more = r.fixes.length - 3;
    assert.equal(dom.laterHead.textContent, `After that: ${more === 1 ? 'one more fix' : more + ' more fixes'}, most urgent first`);
    assert.equal(dom.laterList.children.length, more);
    // A brand-new business scores very low: the result says that is a start, not a grade.
    assert.match(dom.nodes['[data-scorecard-total]'].textContent, /^Score: \d out of 100$/);
    assert.match(dom.nodes['[data-scorecard-total-note]'].textContent, /^A low score is a starting point, not a grade, and a new business often starts here\. Start with the first fix below: each one you finish moves the score up\. /);
    assert.match(dom.nodes['[data-scorecard-total-note]'].textContent, /Having no website does cost points, since a website is one of the places people look, but none of the \d+ website detail questions count\./);
  });

  test('a not-sure answer on something that can lose a caller holds the score at the cap and says find this out first', async () => {
    const a = Object.fromEntries(ALL_IDS.map((id) => [id, 'y']));
    Object.assign(a, { 'biz-visit': 'n', 'gbp-phone-right': 'u' });
    const dom = bootScorecard(a);
    await settle();
    assert.equal(dom.nodes['[data-scorecard-total]'].textContent, 'Score: 79 out of 100');
    assert.equal(dom.nodes['[data-scorecard-total-note]'].textContent,
      'One thing that can lose a caller today is not known yet: find this out first. It comes first in the things to find out. ' +
      'Until then the score cannot go above 79. It could be up to 100 once you find out the one not-sure answer.');
    assert.equal(dom.fixes.hidden, true, 'nothing to fix, one thing to find out');
    assert.equal(dom.unsure.hidden, false);
  });

  test('the scorecard restores, scores live and saves compactly on the device after a pause', async () => {
    const [first, second] = ALL_IDS;
    const radios = [];
    for (const id of [first, second]) {
      for (const v of ['y', 'n', 'u']) radios.push(stubEl({ name: `sc-${id}`, value: v, checked: false }));
    }
    const { nodes, fixes, fixList, unsure, unsureList, firstHead, later, page } = bootScorecard({ [first]: 'n' }, radios);
    await settle();
    assert.equal(radios[1].checked, true, 'the saved No is restored');
    assert.equal(nodes['[data-scorecard-biz]'].value, 'Taco Stand');
    assert.equal(nodes['[data-scorecard-result]'].hidden, false);
    // The first question is "on Google Maps?": a No there makes the profile and
    // review questions wait, so fewer are open, and it can lose a caller today.
    // The score on its own line; under it, calmly, what to do first.
    assert.equal(nodes['[data-scorecard-total]'].textContent, 'Score: 0 out of 100 so far');
    assert.equal(nodes['[data-scorecard-total-note]'].textContent, '1 of 22 questions answered. One thing can lose a caller today: fix it first.');
    assert.equal(fixes.hidden, false);
    assert.equal(fixList.children.length, 1);
    assert.equal(firstHead.textContent, 'Start with this one');
    assert.equal(later.hidden, true, 'nothing waits after the first');
    radios[5].checked = true; // second: Not sure
    radios[5].handlers.change();
    assert.equal(unsure.hidden, false);
    assert.equal(unsureList.children.length, 1);
    await new Promise((r) => setTimeout(r, 900));
    const saved = page.store().local[LA].lessons['run-the-audit'];
    assert.deepEqual(saved.checkpoint.scorecard.a, { [first]: 'n', [second]: 'u' });
    assert.equal(saved.checkpoint.scorecard.biz, 'Taco Stand');
    assert.ok(saved.checkpoint.scorecard.at);
    assert.equal(saved.status, 'in_progress');
    assert.equal(nodes['[data-scorecard-saved]'].textContent, 'Saved on this device.');
    assert.equal(page.calls.length, 0);
  });

  test('signed in on a device with an older copy: the newer saved scorecard from the server is drawn, and an edit keeps its answers', async () => {
    const [first, second] = ALL_IDS;
    const radios = [];
    for (const id of [first, second]) {
      for (const v of ['y', 'n', 'u']) radios.push(stubEl({ name: `sc-${id}`, value: v, checked: false }));
    }
    const list = () => stubEl({ innerHTML: '', children: [], appendChild(n) { this.children.push(n); } });
    const fixes = stubEl({ hidden: true }); const fixList = list(); fixes.querySelector = () => fixList;
    const unsure = stubEl({ hidden: true }); const unsureList = list(); unsure.querySelector = () => unsureList;
    const nodes = {
      '[data-scorecard-total]': stubEl(), '[data-scorecard-total-note]': stubEl(), '[data-scorecard-areas]': list(), '[data-scorecard-fixes]': fixes,
      '[data-scorecard-unsure]': unsure, '[data-scorecard-result]': stubEl({ hidden: true }),
      '[data-scorecard-saved]': stubEl(), '[data-scorecard-biz]': stubEl({ value: '' }), '[data-scorecard-date]': stubEl({ value: '' }),
    };
    const box = stubEl({
      querySelector: (sel) => nodes[sel] || null,
      querySelectorAll: (sel) => (sel === 'input[type=radio]' ? radios : []),
    });
    // This device last saw nothing; the account holds a card made on another device.
    const storage = signedInStore({ lastCourse: LA });
    const server = { scorecard: { a: { [first]: 'n', [second]: 'y' }, biz: 'Other Device Diner', at: '2026-11-20T10:00:00.000Z' } };
    const page = bootPage({
      storage, bodyAttrs: { 'data-lesson': 'run-the-audit', 'data-course': LA },
      selectors: { '[data-scorecard]': box },
      respond: (b) => ({ status: 200, json: { ok: true, learner: LEARNER, pins: [],
        progress: b.action === 'me' || b.action === 'progress' ? [{ course_key: LA, lesson_key: 'run-the-audit', status: 'in_progress', checkpoint: server }] : [] } }),
    });
    await settle();
    assert.equal(radios[1].checked, true, 'the other device\'s No is drawn');
    assert.equal(radios[3].checked, true, 'and its Yes');
    assert.equal(nodes['[data-scorecard-biz]'].value, 'Other Device Diner');
    radios[5].checked = true; // second: Not sure
    radios[5].handlers.change();
    await new Promise((r) => setTimeout(r, 900));
    await settle();
    const sent = page.calls.filter((c) => c.action === 'progress').pop();
    assert.deepEqual(sent.checkpoint.scorecard.a, { [first]: 'n', [second]: 'u' }, 'the edit keeps the answers made elsewhere');
    assert.equal(sent.checkpoint.scorecard.biz, 'Other Device Diner');
  });

  test('no website: the website questions hide with a reason, those areas leave the score, and fixes carry urgency headings', async () => {
    // One fieldset stub per area, each with one stub per item.
    const itemNodes = {};
    const areaNodes = {};
    const notes = {};
    for (const area of SC_DEF.areas) {
      const set = stubEl({ hidden: false });
      set.querySelector = (sel) => {
        const m = /^\[data-scorecard-item="(.+)"\]$/.exec(sel);
        if (m) return itemNodes[m[1]];
        return sel === '[data-scorecard-skipped]' ? notes[area.key] || null : null;
      };
      set.appendChild = (n) => { notes[area.key] = n; };
      areaNodes[area.key] = set;
      for (const it of area.items) itemNodes[it.id] = stubEl({ hidden: false });
    }
    const fixList = stubEl({ innerHTML: '', children: [], appendChild(n) { this.children.push(n); } });
    const fixes = stubEl({ hidden: true, querySelector: (sel) => (sel === '[data-scorecard-first]' ? fixList : null) });
    const areasList = stubEl({ innerHTML: '', children: [], appendChild(n) { this.children.push(n); } });
    const nodes = {
      '[data-scorecard-total]': stubEl(), '[data-scorecard-total-note]': stubEl(), '[data-scorecard-areas]': areasList, '[data-scorecard-fixes]': fixes,
      '[data-scorecard-unsure]': stubEl({ hidden: true }), '[data-scorecard-result]': stubEl({ hidden: true }),
    };
    const box = stubEl({
      querySelector: (sel) => {
        const m = /^\[data-scorecard-area="(.+)"\]$/.exec(sel);
        return m ? areaNodes[m[1]] : nodes[sel] || null;
      },
    });
    // A taco stand with no website and a wrong number on its profile.
    const a = Object.fromEntries(ALL_IDS.map((id) => [id, 'y']));
    Object.assign(a, { 'site-exists': 'n', 'biz-visit': 'y', 'gbp-phone-right': 'n' });
    const storage = signedOutStore({ [LA]: { door: 'owner', baseline: null, lessons: {
      'run-the-audit': { status: 'in_progress', checkpoint: { scorecard: { a } }, at: 'a' },
    } } });
    const page = bootPage({
      storage, bodyAttrs: { 'data-lesson': 'run-the-audit', 'data-course': LA },
      selectors: { '[data-scorecard]': box }, respond: () => okState(),
    });
    await settle();
    assert.equal(areaNodes.page.hidden, true, 'nothing left to ask about how search reads the site');
    assert.equal(areaNodes.speed.hidden, true);
    assert.equal(areaNodes.reach.hidden, false, 'the "own website?" question stays');
    assert.equal(itemNodes['site-exists'].hidden, false);
    assert.equal(itemNodes['reach-phone-tap'].hidden, true);
    assert.equal(itemNodes['gbp-service-area'].hidden, true, 'a shop skips the service-area question');
    assert.equal(itemNodes['gbp-address-right'].hidden, false);
    assert.equal(notes.reach.textContent, '7 questions here do not apply to this business, so they are skipped and do not count.');
    assert.match(nodes['[data-scorecard-total]'].textContent, /^Score: 7\d out of 100$/);
    assert.match(nodes['[data-scorecard-total-note]'].textContent, /^One thing can lose a caller today: fix it first\./);
    // The areas list says which areas do not apply instead of scoring them 0.
    assert.ok(page.created.some((n) => n.textContent === 'does not apply to this business, so it is left out of the score'));
    // Fixes: the wrong profile number under "Fix first", then the site.
    assert.equal(fixes.hidden, false);
    assert.equal(fixList.children.length, 2);
    const headings = page.created.filter((n) => /^scorecard__level\b/.test(n.className || '')).map((n) => n.textContent);
    assert.deepEqual(headings, ['Fix first: these can lose a caller today', 'Then: these help more people find the business']);
    assert.ok(page.created.some((n) => n.textContent === 'Is the phone number on the profile the business\'s real number?'));
  });

  test('Print the scorecard keeps the print marks until afterprint (a phone prints after print() returns)', async () => {
    const printBtn = stubEl();
    const section = stubEl();
    const later = stubEl({ open: false });
    const box = stubEl({ parentNode: section, querySelector: (sel) => (sel === '[data-scorecard-print]' ? printBtn : sel === '[data-scorecard-later]' ? later : null) });
    const root = stubEl({ removeAttribute() {} });
    const winHandlers = {};
    let printed = 0;
    const page = bootPage({
      storage: signedOutStore(), bodyAttrs: { 'data-lesson': 'run-the-audit', 'data-course': LA },
      selectors: { '[data-scorecard]': box }, respond: () => okState(),
      docExtra: { documentElement: root },
      windowExtra: {
        print() { printed++; },
        addEventListener(type, fn) { winHandlers[type] = fn; },
        removeEventListener(type, fn) { if (winHandlers[type] === fn) delete winHandlers[type]; },
      },
    });
    section.parentNode = page.ctx.document.body;
    await settle();
    printBtn.handlers.click();
    assert.equal(printed, 1);
    assert.equal(root.classList.contains('is-printing-scorecard'), true, 'still marked after print() returns');
    assert.equal(section.classList.contains('print-path'), true);
    assert.equal(later.open, true, 'paper carries "After that" too, after the first three');
    winHandlers.afterprint();
    assert.equal(later.open, false, 'and it closes again on screen');
    assert.equal(root.classList.contains('is-printing-scorecard'), false);
    assert.equal(section.classList.contains('print-path'), false);
    assert.equal(page.ctx.document.body.classList.contains('print-path'), false);
    assert.equal(winHandlers.afterprint, undefined, 'the listener is removed');
  });

  test('coach view: a door badge and the scorecard details for the audit course', async () => {
    const learnersOut = [];
    const cards = stubEl({ appendChild(n) { learnersOut.push(n); } });
    cards.parentNode = { insertBefore() {} };
    const nodes = {
      '[data-coach-form]': stubEl({ password: { value: 'pw' }, querySelector: () => stubEl() }),
      '[data-coach-dash]': stubEl(), '[data-coach-summary]': stubEl(), '[data-coach-learners]': cards, '[data-coach-events]': stubEl(),
    };
    const pageNode = stubEl({ querySelector: (sel) => nodes[sel] || null });
    const a = Object.fromEntries(ALL_IDS.map((id) => [id, 'y']));
    a[ALL_IDS[0]] = 'u';
    const seen = '2026-12-01T00:00:00Z';
    const page = bootPage({
      storage: signedInStore({ lastCourse: LA }),
      bodyAttrs: { 'data-page': 'coach' }, selectors: { '[data-coach]': pageNode },
      respond: () => ({ status: 200, json: {
        learners: [
          { id: 'b', name: 'Bo', email: 'b@example.com', mode: 'solo', created_at: seen, last_seen_at: seen },
          { id: 'c', name: 'Cy', email: 'c@example.com', mode: 'solo', created_at: seen, last_seen_at: seen },
        ],
        enrollments: [{ learner_id: 'b', course_key: LA, door: 'owner' }, { learner_id: 'c', course_key: LA, door: null }],
        progress: [{ learner_id: 'b', course_key: LA, lesson_key: 'run-the-audit', status: 'in_progress',
          checkpoint: { scorecard: { a, biz: 'Taco <Stand>', date: '2026-12-05' } } }],
        pins: [], events: [],
      } }),
    });
    await settle();
    nodes['[data-coach-form]'].handlers.submit({ preventDefault() {} });
    await settle();
    assert.equal(page.calls.find((c) => c.action === 'coach').course, LA);
    const [bo, cy] = learnersOut.map((n) => n.innerHTML);
    assert.match(bo, /<span class="badge badge--door">Owner door<\/span>/);
    assert.match(cy, /<span class="badge badge--no-door">No door yet<\/span>/);
    assert.match(bo, /<details class="learner-card__scorecard"><summary>Audit scorecard: <strong>\d+ of 100<\/strong> · 35 of 35 answered<\/summary>/);
    assert.match(bo, /Business: Taco &lt;Stand&gt; · Date: 2026-12-05 · To find out: 1/);
    assert.match(bo, /<li>Google Business Profile: 89 of 100 \(8 yes, 0 no, 1 not sure, of 9\)<\/li>/);
    assert.doesNotMatch(cy, /learner-card__scorecard/);
  });
});

describe('after the switch (claude-code-101 retired)', () => {
  const SWITCHED_JS = buildOutputs(REPO, switchedRegistry(preSwitchRegistry())).get('web/learn/registry.js');
  const NEW = 'claude-code';
  const loc = (hash) => {
    const replaced = [];
    return { replaced, location: { hash, replace: (u) => replaced.push(u) } };
  };

  test('registry.js lists the retired course and carries the legacy block', () => {
    const win = {};
    new Function('window', SWITCHED_JS)(win);
    assert.deepEqual(win.HAND_LEARN.retired, [LEGACY]);
    assert.ok(!win.HAND_LEARN.courses.some((c) => c.key === LEGACY));
    assert.equal(win.HAND_LEARN.courses.find((c) => c.key === NEW).legacy.course, LEGACY);
    const today = {};
    new Function('window', REGISTRY_JS)(today);
    assert.deepEqual(today.HAND_LEARN.retired, []);
  });

  test('a moved section on the wrong module hops to its module before anything else runs', () => {
    const l = loc('#fresh-sessions');
    const page = bootPage({
      storage: signedInStore(), registryJs: SWITCHED_JS, windowExtra: { location: l.location },
      bodyAttrs: { 'data-lesson': 'prompting', 'data-course': NEW }, respond: () => okState(),
    });
    assert.deepEqual(l.replaced, ['/learn/claude-code/context/#fresh-sessions']);
    assert.deepEqual(page.calls, [], 'no request from the page it left');
  });

  test('a cached page of the retired course hops to the mapped module', () => {
    const l = loc('#claude-md');
    bootPage({
      storage: {}, registryJs: SWITCHED_JS, windowExtra: { location: l.location },
      bodyAttrs: { 'data-lesson': '08-level-up', 'data-course': LEGACY }, respond: () => okState(),
    });
    assert.deepEqual(l.replaced, ['/learn/claude-code/context/#claude-md']);
  });

  test('before the switch nothing hops', () => {
    const l = loc('#fresh-sessions');
    bootPage({
      storage: {}, windowExtra: { location: l.location }, selectors: { '#fresh-sessions': stubEl() },
      bodyAttrs: { 'data-lesson': '04-core-skills', 'data-course': LEGACY }, respond: () => okState(),
    });
    assert.deepEqual(l.replaced, []);
  });

  test('on-device progress folds into the new course once, and the old entry stays', () => {
    const old = { door: null, baseline: null, lessons: {
      '02-set-up': { status: 'complete', checkpoint: null, at: '2026-11-01T00:00:00.000Z' },
      '00-welcome': { status: 'complete', checkpoint: null, at: '2026-11-02T00:00:00.000Z' },
    } };
    const storage = { [STORE_KEY]: JSON.stringify({
      v: 2, token: null, learner: null, enrollments: {}, progress: [], pins: [], local: { [LEGACY]: old }, outbox: [], lastCourse: LEGACY,
    }) };
    const boot = () => bootPage({ storage, registryJs: SWITCHED_JS, bodyAttrs: { 'data-page': 'home', 'data-course': NEW }, respond: () => okState() });
    let s = boot().store();
    assert.deepEqual(s.remapped, { [LEGACY]: NEW });
    assert.equal(s.lastCourse, NEW);
    assert.deepEqual(s.local[LEGACY], old);
    assert.equal(s.local[NEW].lessons.setup.status, 'complete');
    assert.equal(s.local[NEW].lessons['start-here'].status, 'in_progress');
    // Once: a second load does not fold again (nothing comes back once removed).
    delete s.local[NEW];
    storage[STORE_KEY] = JSON.stringify(s);
    s = boot().store();
    assert.equal(s.local[NEW], undefined);
  });

  test('cached rows of the retired course are dropped when the server answers', async () => {
    const storage = signedInStore({ progress: [{ course_key: LEGACY, lesson_key: '02-set-up', status: 'complete' }] });
    const page = bootPage({
      storage, registryJs: SWITCHED_JS, bodyAttrs: { 'data-page': 'home', 'data-course': NEW },
      respond: () => ({ status: 200, json: { learner: LEARNER, enrollments: {}, progress: [
        { course_key: LEGACY, lesson_key: '02-set-up', status: 'complete' },
        { course_key: NEW, lesson_key: 'setup', status: 'complete' },
      ], pins: [{ course_key: LEGACY, lesson_key: '02-set-up', anchor: 'a' }] } }),
    });
    await settle();
    const s = page.store();
    assert.deepEqual(s.progress.map((r) => r.course_key), [NEW]);
    assert.deepEqual(s.pins, []);
  });
});

describe('coding agent: connect card, do it for real, coach (Phase 6a)', () => {
  const CCK = 'claude-code';
  const LAK = 'local-audit';
  const sameTime = '2026-12-01T00:00:00Z';

  test('a signed-in course home lists connected agents, makes a code once, shows it with each agent\'s setup, and revokes', async () => {
    const inserted = [];
    const join = stubEl();
    join.parentNode = { insertBefore(node) { inserted.push(node); } };
    const go = stubEl();
    const revoke = stubEl({ getAttribute: (k) => (k === 'data-agent-revoke' ? 'tok-1' : null) });
    const codex = stubEl({ getAttribute: (k) => (k === 'data-agent-tab' ? '1' : null) });
    const windows = stubEl({ getAttribute: (k) => (k === 'data-agent-os' ? 'windows' : null) });
    const page = bootPage({
      storage: signedInStore({ lastCourse: CCK }),
      bodyAttrs: { 'data-page': 'home', 'data-course': CCK },
      selectors: { '#join': join },
      docExtra: {
        createElement: () => stubEl({
          querySelector: (sel) => (sel === '[data-agent-link]' ? go : null),
          querySelectorAll: (sel) => ({ '[data-agent-revoke]': [revoke], '[data-agent-tab]': [codex], '[data-agent-os]': [windows] }[sel] || []),
        }),
      },
      respond: (b) => {
        if (b.action === 'agent_tokens') return { status: 200, json: { ok: true, tokens: [{ id: 'tok-1', label: null, created_at: sameTime, last_used_at: null }] } };
        if (b.action === 'agent_link') return { status: 200, json: { ok: true, token: 'hl_FAKEfakeFAKEfakeFAKEfakeFAKEfakeFAKEfakeFAK', tokens: [{ id: 'tok-1', label: null, created_at: sameTime, last_used_at: null }, { id: 'tok-2', label: null, created_at: sameTime, last_used_at: null }] } };
        if (b.action === 'agent_revoke') return { status: 200, json: { ok: true, tokens: [] } };
        return okState();
      },
    });
    await settle();
    assert.ok(page.calls.some((c) => c.action === 'agent_tokens' && c.course === CCK));
    let box = inserted[inserted.length - 1].innerHTML;
    assert.match(box, /Connect your coding agent/);
    assert.match(box, /Connected agents[\s\S]*Coding agent[\s\S]*Last used never[\s\S]*>Revoke<\/button>/);
    // The steps are there before a code is made, and again after a reload.
    assert.match(box, /1\. Pick your coding agent[\s\S]*2\. Make your code[\s\S]*>Make my code<\/button>[\s\S]*3\. Connect Claude Code[\s\S]*claude plugin install hand-learn@hand-protocol[\s\S]*It worked/);
    assert.match(box, /Make your code above and it shows here/);
    assert.doesNotMatch(box, /\{token\}|\{endpoint\}|data-agent-os/);
    go.handlers.click();
    await settle();
    assert.ok(page.calls.some((c) => c.action === 'agent_link'));
    box = inserted[inserted.length - 1].innerHTML;
    assert.match(box, /It shows only this once/);
    assert.match(box, /<code>hl_FAKEfake/);
    assert.match(box, /data-agent-tab="0">Claude Code<\/button>[\s\S]*>Codex<\/button>[\s\S]*>Gemini CLI<\/button>/);
    // The first tab (Claude Code) asks for the code itself; {endpoint} filling
    // is pinned by core.fillAgentStep in agent-setup.test.
    assert.match(box, /claude plugin install hand-learn@hand-protocol/);
    assert.match(box, /<li><p>[^<]*secure storage[^<]*<\/p><div class="agent-copy"><code>hl_FAKEfake/);
    assert.doesNotMatch(box, /\{token\}|\{endpoint\}/);
    assert.doesNotMatch(box, /Make my code<\/button>/, 'the button is replaced by the code');
    assert.ok(!JSON.stringify(page.store()).includes('hl_FAKE'), 'the code is never kept on the device');
    // Codex steps differ by computer: only the chosen one's show.
    codex.handlers.click();
    box = inserted[inserted.length - 1].innerHTML;
    assert.match(box, /3\. Connect Codex[\s\S]*aria-pressed="true" data-agent-os="unix">Mac or Linux[\s\S]*read -rs t;/);
    assert.doesNotMatch(box, /PowerShell|Read-Host/);
    windows.handlers.click();
    box = inserted[inserted.length - 1].innerHTML;
    assert.match(box, /aria-pressed="true" data-agent-os="windows">Windows[\s\S]*Read-Host/);
    assert.doesNotMatch(box, /read -rs t;|curl -fsSL/);
    revoke.handlers.click();
    await settle();
    assert.ok(page.calls.some((c) => c.action === 'agent_revoke' && c.id === 'tok-1'));
    assert.match(inserted[inserted.length - 1].innerHTML, /None yet\./);
    assert.doesNotMatch(box, /Connect your AI app|Use a code instead|api\/learn-mcp/, 'nothing of sign-in shows until the server says it is open');
  });

  test('once the server says apps can sign in: a tab per app, sign-in first, the code folded away where one is taken, and Disconnect', async () => {
    const inserted = [];
    const join = stubEl();
    join.parentNode = { insertBefore(node) { inserted.push(node); } };
    const go = stubEl();
    const off = stubEl({ getAttribute: (k) => (k === 'data-agent-revoke' ? 'tok-1' : null) });
    const tabs = [0, 1, 2].map((i) => stubEl({ getAttribute: (k) => (k === 'data-agent-tab' ? String(i) : null) }));
    const mine = { id: 'tok-1', label: 'Claude', created_at: sameTime, last_used_at: null };
    const page = bootPage({
      storage: signedInStore({ lastCourse: CCK }),
      bodyAttrs: { 'data-page': 'home', 'data-course': CCK },
      selectors: { '#join': join },
      docExtra: {
        createElement: () => stubEl({
          querySelector: (sel) => (sel === '[data-agent-link]' ? go : null),
          querySelectorAll: (sel) => (sel === '[data-agent-revoke]' ? [off] : sel === '[data-agent-tab]' ? tabs : []),
        }),
      },
      respond: (b) => {
        if (b.action === 'agent_tokens') return { status: 200, json: { ok: true, signin: true, tokens: [mine, { ...mine, id: 'tok-2', label: null }] } };
        if (b.action === 'agent_link') return { status: 200, json: { ok: true, token: 'hl_FAKEfakeFAKEfakeFAKEfakeFAKEfakeFAKEfakeFAK', tokens: [mine] } };
        if (b.action === 'agent_revoke') return { status: 200, json: { ok: true, tokens: [] } };
        return okState();
      },
    });
    await settle();
    const card = () => inserted[inserted.length - 1].innerHTML;
    assert.match(card(), /<h2 id="agent-connect-title">Connect your AI app<\/h2>/);
    assert.match(card(), />Claude<\/button>[\s\S]*>Claude Code<\/button>[\s\S]*>ChatGPT<\/button>[\s\S]*>Codex<\/button>[\s\S]*>Gemini CLI<\/button>[\s\S]*>Gemini app<\/button>/);
    assert.match(card(), /href="https:\/\/claude\.ai\/customize\/connectors\?modal=add-custom-connector&amp;connectorName=Learn%20with%20HAND&amp;connectorUrl=https?%3A%2F%2F[^"]*%2Fapi%2Flearn-mcp" target="_blank" rel="noopener noreferrer"/);
    assert.doesNotMatch(card(), /Use a code instead|Make a code/, 'this app takes no code');
    assert.match(card(), /Connected apps[\s\S]*Claude[\s\S]*>Disconnect<\/button>[\s\S]*An app with a code/);
    tabs[1].handlers.click();
    assert.match(card(), /claude mcp add --transport http --scope user hand-learn https?:\/\/[^<]*\/api\/learn-mcp<\/code>/);
    assert.ok(card().indexOf('<code>/mcp</code>') < card().indexOf('Use a code instead'), 'signing in comes first');
    assert.match(card(), /<details class="agent-code" data-agent-code><summary>Use a code instead<\/summary>[\s\S]*>Make a code<\/button>/);
    go.handlers.click();
    await settle();
    assert.match(card(), /It shows only this once[\s\S]*<code>hl_FAKEfake/);
    assert.doesNotMatch(card(), /\{token\}|\{endpoint\}|Make a code/);
    assert.ok(!JSON.stringify(page.store()).includes('hl_FAKE'), 'the code is never kept on the device');
    off.handlers.click();
    await settle();
    assert.ok(page.calls.some((c) => c.action === 'agent_revoke' && c.id === 'tok-1'));
    assert.match(card(), /None yet\./);
  });

  test('signed out, the course home makes no agent calls and shows no card', async () => {
    const inserted = [];
    const join = stubEl();
    join.parentNode = { insertBefore(node) { inserted.push(node); } };
    const page = bootPage({
      storage: {}, bodyAttrs: { 'data-page': 'home', 'data-course': CCK }, selectors: { '#join': join },
      respond: () => okState(),
    });
    await settle();
    assert.ok(!page.calls.some((c) => /^agent_/.test(c.action)));
    assert.equal(inserted.length, 0);
  });

  test('a module page lists its achievements; signed in, each says done or not yet', async () => {
    const article = stubEl({ querySelector: () => null, appendChild(n) { this.added = n; } });
    const page = bootPage({
      storage: signedInStore({ lastCourse: CCK, achievements: [{ course_key: CCK, achievement_key: 'made-first-page', source: 'agent', note: 'x', created_at: sameTime }] }),
      bodyAttrs: { 'data-lesson': 'prompting', 'data-course': CCK }, selectors: { 'article.lesson': article },
      respond: (b) => (b.action === 'me'
        ? { status: 200, json: { ok: true, learner: LEARNER, progress: [], pins: [], enrollments: {}, achievements: [{ course_key: CCK, achievement_key: 'made-first-page', source: 'agent', note: 'x', created_at: sameTime }] } }
        : okState()),
    });
    await settle();
    const html = article.added.innerHTML;
    assert.match(html, /<h2 id="do-real-title">Do it for real<\/h2>/);
    assert.match(html, /<li class="do-real__item is-done"><span class="do-real__title">Made your first web page<\/span>[\s\S]*Done for real ✓/);
    assert.match(html, /Used plan mode<\/span>[\s\S]*?Not yet/);
    assert.ok(page.store().achievements.length === 1, 'kept with the session');
  });

  test('signed out, the list shows without states; a door-only item carries its door', async () => {
    const article = stubEl({ querySelector: () => null, appendChild(n) { this.added = n; } });
    bootPage({
      storage: {}, bodyAttrs: { 'data-lesson': 'google-business-profile', 'data-course': LAK }, selectors: { 'article.lesson': article },
      respond: () => okState(),
    });
    await settle();
    const html = article.added.innerHTML;
    assert.doesNotMatch(html, /do-real__state/);
    assert.match(html, /<li class="do-real__item" data-door="rep"><span class="door-tag">Rep door<\/span>/);
    assert.match(html, /data-door="owner"/);
  });

  test('a module without achievements gets no list', async () => {
    const article = stubEl({ querySelector: () => null, appendChild(n) { this.added = n; } });
    bootPage({ storage: {}, bodyAttrs: { 'data-lesson': 'start-here', 'data-course': CCK }, selectors: { 'article.lesson': article }, respond: () => okState() });
    await settle();
    assert.equal(article.added, undefined);
  });

  test('coach view: a count and the list reported by the learner\'s coding agent', async () => {
    const learnersOut = [];
    const cards = stubEl({ appendChild(n) { learnersOut.push(n); } });
    cards.parentNode = { insertBefore() {} };
    const nodes = {
      '[data-coach-form]': stubEl({ password: { value: 'pw' }, querySelector: () => stubEl() }),
      '[data-coach-dash]': stubEl(), '[data-coach-summary]': stubEl(), '[data-coach-learners]': cards, '[data-coach-events]': stubEl(),
    };
    const pageNode = stubEl({ querySelector: (sel) => nodes[sel] || null });
    bootPage({
      storage: signedInStore({ lastCourse: CCK }),
      bodyAttrs: { 'data-page': 'coach' }, selectors: { '[data-coach]': pageNode },
      respond: () => ({ status: 200, json: {
        learners: [
          { id: 'b', name: 'Bo', email: 'b@example.com', mode: 'solo', created_at: sameTime, last_seen_at: sameTime },
          { id: 'c', name: 'Cy', email: 'c@example.com', mode: 'solo', created_at: sameTime, last_seen_at: sameTime },
        ],
        enrollments: [{ learner_id: 'b', course_key: CCK }, { learner_id: 'c', course_key: CCK }],
        progress: [], pins: [], events: [],
        achievements: [{ learner_id: 'b', course_key: CCK, achievement_key: 'made-first-page', source: 'agent', note: 'Opened <hello.html>', created_at: sameTime }],
      } }),
    });
    await settle();
    nodes['[data-coach-form]'].handlers.submit({ preventDefault() {} });
    await settle();
    const [bo, cy] = learnersOut.map((n) => n.innerHTML);
    // Out of every achievement the course has (learn/content/claude-code/achievements.json).
    const total = Object.values(JSON.parse(fs.readFileSync(path.join(REPO, 'learn/content/claude-code/achievements.json'), 'utf8'))).flat().length;
    assert.ok(total >= 19, `${total}`);
    assert.ok(bo.includes(`Done for real: <strong>1 of ${total}</strong>`), bo);
    assert.match(bo, /<details class="learner-card__real"><summary>Done for real: <strong>1 of \d+<\/strong>, reported by the learner’s coding agent<\/summary>/);
    assert.match(bo, /<li><strong>Made your first web page<\/strong> \([^)]*\): “Opened &lt;hello\.html&gt;”<\/li>/);
    assert.ok(cy.includes(`Done for real: 0 of ${total}`), cy);
    assert.doesNotMatch(cy, /<details class="learner-card__real"/);
  });
});

describe('sign-out tells the server (security round, finding 5)', () => {
  function authCard() {
    const buttons = { '[data-signout]': stubEl(), '[data-signout-all]': stubEl() };
    const card = stubEl({ querySelector: (sel) => buttons[sel] || null, querySelectorAll: () => [] });
    return { card, buttons };
  }

  test('Sign out sends signout with the token, then forgets it', async () => {
    const storage = signedInStore();
    const { card, buttons } = authCard();
    const page = bootPage({ storage, bodyAttrs: { 'data-page': 'home' }, selectors: { '[data-auth-card]': card }, respond: () => okState() });
    await settle();
    buttons['[data-signout]'].handlers.click();
    await settle();
    const sent = page.calls.find((b) => b.action === 'signout');
    assert.ok(sent, 'signout sent');
    assert.equal(sent.token, 'fake-token');
    assert.equal(sent.everywhere, undefined);
    assert.equal(page.store().token, null);
  });

  test('Sign out everywhere sends everywhere: true and forgets the token once the server agrees', async () => {
    const storage = signedInStore();
    const { card, buttons } = authCard();
    const page = bootPage({ storage, bodyAttrs: { 'data-page': 'home' }, selectors: { '[data-auth-card]': card }, respond: () => okState() });
    await settle();
    buttons['[data-signout-all]'].handlers.click();
    await settle();
    assert.equal(page.calls.find((b) => b.action === 'signout').everywhere, true);
    assert.equal(page.store().token, null);
  });
});

describe('pins made while Learn with HAND was away, and a sign-out from another device', () => {
  const section = (id) => stubEl({ id });
  const pinBtnFor = (page, n) => page.created.filter((c) => c.className === 'pin-btn')[n];

  test('a pin still queued shows as pinned after a reload, and one the server sends after load is drawn too', async () => {
    const storage = signedInStore({
      outbox: [{ action: 'pin', learner_id: 'learner-1', data: { course: LEGACY, lesson: '02-set-up', anchor: 'a1', title: 'A1' }, at: 'x' }],
    });
    const page = bootPage({
      storage,
      bodyAttrs: { 'data-lesson': '02-set-up' },
      selectorsAll: { '[data-pin]': [section('a1'), section('a2')] },
      // Still down: me fails, so the queued pin stays queued.
      respond: () => ({ status: 503, json: { error: 'Please try again in a minute.' } }),
    });
    assert.equal(pinBtnFor(page, 0).classList.contains('is-pinned'), true, 'queued pin drawn at load');
    assert.equal(pinBtnFor(page, 1).classList.contains('is-pinned'), false);
    await settle();
    assert.equal(page.store().outbox.length, 1);

    // Back up: the server already holds a2 (pinned on another device) and takes a1.
    const both = [
      { course_key: LEGACY, lesson_key: '02-set-up', anchor: 'a1', title: 'A1', resolved_at: null },
      { course_key: LEGACY, lesson_key: '02-set-up', anchor: 'a2', title: 'A2', resolved_at: null },
    ];
    const next = bootPage({
      storage,
      bodyAttrs: { 'data-lesson': '02-set-up' },
      selectorsAll: { '[data-pin]': [section('a1'), section('a2')] },
      respond: (b) => ({ status: 200, json: { ok: true, learner: LEARNER, progress: [], pins: b.action === 'view' ? [] : both } }),
    });
    await settle();
    assert.deepEqual(next.store().outbox, []);
    assert.deepEqual(next.calls.filter((c) => c.action === 'pin').length, 1, 'sent once');
    assert.equal(pinBtnFor(next, 0).classList.contains('is-pinned'), true);
    assert.equal(pinBtnFor(next, 1).classList.contains('is-pinned'), true, 'a pin that arrived with me is drawn without another reload');
  });

  test('a queued unpin shows the section unpinned even though the server still lists it', async () => {
    const storage = signedInStore({
      pins: [{ course_key: LEGACY, lesson_key: '02-set-up', anchor: 'a1', title: 'A1', resolved_at: null }],
      outbox: [{ action: 'unpin', learner_id: 'learner-1', data: { course: LEGACY, lesson: '02-set-up', anchor: 'a1' }, at: 'x' }],
    });
    const page = bootPage({
      storage,
      bodyAttrs: { 'data-lesson': '02-set-up' },
      selectorsAll: { '[data-pin]': [section('a1')] },
      respond: () => ({ status: 503, json: { error: 'Please try again in a minute.' } }),
    });
    await settle();
    assert.equal(pinBtnFor(page, 0).classList.contains('is-pinned'), false);
  });

  test('a 401 on load (signed out on every device elsewhere) turns the auth card to signed out', async () => {
    const card = stubEl();
    const root = stubEl();
    const page = bootPage({
      storage: signedInStore(),
      bodyAttrs: { 'data-page': 'home', 'data-course': LEGACY },
      selectors: { '[data-auth-card]': card },
      docExtra: { documentElement: root },
      respond: () => ({ status: 401, json: { error: 'Please sign in again.' } }),
    });
    assert.equal(card.classList.contains('is-signed-in'), true, 'drawn signed in from storage first');
    await settle();
    assert.equal(page.store().token, null);
    assert.equal(card.classList.contains('is-signed-in'), false);
    assert.equal(root.classList.contains('signed-in'), false);
  });
});

describe('shared computers (security round 2, item 7)', () => {
  function authCard(extra = {}) {
    const buttons = { '[data-signout]': stubEl(), '[data-signout-all]': stubEl(), ...extra };
    const card = stubEl({ querySelector: (sel) => buttons[sel] || null, querySelectorAll: () => [] });
    return { card, buttons };
  }
  const loginForm = (email) => stubEl({
    email: { value: email }, passcode: { value: 'river-otter-42' },
    querySelector: (sel) => (sel === 'button[type=submit]' ? stubEl() : null),
  });
  const localDone = { 'claude-code': { lessons: { setup: { status: 'complete', checkpoint: null, at: 'x' } } } };
  const lastToast = (page) => (page.toasts.length ? page.toasts[page.toasts.length - 1].textContent : '');

  test('Sign out drops that learner\'s queued stuck notes and pins, and device progress already in the account', async () => {
    const storage = signedInStore({
      localOwner: 'learner-1',
      local: localDone,
      outbox: [
        { action: 'stuck', learner_id: 'learner-1', data: { course: LEGACY, lesson: '02-set-up', note: 'my private note' }, at: 'a' },
        { action: 'pin', learner_id: 'learner-1', data: { course: LEGACY, lesson: '02-set-up', anchor: 'a1' }, at: 'b' },
        { action: 'pin', learner_id: 'learner-2', data: { course: LEGACY, lesson: '02-set-up', anchor: 'a2' }, at: 'c' },
      ],
    });
    const { card, buttons } = authCard();
    const page = bootPage({
      storage, bodyAttrs: { 'data-page': 'home' }, selectors: { '[data-auth-card]': card },
      respond: (b) => (b.action === 'signout' ? okState() : { status: 503, json: { error: 'Please try again in a minute.' } }),
    });
    await settle();
    buttons['[data-signout]'].handlers.click();
    await settle();
    const s = page.store();
    assert.equal(s.token, null);
    assert.ok(page.calls.some((b) => b.action === 'stuck'), 'one more try to send the queue first');
    assert.deepEqual(s.outbox.map((e) => e.learner_id), ['learner-2'], 'only another learner\'s entry stays');
    assert.ok(!JSON.stringify(s).includes('my private note'));
    assert.deepEqual(s.local, {}, 'synced device progress is gone');
    assert.match(lastToast(page), /2 saves that could not reach Learn with HAND were removed from this computer/);
  });

  test('device progress synced into one account is never poured into the next one signing in', async () => {
    const storage = { [STORE_KEY]: JSON.stringify({ v: 2, token: null, learner: null, enrollments: {}, progress: [], pins: [], local: localDone, localOwner: 'learner-1', outbox: [], lastCourse: null }) };
    const form = loginForm('b@example.com');
    const { card } = authCard({ '[data-login-form]': form });
    const page = bootPage({
      storage, bodyAttrs: { 'data-page': 'home' }, selectors: { '[data-auth-card]': card },
      respond: (b) => (b.action === 'login'
        ? { status: 200, json: { token: 't2', learner: { ...LEARNER, id: 'learner-2' }, progress: [], pins: [] } }
        : okState()),
    });
    await settle();
    form.handlers.submit({ preventDefault() {} });
    await settle();
    assert.equal(page.calls.filter((b) => b.action === 'progress').length, 0, 'nothing of learner-1 sent as learner-2');
    assert.deepEqual(page.store().local, {});
    assert.equal(page.store().localOwner, 'learner-2');
  });

  test('a visitor who learns signed out and then signs up still gets that progress synced, and it is theirs after', async () => {
    const storage = { [STORE_KEY]: JSON.stringify({ v: 2, token: null, learner: null, enrollments: {}, progress: [], pins: [], local: localDone, outbox: [], lastCourse: null }) };
    const form = loginForm('new@example.com');
    const { card, buttons } = authCard({ '[data-login-form]': form });
    const page = bootPage({
      storage, bodyAttrs: { 'data-page': 'home' }, selectors: { '[data-auth-card]': card },
      respond: (b) => (b.action === 'login'
        ? { status: 200, json: { token: 't3', learner: { ...LEARNER, id: 'learner-3' }, progress: [], pins: [] } }
        : { status: 200, json: { ok: true, learner: { ...LEARNER, id: 'learner-3' }, progress: b.action === 'progress' ? [{ course_key: 'claude-code', lesson_key: 'setup', status: 'complete' }] : [], pins: [] } }),
    });
    await settle();
    form.handlers.submit({ preventDefault() {} });
    await settle();
    const sent = page.calls.find((b) => b.action === 'progress');
    assert.ok(sent && sent.course === 'claude-code' && sent.lesson === 'setup', 'anonymous progress synced');
    assert.equal(page.store().localOwner, 'learner-3');
    buttons['[data-signout]'].handlers.click();
    await settle();
    assert.deepEqual(page.store().local, {}, 'the next person on this computer does not see it');
  });

  test('Sign out everywhere tells the learner their coding agent was disconnected', async () => {
    const storage = signedInStore();
    const { card, buttons } = authCard();
    const page = bootPage({
      storage, bodyAttrs: { 'data-page': 'home' }, selectors: { '[data-auth-card]': card },
      respond: (b) => (b.action === 'signout' ? { status: 200, json: { ok: true, agents_disconnected: 1 } } : okState()),
    });
    await settle();
    buttons['[data-signout-all]'].handlers.click();
    await settle();
    assert.match(lastToast(page), /coding agent was disconnected too: make a new code/);
  });
});

describe('renumbering: the welcome has no number, counts name the numbered modules', () => {
  const KEYS = ['00-welcome', '01-what-is-claude-code', '02-set-up', '03-first-conversation', '04-core-skills',
    '05-plan-your-app', '06-build-and-iterate', '07-put-it-online', '08-level-up'];
  function homeWith(done) {
    const label = stubEl();
    const wrap = stubEl({ querySelector: (sel) => ({ '[data-progress-label]': label, '.course-progress__fill': stubEl() })[sel] || null });
    const cards = KEYS.map((k) => {
      const state = stubEl();
      const card = stubEl({ querySelector: (sel) => (sel === '.module-card__state' ? state : null) });
      card.setAttribute('data-lesson', k);
      card.setAttribute('href', `/learn/${k}/`);
      return card;
    });
    const rows = done.map((k) => ({ course_key: LEGACY, lesson_key: k, status: 'complete', checkpoint: null }));
    bootPage({
      storage: signedInStore({ progress: rows, lastCourse: LEGACY }),
      bodyAttrs: { 'data-page': 'home', 'data-course': LEGACY },
      selectors: { '[data-course-progress]': wrap },
      selectorsAll: { '.module-card[data-lesson]': cards },
      respond: () => okState(rows),
    });
    return label;
  }
  test('the welcome alone done: 0 of 8 modules complete', async () => {
    const label = homeWith(['00-welcome']);
    await settle();
    assert.equal(label.textContent, '0 of 8 modules complete');
  });
  test('three numbered modules done: 3 of 8', async () => {
    const label = homeWith(['00-welcome', '01-what-is-claude-code', '02-set-up', '03-first-conversation']);
    await settle();
    assert.equal(label.textContent, '3 of 8 modules complete');
  });
  test('all eight done but the welcome open: it says so', async () => {
    const label = homeWith(KEYS.slice(1));
    await settle();
    assert.equal(label.textContent, '8 of 8 modules complete, the welcome still open');
  });
  test('everything done', async () => {
    const label = homeWith(KEYS);
    await settle();
    assert.equal(label.textContent, 'The welcome and all 8 modules complete. You did it!');
  });
  test('learn.js names modules from registry.js, never by a zero-padded number', () => {
    assert.doesNotMatch(LEARN_JS, /padStart|'Module ' \+ [a-z]+\.num|Module 0\d/);
    const win = {};
    new Function('window', REGISTRY_JS)(win);
    const mods = win.HAND_LEARN.courses.find((c) => c.key === LEGACY).modules;
    assert.deepEqual(mods.map((m) => m.label), ['Welcome', ...KEYS.slice(1).map((k, i) => `Module ${i + 1}`)]);
    assert.equal(mods[0].name, 'Welcome & how this works');
    assert.equal(mods[4].name, 'Module 4 · The skills that matter');
  });
});

describe('a course with requires (069): reading open, saves held back while locked', () => {
  const FXK = FIXTURE_COURSE.key;
  function gatedRegistryJs(t) {
    const root = fixtureRoot(t, { live: true });
    const file = path.join(root, 'learn/courses.json');
    const reg = JSON.parse(fs.readFileSync(file, 'utf8'));
    reg.courses.find((c) => c.key === FXK).requires = LEGACY;
    fs.writeFileSync(file, JSON.stringify(reg));
    return buildOutputs(root).get('web/learn/registry.js');
  }
  function lessonPage(t, storage, respond) {
    const n = stubEl();
    n.setAttribute('data-access-note', FXK);
    const page = bootPage({
      storage, registryJs: gatedRegistryJs(t), bodyAttrs: { 'data-lesson': 'start', 'data-course': FXK },
      selectorsAll: { '[data-access-note]': [n] }, respond,
    });
    return { page, n };
  }

  test('locked: no view is sent, the note stays, and enroll stays on this device', async (t) => {
    const { page, n } = lessonPage(t, signedInStore(), () => okState());
    await settle();
    assert.deepEqual(page.calls.map((c) => c.action), ['me']);
    assert.equal(n.hidden, false);
    await page.ctx.HandLearnClient.enroll(FXK, 'owner');
    await settle();
    assert.ok(!page.calls.some((c) => c.action === 'enroll'), 'nothing the server would refuse');
    assert.equal(page.store().local[FXK].door, 'owner');
  });

  test('a clearance from the server hides the note; a held clearance sends the view', async (t) => {
    const { page, n } = lessonPage(t, signedInStore(), () => ({ status: 200, json: { ...okState().json, enrollments: {}, clearances: [{ course_key: FXK, source: 'admin' }] } }));
    await settle();
    assert.equal(n.hidden, true);
    const again = lessonPage(t, signedInStore({ clearances: [{ course_key: FXK }] }), () => okState());
    await settle();
    assert.deepEqual(again.page.calls.map((c) => c.action), ['view', 'me']);
    assert.equal(again.n.hidden, true);
  });

  test('graduating the required course opens it; signed out, the note shows', async (t) => {
    const grad = lessonPage(t, signedInStore({ enrollments: { [LEGACY]: { graduated_at: '2026-12-01T00:00:00Z' } } }), () => okState());
    await settle();
    assert.equal(grad.page.calls[0].action, 'view');
    const out = lessonPage(t, {}, () => okState());
    await settle();
    assert.equal(out.page.calls.length, 0);
    assert.equal(out.n.hidden, false);
  });
});

describe('invite pages (069)', () => {
  const TOKEN = `hi_${'a'.repeat(43)}`;
  function joinDom() {
    const lede = stubEl();
    const closed = stubEl();
    const card = stubEl();
    const box = stubEl();
    const btn = stubEl();
    const form = stubEl({
      querySelector: (sel) => (sel === '.form-error' ? box : sel === 'button[type="submit"]' ? btn : null),
    });
    Object.assign(form, {
      name: { value: '' }, email: { value: '' }, passcode: { value: 'fake-pass-1' }, mode: { value: 'solo' }, website: { value: '' },
    });
    const page = stubEl({
      querySelector: (sel) => ({ '[data-join-lede]': lede, '[data-join-closed]': closed, '[data-join-card]': card, '[data-join-form]': form })[sel] || null,
    });
    return { page, lede, closed, card, form, box };
  }

  test('join: asks invite_info, fixes the address, and signs up with the token on the invite\'s course', async () => {
    const dom = joinDom();
    const location = { search: `?i=${TOKEN}`, href: '' };
    const page = bootPage({
      storage: {}, bodyAttrs: { 'data-page': 'join' }, selectors: { '[data-join]': dom.page },
      windowExtra: { location },
      respond: (b) => (b.action === 'invite_info'
        ? { status: 200, json: { ok: true, open: true, email: 'pat@handprotocol.org', inviter: 'HAND', name: 'Pat', course: { key: LEGACY, title: 'Course A', home: '/learn/' }, clears: [] } }
        : { status: 200, json: { token: 'fake-token', learner: LEARNER, progress: [], pins: [] } }),
    });
    await settle();
    assert.deepEqual(page.calls.map((c) => [c.action, c.invite]), [['invite_info', TOKEN]]);
    assert.equal(dom.form.email.value, 'pat@handprotocol.org');
    assert.equal(dom.form.name.value, 'Pat');
    assert.equal(dom.card.hidden, false);
    assert.match(dom.lede.textContent, /^HAND invited you to "Course A", a free course\.$/);
    await dom.form.handlers.submit({ preventDefault() {} });
    await settle();
    const signup = page.calls.find((c) => c.action === 'signup');
    assert.equal(signup.invite, TOKEN);
    assert.equal(signup.email, 'pat@handprotocol.org');
    assert.equal(signup.course, LEGACY);
    assert.equal(signup.token, undefined);
    assert.equal(location.href, '/learn/');
  });

  test('join: a closed or missing link shows the way on and asks nothing more', async () => {
    const dom = joinDom();
    const page = bootPage({
      storage: {}, bodyAttrs: { 'data-page': 'join' }, selectors: { '[data-join]': dom.page },
      windowExtra: { location: { search: `?i=${TOKEN}`, href: '' } },
      respond: () => ({ status: 200, json: { ok: true, open: false } }),
    });
    await settle();
    assert.equal(dom.closed.hidden, false);
    assert.equal(dom.card.hidden, true);
    assert.equal(page.calls.length, 1);
    const none = joinDom();
    const p2 = bootPage({
      storage: {}, bodyAttrs: { 'data-page': 'join' }, selectors: { '[data-join]': none.page },
      windowExtra: { location: { search: '', href: '' } }, respond: () => okState(),
    });
    await settle();
    assert.equal(p2.calls.length, 0);
    assert.equal(none.closed.hidden, false);
  });

  test('stop: a visit changes nothing; the button sends invite_block once', async () => {
    const btn = stubEl();
    const done = stubEl();
    const err = stubEl();
    const root = stubEl({ querySelector: (sel) => ({ '[data-stop-confirm]': btn, '[data-stop-done]': done, '[data-stop-error]': err })[sel] || null });
    const page = bootPage({
      storage: {}, bodyAttrs: { 'data-page': 'join-stop' }, selectors: { '[data-join-stop]': root },
      windowExtra: { location: { search: `?i=${TOKEN}`, href: '' } },
      respond: () => ({ status: 200, json: { ok: true, message: 'Done. HAND will not send invites to this address again.' } }),
    });
    await settle();
    assert.equal(page.calls.length, 0, 'mail scanners follow links: no block on a bare visit');
    btn.handlers.click();
    await settle();
    assert.deepEqual(page.calls.map((c) => [c.action, c.invite]), [['invite_block', TOKEN]]);
    assert.equal(done.hidden, false);
    assert.match(done.textContent, /will not send invites/);
  });
});

describe('the open numbers page (M8)', () => {
  function numbersDom() {
    const cell = (name, course) => { const el = stubEl(); el.setAttribute('data-count', name); if (course) el.setAttribute('data-course', course); return el; };
    const cells = [cell('learners'), cell('started', LEGACY), cell('finished', LEGACY), cell('started', 'gone-course')];
    const note = stubEl();
    const page = stubEl({
      querySelector: (sel) => (sel === '[data-numbers-note]' ? note : null),
      querySelectorAll: (sel) => (sel === '[data-count]' ? cells : []),
    });
    return { page, cells, note };
  }

  test('asks numbers once, with no token, and fills every count; one it lacks reads "not available"', async () => {
    const dom = numbersDom();
    const page = bootPage({
      storage: signedInStore(), bodyAttrs: { 'data-page': 'numbers' }, selectors: { '[data-numbers]': dom.page },
      respond: (b) => (b.action === 'numbers'
        ? { status: 200, json: { as_of: '2026-12-07T15:00:00.000Z', learners: 1234, courses: { [LEGACY]: { started: 12, finished: null } } } }
        : okState()),
    });
    await settle();
    const asks = page.calls.filter((c) => c.action === 'numbers');
    assert.equal(asks.length, 1);
    assert.equal(asks[0].token, undefined);
    assert.deepEqual(dom.cells.map((c) => c.textContent), ['1,234', '12', 'not available', 'not available']);
    assert.match(dom.note.textContent, /^Counted at .+\. The counts refresh every few minutes\.$/);
  });

  test('no answer: every count reads "not available" and the note says try again', async () => {
    const dom = numbersDom();
    bootPage({
      storage: {}, bodyAttrs: { 'data-page': 'numbers' }, selectors: { '[data-numbers]': dom.page },
      respond: () => { throw new TypeError('offline'); },
    });
    await settle();
    assert.ok(dom.cells.every((c) => c.textContent === 'not available'));
    assert.match(dom.note.textContent, /could not be loaded just now/);
  });
});

// The time beacon (2026-12-11): a lesson's sections are timed while on
// screen, a hidden tab counts nothing, and only a learner who ticked the
// box sends their token. sendBeacon, the observer and the clock are stubs.
describe('time beacon', () => {
  const BEACON = '/.netlify/functions/learn-beacon';
  function lessonWithTracker({ storage = {}, respond = () => okState(), selectors = {}, selectorsAll = {}, bodyAttrs = { 'data-lesson': '02-set-up' } } = {}) {
    const clock = { now: 1_700_000_000_000 };
    class FakeDate extends Date { static now() { return clock.now; } }
    const beacons = [];
    const fetches = [];
    const winHandlers = {};
    const observers = [];
    const sections = [{ id: 'what-you-need' }, { id: 'install-it' }];
    const doc = { visibilityState: 'visible', documentElement: stubEl({ getAttribute: (k) => (k === 'lang' ? 'en' : null) }) };
    const page = bootPage({
      storage, bodyAttrs, respond,
      selectors,
      selectorsAll: { '.lesson section[data-pin][id]': sections, ...selectorsAll },
      docExtra: doc,
      windowExtra: {
        Date: FakeDate,
        Blob,
        location: { pathname: '/learn/02-set-up/', hash: '' },
        addEventListener(type, fn) { winHandlers[type] = fn; },
        navigator: { sendBeacon(url, blob) { beacons.push({ url, blob }); return true; } },
        IntersectionObserver: class { constructor(cb) { this.cb = cb; this.nodes = []; observers.push(this); } observe(n) { this.nodes.push(n); } disconnect() {} },
        fetch: async (url, init) => {
          const b = JSON.parse(init.body);
          if (url === BEACON) { fetches.push(b); return { status: respondBeacon.status, ok: respondBeacon.status < 300, json: async () => ({}) }; }
          page.calls.push(b);
          const r = respond(b);
          return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.json || {} };
        },
      },
    });
    const respondBeacon = { status: 204 };
    const io = observers.find((o) => o.nodes.length === sections.length);
    const see = (i, on) => io.cb([{ target: sections[i], isIntersecting: on }]);
    const bodies = () => Promise.all(beacons.map(async (b) => ({ url: b.url, type: b.blob.type, ...JSON.parse(await b.blob.text()) })));
    const hide = () => { doc.visibilityState = 'hidden'; page.ctx.document.visibilityState = 'hidden'; page.docHandlers.visibilitychange(); };
    const show = () => { doc.visibilityState = 'visible'; page.ctx.document.visibilityState = 'visible'; page.docHandlers.visibilitychange(); };
    return { page, clock, see, bodies, winHandlers, hide, show, fetches, respondBeacon, io };
  }

  test('a reader: the view and the time on each part go in one JSON beacon, with no token and no id', async () => {
    const t = lessonWithTracker();
    await settle();
    t.see(0, true);
    t.clock.now += 4000;
    t.see(0, false); t.see(1, true);
    t.clock.now += 500;          // under a second: not counted
    t.winHandlers.pagehide();
    const [b] = await t.bodies();
    assert.equal(b.url, BEACON);
    assert.equal(b.type, 'application/json');
    assert.equal(b.token, undefined);
    assert.equal(b.share, undefined);
    assert.deepEqual(b.events.map((e) => [e.kind, e.page, e.section, e.ms, e.lang]), [
      ['view', '/learn/02-set-up/', undefined, undefined, 'en'],
      ['section_time', '/learn/02-set-up/', 'what-you-need', 4000, 'en'],
    ]);
  });

  test('a hidden tab counts nothing, and hiding it sends what was counted', async () => {
    const t = lessonWithTracker();
    await settle();
    t.see(0, true);
    t.clock.now += 3000;
    t.hide();
    t.clock.now += 60000;        // away: not counted
    t.show();
    t.clock.now += 2000;
    t.winHandlers.pagehide();
    const sent = await t.bodies();
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0].events.filter((e) => e.kind === 'section_time').map((e) => e.ms), [3000]);
    assert.deepEqual(sent[1].events.map((e) => [e.kind, e.ms]), [['section_time', 2000]]);
  });

  test('finishing a lesson is logged as goal_done', async () => {
    const btn = stubEl();
    const t = lessonWithTracker({ selectors: { '[data-mark-complete]': btn } });
    await settle();
    btn.handlers.click();
    await settle();
    t.winHandlers.pagehide();
    const [b] = await t.bodies();
    assert.deepEqual(b.events.map((e) => e.kind), ['view', 'goal_done']);
  });

  test('a signed-in learner who did not tick the box: still anonymous', async () => {
    const t = lessonWithTracker({ storage: signedInStore() });
    await settle();
    t.winHandlers.pagehide();
    const [b] = await t.bodies();
    assert.equal(b.token, undefined);
  });

  test('a learner who ticked it sends their token; a choice made by another account on this device does not count', async () => {
    const mine = lessonWithTracker({ storage: signedInStore({ shareTime: { learner: 'learner-1', on: true } }) });
    await settle();
    mine.winHandlers.pagehide();
    const [a] = await mine.bodies();
    assert.equal(a.token, 'fake-token');
    assert.equal(a.share, true);

    const theirs = lessonWithTracker({ storage: signedInStore({ shareTime: { learner: 'someone-else', on: true } }) });
    await settle();
    theirs.winHandlers.pagehide();
    const [b] = await theirs.bodies();
    assert.equal(b.token, undefined);
  });

  test('the toggle on the learner\'s page saves the choice and tells Kohsi (optIn); a failed opt-in is undone', async () => {
    const box = stubEl({ checked: false });
    const t = lessonWithTracker({
      storage: signedInStore(), bodyAttrs: { 'data-page': 'review' },
      selectorsAll: { '[data-share-toggle]': [box] },
    });
    await settle();
    assert.equal(box.checked, false, 'never ticked for them');
    box.checked = true;
    box.handlers.change();
    await settle();
    assert.deepEqual(t.fetches.at(-1), { events: [], optIn: true, token: 'fake-token' });
    assert.deepEqual(t.page.store().shareTime, { learner: 'learner-1', on: true });

    box.checked = false;
    box.handlers.change();
    await settle();
    assert.deepEqual(t.fetches.at(-1), { events: [], optIn: false, token: 'fake-token' });
    assert.equal(t.page.store().shareTime.on, false);

    t.respondBeacon.status = 502;
    box.checked = true;
    box.handlers.change();
    await settle();
    assert.equal(t.page.store().shareTime.on, false, 'not saved, so not on');
    assert.equal(box.checked, false);
  });

  test('signing out forgets the choice', async () => {
    const storage = signedInStore({ shareTime: { learner: 'learner-1', on: true } });
    const ctx = vm.createContext({});
    vm.runInContext(CORE_JS, ctx);
    const core = ctx.HandLearnCore;
    const kept = core.normalizeStore(JSON.parse(storage[STORE_KEY]));
    assert.deepEqual(JSON.parse(JSON.stringify(kept.shareTime)), { learner: 'learner-1', on: true });
    assert.equal(core.emptyStore().shareTime, undefined);
  });
});

describe('the lesson account wall: who is signed in, on a lesson page', () => {
  const rootEl = (...has) => { const r = stubEl(); has.forEach((c) => r.classList.add(c)); return r; };
  const lastToast = (page) => (page.toasts.length ? page.toasts[page.toasts.length - 1].textContent : '');
  const wallPage = ({ storage, root, session = {}, winHandlers = {}, reloads = [] }) => bootPage({
    storage, bodyAttrs: { 'data-lesson': '01-install', 'data-course': LEGACY, 'data-gated': '' },
    selectors: { '[data-lesson-wall]': stubEl() }, respond: () => okState(),
    docExtra: { documentElement: root },
    windowExtra: {
      addEventListener(type, fn) { winHandlers[type] = fn; },
      location: { pathname: '/learn/x/01-install/', reload: () => reloads.push(1) },
      sessionStorage: {
        getItem: (k) => (k in session ? session[k] : null),
        setItem: (k, v) => { session[k] = String(v); },
        removeItem: (k) => { delete session[k]; },
      },
    },
  });

  test('the class the wall goes by is set from the real session at boot, not left at the head script\'s guess', async () => {
    const stale = rootEl('js'); // the head script found no session it could read
    wallPage({ storage: signedInStore(), root: stale });
    await settle();
    assert.equal(stale.classList.contains('signed-in'), true, 'signed in: the wall comes down');

    const wrong = rootEl('js', 'signed-in'); // the head script guessed signed in
    wallPage({ storage: {}, root: wrong });
    await settle();
    assert.equal(wrong.classList.contains('signed-in'), false, 'signed out: the wall shows');
  });

  test('a walled page loads again once this browser has signed in elsewhere (another tab, or Back from the sign-in page)', async () => {
    const storage = {};
    const winHandlers = {};
    const reloads = [];
    wallPage({ storage, root: rootEl('js'), winHandlers, reloads });
    await settle();
    winHandlers.pageshow({ persisted: true });
    winHandlers.storage({ key: STORE_KEY });
    assert.equal(reloads.length, 0, 'still signed out: nothing happens');
    Object.assign(storage, signedInStore());
    winHandlers.storage({ key: 'something-else' });
    winHandlers.pageshow({ persisted: false });
    assert.equal(reloads.length, 0, 'another key, or an ordinary page load: nothing happens');
    winHandlers.storage({ key: STORE_KEY });
    winHandlers.pageshow({ persisted: true });
    assert.equal(reloads.length, 2);
  });

  test('a signed-in reader gets no watcher: a sign-out elsewhere never reloads a page they may be typing on', async () => {
    const winHandlers = {};
    wallPage({ storage: signedInStore(), root: rootEl('js', 'signed-in'), winHandlers });
    await settle();
    assert.equal(winHandlers.storage, undefined);
    assert.equal(winHandlers.pageshow, undefined);
  });

  test('the welcome carried over from the sign-in page is said once, and only to a signed-in reader', async () => {
    const session = { hand_learn_toast: 'Welcome aboard, Test Learner! Your progress now saves automatically.' };
    const page = wallPage({ storage: signedInStore(), root: rootEl('js'), session });
    await settle();
    assert.match(lastToast(page), /^Welcome aboard, Test Learner!/);
    assert.equal('hand_learn_toast' in session, false, 'read once');

    const left = { hand_learn_toast: 'Welcome back, Test Learner.' };
    const out = wallPage({ storage: {}, root: rootEl('js'), session: left });
    await settle();
    assert.equal(out.toasts.some((n) => /Welcome back/.test(n.textContent)), false);
    assert.equal('hand_learn_toast' in left, false);
  });
});

describe('Learn site polish (2026-12-12): the account forms, the hero, the invite page', () => {
  const wait = () => new Promise((r) => setTimeout(r, 5));
  // The course home's auth card: two tabs, two forms, each with its error box.
  function authDom() {
    const scrolls = [];
    const focused = [];
    // Options come from the page's realm: copied into this one to compare.
    const plain = (o) => JSON.parse(JSON.stringify(o));
    const input = (id, value = '') => stubEl({ id, value, focus(o) { focused.push([id, plain(o)]); } });
    const box = (name) => stubEl({ scrollIntoView(o) { scrolls.push([name, plain(o)]); } });
    const form = (panel, fields, errBox) => {
      const f = stubEl({
        querySelector: (sel) => (sel === '.form-error' ? errBox : sel === 'input' ? fields.first : sel === 'button[type=submit]' ? fields.btn : null),
      });
      f.setAttribute('data-auth-panel', panel);
      Object.assign(f, fields.values);
      return f;
    };
    const tab = (name) => {
      const t = stubEl({ click() { if (this.handlers.click) this.handlers.click(); } });
      t.setAttribute('data-auth-tab', name);
      return t;
    };
    const suName = input('su-name');
    const liEmail = input('li-email');
    const liPass = input('li-pass');
    const signupBox = box('signup-error');
    const loginBox = box('login-error');
    const signup = form('signup', {
      first: suName, btn: stubEl(),
      values: { name: suName, email: { value: 'pat@example.com' }, passcode: { value: 'river-otter-42' }, mode: { value: 'solo' }, website: { value: '' } },
    }, signupBox);
    const login = form('login', { first: liEmail, btn: stubEl(), values: { email: liEmail, passcode: liPass } }, loginBox);
    const tabs = [tab('signup'), tab('login')];
    const parts = {
      '[data-auth-tab="signup"]': tabs[0], '[data-auth-tab="login"]': tabs[1],
      '[data-auth-panel="signup"]': signup, '[data-auth-panel="login"]': login,
      '[data-signup-form]': signup, '[data-login-form]': login,
    };
    const card = stubEl({
      querySelector: (sel) => parts[sel] || null,
      querySelectorAll: (sel) => (sel === '.auth-card__tab' ? tabs : sel === '[data-auth-panel]' ? [signup, login] : []),
      scrollIntoView(o) { scrolls.push(['card', plain(o)]); },
    });
    return { card, tabs, signup, login, signupBox, loginBox, scrolls, focused };
  }
  const bootHome = (dom, { hash = '', respond = () => okState(), storage = {} } = {}) => bootPage({
    storage, bodyAttrs: { 'data-page': 'home' }, selectors: { '[data-auth-card]': dom.card },
    windowExtra: { location: { hash, search: '', href: '', pathname: '/learn/' } }, respond,
  });

  test('a "Create a free account" link (#join) opens the sign-up form in view with its first field focused', async () => {
    const dom = authDom();
    bootHome(dom, { hash: '#join' });
    await settle(); await wait();
    assert.equal(dom.signup.hidden, false);
    assert.equal(dom.login.hidden, true);
    assert.deepEqual(dom.scrolls, [['card', { block: 'start' }]]);
    assert.deepEqual(dom.focused, [['su-name', { preventScroll: true }]]);
  });

  test('"Sign in" (#sign-in) does the same for the sign-in form; no hash, nothing moves', async () => {
    const dom = authDom();
    bootHome(dom, { hash: '#sign-in' });
    await settle(); await wait();
    assert.equal(dom.login.hidden, false);
    assert.deepEqual(dom.scrolls, [['card', { block: 'center' }]]);
    assert.deepEqual(dom.focused, [['li-email', { preventScroll: true }]]);
    const still = authDom();
    bootHome(still);
    await settle(); await wait();
    assert.deepEqual([still.scrolls, still.focused], [[], []]);
  });

  test('a sign-up error is shown, scrolled into view and cleared on the next try', async () => {
    const dom = authDom();
    bootHome(dom, { respond: (b) => (b.action === 'signup' ? { status: 400, json: { error: 'Choose a longer passcode.' } } : okState()) });
    await settle();
    await dom.signup.handlers.submit({ preventDefault() {} });
    await settle();
    assert.equal(dom.signupBox.textContent, 'Choose a longer passcode.');
    assert.ok(dom.signupBox.classList.contains('is-visible'));
    assert.deepEqual(dom.scrolls.at(-1), ['signup-error', { block: 'nearest', behavior: 'smooth' }]);
    const p = dom.signup.handlers.submit({ preventDefault() {} });
    assert.equal(dom.signupBox.textContent, '', 'cleared while the next try is out, so the same words are said again');
    await p; await settle();
    assert.equal(dom.signupBox.textContent, 'Choose a longer passcode.');
  });

  test('an address that already has an account: Sign in opens, the passcode is focused without a jump, and the message is scrolled into view', async () => {
    const dom = authDom();
    bootHome(dom, { respond: (b) => (b.action === 'signup' ? { status: 409, json: { error: 'Taken.' } } : okState()) });
    await settle();
    await dom.signup.handlers.submit({ preventDefault() {} });
    await settle();
    assert.equal(dom.login.hidden, false);
    assert.equal(dom.login.email.value, 'pat@example.com');
    assert.deepEqual(dom.focused.at(-1), ['li-pass', { preventScroll: true }]);
    assert.match(dom.loginBox.textContent, /^That email already has an account/);
    assert.deepEqual(dom.scrolls.at(-1), ['login-error', { block: 'nearest', behavior: 'smooth' }]);
  });

  test('a sign-in error is scrolled into view too', async () => {
    const dom = authDom();
    bootHome(dom, { respond: (b) => (b.action === 'login' ? { status: 401, json: { error: 'No match.' } } : okState()) });
    await settle();
    await dom.login.handlers.submit({ preventDefault() {} });
    await settle();
    assert.equal(dom.loginBox.textContent, 'No match.');
    assert.deepEqual(dom.scrolls.at(-1), ['login-error', { block: 'nearest', behavior: 'smooth' }]);
  });

  test('signed in, the hero button leads on to where the learner left off (the card\'s button says the same)', async () => {
    const heroBtn = stubEl();
    const cardBtn = stubEl();
    const rows = [
      { course_key: LEGACY, lesson_key: '00-welcome', status: 'complete', checkpoint: null },
      { course_key: LEGACY, lesson_key: '01-what-is-claude-code', status: 'complete', checkpoint: null },
    ];
    const cards = ['00-welcome', '01-what-is-claude-code', '02-set-up'].map((k) => {
      const c = stubEl({ querySelector: () => stubEl() });
      c.setAttribute('data-lesson', k);
      c.setAttribute('href', `/learn/${k}/`);
      return c;
    });
    bootPage({
      storage: signedInStore({ progress: rows, lastCourse: LEGACY }),
      bodyAttrs: { 'data-page': 'home', 'data-course': LEGACY },
      selectorsAll: { '[data-resume-link]': [heroBtn, cardBtn], '.module-card[data-lesson]': cards },
      respond: () => okState(rows),
    });
    await settle();
    for (const b of [heroBtn, cardBtn]) {
      assert.match(b.textContent, /^Continue: .+ →$/);
      assert.match(b.href, /02-set-up|set-up/);
    }
    assert.equal(heroBtn.textContent, cardBtn.textContent);
  });

  test('the course home\'s hero: signed out it offers the account, signed in it leads on (the CSS swaps them before first paint)', () => {
    const home = fs.readFileSync(path.join(REPO, 'web/learn/claude-code/index.html'), 'utf8');
    const actions = /<div class="hero__actions">([\s\S]*?)<\/div>/.exec(home)[1];
    assert.match(actions, /<a class="btn btn--primary" href="#join" data-hero-out>Create a free account<\/a>/);
    assert.match(actions, /<a class="btn btn--primary" href="[^"]+" data-hero-in data-resume-link>Start the course →<\/a>/);
    const css = fs.readFileSync(path.join(REPO, 'web/learn/style.css'), 'utf8');
    assert.match(css, /\.hero__actions \[data-hero-in\] \{ display: none; \}/);
    assert.match(css, /html\.signed-in \.hero__actions \[data-hero-in\] \{ display: inline-flex; \}/);
    assert.match(css, /html\.signed-in \.hero__actions \[data-hero-out\], html\.signed-in \.hero__open-note \{ display: none; \}/);
  });

  test('a one-module course\'s progress line says one lesson, a two-module course says one module', async () => {
    const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
    assert.equal(core.progressText(1, 0, 0, 0), '0 of 1 lesson complete');
    assert.equal(core.progressText(1, 0, 1, 0), 'Lesson complete. You did it!');
    assert.equal(core.progressText(1, 0, 0, 1), '0 of 1 lesson complete, 1 skipped for now');
    assert.equal(core.progressText(2, 0, 1, 0), '0 of 1 module complete');
    assert.equal(core.progressText(2, 1, 1, 0), '1 of 1 module complete, the welcome still open');
    assert.equal(core.progressText(2, 1, 2, 0), 'The welcome and the module complete. You did it!');
    assert.equal(core.progressText(9, 3, 4, 2), '3 of 8 modules complete, 2 skipped for now');
    assert.equal(core.courseSizeText(1), 'One lesson');
    assert.equal(core.courseSizeText(2), 'A welcome and 1 module');
    assert.equal(core.courseSizeText(2, true), 'A welcome and one module');
    assert.equal(core.courseSizeText(10, true), 'A welcome and nine modules');
  });

  test('an invite link that cannot be used: the heading says so, the lede says it to a screen reader out of sight, the note says what to do', async () => {
    const title = stubEl({ textContent: 'You are invited' });
    const lede = stubEl();
    const closed = stubEl();
    const card = stubEl();
    const page = stubEl({
      querySelector: (sel) => ({ '[data-join-title]': title, '[data-join-lede]': lede, '[data-join-closed]': closed, '[data-join-card]': card, '[data-join-form]': stubEl() })[sel] || null,
    });
    bootPage({
      storage: {}, bodyAttrs: { 'data-page': 'join' }, selectors: { '[data-join]': page },
      windowExtra: { location: { search: '', href: '' } }, respond: () => okState(),
    });
    await settle();
    assert.equal(title.textContent, 'This invite link cannot be used');
    // The lede is the page's live region (aria-live): a heading's new words
    // are not read out, so the lede still carries them, out of sight.
    assert.equal(lede.textContent, 'This invite link cannot be used.');
    assert.ok(lede.classList.contains('sr-only'));
    assert.notEqual(lede.hidden, true);
    assert.equal(closed.hidden, false);
    const html = fs.readFileSync(path.join(REPO, 'web/learn/join/index.html'), 'utf8');
    const note = /<div class="empty-note" data-join-closed hidden>([\s\S]*?)<\/div>\s*<\/div>/.exec(html)[1];
    assert.doesNotMatch(note, /cannot be used/, 'said once, in the heading');
    assert.match(note, /Ask the person who invited you for a new link/);
    assert.match(html, /<p class="page-lede" data-join-lede aria-live="polite">/);
    assert.match(fs.readFileSync(path.join(REPO, 'web/learn/style.css'), 'utf8'), /^\.sr-only \{\n  position: absolute; width: 1px; height: 1px; overflow: hidden;/m);
  });

  // The course home with the window's own listeners kept, so a test can
  // press a link (click) the way a visitor does. Long timers do not hold
  // the test run open.
  function bootLive(dom, hash) {
    const listeners = {};
    const boot = bootPage({
      storage: {}, bodyAttrs: { 'data-page': 'home' }, selectors: { '[data-auth-card]': dom.card }, respond: () => okState(),
      windowExtra: {
        location: { hash, search: '', href: `https://handprotocol.org/learn/${hash}`, pathname: '/learn/' },
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
        removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
        setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); if (ms > 500) t.unref(); return t; },
      },
    });
    const fire = (type, e = {}) => (listeners[type] || []).slice().forEach((fn) => fn(e));
    return { ...boot, fire };
  }
  const press = (link, extra = {}) => {
    const e = { target: { closest: () => link }, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
    return e;
  };

  test('a second press of "Create a free account" (the address already ends in #join) opens the form again, not the top of the section', async () => {
    const dom = authDom();
    const { fire } = bootLive(dom, '#join');
    await settle(); await wait();
    dom.scrolls.length = 0; dom.focused.length = 0;
    // No hashchange comes for the same hash: the press itself must do it.
    const same = press({ hash: '#join', href: 'https://handprotocol.org/learn/#join' });
    fire('click', same);
    await wait();
    assert.equal(same.prevented, true, 'the browser does not jump to the top of the section');
    assert.deepEqual(dom.scrolls, [['card', { block: 'start' }]]);
    assert.deepEqual(dom.focused, [['su-name', { preventScroll: true }]]);
    // Left to the browser: another page's link, a new-tab press, a link whose
    // hash differs (hashchange handles that one), a press something else took.
    dom.scrolls.length = 0; dom.focused.length = 0;
    const others = [
      press({ hash: '#join', href: 'https://handprotocol.org/learn/ai-basics/#join' }),
      press({ hash: '#join', href: 'https://handprotocol.org/learn/#join' }, { ctrlKey: true }),
      press({ hash: '#join', href: 'https://handprotocol.org/learn/#join' }, { button: 1 }),
      press({ hash: '#join', href: 'https://handprotocol.org/learn/#join', target: '_blank' }),
      press({ hash: '#modules', href: 'https://handprotocol.org/learn/#modules' }),
      press({ hash: '#join', href: 'https://handprotocol.org/learn/#join' }, { defaultPrevented: true }),
      press(null),
    ];
    for (const e of others) fire('click', e);
    await wait();
    assert.deepEqual(others.map((e) => e.prevented), others.map(() => false));
    assert.deepEqual([dom.scrolls, dom.focused], [[], []]);
  });

  test('on a phone the wordmark steps aside for the account chip only where the bar has one (the coach and not-found pages keep it)', () => {
    const css = fs.readFileSync(path.join(REPO, 'web/learn/style.css'), 'utf8');
    assert.match(css, /html\.signed-in \.nav__inner:has\(\[data-account-chip\]\) \.nav__logo > span \{[^}]*clip: rect\(0 0 0 0\)/);
    assert.doesNotMatch(css, /html\.signed-in \.nav__logo > span/);
    for (const [file, has] of [['index.html', true], ['review/index.html', true], ['coach/index.html', false], ['404.html', false]]) {
      const page = fs.readFileSync(path.join(REPO, 'web/learn', file), 'utf8');
      assert.equal(/<nav class="nav"[\s\S]*?data-account-chip[\s\S]*?<\/nav>/.test(page), has, file);
    }
  });

  test('signed in, a press of a #join link is the browser\'s own: there is no form to open', async () => {
    const dom = authDom();
    const listeners = {};
    bootPage({
      storage: signedInStore(), bodyAttrs: { 'data-page': 'home' }, selectors: { '[data-auth-card]': dom.card }, respond: () => okState(),
      windowExtra: {
        location: { hash: '#join', search: '', href: 'https://handprotocol.org/learn/#join', pathname: '/learn/' },
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
        removeEventListener() {},
      },
    });
    await settle(); await wait();
    const e = press({ hash: '#join', href: 'https://handprotocol.org/learn/#join' });
    (listeners.click || []).forEach((fn) => fn(e));
    await wait();
    assert.equal(e.prevented, false);
    assert.deepEqual([dom.scrolls, dom.focused], [[], []]);
  });

  test('focus the browser clears just after arriving (it is still settling the #fragment) is given back once; never after the visitor touched the page', async () => {
    // field: the sign-up form's first input, with listeners a test can fire.
    const arriveWith = async () => {
      const dom = authDom();
      const field = dom.signup.querySelector('input');
      field.removeEventListener = (type, fn) => { if (field.handlers[type] === fn) delete field.handlers[type]; };
      const boot = bootLive(dom, '#join');
      await settle(); await wait();
      assert.deepEqual(dom.focused, [['su-name', { preventScroll: true }]]);
      assert.equal(typeof field.handlers.blur, 'function', 'the field is watched for a moment');
      return { dom, field, ...boot };
    };
    // The browser clears focus (the page's body is the active element): given back.
    const a = await arriveWith();
    a.ctx.document.activeElement = a.ctx.document.body;
    a.field.handlers.blur();
    await wait();
    assert.deepEqual(a.dom.focused, [['su-name', { preventScroll: true }], ['su-name', { preventScroll: true }]]);
    assert.equal(a.field.handlers.blur, undefined, 'once only');
    // The visitor pressed somewhere first: their choice stands.
    const b = await arriveWith();
    b.ctx.document.activeElement = b.ctx.document.body;
    b.fire('pointerdown');
    b.field.handlers.blur();
    await wait();
    assert.equal(b.dom.focused.length, 1);
    // Focus moved on to another control (Tab): nothing is pulled back.
    const c = await arriveWith();
    c.ctx.document.activeElement = stubEl({ id: 'su-email' });
    c.field.handlers.blur();
    await wait();
    assert.equal(c.dom.focused.length, 1);
  });
});
