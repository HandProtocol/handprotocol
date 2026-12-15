// learn/build.mjs with more than one course, using the fixture course
// (fixtures/second-course). A draft builds but is not listed; two live
// courses turn /learn/ into a picker; one live course leaves /learn/ as
// that course's home, byte for byte.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { LEGACY_RETIRED, preSwitchRegistry } from './helpers/pre-switch.mjs';
import { fixtureRoot, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';
import { buildOutputs } from '../build.mjs';

// After the switch, the first course as it was (helpers/pre-switch.mjs).
const PRE_SWITCH = LEGACY_RETIRED ? preSwitchRegistry() : null;
const real = buildOutputs(REPO, PRE_SWITCH);
const FX = FIXTURE_COURSE.key;
const registryOf = (outputs) => {
  const win = {};
  new Function('window', outputs.get('web/learn/registry.js'))(win);
  return win.HAND_LEARN;
};
const hrefs = (html, re) => [...html.matchAll(re)].map((m) => m[1]);

describe('a draft second course', () => {
  test('builds its home and modules under its slug, each naming the course', (t) => {
    const out = buildOutputs(fixtureRoot(t));
    const home = out.get(`web/learn/${FX}/index.html`);
    assert.ok(home, 'course home');
    assert.match(home, new RegExp(`<body data-page="home" data-course="${FX}">`));
    FIXTURE_COURSE.modules.forEach((m, i) => {
      const page = out.get(`web/learn/${FX}/${m.key}/index.html`);
      // The first module of a course with doors carries the door picker.
      const cls = i === 0 ? ' class="has-door-picker"' : '';
      // Every lesson after the welcome carries the account wall (koH 2026-12-12).
      const gated = i > 0 ? ' data-gated' : '';
      assert.match(page, new RegExp(`<body${cls} data-lesson="${m.key}" data-course="${FX}"${gated}>`));
    });
    const first = out.get(`web/learn/${FX}/start/index.html`);
    assert.ok(first.includes(`<a class="nav__link" href="/learn/${FX}/">Course home</a>`));
    assert.ok(first.includes(`<a href="/learn/${FX}/" class="lesson-nav--prev">`));
    const last = out.get(`web/learn/${FX}/wrap-up/index.html`);
    assert.ok(last.includes(`<a href="/learn/${FX}/" class="lesson-nav--next">`));
    // The first module is the welcome; the second is Module 1 of 1.
    assert.ok(last.includes('<span>Module 1 of 1 · Final module</span>'));
    assert.ok(first.includes('<span>Welcome</span>'));
    assert.ok(home.includes(`data-resume-link href="/learn/${FX}/start/"`));
  });

  test('is not listed: /learn/ stays the live course home, identical to the real build', (t) => {
    const out = buildOutputs(fixtureRoot(t));
    for (const [rel, content] of real) {
      // Both list every built course, drafts too.
      if (rel === 'web/learn/registry.js' || rel === 'netlify/functions/_learn-lessons.json') continue;
      const want = content.replace(/registry\.js\?v=[0-9a-f]{8}/, '');
      assert.equal(out.get(rel).replace(/registry\.js\?v=[0-9a-f]{8}/, ''), want, rel);
    }
    assert.doesNotMatch(out.get('web/learn/index.html'), /data-course-card|fixture-course/);
  });

  test('registry.js carries it as a draft, with doors, baseline and home', (t) => {
    const data = registryOf(buildOutputs(fixtureRoot(t)));
    const fx = data.courses.find((c) => c.key === FX);
    assert.equal(fx.status, 'draft');
    assert.equal(fx.home, `/learn/${FX}/`);
    assert.equal(fx.baseline, true);
    assert.deepEqual(fx.doors.map((d) => d.key), ['owner', 'helper']);
    assert.deepEqual(fx.modules.map((m) => m.url), [`/learn/${FX}/start/`, `/learn/${FX}/wrap-up/`]);
    const main = data.courses.find((c) => c.key === data.defaultCourse);
    assert.equal(main.home, '/learn/');
    assert.equal(data.legacyDefaultCourse, 'claude-code-101');
  });

  test('a course without home.html fails the build', (t) => {
    const root = fixtureRoot(t);
    fs.rmSync(path.join(root, `learn/content/${FX}/home.html`));
    assert.throws(() => buildOutputs(root), new RegExp(`learn/content/${FX}/home.html: .*could not|ENOENT|no such file`));
  });
});

describe('two live courses', () => {
  test('/learn/ becomes a picker listing both, in registry order', (t) => {
    const out = buildOutputs(fixtureRoot(t, { live: true }));
    const picker = out.get('web/learn/index.html');
    assert.match(picker, /<body data-page="picker">/);
    assert.deepEqual(hrefs(picker, /data-course-card="[^"]+" href="([^"]+)"/g), ['/learn/claude-code-101/', `/learn/${FX}/`]);
    assert.doesNotMatch(picker, /data-auth-card|data-lesson=/);
    assert.ok(!/—/.test(picker), 'no em dashes in picker copy');
  });

  test('the first course moves its home to /learn/<slug>/ and its lessons link there', (t) => {
    const out = buildOutputs(fixtureRoot(t, { live: true }));
    const home = out.get('web/learn/claude-code-101/index.html');
    assert.match(home, /<body data-page="home" data-course="claude-code-101">/);
    const lesson = out.get('web/learn/00-welcome/index.html');
    assert.ok(lesson.includes('<a class="nav__link" href="/learn/claude-code-101/">Course home</a>'));
    assert.ok(lesson.includes('<a href="/learn/claude-code-101/" class="lesson-nav--prev">'));
    const data = registryOf(out);
    assert.equal(data.courses[0].home, '/learn/claude-code-101/');
  });

  test('pages: every module + home for each real course, two + home for the fixture, picker, review, coach, join, join/stop, numbers, terms, about, not-found', (t) => {
    const root = fixtureRoot(t, { live: true });
    const out = buildOutputs(root);
    const pages = [...out.keys()].filter((k) => k.endsWith('.html'));
    const built = JSON.parse(fs.readFileSync(path.join(root, 'learn/courses.json'), 'utf8')).courses.filter((c) => c.status !== 'retired');
    assert.deepEqual(built.map((c) => c.modules.length), [9, 9, 10, 9, 15, 1, 1, 2], 'claude-code-101, local-audit, claude-code (with sovereign), marketing-basics, marketing-pro, ai-basics, design, fixture');
    assert.equal(pages.length, built.reduce((n, c) => n + c.modules.length + 1, 0) + 9);
    assert.ok(out.has('web/learn/404.html'));
  });
});
