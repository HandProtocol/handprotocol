// The help switch (phase M2b, koH 2026-12-06). HAND offers human help only
// in the windows its funds allow: the coach flips open or paused, every page
// carries both versions of each promise of help, and with no state known the
// paused one shows. Offline: fake PostgREST, a vm for learn.js, no network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { setup, pingsMatching, REPO } from './helpers/fake-backend.mjs';
import { fixtureRegistry, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';
import { LEGACY_RETIRED } from './helpers/pre-switch.mjs';
import { buildOutputs, LESSONS_FILE } from '../build.mjs';
import { HELP_PROMISES, promisesOutsideSwitch, stripHelpOpen, pausedProse } from '../lib/help-switch.mjs';
import { PAUSED_STUCK_INTRO, PAUSED_STUCK_DONE, DEFAULT_STUCK_INTRO } from '../lib/templates.mjs';

const FX = FIXTURE_COURSE.key;
const PW = 'fake-coach-password';
const core = loadCjs(path.join(REPO, 'learn/lib/core.js'), new Map());
const mail = () => `help-${crypto.randomUUID().slice(0, 8)}@handprotocol.org`;

function withApi(t, { env } = {}) {
  const h = setup({ registry: fixtureRegistry({ live: true }), env });
  t.after(() => {
    h.restore();
    assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
  });
  return h;
}
const setHelp = (h, state, extra = {}) => {
  h.backend.tables.course_help.splice(0, Infinity, {
    id: true, state, back_on: null, note: null, changed_by: 'coach', changed_at: new Date(Date.now() - 60000).toISOString(), ...extra,
  });
};
const stuck = (h, token, note = 'The install asks for a password') =>
  h.call({ action: 'stuck', v: 2, course: FX, lesson: 'start', note, token });
const flip = (h, state, extra = {}) => h.call({ action: 'coach_help', v: 2, course: FX, password: PW, state, ...extra });

describe('the default-to-paused rule', () => {
  test('only a state the server says is open counts as open', () => {
    for (const h of [null, undefined, {}, { state: 'unknown' }, { state: 'OPEN' }, { state: 'paused' }, 'open']) {
      assert.equal(core.helpState(h), 'paused', JSON.stringify(h));
    }
    assert.equal(core.helpState({ state: 'open' }), 'open');
  });
  test('the paused line names the back-on date only when it is a real date', () => {
    assert.match(core.helpPausedText({ state: 'paused', back_on: '2027-01-05' }), /reopens on January 5\./);
    assert.match(core.helpPausedText({ state: 'paused', back_on: '2027-02-30' }), /reopens\. /);
    assert.equal(core.helpResponseText(null), core.helpPausedText(null));
    assert.equal(core.helpResponseText({ state: 'open' }), core.HELP_OPEN_TEXT);
  });
  test('no copy of the switch promises a reply time or uses a banned word', () => {
    const texts = [core.HELP_OPEN_TEXT, core.helpPausedText({ back_on: '2027-01-05' }), PAUSED_STUCK_INTRO, PAUSED_STUCK_DONE, DEFAULT_STUCK_INTRO,
      core.helpModeText('guided', { state: 'open' }), core.helpModeText('guided', null), core.helpModeText('solo', { state: 'open' }), core.helpModeText('solo', null)];
    for (const t of texts) {
      assert.doesNotMatch(t, /immediately|same day|within|hours?\b|—| -- |\b(refer|referral|reward|earn|bonus)/i, t);
    }
  });
});

describe('the public read', () => {
  test('help works signed out, is cacheable for a minute, and is unknown with no row', async (t) => {
    const h = withApi(t);
    const res = await h.call({ action: 'help', v: 2, course: FX });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { state: 'unknown', back_on: null, note: null });
    assert.equal(res.headers['Cache-Control'], 'public, max-age=60');
  });
  test('help says what the coach set; who changed it stays on the coach page', async (t) => {
    const h = withApi(t);
    setHelp(h, 'paused', { back_on: '2027-01-05', note: 'Back after the holidays' });
    const res = await h.call({ action: 'help', v: 2, course: FX });
    assert.deepEqual(res.json, { state: 'paused', back_on: '2027-01-05', note: 'Back after the holidays' });
  });
  test('help is rate limited per network', async (t) => {
    const h = withApi(t);
    h.backend.rate = (bucket) => bucket !== 'learn:help:ip';
    assert.equal((await h.call({ action: 'help', v: 2, course: FX })).status, 429);
  });
  test('me carries the same object, and the stuck line follows it', async (t) => {
    const h = withApi(t);
    setHelp(h, 'open');
    const { token } = await h.signup({ email: mail() });
    const res = await h.call({ action: 'me', v: 2, course: FX, token });
    assert.deepEqual(res.json.help, { state: 'open', back_on: null, note: null });
    assert.equal(res.json.stuck_response, core.HELP_OPEN_TEXT);
  });
  test('without the table (069 not applied): unknown everywhere, nothing 500s, one log line names 069', async (t) => {
    const h = withApi(t);
    delete h.backend.tables.course_help;
    const { token } = await h.signup({ email: mail() });
    for (const action of ['help', 'me']) {
      const res = await h.call({ action, v: 2, course: FX, token });
      assert.equal(res.status, 200, action);
    }
    const me = await h.call({ action: 'me', v: 2, course: FX, token });
    assert.equal(me.json.help.state, 'unknown');
    assert.match(me.json.stuck_response, /^Help is paused right now/);
    // Unknown is not paused: a stuck alert still goes out as it did before.
    const s = await stuck(h, token);
    assert.equal(s.status, 200);
    assert.equal(s.json.alerted, true);
    assert.equal(pingsMatching(h.backend, /is stuck/).length, 1);
    const coach = await h.call({ action: 'coach', v: 2, course: FX, password: PW });
    assert.equal(coach.status, 200);
    assert.equal(coach.json.help.state, 'unknown');
    assert.equal((await flip(h, 'open')).json.code, 'needs_069');
    const named = h.logs.filter(([, line]) => /migration 069 is not applied; the help switch/.test(line));
    assert.equal(named.length, 1, 'logged once');
  });
});

