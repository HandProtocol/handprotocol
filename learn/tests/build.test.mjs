// learn/build.mjs: built pages match the hand-written ones at the legacy
// commit except for a declared list of differences; --check catches stale,
// missing and orphaned output; every legacy pin anchor survives.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO } from './helpers/fake-backend.mjs';
import { LEGACY_RETIRED, preSwitchRegistry } from './helpers/pre-switch.mjs';
import { buildOutputs, checkOutputs, writeOutputs, stamp, parseHome } from '../build.mjs';
import { loadRegistry, defaultCourse, moduleNumber, moduleName, numberedCount, moduleUrl, modulePagePath, builtCourses, courseHomePath } from '../lib/registry.mjs';
import { LEGACY_REF, gitShow } from '../lib/legacy.mjs';
import { LOOK_KEY, LOOK_BAR } from '../lib/templates.mjs';
import { sliceArticle, COPY_FIXES } from '../scripts/extract-legacy.mjs';

// The first course's pages, as built before the switch (helpers/pre-switch.mjs):
// after it these are the pages the old URLs used to serve.
const reg = LEGACY_RETIRED ? preSwitchRegistry() : loadRegistry(REPO);
const outputs = buildOutputs(REPO, LEGACY_RETIRED ? reg : null);
const course = defaultCourse(reg);
const norm = (s) => s.replace(/\s+/g, ' ').trim();
// The hand-written pages lived in web/learn and named the site HAND Learn. The
// move to /academy/ and the new name (koH 2026-12-16) are undone here, in one place.
const MOVED = (s) => s.replace(/(["'(])\/learn\//g, '$1/academy/').replace(/HAND Learn/g, 'HAND Academy');
const legacy = (rel) => MOVED(gitShow(REPO, LEGACY_REF, rel.replace(/^web\/academy\//, 'web/learn/')));

const CHECKPOINT_ID = / id="checkpoint"(?= class="checkpoint" data-checkpoint>)/g;

// The design round (fix/learn-design): head tags, chrome markup and the
// controls the build now puts in the page instead of learn.js.
export const IN_ARTICLE = [
  /\n\s*<nav class="section-rail"[\s\S]*?<\/nav>/g,
  /\n\s*<div class="section-tools" data-section-tools>[\s\S]*?\n\s*<\/div>/g,
  / data-label="[^"]*"/g,
  / class="term-table__head"/g,
  /\s*<label class="quiz-q__unsure">[\s\S]*?<\/label>/g,
];
const DESIGN_ROUND = [
  { what: 'head: boot script (no-js, signed-in), color-scheme, canonical, share tags',
    strip: /\n {2}<script>\(function\(d(,w)?\)[^\n]*<\/script>|\n {2}<meta name="color-scheme"[^\n]*|\n {2}<link rel="canonical"[^\n]*|\n {2}<meta property="og:[^\n]*|\n {2}<meta name="twitter:card"[^\n]*/g },
  { what: 'head: <html class="no-js">, titles under 60 and descriptions of 50 to 160 characters, font weights trimmed to the ones used',
    mask: /<html lang="en"( class="no-js")?>|<title>[^<]*<\/title>|<meta name="description" content="[^"]*">|<link href="https:\/\/fonts\.googleapis\.com\/css2[^"]*" rel="stylesheet">/g },
  { what: 'landmarks are named; crumbs are a nav naming the course; meta row icons are SVG, not emoji',
    mask: /<nav class="nav"( aria-label="Site")?>|<div class="lesson-header__crumbs">[\s\S]*?<\/div>|<nav class="lesson-header__crumbs"[\s\S]*?<\/nav>|<span>(⏱ |<svg[\s\S]*?<\/svg>)[^<]*<\/span>|<span>(📌 |🧑‍🏫 )?(Everything you pinned, in one place|Who's where, who's stuck, who needs a nudge)<\/span>/g },
  { what: 'the stuck dialog is a <dialog>; the stuck-done copy has no emoji',
    mask: /<div class="modal-backdrop" data-stuck-modal>[\s\S]*?<\/div>\s*<\/div>\s*<\/div>|<dialog class="modal"[\s\S]*?<\/dialog>/g },
  { what: 'built-in controls and the rail inside the article',
    strip: new RegExp(IN_ARTICLE.map((r) => r.source).join('|'), 'g') },
  { what: 'course home: hero picture, meta list, auth card and coach chrome without inline styles, review lede class, loading note',
    mask: /<main id="main">(?=\s*<header class="hero)[\s\S]*?<\/main>|<main id="main">(?=[\s\S]{0,800}<h1>My review list<\/h1>)[\s\S]*?<\/main>|<main id="main" data-coach>[\s\S]*?<\/main>/g },
];

// The renumbering (founder, December 2026: "8 modules with a welcome intro"):
// the welcome has no number and its button reads "Finish the welcome"; the
// rest lose the leading zero; prose counts the numbered modules. Applied to
// the hand-written page's side; the fragments now hold {{module:<key>}} tokens.
export const RENUMBER = (s) => s
  .replace(/Complete Module 00/g, 'Finish the welcome')
  .replace(/\bModule 0(\d)/g, 'Module $1')
  .replace(/a programmer in nine\s+modules/, 'a programmer in eight modules');

// Every way a built page may differ from the hand-written page at LEGACY_REF.
// Each entry: what it is, and how the comparison neutralises it.
export const DECLARED_DIFFERENCES = [
  { what: 'asset tags: stylesheet and scripts carry ?v=<sha256 prefix>; registry.js and learn-core.js load before learn.js',
    mask: /<link rel="stylesheet" href="\/academy\/style\.css(\?v=[0-9a-f]{8})?">|<script src="\/academy\/[a-z-]+\.js(\?v=[0-9a-f]{8})?" defer><\/script>/g },
  { what: 'lesson nav is generated: same links and labels, titles are the full module titles',
    mask: /<nav class="lesson-nav"[^>]*>[\s\S]*?<\/nav>/g },
  { what: 'page titles use " · " (or ": " on the home page) instead of an em dash',
    fix: [[' — HAND Academy</title>', ' · HAND Academy</title>'], ['<title>HAND Academy — ', '<title>HAND Academy: ']] },
  { what: 'chrome and home copy: em dashes rewritten (registry strings, stuck modal, home prose)',
    fix: COPY_FIXES },
  { what: 'auth card, review intro and coach footer copy: em dashes rewritten',
    fix: [
      ['Just for this course — don\'t reuse', 'Just for this course. Don\'t reuse'],
      ['Start learning — it\'s free', 'Start learning, it\'s free'],
      ['team@handprotocol.org</a> — a human will', 'team@handprotocol.org</a>. A human will'],
      ['pinned while learning — the "I sort of get it" list', 'pinned while learning: the "I sort of get it" list'],
      ['Internal — do not share this page', '<a href="/academy/review/">My review list</a>'],
    ] },
  { what: 'footer polish (2026-12-12): the dots between footer links are spans that step aside on a phone, and the first group\'s words are spans of their own',
    strip: / class="footer__group"|<span class="footer__sep" aria-hidden="true">(?= · <\/span>)|(?<=<span class="footer__sep" aria-hidden="true"> · )<\/span>|<span>(?=(?:HAND Protocol|Austin, TX)<\/span>)|(?<=<span>(?:HAND Protocol|Austin, TX))<\/span>/g },
  { what: 'M8: the course home footer links the open numbers page',
    strip: / · <a href="\/academy\/numbers\/">Open numbers<\/a>/g },
  { what: '2026-12-11: every footer links How these lessons are made and Terms and privacy',
    strip: /\n {6}<span><a href="\/academy\/about\/">How these lessons are made<\/a> · <a href="\/academy\/terms\/">Terms and privacy<\/a><\/span>/g },
  { what: '2026-12-11: the unticked "share how long I spend on each part" box at sign-up and on the learner\'s own pages',
    strip: /\n[ \t]*<div class="share-choice" data-share-choice>[\s\S]*?\n {6}<\/div>(?=\n)|\n[ \t]*<div class="field field--check">[\s\S]*?<\/p>\n[ \t]*<\/div>/g },
  { what: 'coach password hint removed (Phase 0, already on this branch)',
    fix: [['<p class="field__hint">Same operator credentials as the demos portfolio, unless a dedicated LEARN_COACH_PASSWORD is set.</p>', '']] },
  { what: 'coach summary is a <dl class="key-value"> instead of a stat-tile grid',
    fix: [['<div class="coach-summary" data-coach-summary></div>', '<dl class="key-value" data-coach-summary></dl>']] },
  { what: 'lesson and course-home pages name their course on <body> (data-course, Phase 2)',
    strip: / data-course="[a-z0-9-]+"(?=[^<]*>)/g },
  { what: 'skip bar and "On this page" section list between the lesson header and the lesson body (Phase 3)',
    strip: /\n    <div class="lesson-tools container container--doc">[\s\S]*?\n    <\/div>\n/g },
  { what: 'the checkpoint element carries id="checkpoint" for the section list and test-out (Phase 3)',
    strip: CHECKPOINT_ID },
  ...DESIGN_ROUND,
  { what: 'renumbering: the welcome has no number, Module 1 to 8 have no leading zero, "eight modules"',
    transform: RENUMBER },
  { what: 'round 4: each quiz item is a fieldset with a legend (undone by UNSHAPE) and has an "I\'m not sure" choice (stripped with the in-article controls)' },
  { what: 'second design round: fonts are self-hosted (the Google preconnects and stylesheet give way to one preload of Inter) and the logo loads at low priority',
    strip: /\n {2}<link rel="preconnect" href="https:\/\/fonts\.g[^\n]*|\n {2}<link href="https:\/\/fonts\.googleapis\.com[^\n]*|\n {2}<link rel="preload" href="\/academy\/fonts\/[^\n]*| fetchpriority="low"/g },
  { what: 'third design round: the skip bar, rail and lesson sit in one .lesson-body box, so the rail starts level with the first content under the title',
    strip: /\n {4}<div class="lesson-body">|\n {4}<\/div>(?=\n {2}<\/main>)/g },
  { what: 'third design round: the nav logo is the same mark resized to the sizes it is drawn at (60 and 90px WebP) instead of the 512px PNG',
    fix: [['<img src="/assets/logo.png" alt=""', '<img src="/academy/img/logo-60.webp" srcset="/academy/img/logo-60.webp 2x, /academy/img/logo-90.webp 3x" alt=""']] },
  { what: 'the name (koH 2026-12-12): the nav mark reads "HAND Academy"',
    fix: [['<span>HAND<span class="nav__logo-suffix">·learn</span></span>', '<span>HAND Academy</span>']] },
  { what: 'visit alerts (koH 2026-12-12): every Learn page loads the anonymous visit beacon',
    strip: /\n {2}<script defer src="\/assets\/visit-beacon\.js(?:\?v=2)?"><\/script>/g },
  { what: 'Ask HAND (2026-12-15): every lesson loads the site\'s Ask HAND bubble, for readers with no account',
    strip: /\n {2}<script defer src="\/assets\/feedback-widget\.js[^>]*><\/script>/g },
  { what: 'home conversion (koH 2026-12-12): every footer links back to HAND\'s support for builders',
    strip: /\n {6}<span>Building something for your community\? <a href="\/reciprocates\/">Tell us about it<\/a><\/span>/g },
  { what: 'home conversion (koH 2026-12-12): the course home hero has "Start reading now" and "Create a free account", and says no account is needed to read',
    strip: /\n {6}<div class="hero__actions">[\s\S]*?\n {6}<\/div>\n {6}<p class="hero__open-note">[^<]*<\/p>/g },
  { what: 'lesson accounts (koH 2026-12-12): every lesson after the welcome shows an account wall to a signed-out reader (the lessons stay open source on GitHub)',
    strip: /\n {4}<section class="lesson-wall[\s\S]*?\n {4}<\/section>| data-gated(?=>)/g },
  { what: 'home conversion (koH 2026-12-12): the passcode hint gives the rule up front; a lost passcode goes to hand@ (watched), not team@; sign-up lists "on my own" first',
    strip: /<p class="field__hint">Just for this course[^<]*<\/p>|\n[ \t]*Forgot your passcode\?[\s\S]*?(?=\n[ \t]*<\/p>)|\n[ \t]*<option value="(?:guided|solo)">[^<]*<\/option>/g },
  { what: 'one look for all training (koH 2026-12-22): playful is the default look, so the theme-color meta holds its ground colour and sits above the head script, which sets it for the hand look',
    strip: /\n {2}<meta name="theme-color" content="#[0-9A-Fa-f]{6}">/g },
];

// The help switch (M2b): a promise of human help is in the page twice, the
// open version (hidden as built) and the paused one. Undone on the built
// side: the paused versions go, the open ones lose their marks. The open
// welcome text no longer promises a reply time (HELP_TEXT_FIXES).
export const UNSWITCH = (s) => s
  .replace(/\n?[ \t]*<([a-z]+)\b[^>]*\sdata-help="paused"[^>]*>[\s\S]*?<\/\1>/g, '')
  .replace(/ data-help="open" hidden/g, '');
export const HELP_TEXT_FIXES = [
  ['Someone will reach out — usually the same day.', 'They read it and get back to you.'],
];
const helpFixed = (s) => HELP_TEXT_FIXES.reduce((acc, [a, b]) => acc.split(a).join(b), s);

// Round 4 (accessibility floor): every quiz item is a <fieldset> whose
// <legend> is the question. Undone on the built side before comparing.
export const UNSHAPE = (s) => s
  .replace(/<fieldset class="quiz-q"/g, '<div class="quiz-q"').replace(/<\/fieldset>/g, '</div>')
  .replace(/<legend class="quiz-q__text">([\s\S]*?)<\/legend>/g, '<p class="quiz-q__text">$1</p>');

function comparable(html, applyFixes) {
  let s = applyFixes ? helpFixed(html) : UNSWITCH(UNSHAPE(html));
  for (const d of DECLARED_DIFFERENCES) if (d.strip) s = s.replace(d.strip, '');
  for (const d of DECLARED_DIFFERENCES) if (d.mask) s = s.replace(d.mask, '[masked]');
  s = norm(s).replace(/(\[masked\] ?)+/g, '[masked] ');
  if (applyFixes) {
    for (const d of DECLARED_DIFFERENCES) if (d.transform) s = norm(d.transform(s));
    for (const d of DECLARED_DIFFERENCES) {
      for (const [before, after] of d.fix || []) s = s.split(norm(before)).join(norm(after));
    }
  }
  return s.replace(/ {2,}/g, ' ');
}

function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `at ${i}:\n  legacy: …${a.slice(Math.max(0, i - 60), i + 80)}\n  built:  …${b.slice(Math.max(0, i - 60), i + 80)}`;
}

describe('round trip against the hand-written pages', () => {
  test(`legacy commit ${LEGACY_REF.slice(0, 9)} is reachable`, () => {
    assert.match(legacy('web/academy/index.html'), /<title>HAND Academy/);
  });

  course.modules.forEach((mod, i) => {
    const rel = modulePagePath(course, mod);
    test(`${mod.key}: article body is unchanged`, () => {
      const before = legacy(rel);
      // Only the declared checkpoint id is added inside the article.
      let built = UNSWITCH(UNSHAPE(sliceArticle(outputs.get(rel)))).replace(CHECKPOINT_ID, '');
      for (const r of IN_ARTICLE) built = built.replace(r, '');
      assert.equal(norm(built), norm(helpFixed(RENUMBER(sliceArticle(before)))));
      assert.equal((sliceArticle(outputs.get(rel)).match(CHECKPOINT_ID) || []).length, 1);
    });
    test(`${mod.key}: the rest of the page differs only as declared`, () => {
      const a = comparable(legacy(rel), true);
      const b = comparable(outputs.get(rel), false);
      assert.ok(a === b, firstDiff(a, b));
    });
    test(`${mod.key}: lesson nav keeps its links and labels`, () => {
      const nav = (html) => /<nav class="lesson-nav"[^>]*>([\s\S]*?)<\/nav>/.exec(html)[1];
      const links = (html) => [...nav(html).matchAll(/<a href="([^"]+)" class="([^"]+)">\s*<span class="lesson-nav__dir">([^<]+)<\/span>/g)]
        .map((m) => m.slice(1).join(' '));
      assert.deepEqual(links(outputs.get(rel)), links(legacy(rel)));
      const titles = [...nav(outputs.get(rel)).matchAll(/lesson-nav__title">([^<]+)</g)].map((m) => m[1]);
      const expect = [
        i > 0 ? moduleName(course, i - 1).replace(/&/g, '&amp;') : 'Course home',
        i < course.modules.length - 1 ? moduleName(course, i + 1).replace(/&/g, '&amp;') : 'Back to course home',
      ];
      assert.deepEqual(titles, expect);
    });
  });

  for (const rel of ['web/academy/index.html', 'web/academy/review/index.html', 'web/academy/coach/index.html']) {
    test(`${rel}: differs only as declared`, () => {
      const a = comparable(legacy(rel), true);
      const b = comparable(outputs.get(rel), false);
      assert.ok(a === b, firstDiff(a, b));
    });
  }

  test('every declared text fix is used by some page', () => {
    // Pages that existed at the legacy commit: today's course, its home, review and coach.
    const pages = [...course.modules.map((m) => modulePagePath(course, m)),
      'web/academy/index.html', 'web/academy/review/index.html', 'web/academy/coach/index.html'];
    const all = pages.map((rel) => norm(legacy(rel))).join('\n');
    for (const d of DECLARED_DIFFERENCES) {
      for (const [before] of d.fix || []) assert.ok(all.includes(norm(before)), `unused fix: ${before}`);
    }
  });
});

describe('generated chrome', () => {
  test('crumbs name the course and count modules the human way; the final module says so', () => {
    course.modules.forEach((mod, i) => {
      const html = outputs.get(modulePagePath(course, mod));
      const final = mod.key === course.final ? ' · Final module' : '';
      const place = i === 0 ? 'Welcome' : `Module ${moduleNumber(i)} of ${numberedCount(course)}`;
      assert.ok(html.includes(`<span>${place}${final}</span>`), mod.key);
      assert.ok(html.includes(`<a href="/academy/">${course.short}</a>`), mod.key);
      // Every lesson after the welcome carries the account wall (koH 2026-12-12).
      const gated = i > 0 ? ' data-gated' : '';
      assert.ok(html.includes(`<body data-lesson="${mod.key}" data-course="${course.key}"${gated}>`), mod.key);
      assert.equal(html.includes('data-lesson-wall'), i > 0, mod.key);
      if (i > 0) assert.ok(html.includes('https://github.com/HandProtocol/handprotocol/tree/main/learn/content/'), mod.key);
    });
  });
  test('every page stamps its assets with the hash of their content', () => {
    const want = {
      'style.css': stamp(fs.readFileSync(path.join(REPO, 'web/academy/style.css'), 'utf8')),
      'learn.js': stamp(fs.readFileSync(path.join(REPO, 'web/academy/learn.js'), 'utf8')),
      'learn-core.js': stamp(fs.readFileSync(path.join(REPO, 'learn/lib/core.js'), 'utf8')),
      'registry.js': stamp(outputs.get('web/academy/registry.js')),
    };
    const NOT_FOUND = 'web/academy/404.html';
    const pages = [...outputs.keys()].filter((k) => k.endsWith('.html') && k !== NOT_FOUND);
    // Each course's modules and home, plus review, coach, the two invite pages (join, join/stop), numbers, terms and about.
    assert.equal(pages.length, reg.courses.reduce((n, c) => n + c.modules.length + 1, 0) + 7);
    // The not-found page loads the stylesheet only: no script, so a mistyped
    // address counts no visit and loads no course.
    const notFound = outputs.get(NOT_FOUND);
    assert.ok(notFound.includes(`/academy/style.css?v=${want['style.css']}"`));
    assert.doesNotMatch(notFound, /<script[^>]*\ssrc=/);
    for (const rel of pages) {
      const html = outputs.get(rel);
      for (const [name, hash] of Object.entries(want)) {
        assert.ok(html.includes(`/academy/${name}?v=${hash}"`), `${rel} stamps ${name}`);
      }
      assert.ok(!/(src|href)="\/academy\/[a-z-]+\.(js|css)"/.test(html), `${rel} has an unstamped asset`);
      const order = ['registry.js', 'learn-core.js', 'learn.js'].map((n) => html.indexOf(`src="/academy/${n}?`));
      assert.deepEqual([...order].sort((a, b) => a - b), order, `${rel} script order`);
    }
  });
  test('learn-core.js is copied from learn/lib/core.js', () => {
    assert.equal(outputs.get('web/academy/learn-core.js'), fs.readFileSync(path.join(REPO, 'learn/lib/core.js'), 'utf8'));
  });
  test('every built course home says how many modules it has, true for one and for a single-lesson course', () => {
    const now = buildOutputs(REPO);
    const live = loadRegistry(REPO);
    for (const c of builtCourses(live)) {
      const html = now.get(courseHomePath(live, c));
      const total = c.modules.length;
      const n = total - 1;
      const chip = total === 1 ? 'One lesson' : `A welcome and ${n} module${n === 1 ? '' : 's'}`;
      assert.ok(html.includes(`<li>${chip}</li>`), `${c.key}: ${chip}`);
      assert.doesNotMatch(html, /\b0 modules|zero modules|0 of 0|\bone modules|1 modules/, c.key);
    }
    // ai-basics is the single-lesson course today.
    const ai = now.get('web/academy/ai-basics/index.html');
    if (ai) {
      assert.ok(ai.includes('<li>One lesson</li>'));
      assert.ok(ai.includes('<span data-progress-label>0 of 1 lesson complete</span>'));
    }
  });
  test('home page counts and module map come from the registry', () => {
    const html = outputs.get('web/academy/index.html');
    // Counts name the numbered modules; the welcome comes before them.
    assert.ok(html.includes('<li>A welcome and 8 modules</li>'));
    assert.ok(html.includes('<span data-progress-label>0 of 8 modules complete</span>'));
    assert.ok(html.includes('<h2>A welcome and eight modules, one real app at the end</h2>'));
    assert.doesNotMatch(html, /[Nn]ine modules|9 modules/);
    const cards = [...html.matchAll(/<a class="module-card(?: module-card--welcome)?" data-lesson="([^"]+)" href="([^"]+)">/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(cards, course.modules.map((m) => [m.key, moduleUrl(course, m)]));
    // The welcome's card has no number; the rest are 1 to 8, no leading zero.
    const nums = [...html.matchAll(/<span class="module-card__num"( aria-hidden="true")?>([^<]*)<\/span>/g)].map((m) => m[2]);
    assert.deepEqual(nums, ['Hi', '1', '2', '3', '4', '5', '6', '7', '8']);
    assert.ok(html.includes(`data-resume-link href="/academy/00-welcome/"`));
  });
  test('home.html needs both slots', () => {
    assert.throws(() => parseHome('<!-- slot:hero -->\n<p>x</p>\n'), /slot:about/);
  });
});

describe('legacy pin anchors', () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/tests/fixtures/legacy-anchors.json'), 'utf8'));
  const ids = Object.values(fixture.modules).flat();
  test('the fixture lists 49 unique anchors over nine modules', () => {
    assert.equal(Object.keys(fixture.modules).length, 9);
    assert.equal(ids.length, 49);
    assert.equal(new Set(ids).size, 49);
  });
  test('every anchor is still a pinnable section on its module page and in registry.js', () => {
    const js = outputs.get('web/academy/registry.js');
    const sandbox = { window: {} };
    new Function('window', js)(sandbox.window);
    const mods = sandbox.window.HAND_LEARN.courses[0].modules;
    for (const [key, anchors] of Object.entries(fixture.modules)) {
      const html = outputs.get(`web/academy/${key}/index.html`);
      for (const id of anchors) assert.ok(html.includes(`<section data-pin id="${id}">`), `${key}#${id}`);
      assert.deepEqual(mods.find((m) => m.key === key).sections.map((s) => s.id), anchors);
    }
  });
});

describe('build --check', () => {
  const tmpRoot = () => {
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'learn-build-'));
    for (const rel of ['learn/courses.json', 'learn/content', 'learn/lib/core.js', 'web/academy', 'netlify/functions/_learn-lessons.json']) {
      fs.cpSync(path.join(REPO, rel), path.join(dir, rel), { recursive: true });
    }
    // After the switch: the first course's tree as it was, built in place.
    if (LEGACY_RETIRED) {
      fs.writeFileSync(path.join(dir, 'learn/courses.json'), JSON.stringify(reg, null, 2) + '\n');
      writeOutputs(dir, buildOutputs(dir));
      for (const p of checkOutputs(dir, buildOutputs(dir))) fs.rmSync(path.join(dir, p.slice(9)));
    }
    return dir;
  };
  const problems = (root) => checkOutputs(root, buildOutputs(root));

  test('the committed tree is up to date with no orphans', () => {
    assert.deepEqual(checkOutputs(REPO, LEGACY_RETIRED ? buildOutputs(REPO) : outputs), []);
  });
  test('a fragment edit without a rebuild is stale', (t) => {
    const root = tmpRoot();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const f = path.join(root, 'learn/content/claude-code-101/03-first-conversation.html');
    fs.appendFileSync(f, '<p>One more line.</p>\n');
    // The coding agent's lesson text is built from the same fragment.
    assert.deepEqual(problems(root), ['stale    netlify/functions/_learn-lessons.json', 'stale    web/academy/03-first-conversation/index.html']);
  });
  test('a registry edit without a rebuild is stale, and the CLI exits 1 listing files', (t) => {
    const root = tmpRoot();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const file = path.join(root, 'learn/courses.json');
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    r.courses[0].modules[5].title = 'Plan the app';
    fs.writeFileSync(file, JSON.stringify(r, null, 2));
    const list = problems(root);
    for (const rel of ['web/academy/registry.js', 'web/academy/index.html', 'web/academy/04-core-skills/index.html',
      'web/academy/05-plan-your-app/index.html', 'web/academy/06-build-and-iterate/index.html']) {
      assert.ok(list.some((p) => p.endsWith(rel)), rel);
    }
    const run = spawnSync(process.execPath, [path.join(REPO, 'learn/build.mjs'), '--check', '--root', root], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /out of date[\s\S]*stale +web\/academy\/05-plan-your-app\/index\.html/);
  });
  test('an extra page in web/academy is an orphan; a deleted output is missing', (t) => {
    const root = tmpRoot();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'web/academy/old-module'));
    fs.writeFileSync(path.join(root, 'web/academy/old-module/index.html'), '<p>old</p>');
    fs.rmSync(path.join(root, 'web/academy/registry.js'));
    assert.deepEqual(problems(root).sort(), ['missing  web/academy/registry.js', 'orphan   web/academy/old-module/index.html']);
  });
  test('a broken fragment or a stray content file fails the build with a clear message', (t) => {
    const root = tmpRoot();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const f = path.join(root, 'learn/content/claude-code-101/04-core-skills.html');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('data-correct="b"', 'data-correct="z"')
      .replace('id="plan-mode"', 'id="be-specific"'));
    fs.writeFileSync(path.join(root, 'learn/content/claude-code-101/09-extra.html'), '');
    assert.throws(() => buildOutputs(root), (err) =>
      /04-core-skills\.html: quiz question 1: data-correct="z" matches none/.test(err.message) &&
      /section id "be-specific" is used twice/.test(err.message) &&
      /09-extra\.html: not a module in the registry/.test(err.message));
  });
  test('a module id reused in another module of the course fails', (t) => {
    const root = tmpRoot();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const f = path.join(root, 'learn/content/claude-code-101/05-plan-your-app.html');
    const first = /<section data-pin id="([^"]+)"/.exec(fs.readFileSync(path.join(REPO, 'learn/content/claude-code-101/00-welcome.html'), 'utf8'))[1];
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/<section data-pin id="[^"]+"/, `<section data-pin id="${first}"`));
    assert.throws(() => buildOutputs(root), new RegExp(`"${first}" is also used in 00-welcome`));
  });
});

test('every page quiets a skipped view transition before first paint, and only that error', () => {
  const pages = fs.readdirSync(path.join(REPO, 'web/academy'), { recursive: true }).filter((f) => f.endsWith('index.html'));
  assert.ok(pages.length > 20);
  for (const rel of pages) {
    const html = fs.readFileSync(path.join(REPO, 'web/academy', rel), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    const boot = /<script>(\(function\(d,w\)[^<]*)<\/script>/.exec(head);
    assert.ok(boot, `${rel}: boot script in the head`);
    assert.ok(head.indexOf(boot[0]) < head.indexOf('<link'), `${rel}: before any stylesheet`);
    for (const k of ['"pagereveal"', '"pageswap"', '"unhandledrejection"', 'r.name==="AbortError"&&/Transition was skipped/']) {
      assert.ok(boot[1].includes(k), `${rel}: ${k}`);
    }
    // The filter: a skipped transition is marked handled; any other rejection is left alone.
    const prevented = [];
    const handlers = {};
    const win = { addEventListener: (t, fn) => { handlers[t] = fn; } };
    const doc = { className: 'no-js' };
    new Function('document', 'window', 'localStorage', boot[1])({ documentElement: doc }, win, { getItem: () => null });
    for (const reason of [{ name: 'AbortError', message: 'Transition was skipped' }, { name: 'AbortError', message: 'other' }, new Error('Transition was skipped')]) {
      handlers.unhandledrejection({ reason, preventDefault: () => prevented.push(reason) });
    }
    assert.equal(prevented.length, 1, rel);
    assert.equal(doc.className, 'js', rel);
  }
});

// One look for all training (koH 2026-12-22): playful is the default and
// needs no attribute; ?look=hand hands out the earlier HAND look, the choice
// is remembered, and ?look=playful goes back. No picker on the page.
describe('the look: playful by default, the hand look by link', () => {
  const html = fs.readFileSync(path.join(REPO, 'web/academy/index.html'), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  const boot = /<script>(\(function\(d,w\)[^<]*)<\/script>/.exec(head);
  // Runs the head script as a browser would: search is the URL's query,
  // stored the saved choice (null: none), closed: localStorage throws.
  const run = ({ search = '', stored = null, closed = false } = {}) => {
    const attrs = {};
    const bar = { content: LOOK_BAR.playful, setAttribute: (k, v) => { bar[k] = v; } };
    const store = { [LOOK_KEY]: stored };
    const doc = { className: 'no-js', setAttribute: (k, v) => { attrs[k] = v; },
      querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? bar : null) };
    const win = { addEventListener: () => {}, location: { search } };
    const ls = closed
      ? { getItem: () => { throw new Error('closed'); }, setItem: () => { throw new Error('closed'); } }
      : { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    new Function('document', 'window', 'localStorage', boot[1])({ documentElement: doc }, win, ls);
    return { theme: attrs['data-theme'], bar: bar.content, saved: store[LOOK_KEY], className: doc.className };
  };

  test('the theme-color meta is the playful ground and sits above the head script', () => {
    const meta = `<meta name="theme-color" content="${LOOK_BAR.playful}">`;
    assert.equal(head.split('<meta name="theme-color"').length, 2, 'one theme-color meta');
    assert.ok(head.includes(meta));
    assert.ok(head.indexOf(meta) < head.indexOf(boot[0]), 'the script can reach it');
    assert.equal(LOOK_BAR.playful, '#F3F6FF');
    assert.equal(LOOK_BAR.hand, '#D97706');
  });

  test('no link and no saved choice: no data-theme (playful), nothing saved', () => {
    assert.deepEqual(run(), { theme: undefined, bar: LOOK_BAR.playful, saved: null, className: 'js' });
  });

  test('?look=hand sets data-theme="hand" and the amber bar, and is remembered', () => {
    assert.deepEqual(run({ search: '?look=hand' }), { theme: 'hand', bar: LOOK_BAR.hand, saved: 'hand', className: 'js' });
    assert.deepEqual(run({ search: '?a=1&look=hand&b=2' }), { theme: 'hand', bar: LOOK_BAR.hand, saved: 'hand', className: 'js' });
    assert.deepEqual(run({ stored: 'hand' }), { theme: 'hand', bar: LOOK_BAR.hand, saved: 'hand', className: 'js' });
  });

  test('?look=playful goes back, over a saved hand choice', () => {
    assert.deepEqual(run({ search: '?look=playful', stored: 'hand' }), { theme: 'playful', bar: LOOK_BAR.playful, saved: 'playful', className: 'js' });
  });

  test('any other value, in the link or in storage, is ignored', () => {
    for (const search of ['?look=night', '?look=handy', '?outlook=hand', '?look=HAND', '?look=']) {
      assert.deepEqual(run({ search }), { theme: undefined, bar: LOOK_BAR.playful, saved: null, className: 'js' }, search);
    }
    assert.equal(run({ stored: '"><script>' }).theme, undefined);
  });

  test('with storage closed the link still sets the page, and the rest of the script runs', () => {
    assert.deepEqual(run({ search: '?look=hand', closed: true }), { theme: 'hand', bar: LOOK_BAR.hand, saved: null, className: 'js' });
    assert.equal(run({ closed: true }).theme, undefined);
  });

  test('the stylesheet: playful tokens at :root, the earlier values under html[data-theme="hand"], the shape kept off the hand look', () => {
    const css = fs.readFileSync(path.join(REPO, 'web/academy/style.css'), 'utf8');
    const block = (sel) => { const at = css.indexOf(`\n${sel} {\n`); assert.ok(at >= 0, sel); return css.slice(at, css.indexOf('\n}\n', at)); };
    const names = (b) => [...b.matchAll(/^ {2}(--color-[a-z-]+):/gm)].map((m) => m[1]).sort();
    const root = block(':root');
    const hand = block('html[data-theme="hand"]');
    assert.deepEqual(names(hand), names(root), 'the hand look sets every colour the default sets');
    for (const [name, playful, was] of [['--color-ground', '#F3F6FF', '#FFFFFF'], ['--color-text', '#0E1430', '#111827'],
      ['--color-accent-action', '#2C4BFF', '#B45309'], ['--color-accent-light', '#E4F9B5', '#FEF3C7'], ['--radius-lg', '20px', '16px']]) {
      assert.ok(root.includes(`  ${name}: ${playful};`), `:root ${name}`);
      assert.ok(hand.includes(`  ${name}: ${was};`), `hand ${name}`);
    }
    assert.match(root, /--font-display: 'Avenir Next', 'Trebuchet MS', 'Segoe UI', system-ui, sans-serif;/);
    assert.match(hand, /--font-display: var\(--font-sans\);/);
    assert.match(css, /\nbody \{[^}]*background: var\(--color-ground\);/);
    // Every rule after the shape block's opening comment is scoped off the hand look.
    const shape = css.slice(css.indexOf('/* The playful shape'));
    const selectors = [...shape.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?<=^|[{}])\s*([^{}@]+?)\s*\{[^{}]*\}/g)].map((m) => m[1]);
    assert.ok(selectors.length > 20, 'the shape rules were read');
    for (const list of selectors) {
      // Top-level commas only: the scope becomes one mark, then bracketed lists fold away.
      let flat = list.split(':where(html:not([data-theme="hand"]))').join('\u00a7');
      while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, '');
      for (const sel of flat.split(',')) assert.ok(sel.trim().startsWith('\u00a7'), list);
    }
  });
});
