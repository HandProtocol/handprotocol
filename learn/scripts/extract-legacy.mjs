#!/usr/bin/env node
// One-off: lifts the hand-written HAND Learn pages (at the legacy commit)
// into the registry and one fragment per module. Lesson bodies are sliced
// verbatim, never retyped. Chrome strings lifted into the registry and the
// course-home prose get the copy fixes in COPY_FIXES (no em dashes), each of
// which must match. Kept in the repo as the record of how the content moved.
//
//   node learn/scripts/extract-legacy.mjs            report what it would write
//   node learn/scripts/extract-legacy.mjs --write    write files that don't exist yet
//   node learn/scripts/extract-legacy.mjs --write --force   overwrite them
//   --ref <commit>                                   read pages from another commit

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEGACY_REF, gitShow } from '../lib/legacy.mjs';
import { textOf, parseFragment } from '../lib/fragment.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const COURSE_KEY = 'claude-code-101';

// Exact before -> after rewrites of lifted chrome copy and home prose.
export const COPY_FIXES = [
  ['60+ minutes — the fun kind that disappears', '60+ minutes, the fun kind that disappears'],
  ['Reading only — install comes next module', 'Reading only. The install comes next module'],
  ['Hands on keyboard — you\'ll make a real web page', 'Hands on keyboard: you\'ll make a real web page'],
  ['The module people pin the most — that\'s fine', 'The module people pin the most, and that\'s fine'],
  ['git, CLAUDE.md, memory — and where to go from here', 'git, CLAUDE.md, memory, and where to go from here'],
  ['in your own words — what you tried', 'in your own words: what you tried'],
  ['get stuck — you\'re in good company', 'get stuck, so you\'re in good company'],
  ['earns their stripes — and where help matters most', 'earns their stripes, and where help matters most'],
  ['So close to launch — don\'t stall here.', 'So close to launch: don\'t stall here.'],
  ['💛 Got it — a real person', '💛 Got it. A real person'],
  ['can build it with you — and this course', 'can build it with you, and this course'],
  ['Made to be walked through — or walked alone', 'Made to be walked through, or walked alone'],
  ['walks the course with you — on a call', 'walks the course with you: on a call'],
  ['button — press it and a real person', 'button. Press it and a real person'],
  ['review list to revisit — with a human, or on your own.', 'review list to revisit, with a human or on your own.'],
];

function one(html, re, what) {
  const all = [...html.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))];
  if (all.length !== 1) throw new Error(`expected one ${what}, found ${all.length}`);
  return all[0];
}

const lineStart = (html, i) => html.lastIndexOf('\n', i) + 1;

// The article body: everything after the article open tag, up to the line
// that opens the lesson nav.
export function sliceArticle(html) {
  const open = one(html, /<article class="lesson container container--doc">/, 'lesson article');
  const nav = one(html, /<nav class="lesson-nav"[^>]*>/, 'lesson nav');
  return html.slice(open.index + open[0].length, lineStart(html, nav.index));
}

function fixer() {
  const used = new Set();
  const fix = (s) => {
    let out = s;
    COPY_FIXES.forEach(([before, after], i) => {
      if (out.includes(before)) { out = out.split(before).join(after); used.add(i); }
    });
    return out;
  };
  const unused = () => COPY_FIXES.filter((_, i) => !used.has(i)).map(([b]) => b);
  return { fix, unused };
}

const mostCommon = (list) => {
  const n = new Map();
  list.forEach((v) => n.set(v, (n.get(v) || 0) + 1));
  return [...n].sort((a, b) => b[1] - a[1])[0][0];
};

