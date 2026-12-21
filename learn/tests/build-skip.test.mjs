// Phase 3 in the build: the "On this page" section list, the skip bar,
// test-out only where a real quiz exists, the "Start here" check from
// baseline.json, and the empty-safe video slot with captions.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { LEGACY_RETIRED, preSwitchRegistry } from './helpers/pre-switch.mjs';
import { fixtureRoot, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';
import { buildOutputs } from '../build.mjs';
import { loadRegistry, defaultCourse, modulePagePath, validateRegistry, fragmentPath } from '../lib/registry.mjs';
import { parseFragment } from '../lib/fragment.mjs';
import { validateBaseline } from '../lib/baseline.mjs';
import { parseVtt, transcriptParagraphs } from '../lib/vtt.mjs';

// After the switch, the first course as it was (helpers/pre-switch.mjs).
const PRE_SWITCH = LEGACY_RETIRED ? preSwitchRegistry() : null;
const real = buildOutputs(REPO, PRE_SWITCH);
const reg = PRE_SWITCH || loadRegistry(REPO);
const course = defaultCourse(reg);
const FX = FIXTURE_COURSE.key;
const registryOf = (outputs) => {
  const win = {};
  new Function('window', outputs.get('web/academy/registry.js'))(win);
  return win.HAND_LEARN;
};
const editRegistry = (root, fn) => {
  const file = path.join(root, 'learn/courses.json');
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  fn(r, r.courses.find((c) => c.key === FX));
  fs.writeFileSync(file, JSON.stringify(r, null, 2));
};
const fxFile = (root, name) => path.join(root, `learn/content/${FX}/${name}`);

describe('section list and skip bar on every module page', () => {
  course.modules.forEach((mod) => {
    test(`${mod.key}: lists its sections in order, then the checkpoint`, () => {
      const html = real.get(modulePagePath(course, mod));
      const sections = parseFragment(fs.readFileSync(path.join(REPO, fragmentPath(course, mod)), 'utf8')).sections;
      const nav = /<nav class="section-list" aria-label="On this page" data-section-list>([\s\S]*?)<\/nav>/.exec(html);
      assert.ok(nav, 'section list');
      const links = [...nav[1].matchAll(/<a href="#([^"]+)" data-section-link="\1">/g)].map((m) => m[1]);
      assert.deepEqual(links, [...sections.map((s) => s.id), 'checkpoint']);
      assert.equal((html.match(/id="checkpoint"/g) || []).length, 1);
      for (const id of links) assert.ok(html.includes(`id="${id}"`), `#${id} exists`);
    });
    test(`${mod.key}: skip bar comes before the lesson body; jump only when testOut`, () => {
      const html = real.get(modulePagePath(course, mod));
      const bar = html.indexOf('data-skip-bar');
      assert.ok(bar > html.indexOf('<main id="main">') && bar < html.indexOf('<article class="lesson'));
      assert.ok(html.includes('<button class="btn btn--small btn--ghost" type="button" data-skip-module>Skip for now</button>'));
      assert.equal(html.includes('data-jump-checkpoint'), mod.testOut === true);
      assert.ok(html.indexOf('data-skip-bar') < html.indexOf('data-section-list'));
    });
  });
});

describe('test-out', () => {
  test('the real registry offers it on exactly the modules with two or more quiz questions', () => {
    for (const mod of course.modules) {
      const quizzes = parseFragment(fs.readFileSync(path.join(REPO, fragmentPath(course, mod)), 'utf8')).checkpoint.quizzes.length;
      assert.equal(typeof mod.testOut, 'boolean', `${mod.key} says testOut explicitly`);
      assert.equal(mod.testOut, quizzes >= 2, `${mod.key} has ${quizzes} quiz questions`);
    }
    assert.deepEqual(course.modules.filter((m) => m.testOut).map((m) => m.key), ['01-what-is-claude-code', '04-core-skills']);
  });
  test('the build fails when testOut is on a module with fewer than two quiz questions', (t) => {
    const root = fixtureRoot(t);
    editRegistry(root, (r, fx) => { fx.modules[1].testOut = true; });
    assert.throws(() => buildOutputs(root), /wrap-up\.html: testOut needs at least 2 quiz questions \(\.quiz-q\) for the owner door, found 0/);
  });
  test('testOut must be a boolean', () => {
    const r = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'));
    r.courses[0].modules[0].testOut = 'yes';
    assert.ok(validateRegistry(r).some((e) => /testOut must be true or false/.test(e)));
  });
  test('registry.js carries testOut per module', () => {
    const data = registryOf(real);
    assert.deepEqual(data.courses[0].modules.filter((m) => m.testOut).map((m) => m.key), ['01-what-is-claude-code', '04-core-skills']);
  });
  test('a fragment may not set its own id="checkpoint"', () => {
    const p = parseFragment('<div id="checkpoint" class="checkpoint" data-checkpoint></div>');
    assert.ok(p.errors.some((e) => /must not have an id/.test(e)));
    const q = parseFragment('<section data-pin id="checkpoint"><h2>x</h2></section><div class="checkpoint" data-checkpoint></div>');
    assert.ok(q.errors.some((e) => /kept for the checkpoint/.test(e)));
  });
});

describe('baseline.json', () => {
  const fxCourse = { key: FX, modules: FIXTURE_COURSE.modules };
  const good = () => JSON.parse(fs.readFileSync(path.join(REPO, 'learn/tests/fixtures/second-course/content/baseline.json'), 'utf8'));
  test('the fixture check is valid', () => assert.deepEqual(validateBaseline(good(), fxCourse), []));
  const cases = [
    ['not an object', () => [], /must be a JSON object/],
    ['no intro', (d) => { delete d.intro; return d; }, /intro is required/],
    ['no questions', (d) => { d.questions = []; return d; }, /non-empty list/],
    ['duplicate ids', (d) => { d.questions[1].id = 'b1'; return d; }, /question b1: id is used twice/],
    ['unknown module', (d) => { d.questions[0].module = 'nope'; return d; }, /module "nope" is not a module of fixture-course/],
    ['knows not an option', (d) => { d.questions[0].knows = 'z'; return d; }, /knows "z" is not one of its option values/],
    ['one option', (d) => { d.questions[0].options = [{ value: 'a', label: 'a' }]; return d; }, /at least two options/],
    ['bad id', (d) => { d.questions[0].id = 'has space'; return d; }, /id must be letters/],
    ['over 20 questions', (d) => {
      d.questions = Array.from({ length: 21 }, (_, i) => ({ ...d.questions[0], id: `q${i}` }));
      return d;
    }, /at most 20 questions \(found 21\)/],
  ];
  for (const [name, edit, re] of cases) {
    test(`refuses: ${name}`, () => {
      const errors = validateBaseline(edit(good()), fxCourse);
      assert.ok(errors.some((e) => re.test(e)), errors.join('; '));
    });
  }
  test('the build fails with the file\'s problems listed', (t) => {
    const root = fixtureRoot(t);
    const d = good();
    d.questions[0].module = 'nope';
    fs.writeFileSync(fxFile(root, 'baseline.json'), JSON.stringify(d));
    assert.throws(() => buildOutputs(root), /learn\/content\/fixture-course\/baseline\.json: question b1: module "nope"/);
  });
  test('baseline: true without the file fails; the file with baseline: false fails', (t) => {
    const root = fixtureRoot(t);
    fs.rmSync(fxFile(root, 'baseline.json'));
    assert.throws(() => buildOutputs(root), /baseline\.json: missing; course fixture-course has baseline: true/);
    const root2 = fixtureRoot(t);
    editRegistry(root2, (r, fx) => { fx.baseline = false; });
    assert.throws(() => buildOutputs(root2), /has baseline: false; set it to true/);
  });
  test('merged into registry.js and rendered on the course home as one short form', (t) => {
    const out = buildOutputs(fixtureRoot(t));
    const fx = registryOf(out).courses.find((c) => c.key === FX);
    assert.deepEqual(fx.baselineDef.questions.map((q) => [q.id, q.module, q.knows]), [['b1', 'start', 'a'], ['b2', 'wrap-up', 'yes']]);
    const home = out.get(`web/academy/${FX}/index.html`);
    assert.match(home, /<section class="baseline container" id="start-here" data-baseline>/);
    assert.equal((home.match(/<fieldset class="baseline__q">/g) || []).length, 2);
    assert.ok(home.includes('<input type="radio" name="b1" value="unsure"> Not sure yet'));
    assert.ok(home.includes('Your answers are visible to the HAND coach who supports you.'));
    assert.ok(home.indexOf('data-baseline') < home.indexOf('id="modules"'));
  });
  test('the live course (baseline: false) has no card and no baselineDef', () => {
    assert.doesNotMatch(real.get('web/academy/index.html'), /data-baseline/);
    assert.equal(registryOf(real).courses[0].baselineDef, null);
  });
});

describe('video slot', () => {
  const START = `web/academy/${FX}/start/index.html`;
  test('a module with a video and captions gets the player, captions and a transcript', (t) => {
    const out = buildOutputs(fixtureRoot(t));
    const html = out.get(START);
    const base = reg.media.base;
    assert.ok(html.includes(`<video controls preload="none" playsinline poster="${base}${FX}/fixture-intro.jpg" src="${base}${FX}/fixture-intro.mp4" data-video-player>`));
    assert.ok(html.includes(`<track kind="captions" src="/academy/media/${FX}/start.vtt" srclang="en" label="English" default>`));
    assert.match(html, /<details class="lesson-video__transcript">\s*<summary>Read the transcript<\/summary>\s*<p>Welcome to the fixture course\. Captions &amp; a transcript come from this file\.<\/p>/);
    assert.ok(html.indexOf('data-video') < html.indexOf('<article class="lesson'));
    assert.equal(out.get(`web/academy/media/${FX}/start.vtt`),
      fs.readFileSync(path.join(REPO, 'learn/tests/fixtures/second-course/content/start.vtt'), 'utf8'));
  });
  test('video: null emits nothing, byte for byte the same as no video key', (t) => {
    const out = buildOutputs(fixtureRoot(t));
    assert.doesNotMatch(out.get(`web/academy/${FX}/wrap-up/index.html`), /<video|lesson-video/);
    const root = fixtureRoot(t);
    editRegistry(root, (r, fx) => { delete fx.modules[1].video; });
    const page = buildOutputs(root).get(`web/academy/${FX}/wrap-up/index.html`);
    assert.equal(page.replace(/registry\.js\?v=[0-9a-f]{8}/, ''), out.get(`web/academy/${FX}/wrap-up/index.html`).replace(/registry\.js\?v=[0-9a-f]{8}/, ''));
    for (const [rel, html] of real) if (rel.endsWith('.html')) assert.doesNotMatch(html, /<video|lesson-video/, rel);
    assert.ok(![...real.keys()].some((k) => k.startsWith('web/academy/media/')));
  });
  test('a video without a captions file fails the build', (t) => {
    const root = fixtureRoot(t);
    fs.rmSync(fxFile(root, 'start.vtt'));
    assert.throws(() => buildOutputs(root), /start\.vtt: missing; module start has a video, and every video needs captions/);
  });
  test('a captions file that is not WebVTT fails the build', (t) => {
    const root = fixtureRoot(t);
    fs.writeFileSync(fxFile(root, 'start.vtt'), 'hello');
    assert.throws(() => buildOutputs(root), /start\.vtt: does not start with WEBVTT/);
  });
  test('a video needs media.base, an https URL ending in /', () => {
    const r = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'));
    r.courses[0].modules[0].video = 'intro';
    delete r.media;
    assert.ok(validateRegistry(r).some((e) => /needs media\.base/.test(e)));
    r.media = { base: 'http://example.com/x' };
    assert.ok(validateRegistry(r).some((e) => /media\.base must be an https URL ending in "\/"/.test(e)));
    r.courses[0].modules[0].video = 'Bad Id';
    assert.ok(validateRegistry(r).some((e) => /video must be null or an id/.test(e)));
  });
  test('the real registry points media at the public learn-media bucket', () => {
    assert.equal(reg.media.base, 'https://vconmgerblqbworcqkvr.supabase.co/storage/v1/object/public/learn-media/');
    assert.ok(course.modules.every((m) => m.video === null));
  });
  test('VTT reader: skips header, notes and cue ids; strips tags; joins into paragraphs', () => {
    const { cues, errors } = parseVtt('WEBVTT\n\nNOTE hi\n\n1\n00:00.000 --> 00:01.000\n<i>One</i> two.\n\n00:01.000 --> 00:02.000\nThree\nfour.\n');
    assert.deepEqual(errors, []);
    assert.deepEqual(cues, ['One two.', 'Three four.']);
    assert.deepEqual(transcriptParagraphs(cues), ['One two. Three four.']);
    const long = Array.from({ length: 12 }, () => 'One two three four five.');
    assert.equal(transcriptParagraphs(long).length, 2);
    assert.deepEqual(parseVtt('WEBVTT\n').errors, ['has no captions in it']);
  });
});
