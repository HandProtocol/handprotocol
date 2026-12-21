// learn/courses.json shape, and the problems validateRegistry must catch.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
// After the switch, the first course as it was.
import { preSwitchRegistry } from './helpers/pre-switch.mjs';
import {
  validateRegistry, loadRegistry, moduleNumber, moduleLabel, moduleName, numberedCount, resolveModuleTokens, moduleUrl, defaultCourse, courseHomeUrl, hasPicker, liveCourses,
} from '../lib/registry.mjs';
import { fixtureRegistry, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';

const REAL = preSwitchRegistry();
const clone = () => JSON.parse(JSON.stringify(REAL));
const LEGACY_KEYS = [
  '00-welcome', '01-what-is-claude-code', '02-set-up', '03-first-conversation', '04-core-skills',
  '05-plan-your-app', '06-build-and-iterate', '07-put-it-online', '08-level-up',
];

describe('the committed registry', () => {
  test('loads clean', () => {
    assert.deepEqual(validateRegistry(REAL), []);
    assert.ok(loadRegistry(REPO));
  });
  test('today\'s course first: its key, flat URLs, the nine module keys in order', () => {
    assert.equal(REAL.courses[0].key, 'claude-code-101');
    const c = defaultCourse(REAL);
    assert.equal(c.key, 'claude-code-101');
    assert.equal(c.legacyFlatUrls, true);
    assert.equal(c.final, '08-level-up');
    assert.deepEqual(c.modules.map((m) => m.key), LEGACY_KEYS);
    assert.deepEqual(REAL.reservedSlugs, ['review', 'coach', 'media', 'join', 'numbers', 'terms', 'about']);
  });
  test('the one course is live, has no doors or baseline yet, and is also the legacy default', () => {
    const c = defaultCourse(REAL);
    assert.equal(c.status, 'live');
    assert.equal(c.doors, null);
    assert.equal(c.baseline, false);
    assert.equal(REAL.legacyDefaultCourse, 'claude-code-101');
    assert.equal(hasPicker(REAL), false);
    assert.equal(courseHomeUrl(REAL, c), '/academy/');
  });
  test('module number is the array position; the first module is the welcome, with no number', () => {
    const c = defaultCourse(REAL);
    c.modules.forEach((m, i) => {
      // The key keeps its 00 to 08 (URLs, saved progress); the number loses the zero.
      assert.equal(moduleNumber(i), i === 0 ? null : Number(m.key.slice(0, 2)));
      assert.equal(moduleLabel(i), i === 0 ? 'Welcome' : `Module ${Number(m.key.slice(0, 2))}`);
      assert.equal(moduleUrl(c, m), `/academy/${m.key}/`);
      assert.ok(!('num' in m), 'no stored module number');
    });
    assert.equal(numberedCount(c), 8);
    // A welcome titled "Welcome ..." is not named twice.
    assert.equal(moduleName(c, 0), 'Welcome & how this works');
    assert.equal(moduleName(c, 4), 'Module 4 · The skills that matter');
    assert.equal(moduleName({ modules: [{ title: 'Start here' }] }, 0), 'Welcome · Start here');
  });
  test('tokens: {{module:<key>}}, {{Module:<key>}}, {{module_count}}; unknown ones are errors', () => {
    const c = defaultCourse(REAL);
    const r = resolveModuleTokens('{{module:04-core-skills}}, {{module:00-welcome}}; {{Module:00-welcome}}. {{Module_count}} or {{module_count}}.', c);
    assert.deepEqual(r.errors, []);
    assert.equal(r.text, 'Module 4, the welcome; The welcome. Eight or eight.');
    assert.match(resolveModuleTokens('{{module:nope}}', c).errors[0], /"nope" is not a module of claude-code-101/);
    assert.match(resolveModuleTokens('{{modules}}', c).errors[0], /unknown token/);
  });
  test('a nested course builds under its slug', () => {
    assert.equal(moduleUrl({ slug: 'local-audit' }, { key: 'setup' }), '/academy/local-audit/setup/');
  });
});

describe('validation errors', () => {
  const errs = (mutate) => {
    const r = clone();
    mutate(r);
    return validateRegistry(r).join('\n');
  };
  test('final must be a module of the course', () => {
    assert.match(errs((r) => { r.courses[0].final = '09-nope'; }), /final "09-nope" is not one of its modules/);
  });
  test('module keys are unique', () => {
    assert.match(errs((r) => { r.courses[0].modules[1].key = '00-welcome'; }), /used twice/);
  });
  test('reserved slugs are refused for courses and flat module keys', () => {
    assert.match(errs((r) => { r.courses[0].slug = 'review'; }), /slug "review" is reserved/);
    assert.match(errs((r) => { r.courses[0].modules[2].key = 'coach'; }), /key "coach" is reserved/);
  });
  test('two courses cannot share a key or slug', () => {
    const msg = errs((r) => { r.courses.push(JSON.parse(JSON.stringify(r.courses[0]))); });
    assert.match(msg, /course key "claude-code-101" is used twice/);
    assert.match(msg, /slug "claude-code-101" is used twice/);
  });
  test('a second nested course with its own keys is fine', () => {
    assert.equal(errs((r) => {
      const c = JSON.parse(JSON.stringify(r.courses[0]));
      c.key = 'another-course'; c.slug = 'another-course'; delete c.legacyFlatUrls;
      c.modules = c.modules.slice(0, 2).map((m, i) => ({ ...m, key: ['setup', 'findings'][i] }));
      c.final = 'findings';
      r.courses.push(c);
    }), '');
  });
  test('required fields and types', () => {
    assert.match(errs((r) => { delete r.courses[0].modules[0].title; }), /module 00-welcome: title is required/);
    assert.match(errs((r) => { r.courses[0].modules[0].minutes = '15'; }), /minutes must be a positive whole number/);
    assert.match(errs((r) => { r.courses[0].modules[0].key = 'Bad Key'; }), /lowercase/);
    assert.match(errs((r) => { r.defaultCourse = 'nope'; }), /defaultCourse/);
    assert.match(errs((r) => { r.courses = []; }), /non-empty/);
    assert.deepEqual(validateRegistry(null), ['registry: must be a JSON object']);
  });
  test('status, baseline, doors and legacyDefaultCourse', () => {
    assert.match(errs((r) => { delete r.courses[0].status; }), /status must be "live" or "draft"/);
    assert.match(errs((r) => { r.courses[0].status = 'beta'; }), /status must be "live" or "draft"/);
    assert.match(errs((r) => { r.courses[0].baseline = 'yes'; }), /baseline must be true or false/);
    assert.match(errs((r) => { r.courses[0].doors = []; }), /doors must be a non-empty list/);
    assert.match(errs((r) => { r.courses[0].doors = [{ key: 'owner' }]; }), /door owner: needs a key and a label/);
    assert.match(errs((r) => { r.courses[0].doors = [{ key: '1st', label: 'x' }]; }), /door 1st: key must start with a letter/);
    assert.match(errs((r) => { r.courses[0].doors = [{ key: 'a', label: 'x' }, { key: 'a', label: 'y' }]; }), /door key "a" is used twice/);
    assert.equal(errs((r) => { r.courses[0].doors = [{ key: 'owner', label: 'I run it' }]; }), '');
    assert.equal(errs((r) => { delete r.courses[0].doors; }), '');
    assert.match(errs((r) => { delete r.legacyDefaultCourse; }), /legacyDefaultCourse must name one of the courses/);
    assert.match(errs((r) => { r.legacyDefaultCourse = 'gone'; }), /legacyDefaultCourse/);
    assert.match(errs((r) => { r.courses[0].status = 'draft'; }), /defaultCourse must be a live course/);
    assert.match(errs((r) => { r.courses[0].key = 'a'.repeat(42); r.defaultCourse = r.courses[0].key; r.legacyDefaultCourse = r.courses[0].key; }), /41 at most/);
  });
  test('the fixture course passes as a draft and as a second live course', () => {
    assert.deepEqual(validateRegistry(fixtureRegistry()), []);
    assert.deepEqual(validateRegistry(fixtureRegistry({ live: true })), []);
    assert.equal(hasPicker(fixtureRegistry()), false);
    assert.equal(hasPicker(fixtureRegistry({ live: true })), true);
    assert.equal(liveCourses(fixtureRegistry()).length, 1);
  });
  test('course homes: /academy/ for the default while it is the only live course, else /academy/<slug>/', () => {
    const draft = fixtureRegistry();
    assert.equal(courseHomeUrl(draft, draft.courses[0]), '/academy/');
    assert.equal(courseHomeUrl(draft, draft.courses.at(-1)), `/academy/${FIXTURE_COURSE.slug}/`);
    const live = fixtureRegistry({ live: true });
    assert.equal(courseHomeUrl(live, live.courses[0]), '/academy/claude-code-101/');
    assert.equal(courseHomeUrl(live, live.courses.at(-1)), `/academy/${FIXTURE_COURSE.slug}/`);
  });
  test('loadRegistry fails with every problem listed', () => {
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'learn-reg-'));
    fs.mkdirSync(path.join(dir, 'learn'));
    const r = clone();
    r.courses[0].final = 'x';
    r.courses[0].slug = 'media';
    fs.writeFileSync(path.join(dir, 'learn/courses.json'), JSON.stringify(r));
    assert.throws(() => loadRegistry(dir), (err) =>
      /invalid:\n {2}- /.test(err.message) && /final "x"/.test(err.message) && /"media" is reserved/.test(err.message));
    fs.writeFileSync(path.join(dir, 'learn/courses.json'), '{ not json');
    assert.throws(() => loadRegistry(dir), /could not be read/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