describe('the coach switch', () => {
  test('needs the coach password or token; a wrong one is refused', async (t) => {
    const h = withApi(t);
    assert.equal((await h.call({ action: 'coach_help', v: 2, course: FX, state: 'open' })).status, 401);
    assert.equal((await h.call({ action: 'coach_help', v: 2, course: FX, password: 'wrong', state: 'open' })).status, 401);
    assert.equal(h.backend.tables.course_help.length, 0);
    const coach = await h.call({ action: 'coach', v: 2, course: FX, password: PW });
    const res = await h.call({ action: 'coach_help', v: 2, course: FX, coach_token: coach.json.coach_token, state: 'open' });
    assert.equal(res.status, 200);
    assert.ok(res.json.coach_token);
  });
  test('a cross-site request is refused', async (t) => {
    const h = withApi(t);
    const res = await h.call({ action: 'coach_help', v: 2, course: FX, password: PW, state: 'open' }, { headers: { origin: 'https://evil.example' } });
    assert.equal(res.status, 403);
    assert.equal(h.backend.tables.course_help.length, 0);
  });
  test('flips are rate limited per network, and fail closed', async (t) => {
    const h = withApi(t);
    h.backend.rate = (bucket) => bucket !== 'learn:coach:help';
    assert.equal((await flip(h, 'open')).status, 429);
    h.backend.rate = (bucket) => (bucket === 'learn:coach:help' ? 'error' : true);
    assert.equal((await flip(h, 'open')).status, 503);
    assert.equal(h.backend.tables.course_help.length, 0);
  });
  test('stores one row: state, back-on date (paused only), a note cut to 200, who and when', async (t) => {
    const h = withApi(t);
    assert.equal((await flip(h, 'sideways')).status, 400);
    assert.equal((await flip(h, 'paused', { back_on: '2027-02-30' })).status, 400);
    const res = await flip(h, 'paused', { back_on: '2027-01-05', note: `Back soon\n${'x'.repeat(300)}` });
    assert.equal(res.status, 200);
    assert.equal(h.backend.tables.course_help.length, 1);
    const row = h.backend.tables.course_help[0];
    assert.deepEqual([row.state, row.back_on, row.changed_by], ['paused', '2027-01-05', 'coach']);
    assert.equal(row.note.length, 200);
    assert.doesNotMatch(row.note, /\n/);
    assert.ok(row.changed_at);
    await flip(h, 'open', { back_on: '2027-01-05' });
    assert.equal(h.backend.tables.course_help.length, 1);
    assert.deepEqual([h.backend.tables.course_help[0].state, h.backend.tables.course_help[0].back_on], ['open', null]);
    // The public read sees the flip at once (same instance).
    assert.equal((await h.call({ action: 'help', v: 2, course: FX })).json.state, 'open');
  });
  test('the coach payload carries the state', async (t) => {
    const h = withApi(t);
    setHelp(h, 'paused', { back_on: '2027-01-05' });
    const res = await h.call({ action: 'coach', v: 2, course: FX, password: PW });
    assert.equal(res.json.help.state, 'paused');
    assert.equal(res.json.help.back_on, '2027-01-05');
    assert.equal(res.json.help.changed_by, 'coach');
    assert.deepEqual(res.json.asked_while_paused, []);
  });
});