export function extractLegacy(ref = LEGACY_REF, root = ROOT) {
  const { fix, unused } = fixer();
  const home = gitShow(root, ref, 'web/learn/index.html');

  const cards = [...home.matchAll(/<a class="module-card" data-lesson="([^"]+)"[\s\S]*?module-card__title">([\s\S]*?)<\/span>[\s\S]*?module-card__desc">([\s\S]*?)<\/span>/g)];
  if (cards.length !== 9) throw new Error(`expected 9 module cards on the home page, found ${cards.length}`);

  const pages = cards.map(([, key, cardTitle, cardDesc]) => {
    const html = gitShow(root, ref, `web/learn/${key}/index.html`);
    const meta = one(html, /<div class="lesson-header__meta">([\s\S]*?)<\/div>/, `${key} header meta`)[1];
    const chips = [...meta.matchAll(/<span>([\s\S]*?)<\/span>/g)].map((m) => textOf(m[1]));
    if (chips.length !== 2 || !chips[0].startsWith('⏱ ')) throw new Error(`${key}: unexpected header chips ${chips}`);
    return {
      key,
      title: textOf(one(html, /<h1>([\s\S]*?)<\/h1>/, `${key} h1`)[1]),
      cardTitle: textOf(cardTitle),
      desc: textOf(cardDesc),
      summary: textOf(one(html, /<meta name="description" content="([^"]*)">/, `${key} description`)[1]),
      minutesLabel: chips[0].slice(2),
      tagline: chips[1],
      stuckIntro: textOf(one(html, /<p data-stuck-intro>([\s\S]*?)<\/p>/, `${key} stuck intro`)[1]),
      stuckDone: textOf(one(html, /<p data-stuck-done[^>]*>([\s\S]*?)<\/p>/, `${key} stuck done`)[1]),
      fragment: sliceArticle(html),
    };
  });

  const defIntro = mostCommon(pages.map((p) => p.stuckIntro));
  const defDone = mostCommon(pages.map((p) => p.stuckDone));
  const modules = pages.map((p) => {
    if (p.cardTitle !== p.title) throw new Error(`${p.key}: card title "${p.cardTitle}" differs from page title "${p.title}"`);
    const m = {
      key: p.key,
      title: p.title,
      desc: fix(p.desc),
      summary: fix(p.summary),
      minutes: Number(/\d+/.exec(p.minutesLabel)[0]),
      minutesLabel: fix(p.minutesLabel),
      tagline: fix(p.tagline),
    };
    if (p.stuckIntro !== defIntro) m.stuckIntro = fix(p.stuckIntro);
    if (p.stuckDone !== defDone) m.stuckDone = fix(p.stuckDone);
    return m;
  });
  const defaults = { stuckIntro: fix(defIntro), stuckDone: fix(defDone) };

  const homeTitle = textOf(one(home, /<title>([\s\S]*?)<\/title>/, 'home title')[1]);
  const mapHead = textOf(one(home, /<div class="modules__head">[\s\S]*?<h2>([\s\S]*?)<\/h2>/, 'module map heading')[1]);
  const heroMeta = one(home, /<div class="hero__meta">([\s\S]*?)<\/div>/, 'hero meta')[1];
  const heroChips = [...heroMeta.matchAll(/<span>([\s\S]*?)<\/span>/g)].map((m) => textOf(m[1]));
  if (!/^📚 9 modules$/.test(heroChips[0])) throw new Error(`unexpected first hero chip ${heroChips[0]}`);

  const registry = {
    reservedSlugs: ['review', 'coach', 'media'],
    defaultCourse: COURSE_KEY,
    courses: [{
      key: COURSE_KEY,
      slug: COURSE_KEY,
      legacyFlatUrls: true,
      title: homeTitle.replace(/^HAND Learn — /, ''),
      short: 'Claude Code',
      summary: textOf(one(home, /<meta name="description" content="([^"]*)">/, 'home description')[1]),
      final: modules[modules.length - 1].key,
      mapTagline: mapHead.replace(/^Nine modules, /, ''),
      homeChips: heroChips.slice(1),
      modules,
    }],
  };

  const heroOpen = one(home, /<header class="hero container">\n/, 'hero header');
  const heroMetaAt = one(home, /<div class="hero__meta">/, 'hero meta').index;
  const aboutOpen = one(home, /<section class="container auth-wrap" id="join">\n {6}<div>\n/, 'about column');
  const cardAt = one(home, /\n {6}<div class="auth-card" data-auth-card>/, 'auth card').index;
  const aboutEnd = home.lastIndexOf('      </div>\n', cardAt);
  const homeFragment =
    '<!-- slot:hero -->\n' + fix(home.slice(heroOpen.index + heroOpen[0].length, lineStart(home, heroMetaAt))) +
    '<!-- slot:about -->\n' + fix(home.slice(aboutOpen.index + aboutOpen[0].length, aboutEnd));

  const left = unused();
  if (left.length) throw new Error(`copy fixes that matched nothing:\n  ${left.join('\n  ')}`);

  const anchors = {};
  for (const p of pages) {
    const parsed = parseFragment(p.fragment);
    if (parsed.errors.length) throw new Error(`${p.key}: ${parsed.errors.join('; ')}`);
    anchors[p.key] = parsed.sections.map((s) => s.id);
  }

  const files = {
    'learn/courses.json': JSON.stringify(registry, null, 2) + '\n',
    [`learn/content/${COURSE_KEY}/home.html`]: homeFragment,
    'learn/tests/fixtures/legacy-anchors.json': JSON.stringify({ ref, course: COURSE_KEY, modules: anchors }, null, 2) + '\n',
  };
  for (const p of pages) files[`learn/content/${COURSE_KEY}/${p.key}.html`] = p.fragment;
  return { files, defaults };
}

function main(argv) {
  const write = argv.includes('--write');
  const force = argv.includes('--force');
  const refAt = argv.indexOf('--ref');
  const ref = refAt !== -1 ? argv[refAt + 1] : LEGACY_REF;
  const { files } = extractLegacy(ref);
  let differs = 0;
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(ROOT, rel);
    const exists = fs.existsSync(abs);
    const same = exists && fs.readFileSync(abs, 'utf8') === content;
    if (!same) differs++;
    if (write && (!exists || force)) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
      console.log(`wrote ${rel}`);
    } else {
      console.log(`${same ? 'same' : exists ? 'DIFFERS (use --force to overwrite)' : 'missing'}  ${rel}`);
    }
  }
  if (!write && differs) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
