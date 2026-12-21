// The second course (local-audit), doors and the audit scorecard in the
// build: door attributes are checked against the course's doors, test-out
// holds for each door, the scorecard is checked and rendered, the head
// script picks the same door as core.doorOf, and the draft course builds
// under /academy/local-audit/ without being listed.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers/fake-backend.mjs';
import { LEGACY_RETIRED, preSwitchRegistry } from './helpers/pre-switch.mjs';
import { fixtureRoot, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';
import { buildOutputs } from '../build.mjs';
import { parseFragment, tagDoors, quizCountsByDoor, doorTagText } from '../lib/fragment.mjs';
import { validateBaseline } from '../lib/baseline.mjs';
import { validateScorecard, renderScorecard, scorecardForBrowser } from '../lib/scorecard.mjs';
import { validateRegistry, liveCourses, hasPicker, resolveTokensDeep } from '../lib/registry.mjs';

// After the switch, the first course as it was (helpers/pre-switch.mjs).
const PRE_SWITCH = LEGACY_RETIRED ? preSwitchRegistry() : null;
const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const FX = FIXTURE_COURSE.key;
const LA = 'local-audit';
const real = buildOutputs(REPO, PRE_SWITCH);
const REG = preSwitchRegistry();
const AUDIT = REG.courses.find((c) => c.key === LA);
const SCORECARD = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/content/local-audit/scorecard.json'), 'utf8'));
const registryOf = (outputs) => {
  const win = {};
  new Function('window', outputs.get('web/academy/registry.js'))(win);
  return win.HAND_LEARN;
};
const fxFile = (root, name) => path.join(root, `learn/content/${FX}/${name}`);
const edit = (file, fn) => fs.writeFileSync(file, fn(fs.readFileSync(file, 'utf8')));
const editRegistry = (root, fn) => {
  const file = path.join(root, 'learn/courses.json');
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  fn(r, r.courses.find((c) => c.key === FX), r.courses.find((c) => c.key === LA));
  fs.writeFileSync(file, JSON.stringify(r, null, 2));
};

describe('the local-audit course', () => {
  test('is a draft with two doors, a baseline, the nine modules in order and one scorecard module', () => {
    assert.deepEqual(validateRegistry(REG), []);
    assert.equal(AUDIT.status, 'draft');
    assert.equal(AUDIT.slug, LA);
    assert.equal(AUDIT.baseline, true);
    assert.equal(AUDIT.final, 'audit-to-action');
    assert.deepEqual(AUDIT.doors.map((d) => d.key), ['rep', 'owner']);
    assert.deepEqual(AUDIT.modules.map((m) => m.key), [
      'start-here', 'how-people-find-you', 'google-business-profile', 'reviews', 'website-basics',
      'seo-basics', 'listings', 'run-the-audit', 'audit-to-action',
    ]);
    assert.deepEqual(AUDIT.modules.filter((m) => m.scorecard).map((m) => m.key), ['run-the-audit']);
    assert.ok(AUDIT.modules.every((m) => m.video === null));
  });
  test('every checkpoint has two quiz questions for each door; testOut is on for all but Start here and the audit itself', () => {
    // Start here is never skipped, and the audit module is the hands-on audit:
    // its quiz checks the scorecard is understood, not a way past it.
    const NO_TEST_OUT = ['start-here', 'run-the-audit'];
    for (const mod of AUDIT.modules) {
      const parsed = parseFragment(fs.readFileSync(path.join(REPO, `learn/content/${LA}/${mod.key}.html`), 'utf8'));
      const enough = quizCountsByDoor(parsed.checkpoint.quizzes, ['rep', 'owner']).every((d) => d.count >= 2);
      assert.equal(enough, true, `${mod.key} has two questions for each door`);
      assert.equal(mod.testOut, !NO_TEST_OUT.includes(mod.key), mod.key);
    }
  });
  test('builds under /academy/local-audit/ and is not listed: /academy/ stays the first course\'s home', () => {
    assert.ok(real.has('web/academy/local-audit/index.html'));
    for (const m of AUDIT.modules) assert.ok(real.has(`web/academy/local-audit/${m.key}/index.html`), m.key);
    assert.deepEqual(liveCourses(REG).map((c) => c.key), ['claude-code-101']);
    assert.equal(hasPicker(REG), false);
    const home = real.get('web/academy/index.html');
    assert.match(home, /data-course="claude-code-101"/);
    assert.doesNotMatch(home, /local-audit|data-door/);
  });
  test('every section id is unique across the course', () => {
    const data = registryOf(real).courses.find((c) => c.key === LA);
    const ids = data.modules.flatMap((m) => m.sections.map((s) => s.id));
    assert.ok(ids.length > 40);
    assert.equal(new Set(ids).size, ids.length);
  });
  test('registry.js carries the scorecard and the scorecard module', () => {
    const data = registryOf(real).courses.find((c) => c.key === LA);
    // Its {{module:<key>}} tokens are resolved from the registry ("Module 2").
    const course = (LEGACY_RETIRED ? preSwitchRegistry() : JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'))).courses.find((c) => c.key === LA);
    const errors = [];
    assert.deepEqual(data.scorecardDef, scorecardForBrowser(resolveTokensDeep(SCORECARD, course, errors)));
    assert.deepEqual(errors, []);
    assert.match(JSON.stringify(data.scorecardDef), /Then verify it \(Module 2\)\./);
    assert.deepEqual(data.modules.filter((m) => m.scorecard).map((m) => m.key), ['run-the-audit']);
    assert.equal(registryOf(real).courses[0].scorecardDef, undefined);
  });
  test('module pages: door picker on Start here only, a door chip and switch on every page, door blocks tagged', () => {
    const start = real.get('web/academy/local-audit/start-here/index.html');
    // In the page from the start (no layout shift); CSS hides it without JavaScript.
    assert.match(start, /<section class="door-picker container container--doc" data-door-picker aria-labelledby/);
    assert.match(start, /data-door-choice="rep" aria-pressed="false">I help businesses as a HAND rep</);
    assert.match(start, /data-door-choice="owner" aria-pressed="false">I own the business</);
    const reviews = real.get('web/academy/local-audit/reviews/index.html');
    assert.doesNotMatch(reviews, /data-door-picker/);
    for (const page of [start, reviews]) {
      assert.match(page, /<button class="btn btn--small btn--ghost door-chip" type="button" data-door-chip/);
      assert.match(page, /data-door-switch hidden/);
      assert.match(page, /<script>\(function\(c,k\)/);
    }
    assert.match(reviews, /<div data-door="owner"><span class="door-tag">Owner door<\/span>/);
    assert.match(reviews, /<label data-door="rep"><input type="checkbox"> <span class="door-tag">Rep door<\/span>/);
  });
  test('the page that carries the picker is marked by the build, not by :has(); the chip is outlined until a door is set', () => {
    const start = real.get('web/academy/local-audit/start-here/index.html');
    const reviews = real.get('web/academy/local-audit/reviews/index.html');
    assert.match(start, /<body class="has-door-picker" data-lesson="start-here" data-course="local-audit">/);
    assert.doesNotMatch(reviews, /has-door-picker/);
    for (const [rel, html] of real) if (!rel.startsWith('web/academy/local-audit/')) assert.doesNotMatch(html, /has-door-picker/, rel);
    const css = fs.readFileSync(path.join(REPO, 'web/academy/style.css'), 'utf8');
    assert.doesNotMatch(css, /:has\(\.door-picker/);
    assert.match(css, /\.has-door-picker \.door-chip \{ display: none; \}/);
    // The chip is a quiet button, not a status chip: doors are labels, never teal.
    assert.match(css, /\.no-js [^{]*\.door-chip/);
    assert.doesNotMatch(css, /\.door-chip[^{]*\{[^}]*--color-teal/);
  });
  test('the door picker asks who you are, not how you take the course (the sign-up form asks that)', () => {
    const home = real.get('web/academy/local-audit/index.html');
    assert.match(home, /<h2 id="door-picker-title">Which of these is you\?<\/h2>/);
    assert.match(home, /<label for="su-mode">How are you taking the course\?<\/label>/);
    assert.doesNotMatch(home, /How are you taking this course\?/);
  });
  test('the course home has the door picker and the Start here check', () => {
    const home = real.get('web/academy/local-audit/index.html');
    assert.match(home, /<section class="door-picker container" data-door-picker aria-labelledby/);
    assert.match(home, /data-baseline/);
    assert.match(home, /data-course="local-audit"/);
  });
  test('the first course\'s pages carry no door script, chip or picker', () => {
    for (const [rel, html] of real) {
      if (!rel.endsWith('.html') || rel.startsWith('web/academy/local-audit/')) continue;
      assert.doesNotMatch(html, /data-door|door-chip|door-picker/, rel);
    }
  });
  test('run-the-audit carries the scorecard form in place of the slot', () => {
    const page = real.get('web/academy/local-audit/run-the-audit/index.html');
    assert.doesNotMatch(page, /<div data-scorecard><\/div>/);
    assert.match(page, /<div class="scorecard" id="scorecard" data-scorecard>/);
    const areas = page.match(/<fieldset class="scorecard__area"/g);
    assert.equal(areas.length, SCORECARD.areas.length);
    const items = SCORECARD.areas.flatMap((a) => a.items);
    for (const it of items) {
      for (const v of ['y', 'n', 'u']) assert.ok(page.includes(`name="sc-${it.id}" value="${v}"`), `${it.id} ${v}`);
    }
    assert.match(page, /saved with your progress, and the HAND coach who supports you can see it/);
    assert.match(page, /Never guess a fact about the business/);
    assert.match(page, /data-scorecard-print/);
    // The result leads with three fixes; the rest wait in a closed list; the
    // areas come after (screen and paper keep this order).
    const result = page.slice(page.indexOf('data-scorecard-result'));
    const order = ['Start with these three', '<details data-scorecard-later hidden>', 'After that', 'Things to find out', 'Score by area'].map((s) => result.indexOf(s));
    assert.ok(order.every((n) => n > 0), order.join());
    assert.deepEqual(order, [...order].sort((x, y) => x - y));
  });
});

describe('doors in fragments', () => {
  test('parseFragment reads doors on sections, quiz questions and checklist labels', () => {
    const p = parseFragment(`<section data-pin id="a" data-door="rep"><h2>A</h2></section>
      <div class="checkpoint" data-checkpoint>
        <div class="quiz-q" data-door="owner" data-correct="a"><label><input type="radio" name="q1" value="a"></label></div>
        <div class="check-list"><label><input type="checkbox"> one</label><label data-door="rep"><input type="checkbox"> two</label></div>
      </div>`);
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.sections, [{ id: 'a', title: 'A', door: 'rep' }]);
    assert.equal(p.checkpoint.quizzes[0].door, 'owner');
    assert.deepEqual(p.checkpoint.checkDoors, [null, 'rep']);
    assert.equal(p.checkpoint.checks, 2);
    assert.deepEqual(p.doors.map((d) => [d.tag, d.value]), [['section', 'rep'], ['div', 'owner'], ['label', 'rep']]);
  });
  test('a door on the wrong element, an empty door or a door on the checkpoint is an error', () => {
    assert.ok(parseFragment('<p data-door="rep">x</p><div class="checkpoint" data-checkpoint></div>').errors.some((e) => /sits on a <p>/.test(e)));
    assert.ok(parseFragment('<div data-door="">x</div><div class="checkpoint" data-checkpoint></div>').errors.some((e) => /no door key/.test(e)));
    assert.ok(parseFragment('<div class="checkpoint" data-checkpoint data-door="rep"></div>').errors.some((e) => /checkpoint itself/.test(e)));
  });
  test('tagDoors labels each door block and checklist box', () => {
    const html = tagDoors('<section data-pin id="a" data-door="rep"><h2>A</h2></section><label data-door="owner"><input type="checkbox"> b</label>');
    assert.equal(html, '<section data-pin id="a" data-door="rep"><span class="door-tag">Rep door</span><h2>A</h2></section>' +
      '<label data-door="owner"><input type="checkbox"> <span class="door-tag">Owner door</span> b</label>');
    assert.equal(doorTagText('night-shift'), 'Night shift door');
  });
  test('an unknown door fails the build', (t) => {
    const root = fixtureRoot(t);
    edit(fxFile(root, 'start.html'), (s) => s.replace('<p>One idea per section.</p>', '<div data-door="rep"><p>x</p></div>'));
    assert.throws(() => buildOutputs(root), /start\.html: data-door="rep" is not one of fixture-course's doors \(owner, helper\)/);
  });
  test('a door in a course without doors fails the build', (t) => {
    const root = fixtureRoot(t);
    edit(path.join(root, 'learn/content/claude-code-101/00-welcome.html'), (s) => s.replace('<section data-pin', '<section data-door="owner" data-pin'));
    assert.throws(() => buildOutputs(root), /00-welcome\.html: data-door="owner" on a <section>, but claude-code-101 has no doors/);
  });
  test('test-out needs two quiz questions for each door', (t) => {
    const root = fixtureRoot(t);
    edit(fxFile(root, 'start.html'), (s) => s.replace('<div class="quiz-q" data-correct="b">', '<div class="quiz-q" data-door="owner" data-correct="b">'));
    assert.throws(() => buildOutputs(root), /start\.html: testOut needs at least 2 quiz questions \(\.quiz-q\) for the helper door, found 1/);
  });
  test('one shared and one door-only question each is still two for that door, not for the other', () => {
    const qs = [{ name: 'a' }, { name: 'b' }, { name: 'c', door: 'rep' }, { name: 'd', door: 'owner' }];
    assert.deepEqual(quizCountsByDoor(qs, ['rep', 'owner']), [{ door: 'rep', count: 3 }, { door: 'owner', count: 3 }]);
    assert.deepEqual(quizCountsByDoor(qs, null), [{ door: null, count: 4 }]);
  });
  test('a door-only section puts its door on its "On this page" entry and in registry.js', (t) => {
    const root = fixtureRoot(t);
    edit(fxFile(root, 'start.html'), (s) => s.replace('<section data-pin id="first-idea">', '<section data-pin id="first-idea" data-door="helper">'));
    const out = buildOutputs(root);
    const page = out.get(`web/academy/${FX}/start/index.html`);
    assert.match(page, /<li data-door="helper"><a href="#first-idea" data-section-link="first-idea">The first idea<\/a><\/li>/);
    const fx = registryOf(out).courses.find((c) => c.key === FX);
    assert.deepEqual(fx.modules[0].sections[0], { id: 'first-idea', title: 'The first idea', door: 'helper' });
  });
  test('baseline questions may name a door of the course, and only then', () => {
    const course = { key: FX, modules: FIXTURE_COURSE.modules, doors: FIXTURE_COURSE.doors };
    const q = (door) => ({ intro: 'x', questions: [{ id: 'b1', module: 'start', text: 't', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], knows: 'a', door }] });
    assert.deepEqual(validateBaseline(q('owner'), course), []);
    assert.ok(validateBaseline(q('rep'), course).some((e) => /door "rep" is not one of fixture-course's doors/.test(e)));
    assert.ok(validateBaseline(q('owner'), { ...course, doors: null }).some((e) => /has a door, but fixture-course has no doors/.test(e)));
  });
});

describe('the door script in the <head>', () => {
  const page = real.get('web/academy/local-audit/reviews/index.html');
  const script = /<script>(\(function\(c,k\)[\s\S]*?)<\/script>/.exec(page)[1];
  function run(store) {
    const attrs = {};
    const ctx = {
      localStorage: { getItem: () => (store === undefined ? null : typeof store === 'string' ? store : JSON.stringify(store)) },
      document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
      JSON, Array,
    };
    vm.runInNewContext(script, ctx);
    return attrs['data-door'] || null;
  }
  const learner = { id: 'l1' };
  const cases = [
    undefined,
    'not json',
    {},
    { local: { [LA]: { door: 'owner' } } },
    { local: { [LA]: { door: 'helper' } } },
    { token: 't', learner, enrollments: { [LA]: { door: 'rep' } }, local: { [LA]: { door: 'owner' } } },
    { token: 't', learner, enrollments: { [LA]: { door: null } }, local: { [LA]: { door: 'owner' } } },
    { token: 't', learner, enrollments: { [LA]: { door: 'rep' } }, outbox: [{ action: 'enroll', learner_id: 'l1', data: { course: LA, door: 'owner' } }] },
    { token: 't', learner, enrollments: {}, outbox: [{ action: 'enroll', learner_id: 'other', data: { course: LA, door: 'owner' } }] },
    { token: null, learner: null, enrollments: { [LA]: { door: 'rep' } } },
    { local: { 'claude-code-101': { door: 'rep' } } },
  ];
  test('picks the same door as core.doorOf in every case', () => {
    for (const s of cases) {
      const want = typeof s === 'object' ? core.doorOf(s, LA, ['rep', 'owner']) : null;
      assert.equal(run(s), want, JSON.stringify(s));
    }
    assert.equal(run(cases[3]), 'owner');
    assert.equal(run(cases[7]), 'owner');
  });
  test('the page hides the other door\'s blocks once a door is set', () => {
    assert.match(page, /html\[data-door="rep"\] \[data-door\]:not\(\[data-door="rep"\]\),\s*html\[data-door="owner"\] \[data-door\]:not\(\[data-door="owner"\]\) \{ display: none !important; \}/);
  });
});

describe('scorecard.json', () => {
  const course = AUDIT;
  const good = () => JSON.parse(JSON.stringify(SCORECARD));
  const errs = (fn) => { const d = good(); fn(d); return validateScorecard(d, course).join('\n'); };
  test('the committed scorecard is valid: weights add to 100, ids unique, modules real', () => {
    assert.deepEqual(validateScorecard(good(), course), []);
    assert.equal(SCORECARD.areas.reduce((n, a) => n + a.weight, 0), 100);
  });
  test('errors', () => {
    assert.match(errs((d) => { d.areas[0].weight = 35; }), /weights must add up to 100 \(they add up to 105\)/);
    assert.match(errs((d) => { d.areas[1].items[0].id = d.areas[0].items[0].id; }), /id is used twice/);
    assert.match(errs((d) => { d.areas[0].items[0].module = 'nope'; }), /module "nope" is not a module of local-audit/);
    assert.match(errs((d) => { d.areas[0].items = []; }), /needs at least one item/);
    assert.match(errs((d) => { d.areas[1].key = d.areas[0].key; }), /key is used twice/);
    assert.match(errs((d) => { delete d.areas[0].items[0].fix; }), /fix is required/);
    assert.match(errs((d) => { d.areas[0].weight = 0; }), /weight must be a positive whole number/);
    assert.match(errs((d) => { d.areas[0].items[0].id = 'Bad Id'; }), /id must be lowercase/);
    // Urgency, facts and items that apply only after another answer.
    assert.match(errs((d) => { d.areas[0].items[0].urgency = 'someday'; }), /urgency "someday" is not in the urgency list/);
    assert.match(errs((d) => { d.urgency = []; }), /urgency must be a non-empty list/);
    assert.match(errs((d) => { d.urgency[1].key = d.urgency[0].key; }), /urgency now: key is used twice/);
    assert.match(errs((d) => { d.areas[0].items[0].scored = true; }), /scored may only be false/);
    assert.match(errs((d) => { d.areas[0].items[0].if = { id: 'site-exists' }; }), /gbp-exists: if must name an item that comes before it/);
    assert.match(errs((d) => { d.areas[0].items[2].if = { id: 'gbp-exists', otherwise: 'maybe' }; }), /if\.otherwise must be "skip" or "zero"/);
    assert.match(errs((d) => { d.areas[0].items[2].if = { id: 'gbp-exists', is: 'yes' }; }), /if\.is must be "y" or "n"/);
    assert.equal(errs((d) => { delete d.areas[0].items[1].fix; }), '', 'a fact (scored: false) needs no fix');
    assert.deepEqual(validateScorecard([], course), ['must be a JSON object']);
    assert.deepEqual(validateScorecard({ areas: [] }, course), ['areas must be a non-empty list']);
  });
  test('the build fails on a bad scorecard, a missing file, a stray file or a missing slot', (t) => {
    const bad = fixtureRoot(t);
    edit(path.join(bad, 'learn/content/local-audit/scorecard.json'), (s) => s.replace('"weight": 25', '"weight": 26'));
    assert.throws(() => buildOutputs(bad), /scorecard\.json: area weights must add up to 100/);

    const missing = fixtureRoot(t);
    fs.rmSync(path.join(missing, 'learn/content/local-audit/scorecard.json'));
    assert.throws(() => buildOutputs(missing), /scorecard\.json: missing; a module of local-audit has scorecard: true/);

    const stray = fixtureRoot(t);
    fs.copyFileSync(path.join(REPO, 'learn/content/local-audit/scorecard.json'), fxFile(stray, 'scorecard.json'));
    assert.throws(() => buildOutputs(stray), /fixture-course\/scorecard\.json: no module of fixture-course has scorecard: true/);

    const noSlot = fixtureRoot(t);
    edit(path.join(noSlot, 'learn/content/local-audit/run-the-audit.html'), (s) => s.replace('<div data-scorecard></div>', ''));
    assert.throws(() => buildOutputs(noSlot), /run-the-audit\.html: scorecard: true needs exactly one <div data-scorecard><\/div>, found 0/);

    const extraSlot = fixtureRoot(t);
    edit(fxFile(extraSlot, 'start.html'), (s) => `${s}<div data-scorecard></div>`);
    assert.throws(() => buildOutputs(extraSlot), /start\.html: has a scorecard slot, but module start has no scorecard: true/);
  });
  test('only one module per course may have the scorecard', () => {
    const r = JSON.parse(JSON.stringify(REG));
    r.courses.find((c) => c.key === LA).modules[0].scorecard = true;
    assert.ok(validateRegistry(r).some((e) => /only one module may have scorecard: true/.test(e)));
  });
  test('markup without answers: every radio unchecked, empty name and date', () => {
    const html = renderScorecard(good());
    assert.doesNotMatch(html, /checked/);
    assert.doesNotMatch(html, /data-scorecard-biz value=/);
    assert.match(html, /<legend>Google Business Profile <span class="scorecard__weight">30 of 100 points<\/span><\/legend>/);
    assert.match(html, /<p class="scorecard__q" id="sc-q-gbp-exists">1 · /);
    assert.match(html, /<p class="scorecard__q" id="sc-q-gbp-verified">3 · /);
    assert.match(html, /role="radiogroup" aria-labelledby="sc-q-gbp-verified" aria-describedby="sc-how-gbp-verified"/);
    assert.match(html, /<span class="scorecard__how-label">How to check:<\/span>/);
    assert.match(html, /data-scorecard-result hidden/);
  });
  test('markup with answers: those radios checked, name and date filled, text escaped', () => {
    const html = renderScorecard(good(), { a: { 'gbp-verified': 'y', 'rev-link': 'u' }, biz: 'Ed\'s <Barber> "Shop"', date: '2026-12-05' });
    assert.match(html, /name="sc-gbp-verified" value="y" checked>/);
    assert.match(html, /name="sc-rev-link" value="u" checked>/);
    assert.equal(html.match(/ checked>/g).length, 2);
    assert.match(html, /data-scorecard-biz value="Ed's &lt;Barber&gt; &quot;Shop&quot;"/);
    assert.match(html, /data-scorecard-date value="2026-12-05"/);
  });
});