describe('stuck while help is paused', () => {
  test('the note and the stuck status save as before; no alert; the event says paused', async (t) => {
    const h = withApi(t);
    setHelp(h, 'paused', { back_on: '2027-01-05' });
    const { token, learner } = await h.signup({ email: mail() });
    const before = h.backend.telegram.length;
    const res = await stuck(h, token);
    assert.equal(res.status, 200);
    assert.equal(res.json.alerted, false);
    assert.equal(res.json.held, 'paused');
    assert.match(res.json.stuck_response, /reopens on January 5/);
    assert.deepEqual(res.json.help, { state: 'paused', back_on: '2027-01-05', note: null });
    assert.equal(h.backend.telegram.length, before, 'no Telegram message while paused');
    const row = h.backend.tables.course_progress.find((r) => r.learner_id === learner.id && r.lesson_key === 'start');
    assert.equal(row.status, 'stuck');
    assert.equal(row.checkpoint.stuck_note, 'The install asks for a password');
    assert.equal(h.backend.tables.course_stuck.length, 1);
    const ev = h.backend.tables.course_events.find((e) => e.kind === 'stuck');
    assert.equal(ev.detail.alert, 'paused');
    assert.ok(h.logs.some(([, line]) => /stuck alert held: help is paused/.test(line)));
  });
  test('while open, a stuck note alerts as before', async (t) => {
    const h = withApi(t);
    setHelp(h, 'open');
    const { token } = await h.signup({ email: mail() });
    const res = await stuck(h, token);
    assert.equal(res.json.alerted, true);
    assert.equal(pingsMatching(h.backend, /is stuck/).length, 1);
    assert.match(pingsMatching(h.backend, /is stuck/)[0].text, /get back to them/);
  });
  test('reopening sends ONE digest with a count only, and lists those learners first', async (t) => {
    const h = withApi(t);
    await flip(h, 'paused');
    const a = await h.signup({ email: mail(), name: 'Ada Example' });
    const b = await h.signup({ email: mail(), name: 'Bo Example' });
    await stuck(h, a.token, 'secret words one');
    await stuck(h, a.token, 'secret words two');
    await stuck(h, b.token, 'secret words three');
    const coach = await h.call({ action: 'coach', v: 2, course: FX, password: PW });
    assert.deepEqual(new Set(coach.json.asked_while_paused), new Set([a.learner.id, b.learner.id]));
    const before = h.backend.telegram.length;
    const res = await flip(h, 'open');
    assert.equal(res.status, 200);
    assert.equal(res.json.asked_while_paused, 2);
    const sent = h.backend.telegram.slice(before);
    assert.equal(sent.length, 1, 'one digest');
    assert.match(sent[0].text, /2 learners asked while help was paused/);
    assert.doesNotMatch(sent[0].text, /Ada|Bo Example|secret|@handprotocol\.org/);
    assert.ok(h.backend.rateCalls.some((c) => c.bucket === 'learn:alert:all-minute'), 'inside the site alert budget');
    // Opening again (open to open) sends nothing more.
    await flip(h, 'open', { note: 'Weekdays' });
    assert.equal(h.backend.telegram.length, before + 1);
  });
  test('reopening with nobody held sends nothing', async (t) => {
    const h = withApi(t);
    await flip(h, 'paused');
    const before = h.backend.telegram.length;
    const res = await flip(h, 'open');
    assert.equal(res.json.asked_while_paused, 0);
    assert.equal(h.backend.telegram.length, before);
  });
  test('the digest waits when the site alert budget is spent', async (t) => {
    const h = withApi(t);
    await flip(h, 'paused');
    const { token } = await h.signup({ email: mail() });
    await stuck(h, token);
    h.backend.rate = (bucket) => !/^learn:alert:/.test(bucket);
    const before = h.backend.telegram.length;
    await flip(h, 'open');
    assert.ok(!h.backend.telegram.slice(before).some((m) => /asked while help was paused/.test(m.text)));
  });
});

