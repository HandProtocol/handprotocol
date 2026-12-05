// Runs web/learn/learn.js (with learn-core.js) in a vm against a tiny DOM
// stub and a faked fetch, to check the outbox retry and the checkpoint
// wiring. No browser, no network.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers/fake-backend.mjs';

const LEARN_JS = fs.readFileSync(path.join(REPO, 'web/learn/learn.js'), 'utf8');
const CORE_JS = fs.readFileSync(path.join(REPO, 'web/learn/learn-core.js'), 'utf8');
const REGISTRY_JS = fs.readFileSync(path.join(REPO, 'web/learn/registry.js'), 'utf8');
const STORE_KEY = 'hand_learn_v1';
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
function bootPage({ storage, bodyAttrs = {}, selectors = {}, respond, withCore = true, withRegistry = true }) {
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
  if (withRegistry) vm.runInContext(REGISTRY_JS, ctx);
  if (withCore) vm.runInContext(CORE_JS, ctx);
  vm.runInContext(LEARN_JS, ctx);
  docHandlers.DOMContentLoaded();
  return { ctx, calls, toasts, headScripts, store: () => JSON.parse(storage[STORE_KEY] || '{}') };
}

function signedInStore(extra = {}) {
  return {
    [STORE_KEY]: JSON.stringify({
      token: 'fake-token', learner: LEARNER, progress: [], pins: [], localProgress: {}, ...extra,
    }),
  };
}

const okState = (progress = []) => ({ status: 200, json: { ok: true, learner: LEARNER, progress, pins: [] } });

describe('outbox', () => {
  test('a queued save is sent after me on boot and cleared when the server confirms', async () => {
    const storage = signedInStore({
      outbox: [{ learner_id: 'learner-1', lesson: '02-set-up', status: 'complete', checkpoint: { manual: true }, queued_at: 'a' }],
    });
    const page = bootPage({
      storage,
      bodyAttrs: { 'data-lesson': '02-set-up' },
      respond: (b) => okState(b.action === 'progress' ? [{ lesson_key: '02-set-up', status: 'complete' }] : []),
    });
    await settle();
    const actions = page.calls.map((c) => c.action);
    assert.deepEqual(actions, ['view', 'me', 'progress']);
    assert.deepEqual(page.calls[2], {
      action: 'progress', lesson: '02-set-up', status: 'complete', checkpoint: { manual: true }, token: 'fake-token',
    });
    assert.deepEqual(page.store().outbox, []);
    assert.equal(page.store().progress[0].status, 'complete');
  });

  test('a server error keeps it queued; a refusal (400) drops it', async () => {
    for (const [status, kept] of [[500, 1], [503, 1], [429, 1], [400, 0], [413, 0]]) {
      const storage = signedInStore({
        outbox: [{ learner_id: 'learner-1', lesson: '02-set-up', status: 'complete', queued_at: 'a' }],
      });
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
    const storage = signedInStore({
      outbox: [{ learner_id: 'someone-else', lesson: '02-set-up', status: 'complete', queued_at: 'a' }],
    });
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
    assert.deepEqual(outbox[0].checkpoint, { manual: true });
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
    assert.equal(s.token, undefined, 'signed out by the 401');
    assert.equal(s.outbox.length, 1);
  });

  test('the store key is still hand_learn_v1', () => {
    assert.match(LEARN_JS, /var STORE_KEY = 'hand_learn_v1';/);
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
    assert.deepEqual(sent, {
      action: 'progress', lesson: '01-what-is-claude-code', status: 'complete',
      checkpoint: { quiz: { q1: 'b', q2: 'c' }, tasks_done: 3 }, token: 'fake-token',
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
