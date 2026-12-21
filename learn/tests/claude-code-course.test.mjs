// Phase 5a-1: the rebuilt Claude Code course as a draft next to the live
// claude-code-101. Registry shape, the legacy map the switch will use, the
// watch-along links, achievements, generated "Complete Module NN" buttons,
// and the course rules (no model names, no prices) on new course content.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { LEGACY_RETIRED, preSwitchRegistry } from './helpers/pre-switch.mjs';
import { fixtureRoot } from './helpers/fixture-registry.mjs';
import { buildOutputs, numberCompleteButton } from '../build.mjs';
import { loadRegistry, validateRegistry, watchHref, fragmentPath, modulePagePath, moduleNumber } from '../lib/registry.mjs';
import { parseFragment } from '../lib/fragment.mjs';
import { validateAchievements, achievementsForBrowser } from '../lib/achievements.mjs';

// After the switch, the first course as it was (helpers/pre-switch.mjs).
const PRE_SWITCH = LEGACY_RETIRED ? preSwitchRegistry() : null;
const CC = 'claude-code';
const OLD = 'claude-code-101';
const reg = PRE_SWITCH || loadRegistry(REPO);
const course = reg.courses.find((c) => c.key === CC);
const real = buildOutputs(REPO, PRE_SWITCH);
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const clone = (v) => JSON.parse(JSON.stringify(v));
const registryOf = (outputs) => {
  const win = {};
  new Function('window', outputs.get('web/academy/registry.js'))(win);
  return win.HAND_LEARN;
};
const ORDER = ['start-here', 'setup', 'prompting', 'context', 'connectors', 'sovereign', 'skills', 'build-the-app', 'subagents', 'loop-engineering'];
const parsed = Object.fromEntries(course.modules.map((m) => [m.key, parseFragment(read(fragmentPath(course, m)))]));