// ------------------------------------------------------------- built pages --

const outputs = buildOutputs(REPO);
const pages = [...outputs].filter(([rel]) => rel.endsWith('.html'));

describe('the build guard', () => {
  test('the guard finds a bare promise and passes a wrapped one', () => {
    assert.ok(promisesOutsideSwitch('<p>A real person at HAND will reach out.</p>').length);
    assert.ok(promisesOutsideSwitch('<li>A real human has your back</li>').length);
    assert.deepEqual(promisesOutsideSwitch('<p data-help="open" hidden>A real person at HAND will reach out.</p><p data-help="paused">Your note is saved.</p>'), []);
  });
  test('no built page promises human help outside the help-switch wrapper', () => {
    for (const [rel, html] of pages) assert.deepEqual(promisesOutsideSwitch(html), [], rel);
  });
  test('the coding agent reads the paused wording only', () => {
    const text = outputs.get(LESSONS_FILE);
    for (const re of HELP_PROMISES) assert.doesNotMatch(text, re);
    assert.doesNotMatch(text, /data-help/);
  });
  test('every open version is hidden as built, holds no element of its own tag, and has a paused partner', () => {
    let opened = 0;
    for (const [rel, html] of pages) {
      const opens = [...html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)\sdata-help="open"([^>]*)>([\s\S]*?)<\/\1>/g)];
      for (const m of opens) {
        assert.match(m[2] + m[3], /\shidden\b|^hidden|\shidden$/, `${rel}: open version not hidden`);
        assert.doesNotMatch(m[4], new RegExp(`<${m[1]}\\b`), `${rel}: nested <${m[1]}> in an open version`);
      }
      if (opens.length) assert.ok(html.includes('data-help="paused"'), `${rel}: no paused version`);
      assert.equal((html.match(/data-help="open"/g) || []).length, opens.length, `${rel}: every open version is closed`);
      opened += opens.length;
    }
    assert.ok(opened > 30, `${opened} open versions`);
  });
});

// Both versions of the promise on every page type that makes one.
const ALL_PAGE_TYPES = [
  ['a lesson page (the stuck form)', 'web/academy/02-set-up/index.html', /will get back to you/, /saved and a person\s+at HAND reads it when help reopens/],
  ['a course home (chips, self-serve)', 'web/academy/claude-code/index.html', /A real human has your back/, /Human help paused for now/],
  ['the live course home', 'web/academy/index.html', /A real human has your back/, /Human help paused for now/],
  ['a welcome page', 'web/academy/00-welcome/index.html', /They read it and get back to/, /they read it when help reopens/],
  ['a start-here page', 'web/academy/claude-code/start-here/index.html', /help is one button away/, /the button below saves your note/],
  ['a local-audit start-here page', 'web/academy/local-audit/start-here/index.html', /someone at HAND gets a ping/, /Help is paused right now, so a person at HAND reads it/],
  ['the join page (guided runs only while open)', 'web/academy/join/index.html', /while help is open, as it is now/, /Guided help runs only while HAND/],
  ['the course home sign-up (guided choice)', 'web/academy/claude-code/index.html', /while help is open, as it is now/, /Guided help runs only while HAND/],
];
// After the switch (claude-code replaces claude-code-101) the legacy pages are gone:
// the lesson stuck form is checked on a rebuilt lesson, the course home on its own
// address (/academy/ is the course list since Design opened, 2026-12-14), and the
// legacy welcome has no successor page.
const SWITCHED = {
  'web/academy/02-set-up/index.html': 'web/academy/claude-code/setup/index.html',
  'web/academy/index.html': null,
  'web/academy/00-welcome/index.html': null,
};
const PAGE_TYPES = LEGACY_RETIRED
  ? ALL_PAGE_TYPES.map(([l, rel, o, p]) => [l, rel in SWITCHED ? SWITCHED[rel] : rel, o, p]).filter(([, rel]) => rel)
  : ALL_PAGE_TYPES;