describe('the claude-code course in the registry', () => {
  test('a draft with no doors, a baseline, a welcome and nine modules in order, loop-engineering last', () => {
    assert.equal(course.slug, CC);
    assert.equal(course.status, 'draft');
    assert.equal(course.doors, null);
    assert.equal(course.baseline, true);
    assert.equal(course.title, 'Build your first app with Claude Code');
    assert.equal(course.short, 'Claude Code');
    assert.equal(course.final, 'loop-engineering');
    assert.deepEqual(course.modules.map((m) => m.key), ORDER);
    for (const m of course.modules) assert.equal(m.video, null, m.key);
  });
  test('testOut exactly where the checkpoint has two or more quiz questions', () => {
    for (const m of course.modules) {
      assert.equal(m.testOut, parsed[m.key].checkpoint.quizzes.length >= 2, m.key);
    }
  });
  test('nothing changes for today\'s learners: the old course stays live and the default, /academy/ is its home', () => {
    const old = reg.courses.find((c) => c.key === OLD);
    assert.equal(old.status, 'live');
    assert.equal(old.legacyFlatUrls, true);
    assert.equal(reg.defaultCourse, OLD);
    assert.equal(reg.legacyDefaultCourse, OLD);
    const home = real.get('web/academy/index.html');
    assert.match(home, /data-page="home" data-course="claude-code-101"/);
    assert.doesNotMatch(home, /data-page="picker"/);
    assert.doesNotMatch(home, /\/academy\/claude-code\//);
  });
});

describe('legacy map (for the later switch)', () => {
  const fixture = JSON.parse(read('learn/tests/fixtures/legacy-anchors.json'));
  const where = new Map();
  for (const [key, p] of Object.entries(parsed)) for (const s of p.sections) where.set(s.id, key);
  const { lessons, anchors } = course.legacy;

  test('names the old course, and maps every old lesson to a module of this one', () => {
    assert.equal(course.legacy.course, OLD);
    const old = reg.courses.find((c) => c.key === course.legacy.course);
    assert.ok(old);
    assert.deepEqual(Object.keys(lessons), old.modules.map((m) => m.key));
    for (const to of Object.values(lessons)) assert.ok(ORDER.includes(to), to);
    for (const to of Object.values(anchors)) assert.ok(ORDER.includes(to), to);
  });
  test('every one of the 49 old section ids is in the module anchors[id] ?? lessons[old lesson] names', () => {
    let n = 0;
    for (const [lesson, ids] of Object.entries(fixture.modules)) {
      for (const id of ids) {
        n++;
        assert.ok(where.has(id), `${id} is missing from the new course`);
        assert.equal(where.get(id), anchors[id] ?? lessons[lesson], `${id} (was ${lesson})`);
      }
    }
    assert.equal(n, 49);
  });
  test('anchors only lists ids that moved away from their lesson\'s module', () => {
    const oldLesson = new Map();
    for (const [lesson, ids] of Object.entries(fixture.modules)) for (const id of ids) oldLesson.set(id, lesson);
    for (const [id, to] of Object.entries(anchors)) {
      assert.ok(oldLesson.has(id), `${id} is not an old section id`);
      assert.notEqual(to, lessons[oldLesson.get(id)], `${id} needs no anchor entry`);
    }
  });
  test('the registry check catches a broken legacy block', () => {
    const bad = (edit) => {
      const r = clone(reg);
      edit(r.courses.find((c) => c.key === CC).legacy);
      return validateRegistry(r).join('\n');
    };
    assert.deepEqual(validateRegistry(clone(reg)), []);
    assert.match(bad((l) => { l.course = 'nope'; }), /course must name another course/);
    assert.match(bad((l) => { l.course = CC; }), /course must name another course/);
    assert.match(bad((l) => { l.lessons['02-set-up'] = 'install'; }), /lessons\.02-set-up is "install", not a module of claude-code/);
    assert.match(bad((l) => { delete l.lessons['08-level-up']; }), /no entry for claude-code-101 module 08-level-up/);
    assert.match(bad((l) => { l.lessons['09-extra'] = 'setup'; }), /lessons\.09-extra is not a module of claude-code-101/);
    assert.match(bad((l) => { l.anchors['claude-md'] = 'nowhere'; }), /anchors\.claude-md is "nowhere"/);
    assert.match(bad((l) => { l.anchors['Bad Id'] = 'context'; }), /"Bad Id" is not a section id/);
  });
});

describe('watch-along links', () => {
  test('modules with a chapter carry watch; the fragment links to the same place', () => {
    // Every numbered module links its chapter, or says in the registry why
    // the video has none (watchNone); the welcome needs neither.
    for (const m of course.modules.slice(1)) {
      assert.ok(m.watch || m.watchNone, `${m.key}: watch or watchNone`);
      assert.ok(!(m.watch && m.watchNone), `${m.key}: not both`);
    }
    for (const m of course.modules.filter((x) => x.watchNone)) {
      assert.match(m.watchNone, /\w+ \w+ \w+/, `${m.key}: a reason in words`);
      assert.doesNotMatch(read(fragmentPath(course, m)), /youtube\.com\/watch/, `${m.key} links no chapter`);
    }
    for (const m of course.modules.filter((x) => x.watch)) {
      assert.equal(m.watch.label, 'AI LABS: Claude Code tutorial');
      const href = watchHref(m.watch).replace(/&/g, '&amp;');
      assert.ok(read(fragmentPath(course, m)).includes(`href="${href}"`), m.key);
      assert.ok(real.get(modulePagePath(course, m)).includes(`href="${href}"`), m.key);
    }
    assert.equal(watchHref({ url: 'https://www.youtube.com/watch?v=Cm-aOd5qSyY', seconds: 852 }),
      'https://www.youtube.com/watch?v=Cm-aOd5qSyY&t=852s');
  });
  test('the registry check rejects a bad watch', () => {
    const bad = (watch) => {
      const r = clone(reg);
      r.courses.find((c) => c.key === CC).modules[1].watch = watch;
      return validateRegistry(r).join('\n');
    };
    assert.match(bad({ label: 'x', url: 'http://example.com/v', seconds: 1 }), /watch\.url must be an https URL/);
    assert.match(bad({ label: 'x', url: 'https://example.com/v', seconds: -1 }), /watch\.seconds/);
    assert.match(bad({ label: 'x', url: 'https://example.com/v', seconds: 1.5 }), /watch\.seconds/);
    assert.match(bad({ label: '', url: 'https://example.com/v', seconds: 1 }), /watch\.label is required/);
    assert.match(bad('https://example.com'), /watch must be/);
    const noReason = (edit) => {
      const r = clone(reg);
      edit(r.courses.find((c) => c.key === CC).modules);
      return validateRegistry(r).join('\n');
    };
    assert.match(noReason((ms) => { delete ms.find((m) => m.key === 'sovereign').watchNone; }),
      /module sovereign: the other modules link a chapter of the video; give this one watch, or watchNone/);
    assert.match(noReason((ms) => { ms.find((m) => m.key === 'sovereign').watchNone = ' '; }), /watchNone must be the reason/);
    assert.match(noReason((ms) => { ms.find((m) => m.key === 'context').watchNone = 'x y z'; }), /context: has both watch and watchNone/);
    assert.equal(noReason((ms) => { delete ms[0].watchNone; }), '', 'the welcome needs neither');
  });
  test('the build fails when the registry and the fragment disagree', (t) => {
    const root = fixtureRoot(t);
    const file = path.join(root, 'learn/courses.json');
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    r.courses.find((c) => c.key === CC).modules.find((m) => m.key === 'context').watch.seconds = 485;
    fs.writeFileSync(file, JSON.stringify(r));
    assert.throws(() => buildOutputs(root), /context\.html: has no link to https:\/\/www\.youtube\.com\/watch\?v=Cm-aOd5qSyY&t=485s/);
  });
});

describe('achievements.json', () => {
  const def = JSON.parse(read('learn/content/claude-code/achievements.json'));
  test('is valid, and merged into registry.js per module in course order', () => {
    assert.deepEqual(validateAchievements(def, course), []);
    const data = registryOf(real).courses.find((c) => c.key === CC);
    const merged = Object.fromEntries(data.modules.filter((m) => m.achievements).map((m) => [m.key, m.achievements]));
    assert.deepEqual(merged, achievementsForBrowser(def, course));
    assert.deepEqual(Object.keys(merged), ORDER.filter((k) => def[k]));
    assert.ok(data.modules.every((m) => !m.achievements || m.achievements.length));
    // local-audit has its own (Phase 6a); the course from before has none.
    assert.ok(registryOf(real).courses.filter((c) => ![CC, 'local-audit', 'marketing-basics', 'marketing-pro'].includes(c.key)).every((c) => c.modules.every((m) => !m.achievements)));
  });
  test('subagents has the built-in helper one', () => {
    assert.ok(def.subagents.some((a) => a.key === 'used-built-in-helper' && /Explore/.test(a.how) && /read-only/.test(a.how)));
  });
  test('the check: real module keys, unique keys per course, 1 to 5 per module, short strings', () => {
    const ok = { setup: [{ key: 'a', title: 'A', how: 'Did a.' }] };
    assert.deepEqual(validateAchievements(ok, course), []);
    const errs = (d) => validateAchievements(d, course).join('\n');
    assert.match(errs({ nope: ok.setup }), /"nope" is not a module of claude-code/);
    assert.match(errs({ setup: [] }), /1 to 5/);
    assert.match(errs({ setup: Array.from({ length: 6 }, (_, i) => ({ key: `k${i}`, title: 'T', how: 'H' })) }), /1 to 5/);
    assert.match(errs({ setup: ok.setup, context: ok.setup }), /key is used twice/);
    assert.match(errs({ setup: [{ key: 'Bad_Key', title: 'T', how: 'H' }] }), /key must be lowercase/);
    assert.match(errs({ setup: [{ key: 'a', title: 'T'.repeat(61), how: 'H' }] }), /title is required, 60/);
    assert.match(errs({ setup: [{ key: 'a', title: 'T', how: '' }] }), /how is required/);
    assert.match(errs({ setup: [{ key: 'a', title: 'T', how: 'H', extra: 1 }] }), /unknown field "extra"/);
    assert.match(errs([]), /must be a JSON object/);
  });
  test('a bad achievements.json fails the build', (t) => {
    const root = fixtureRoot(t);
    fs.writeFileSync(path.join(root, 'learn/content/claude-code/achievements.json'), '{"setup": []}');
    assert.throws(() => buildOutputs(root), /achievements\.json: setup: must be a list of 1 to 5/);
  });
});

describe('the checkpoint button names the module by its place', () => {
  test('"Complete this module" becomes "Complete Module N" in the page ("Finish the welcome" on the first); the fragment keeps no number', () => {
    course.modules.forEach((m, i) => {
      const frag = read(fragmentPath(course, m));
      assert.doesNotMatch(frag, /Complete Module \d/, m.key);
      const page = real.get(modulePagePath(course, m));
      if (m.key === course.final) {
        assert.match(page, /data-check type="button">Graduate</);
      } else {
        const words = i === 0 ? 'Finish the welcome' : `Complete Module ${moduleNumber(i)}`;
        assert.match(page, new RegExp(`data-check type="button">${words}<`), m.key);
        assert.doesNotMatch(page, /Complete this module/, m.key);
      }
    });
  });
  test('numberCompleteButton only touches the data-check button', () => {
    const html = '<p>Complete this module</p><button class="btn" data-check type="button">Complete this module</button><button data-checkpoint>Complete this module</button>';
    assert.equal(numberCompleteButton(html, 4),
      '<p>Complete this module</p><button class="btn" data-check type="button">Complete Module 4</button><button data-checkpoint>Complete this module</button>');
    assert.equal(numberCompleteButton('<button data-check>Complete this module 🚀</button>', 0), '<button data-check>Finish the welcome 🚀</button>');
  });
});

describe('the new course pages', () => {
  test('home, context and build-the-app carry the section list, skip bar, test-out link and watch link', () => {
    const home = real.get('web/academy/claude-code/index.html');
    assert.match(home, /data-page="home" data-course="claude-code"/);
    assert.match(home, /<section class="baseline container" id="start-here" data-baseline>/);
    for (const key of ['context', 'build-the-app']) {
      const page = real.get(`web/academy/claude-code/${key}/index.html`);
      assert.match(page, /<nav class="section-list"/, key);
      assert.match(page, /data-skip-bar/, key);
      assert.match(page, /href="#checkpoint" data-jump-checkpoint>Jump to the checkpoint</, key);
      assert.match(page, /href="https:\/\/www\.youtube\.com\/watch\?v=Cm-aOd5qSyY&amp;t=\d+s"/, key);
    }
  });
  test('no door script, chip or picker (the course has no doors)', () => {
    for (const [rel, html] of real) {
      if (rel.startsWith('web/academy/claude-code/') && rel.endsWith('.html')) {
        assert.doesNotMatch(html, /data-door|door-chip|door-picker/, rel);
      }
    }
  });
});

// Course rules for every course written for the engine (the legacy course
// is frozen until it is retired): no named AI model or version, no prices.
const MODEL = /\b(?:Opus|Sonnet|Haiku|Fable|GPT-?\d|Gemini|Llama|Mistral|claude-(?:opus|sonnet|haiku|fable|\d))\b|\bClaude \d/i;
const PRICE = /[$€£¥]\s?\d/;
// Exact phrases that quote someone else's price rather than state one. Each
// must still be in its file, so a stale entry fails.
// Made-up amounts in worked examples (not a real price that can go stale).
const QUOTED_PRICES = {
  'learn/content/marketing-basics/who-and-why.html': ['Haircuts for $25'],
  'learn/content/marketing-basics/paying-for-attention.html': ['brings in $40', 'spend $40 to win one', 'Spend up to $150'],
};
describe('no model names and no prices in new course content', () => {
  const nonLegacy = reg.courses.filter((c) => !c.legacyFlatUrls);
  test('every file of a non-legacy course', () => {
    assert.ok(nonLegacy.some((c) => c.key === CC));
    assert.deepEqual(Object.keys(QUOTED_PRICES).filter((rel) => rel.startsWith(`learn/content/${CC}/`)), [],
      'the claude-code course quotes no prices at all');
    for (const c of nonLegacy) {
      const dir = path.join(REPO, 'learn/content', c.key);
      const files = fs.readdirSync(dir).flatMap((f) => (fs.statSync(path.join(dir, f)).isDirectory()
        ? fs.readdirSync(path.join(dir, f)).map((g) => `${f}/${g}`) : [f]));
      for (const f of files) {
        const rel = `learn/content/${c.key}/${f}`;
        let text = read(rel);
        assert.doesNotMatch(text, MODEL, `${rel} names a model`);
        for (const phrase of QUOTED_PRICES[rel] || []) {
          assert.ok(text.includes(phrase), `${rel} no longer has "${phrase}": drop it from QUOTED_PRICES`);
          text = text.split(phrase).join('');
        }
        assert.doesNotMatch(text, PRICE, `${rel} states a price`);
      }
    }
  });
  test('the patterns catch what they should', () => {
    for (const s of ['Switch to Opus for this', 'use sonnet', 'GPT-4 said', 'claude-opus-4', 'Claude 3 can']) assert.match(s, MODEL, s);
    for (const s of ['Claude Code', 'Claude can read files', 'the claude-code course']) assert.doesNotMatch(s, MODEL, s);
    for (const s of ['$10 a year', '£5', '€ 20']) assert.match(s, PRICE, s);
    for (const s of ['$HOME', 'costs money', '$PATH']) assert.doesNotMatch(s, PRICE, s);
  });
});