describe('both versions on every page type that promises help', () => {
  for (const [label, rel, open, paused] of PAGE_TYPES) {
    test(label, () => {
      const html = outputs.get(rel);
      assert.ok(html, `${rel} is built`);
      const prose = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      assert.match(prose(html), open, 'open version is in the page');
      assert.match(prose(html), paused, 'paused version is in the page');
      // Unknown state (as built, no script): only the paused one reads.
      assert.doesNotMatch(pausedProse(html), open);
      assert.match(pausedProse(html), paused);
      assert.doesNotMatch(prose(stripHelpOpen(html)), open);
    });
  }
  test('the legacy course keeps its pages, anchors and pins', { skip: LEGACY_RETIRED && 'the legacy course is retired' }, () => {
    for (const rel of ['web/academy/00-welcome/index.html', 'web/academy/index.html']) {
      const html = outputs.get(rel);
      for (const id of ['guided-or-solo', 'how-the-course-works']) {
        if (rel.includes('welcome')) assert.match(html, new RegExp(`<section data-pin id="${id}"`));
      }
    }
  });
});

// ------------------------------------------------------------- the client --

const LEARN_JS = fs.readFileSync(path.join(REPO, 'web/academy/learn.js'), 'utf8');
const CORE_JS = fs.readFileSync(path.join(REPO, 'web/academy/learn-core.js'), 'utf8');
const REGISTRY_JS = fs.readFileSync(path.join(REPO, 'web/academy/registry.js'), 'utf8');

function node(attrs = {}) {
  return {
    attrs: { ...attrs }, hidden: 'data-help' in attrs && attrs['data-help'] === 'open', textContent: '', style: {},
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, appendChild() {}, querySelector: () => null, querySelectorAll: () => [],
  };
}

async function bootWithHelp(respond) {
  const open = node({ 'data-help': 'open' });
  const paused = node({ 'data-help': 'paused' });
  const backOn = node({ 'data-help-back-on': '' });
  const calls = [];
  const handlers = {};
  const root = node();
  const document = {
    documentElement: root,
    body: node(),
    head: { appendChild() {} },
    addEventListener(type, fn) { handlers[type] = fn; },
    querySelector: (sel) => (sel === '[data-help]' ? open : null),
    querySelectorAll: (sel) => (sel === '[data-help]' ? [open, paused] : sel === '[data-help-back-on]' ? [backOn] : []),
    getElementById: () => null,
    createElement: () => node(),
  };
  const storage = {};
  const ctx = {
    document, console, setTimeout, clearTimeout, Promise, navigator: {},
    localStorage: { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } },
    sessionStorage: { getItem: () => null, setItem() {} },
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      const r = respond(body);
      return { status: r.status, ok: r.status < 300, json: async () => r.json || {} };
    },
  };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(REGISTRY_JS, ctx);
  vm.runInContext(CORE_JS, ctx);
  vm.runInContext(LEARN_JS, ctx);
  handlers.DOMContentLoaded();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  return { open, paused, backOn, root, calls };
}

describe('the page shows one version by the state', () => {
  test('open: the open version shows', async () => {
    const p = await bootWithHelp(() => ({ status: 200, json: { state: 'open', back_on: null, note: null } }));
    assert.ok(p.calls.some((c) => c.action === 'help'), 'a signed-out page asks');
    assert.deepEqual([p.open.hidden, p.paused.hidden], [false, true]);
    assert.equal(p.root.attrs['data-help-state'], 'open');
  });
  test('paused: the paused version shows, with the back-on date', async () => {
    const p = await bootWithHelp(() => ({ status: 200, json: { state: 'paused', back_on: '2027-01-05', note: null } }));
    assert.deepEqual([p.open.hidden, p.paused.hidden], [true, false]);
    assert.equal(p.backOn.textContent, ' Help is due back on January 5.');
    assert.equal(p.backOn.hidden, false);
  });
  test('unknown (an error, no network, an unknown state): the paused version shows', async () => {
    for (const respond of [
      () => ({ status: 500, json: { error: 'x' } }),
      () => { throw new TypeError('offline'); },
      () => ({ status: 200, json: { state: 'unknown', back_on: null, note: null } }),
    ]) {
      const p = await bootWithHelp(respond);
      assert.deepEqual([p.open.hidden, p.paused.hidden], [true, false]);
      assert.equal(p.root.attrs['data-help-state'], 'paused');
    }
  });
});
