#!/usr/bin/env node
// Builds the HAND Academy pages in web/academy from learn/courses.json and the
// fragments in learn/content. The output is committed; Netlify does not build.
//
//   node learn/build.mjs           write web/academy
//   node learn/build.mjs --check   exit 1 and list files that are stale, missing or orphaned

import { cspProblems } from './lib/csp.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  loadRegistry, validateRegistry, moduleNumber, moduleName, resolveModuleTokens, resolveTokensDeep, HARD_MODULE_NUMBER_RE, modulePagePath, fragmentPath, liveCourses, builtCourses, hasPicker, courseHomeUrl, courseHomePath,
  baselinePath, captionsPath, captionsUrl, scorecardPath, achievementsPath, watchHref, TEST_OUT_MIN_QUESTIONS,
} from './lib/registry.mjs';
import { validateAchievements, achievementsForBrowser } from './lib/achievements.mjs';
import { parseFragment, markCheckpoint, quizCountsByDoor, tagDoors, shapeQuizzes, reviewItems } from './lib/fragment.mjs';
import { validateBaseline, baselineForBrowser, withQuestionCount } from './lib/baseline.mjs';
import { validateScorecard, scorecardForBrowser, fillScorecard, SCORECARD_SLOT } from './lib/scorecard.mjs';
import { parseVtt, transcriptParagraphs } from './lib/vtt.mjs';
import { lessonsData } from './lib/lesson-text.mjs';
import { validateAgentSetup, validateAgentSignin, AGENT_ENDPOINT_PATH, AGENT_SIGNIN_PATH } from './lib/agent-setup.mjs';
import { chapterSources, modelNamesIn, ABOUT_PAGE_NAMES } from './lib/about.mjs';
import { NUGGETS_FILE, readModule, moduleFragment, nuggetsJson } from './lib/nuggets.mjs';
import { REVIEWS_FILE, textPrint, validateReviews, chapterReviews } from './lib/reviews.mjs';
import { CHANGES_FILE, checkedDate, withoutChecked, validateChanges, chapterVersions, todayIso } from './lib/versions.mjs';
import {
  renderModulePage, renderHomePage, renderPickerPage, renderReviewPage, renderCoachPage, renderJoinPage, renderJoinStopPage, renderNotFoundPage, renderNumbersPage, renderTermsPage, renderAboutPage, renderRegistryJs,
} from './lib/templates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = 'web/academy';
// What the coding-agent endpoint serves (netlify/functions/learn-mcp.js
// requires it; esbuild inlines it). Generated and committed like web/academy.
export const LESSONS_FILE = 'netlify/functions/_learn-lessons.json';
// Hand-written files in web/academy: not generated, but stamped by content.
export const STATIC_FILES = ['web/academy/learn.js', 'web/academy/style.css'];
// Hand-placed files the pages use as they are: the self-hosted fonts and
// their licences, and the nav logo at the sizes it is drawn (img/).
export const STATIC_DIRS = ['web/academy/fonts/', 'web/academy/img/'];

export const stamp = (content) => crypto.createHash('sha256').update(content).digest('hex').slice(0, 8);

function checkedRegistry(reg) {
  const errors = validateRegistry(reg);
  if (errors.length) throw new Error(`registry is invalid:\n  - ${errors.join('\n  - ')}`);
  return reg;
}

const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// "I know this" under every pinnable section's heading, in the page from the
// start (learn.js only wires it), so nothing moves when the script runs. The
// section's title rides along for screen readers after the visible words.
const KNOW_CHECK = '<svg class="section-tools__check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
export function addSectionTools(html) {
  return html.replace(/(<section\b[^>]*\sdata-pin\b[^>]*>[\s\S]*?<(h[23])\b[^>]*>)([\s\S]*?)(<\/\2>)/g, (all, open, tag, inner, close) => {
    const title = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const indent = (/\n([ \t]*)<h[23]/.exec(all) || [, '        '])[1];
    return `${open}${inner}${close}
${indent}<div class="section-tools" data-section-tools>
${indent}  <button class="btn btn--small btn--quiet" type="button" data-know aria-pressed="false">${KNOW_CHECK}I know this<span class="sr-only">: ${title}</span></button>
${indent}  <button class="btn btn--small btn--quiet" type="button" data-know-open aria-expanded="false" hidden>Open</button>
${indent}</div>`;
  });
}

// On a phone a key-term table reads as stacked rows: every cell after the
// first carries its column's name (CSS prints it before the value).
export function labelTableCells(html) {
  return html.replace(/(<table class="term-table"[^>]*>)([\s\S]*?)(<\/table>)/g, (all, open, body, close) => {
    // The header row: <thead>'s, or else a first row of only <th> cells.
    const head = /<thead>[\s\S]*?<\/thead>/.exec(body) || /<tr\b[^>]*>(?:\s*<th\b[^>]*>[\s\S]*?<\/th>)+\s*<\/tr>/.exec(body);
    if (!head) return all;
    const names = [...head[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)]
      .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().replace(/"/g, '&quot;'));
    const before = body.slice(0, head.index);
    const headHtml = head[0].startsWith('<thead') ? head[0] : head[0].replace(/^<tr\b/, '<tr class="term-table__head"');
    const rows = body.slice(head.index + head[0].length).replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g, (row) => {
      let i = -1;
      return row.replace(/<(td|th)\b([^>]*)>/g, (cell, tag, attrs) => {
        i += 1;
        if (i === 0 || !names[i] || /data-label=/.test(attrs)) return cell;
        return `<${tag}${attrs} data-label="${names[i]}">`;
      });
    });
    return `${open}${before}${headHtml}${rows}${close}`;
  });
}

// The course home's lesson picture shows a real section: the first one for
// everyone in the first module after the opening one that has any.
export function lessonSample(course, sections) {
  const order = course.modules.map((m, i) => i).sort((a, b) => (a === 0) - (b === 0));
  for (const i of order) {
    const mod = course.modules[i];
    const first = (sections[`${course.key}/${mod.key}`] || []).find((s) => !s.door);
    if (first) return { name: moduleName(course, i), section: first.title };
  }
  return null;
}

// A checkpoint button that says "Complete this module" gets the module's
// number from its place in the course, so reordering never leaves a stale one.
// The welcome has no number: its button reads "Finish the welcome".
const COMPLETE_THIS = /(<button\b[^>]*\sdata-check\b[^>]*>)(\s*)Complete this module([^<]*<)/g;
export const checkpointWords = (index) => (index === 0 ? 'Finish the welcome' : `Complete Module ${moduleNumber(index)}`);
export function numberCompleteButton(html, index) {
  return html.replace(COMPLETE_THIS, (m, open, pre, post) => `${open}${pre}${checkpointWords(index)}${post}`);
}

const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

export function parseHome(html) {
  const slots = {};
  const parts = html.split(/^<!-- slot:([a-z]+) -->\n/m);
  for (let i = 1; i < parts.length; i += 2) slots[parts[i]] = parts[i + 1];
  for (const name of ['hero', 'about']) {
    if (slots[name] === undefined) throw new Error(`home.html has no <!-- slot:${name} --> block`);
  }
  return slots;
}

// Returns Map(relative path -> content) of every generated file.
// registry: build from this registry instead of the root's courses.json
// (the switch script plans with it); it is checked the same way.
// today: YYYY-MM-DD the chapter freshness rule counts from (lib/versions.mjs).
export function buildOutputs(root = ROOT, registry = null, { today = todayIso() } = {}) {
  const reg = registry ? checkedRegistry(registry) : loadRegistry(root);
  const errors = [];
  const fragments = {};
  const rawFragments = {};
  const sections = {};
  const homes = {};
  const videos = {};
  const baselines = {};
  const scorecards = {};
  const achievements = {};
  const reviewBanks = {};
  const versions = {};
  const reviews = {};
  // Courses written as nuggets: { <course>: { <module>: [nugget] } }, and
  // the chapter fragments made from them (committed beside the nuggets).
  const nuggets = {};
  const madeFragments = new Map();

  for (const course of builtCourses(reg)) {
    const ids = new Map();
    // data-verify keys (checked once the achievements are read) and the
    // course's review bank (items tagged data-review or data-section).
    const verifies = [];
    const bank = [];
    reviewBanks[course.key] = bank;
    const known = new Set(['home.html']);
    const doorKeys = (course.doors || []).map((d) => d.key);
    // Each module's <!-- checked: --> date (versioned courses).
    const checked = {};
    const prints = {};
    // The scorecard comes first: a module page needs it to be built.
    const scRel = scorecardPath(course);
    const hasScorecardFile = fs.existsSync(path.join(root, scRel));
    let scorecardDef = null;
    if (course.modules.some((m) => m.scorecard)) {
      known.add('scorecard.json');
      if (!hasScorecardFile) {
        errors.push(`${scRel}: missing; a module of ${course.key} has scorecard: true`);
      } else {
        let def = null;
        try { def = JSON.parse(read(root, scRel)); } catch (err) { errors.push(`${scRel}: could not be read: ${err.message}`); }
        if (def) {
          const problems = validateScorecard(def, course);
          problems.forEach((e) => errors.push(`${scRel}: ${e}`));
          const tokenErrors = [];
          const resolved = resolveTokensDeep(def, course, tokenErrors);
          tokenErrors.forEach((e) => errors.push(`${scRel}: ${e}`));
          if (!problems.length) { scorecardDef = resolved; scorecards[course.key] = scorecardForBrowser(resolved); }
        }
      }
    } else if (hasScorecardFile) {
      known.add('scorecard.json');
      errors.push(`${scRel}: no module of ${course.key} has scorecard: true`);
    }
    for (const mod of course.modules) {
      const rel = fragmentPath(course, mod);
      known.add(path.basename(rel));
      const vttRel = captionsPath(course, mod);
      known.add(path.basename(vttRel));
      let original;
      if (course.nuggets) {
        // The module's nuggets are the source; its fragment is made from them.
        const dirRel = `learn/content/${course.key}/${mod.key}`;
        known.add(mod.key);
        const dirAbs = path.join(root, dirRel);
        if (!fs.existsSync(dirAbs)) { errors.push(`${dirRel}/: missing; course ${course.key} has nuggets: true`); continue; }
        const files = fs.readdirSync(dirAbs).sort().map((name) => ({ name, source: read(root, `${dirRel}/${name}`) }));
        const r = readModule(files);
        r.problems.forEach((e) => errors.push(`${dirRel}/${e}`));
        if (r.problems.length) continue;
        (nuggets[course.key] ||= {})[mod.key] = r.nuggets;
        original = moduleFragment(mod, r.nuggets, r.checked);
        madeFragments.set(rel, original);
      } else {
        if (!fs.existsSync(path.join(root, rel))) { errors.push(`${rel}: missing`); continue; }
        original = read(root, rel);
      }
      checked[mod.key] = checkedDate(original);
      const source = withoutChecked(original);
      prints[mod.key] = textPrint(source);
      // Module numbers come from the registry: a number typed into a
      // fragment goes stale the day a module is inserted.
      const typed = HARD_MODULE_NUMBER_RE.exec(source);
      if (typed) {
        errors.push(`${rel}: "${typed[0]}" is typed in; write {{module:<key>}} in prose and "Complete this module" on the checkpoint button`);
      }
      const tokens = resolveModuleTokens(source, course);
      tokens.errors.forEach((e) => errors.push(`${rel}: ${e}`));
      const html = tokens.text;
      rawFragments[`${course.key}/${mod.key}`] = html;
      const parsed = parseFragment(html);
      parsed.errors.forEach((e) => errors.push(`${rel}: ${e}`));
      for (const s of parsed.sections) {
        if (ids.has(s.id) && ids.get(s.id) !== mod.key) {
          errors.push(`${rel}: section id "${s.id}" is also used in ${ids.get(s.id)} (ids are unique per course)`);
        }
        ids.set(s.id, mod.key);
      }
      for (const d of parsed.doors) {
        if (!doorKeys.length) errors.push(`${rel}: data-door="${d.value}" on a <${d.tag}>, but ${course.key} has no doors`);
        else if (d.value && !doorKeys.includes(d.value)) errors.push(`${rel}: data-door="${d.value}" is not one of ${course.key}'s doors (${doorKeys.join(', ')})`);
      }
      // Test-out needs a real quiz for every door: questions for one door
      // only count for that door.
      if (mod.testOut) {
        for (const { door, count } of quizCountsByDoor(parsed.checkpoint.quizzes, doorKeys)) {
          if (count < TEST_OUT_MIN_QUESTIONS) {
            errors.push(`${rel}: testOut needs at least ${TEST_OUT_MIN_QUESTIONS} quiz questions (.quiz-q)${door ? ` for the ${door} door` : ''}, found ${count}; a checklist alone is the learner's own word`);
          }
        }
      }
      const slots = html.split(SCORECARD_SLOT).length - 1;
      if (mod.scorecard && slots !== 1) errors.push(`${rel}: scorecard: true needs exactly one ${SCORECARD_SLOT}, found ${slots}`);
      // The fragment's own watch-along link must point where the registry says.
      if (mod.watch && !html.includes(`href="${escAttr(watchHref(mod.watch))}"`)) {
        errors.push(`${rel}: has no link to ${watchHref(mod.watch)} (watch in the registry); the two must agree`);
      }
      if (!mod.scorecard && (slots || /\sdata-scorecard[\s>=]/.test(html))) errors.push(`${rel}: has a scorecard slot, but module ${mod.key} has no scorecard: true`);
      if (mod.video) {
        if (!fs.existsSync(path.join(root, vttRel))) {
          errors.push(`${vttRel}: missing; module ${mod.key} has a video, and every video needs captions`);
        } else {
          const vtt = read(root, vttRel);
          const cues = parseVtt(vtt);
          cues.errors.forEach((e) => errors.push(`${vttRel}: ${e}`));
          const base = reg.media.base;
          videos[`${course.key}/${mod.key}`] = {
            src: `${base}${course.key}/${mod.video}.mp4`,
            poster: `${base}${course.key}/${mod.video}.jpg`,
            captions: captionsUrl(course, mod),
            transcript: transcriptParagraphs(cues.cues),
            vtt,
          };
        }
      }
      verifies.push(...parsed.checkpoint.verifies.filter(Boolean).map((key) => ({ rel, key })));
      if (!parsed.errors.length) bank.push(...reviewItems(html, mod.key));
      let page = parsed.errors.length ? html : numberCompleteButton(markCheckpoint(shapeQuizzes(html)), course.modules.indexOf(mod));
      if (doorKeys.length) page = tagDoors(page);
      if (mod.scorecard && scorecardDef) page = fillScorecard(page, scorecardDef);
      // The scorecard form is in the page; only the scoring needs the script.
      if (mod.scorecard) {
        page = page.replace(/(\n[ \t]*)(<div class="scorecard__result")/, '$1<noscript><p class="scorecard__note">The score and the list of fixes need JavaScript. Turn it on in your browser to see them.</p></noscript>$1$2');
      }
      page = labelTableCells(addSectionTools(page));
      fragments[`${course.key}/${mod.key}`] = page;
      sections[`${course.key}/${mod.key}`] = parsed.sections;
    }
    const homeRel = `learn/content/${course.key}/home.html`;
    try { homes[course.key] = parseHome(read(root, homeRel)); } catch (err) { errors.push(`${homeRel}: ${err.message}`); }
    const baseRel = baselinePath(course);
    const hasBaselineFile = fs.existsSync(path.join(root, baseRel));
    if (course.baseline) {
      known.add('baseline.json');
      if (!hasBaselineFile) {
        errors.push(`${baseRel}: missing; course ${course.key} has baseline: true`);
      } else {
        let def = null;
        try { def = JSON.parse(read(root, baseRel)); } catch (err) { errors.push(`${baseRel}: could not be read: ${err.message}`); }
        if (def) {
          const problems = validateBaseline(def, course);
          problems.forEach((e) => errors.push(`${baseRel}: ${e}`));
          const tokenErrors = [];
          const resolved = resolveTokensDeep(withQuestionCount(def), course, tokenErrors);
          tokenErrors.forEach((e) => errors.push(`${baseRel}: ${e}`));
          if (!problems.length) baselines[course.key] = baselineForBrowser(resolved);
        }
      }
    } else if (hasBaselineFile) {
      known.add('baseline.json');
      errors.push(`${baseRel}: course ${course.key} has baseline: false; set it to true to use this file`);
    }
    const achRel = achievementsPath(course);
    if (fs.existsSync(path.join(root, achRel))) {
      known.add('achievements.json');
      let def = null;
      try { def = JSON.parse(read(root, achRel)); } catch (err) { errors.push(`${achRel}: could not be read: ${err.message}`); }
      if (def) {
        const problems = validateAchievements(def, course);
        problems.forEach((e) => errors.push(`${achRel}: ${e}`));
        const tokenErrors = [];
        const resolved = resolveTokensDeep(def, course, tokenErrors);
        tokenErrors.forEach((e) => errors.push(`${achRel}: ${e}`));
        if (!problems.length) achievements[course.key] = achievementsForBrowser(resolved, course);
      }
    }
    // A box ticked by the learner's agent names an achievement of this course.
    const achKeys = new Set(Object.values(achievements[course.key] || {}).flat().map((a) => a.key));
    for (const v of verifies) {
      if (!achKeys.has(v.key)) errors.push(`${v.rel}: data-verify="${v.key}" is not an achievement of ${course.key} (${achRel})`);
    }
    const changesRel = `learn/content/${course.key}/${CHANGES_FILE}`;
    const hasChanges = fs.existsSync(path.join(root, changesRel));
    if (course.versioned) {
      known.add(CHANGES_FILE);
      if (!hasChanges) {
        errors.push(`${changesRel}: missing; course ${course.key} has versioned: true`);
      } else {
        let def = null;
        try { def = JSON.parse(read(root, changesRel)); } catch (err) { errors.push(`${changesRel}: could not be read: ${err.message}`); }
        if (def) {
          const problems = validateChanges(def, course, checked, today);
          problems.forEach((e) => errors.push(`${changesRel}: ${e}`));
          if (!problems.length) versions[course.key] = chapterVersions(def, course, checked);
        }
      }
    } else if (hasChanges) {
      known.add(CHANGES_FILE);
      errors.push(`${changesRel}: course ${course.key} has no versioned: true; set it to use this file`);
    }
    // Who has read each chapter (lib/reviews.mjs). Any course may keep the file.
    const reviewsRel = `learn/content/${course.key}/${REVIEWS_FILE}`;
    known.add(REVIEWS_FILE);
    let reviewsDef = {};
    if (fs.existsSync(path.join(root, reviewsRel))) {
      try {
        reviewsDef = JSON.parse(read(root, reviewsRel));
        validateReviews(reviewsDef, course, today).forEach((e) => errors.push(`${reviewsRel}: ${e}`));
      } catch (err) { errors.push(`${reviewsRel}: could not be read: ${err.message}`); }
    }
    // A versioned course always says where each chapter stands; another
    // course says it once one of its chapters has been read.
    if (course.versioned || Object.keys(reviewsDef || {}).length) {
      if (!errors.length) reviews[course.key] = chapterReviews(reviewsDef, course, prints);
    }
    const dir = path.join(root, 'learn/content', course.key);
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) {
        // <module>.sources.md and <module>.notes.md: the research and review
        // notes kept beside a module's fragment; never built or served.
        const note = /^([a-z0-9][a-z0-9-]*)\.(sources|notes)\.md$/.exec(f);
        if (note && known.has(`${note[1]}.html`)) continue;
        if (!known.has(f)) errors.push(`learn/content/${course.key}/${f}: not a module in the registry`);
      }
    }
  }
  // How to connect a coding agent (the course homes' connect card).
  const agentRel = 'learn/content/agent-setup.json';
  let agentSetup = null;
  if (!fs.existsSync(path.join(root, agentRel))) {
    errors.push(`${agentRel}: missing; the course homes' "Connect your coding agent" card needs it`);
  } else {
    try { agentSetup = JSON.parse(read(root, agentRel)); } catch (err) { errors.push(`${agentRel}: could not be read: ${err.message}`); }
    if (agentSetup) validateAgentSetup(agentSetup).forEach((e) => errors.push(`${agentRel}: ${e}`));
  }
  // The same card once an app can sign in by itself (migration 068).
  const signinRel = 'learn/content/agent-signin.json';
  let agentSignin = null;
  if (!fs.existsSync(path.join(root, signinRel))) {
    errors.push(`${signinRel}: missing; the course homes' "Connect your AI app" card needs it`);
  } else {
    try { agentSignin = JSON.parse(read(root, signinRel)); } catch (err) { errors.push(`${signinRel}: could not be read: ${err.message}`); }
    if (agentSignin) validateAgentSignin(agentSignin, agentSetup).forEach((e) => errors.push(`${signinRel}: ${e}`));
  }
  if (errors.length) throw new Error(`HAND Academy build failed:\n  - ${errors.join('\n  - ')}`);
  // Markup the lesson text does not know fails the build (no words dropped).
  let lessons;
  try {
    lessons = lessonsData(builtCourses(reg), rawFragments, achievements, scorecards);
  } catch (err) {
    throw new Error(`HAND Academy build failed:\n  - ${err.message}`);
  }

  const outputs = new Map();
  outputs.set(LESSONS_FILE, `${JSON.stringify(lessons)}\n`);
  // Nugget courses: the nuggets as JSON beside the course home (the app and
  // Kohsi read it). The fragments made from them ride on outputs.made, not in
  // the map: they are written and checked like outputs, but are not pages.
  outputs.made = madeFragments;
  for (const course of builtCourses(reg)) {
    if (!course.nuggets) continue;
    const json = nuggetsJson(course, nuggets[course.key] || {}, versions[course.key]);
    outputs.set(path.posix.join(path.posix.dirname(courseHomePath(reg, course)), NUGGETS_FILE), `${JSON.stringify(json, null, 2)}\n`);
  }
  const core = read(root, 'learn/lib/core.js');
  // A retired course is not built: no pages, nothing in registry.js but its
  // key (its old URLs are redirects, see learn/lib/switch.mjs).
  const homeUrls = Object.fromEntries(builtCourses(reg).map((c) => [c.key, courseHomeUrl(reg, c)]));
  const registryJs = renderRegistryJs(reg, sections, homeUrls, baselines, scorecards, achievements,
    { endpointPath: AGENT_ENDPOINT_PATH, setup: agentSetup, signin: { endpointPath: AGENT_SIGNIN_PATH, apps: agentSignin } });
  const stamps = {
    'style.css': stamp(read(root, 'web/academy/style.css')),
    'learn.js': stamp(read(root, 'web/academy/learn.js')),
    'learn-core.js': stamp(core),
    'registry.js': stamp(registryJs),
  };
  outputs.set(`${OUT_DIR}/learn-core.js`, core);
  // The review bank each course page fetches for review rounds, review items
  // in a checkpoint, and "Quiz me on my pins".
  for (const course of builtCourses(reg)) {
    outputs.set(`${OUT_DIR}/review/${course.key}.json`, `${JSON.stringify({ course: course.key, items: reviewBanks[course.key] || [] })}\n`);
  }
  outputs.set(`${OUT_DIR}/registry.js`, registryJs);

  // The required course of a course with requires, for its access note.
  const gateOf = (course) => {
    const req = course.requires && reg.courses.find((c) => c.key === course.requires);
    return req ? { title: req.title, home: homeUrls[req.key] } : null;
  };
  for (const course of builtCourses(reg)) {
    course.modules.forEach((mod, index) => {
      const id = `${course.key}/${mod.key}`;
      outputs.set(modulePagePath(course, mod), renderModulePage({
        course, index, fragment: fragments[id], stamps, homeUrl: homeUrls[course.key],
        sections: sections[id], video: videos[id] || null, gate: gateOf(course),
        version: (versions[course.key] || {})[mod.key] || null,
        review: (reviews[course.key] || {})[mod.key] || null,
      }));
      // Captions are served from our own origin, beside the pages.
      if (videos[id]) outputs.set(`web${captionsUrl(course, mod)}`, videos[id].vtt);
    });
    // Draft courses build and are reachable by URL; only live ones are listed.
    outputs.set(courseHomePath(reg, course), renderHomePage({
      course, home: homes[course.key], stamps, baseline: baselines[course.key] || null,
      homeUrl: homeUrls[course.key], sample: lessonSample(course, sections), gate: gateOf(course),
      reviews: reviews[course.key] || null,
    }));
  }
  if (hasPicker(reg)) {
    outputs.set(`${OUT_DIR}/index.html`, renderPickerPage({
      courses: liveCourses(reg).map((course) => ({ course, homeUrl: homeUrls[course.key], gate: gateOf(course) })),
      stamps,
    }));
  }
  const defaultHome = homeUrls[reg.defaultCourse] || '/academy/';
  outputs.set(`${OUT_DIR}/review/index.html`, renderReviewPage({ stamps, homeUrl: defaultHome }));
  outputs.set(`${OUT_DIR}/coach/index.html`, renderCoachPage({ stamps, homeUrl: defaultHome }));
  // Invites (069): the join link's page and the "do not email me again" page.
  outputs.set(`${OUT_DIR}/join/index.html`, renderJoinPage({ stamps, homeUrl: defaultHome }));
  outputs.set(`${OUT_DIR}/join/stop/index.html`, renderJoinStopPage({ stamps, homeUrl: defaultHome }));
  outputs.set(`${OUT_DIR}/404.html`, renderNotFoundPage({ stamps, homeUrl: defaultHome }));
  // The open numbers (M8): live courses, their chapters' freshness, and the
  // counts the API gives (no names).
  outputs.set(`${OUT_DIR}/numbers/index.html`, renderNumbersPage({
    stamps, homeUrl: defaultHome,
    courses: liveCourses(reg).map((course) => ({ course, homeUrl: homeUrls[course.key], versions: versions[course.key] || null })),
  }));
  // Terms and privacy, and how the lessons are made: the second lists every
  // live versioned course's chapters with their sources (the chapter's own
  // Sources section), version and last-checked date, and the change log.
  outputs.set(`${OUT_DIR}/terms/index.html`, renderTermsPage({ stamps, homeUrl: defaultHome }));
  outputs.set(`${OUT_DIR}/about/index.html`, renderAboutPage({
    stamps, homeUrl: defaultHome,
    courses: liveCourses(reg).filter((course) => versions[course.key]).map((course) => ({
      course, homeUrl: homeUrls[course.key], versions: versions[course.key], reviews: reviews[course.key] || {},
      sources: Object.fromEntries(course.modules.map((m) => [m.key, chapterSources(rawFragments[`${course.key}/${m.key}`])])),
    })),
  }));
  // These two pages name no AI model (koH 2026-12-11): the stance is "leading
  // and experimental models". The about page alone may say it is built with
  // Claude (ABOUT_PAGE_NAMES, koH the same day).
  for (const rel of [`${OUT_DIR}/terms/index.html`, `${OUT_DIR}/about/index.html`]) {
    const allowed = rel.endsWith('/about/index.html') ? ABOUT_PAGE_NAMES : [];
    const names = modelNamesIn(outputs.get(rel)).filter((n) => !allowed.includes(n));
    if (names.length) throw new Error(`HAND Academy build failed:\n  - ${rel} names an AI model (${names.join(', ')}); say "leading and experimental models" instead`);
  }
  // The /academy/* policy allows the pages' inline scripts by hash only
  // (learn/lib/csp.mjs): a changed script with a stale hash fails the build.
  const tomlAbs = path.join(root, 'netlify.toml');
  if (fs.existsSync(tomlAbs)) {
    const pages = [...outputs].filter(([rel]) => rel.endsWith('.html'));
    const problems = cspProblems(fs.readFileSync(tomlAbs, 'utf8'), pages);
    if (problems.length) throw new Error(`HAND Academy build failed:\n  - ${problems.join('\n  - ')}`);
  }
  return outputs;
}

function walk(dir, base, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs, base, out);
    else out.push(path.relative(base, abs).split(path.sep).join('/'));
  }
  return out;
}

// Lists what differs between the committed tree and a fresh build.
export function checkOutputs(root, outputs) {
  const problems = [];
  for (const [rel, content] of [...outputs, ...(outputs.made || [])]) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) problems.push(`missing  ${rel}`);
    else if (fs.readFileSync(abs, 'utf8') !== content) problems.push(`stale    ${rel}`);
  }
  for (const rel of walk(path.join(root, OUT_DIR), root)) {
    if (!outputs.has(rel) && !STATIC_FILES.includes(rel) && !STATIC_DIRS.some((d) => rel.startsWith(d))) problems.push(`orphan   ${rel}`);
  }
  return problems;
}

export function writeOutputs(root, outputs) {
  const written = [];
  for (const [rel, content] of [...outputs, ...(outputs.made || [])]) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs) && fs.readFileSync(abs, 'utf8') === content) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
    written.push(rel);
  }
  return written;
}

function main(argv) {
  const rootAt = argv.indexOf('--root');
  const root = rootAt !== -1 ? path.resolve(argv[rootAt + 1]) : ROOT;
  let outputs;
  try {
    outputs = buildOutputs(root);
  } catch (err) {
    console.error(err.message);
    return 1;
  }
  if (argv.includes('--check')) {
    const problems = checkOutputs(root, outputs);
    if (problems.length) {
      console.error(`web/academy is out of date with learn/ (run: node learn/build.mjs):\n  ${problems.join('\n  ')}`);
      return 1;
    }
    console.log(`web/academy is up to date (${outputs.size} generated files).`);
    return 0;
  }
  const written = writeOutputs(root, outputs);
  const orphans = checkOutputs(root, outputs).filter((p) => p.startsWith('orphan'));
  written.forEach((rel) => console.log(`wrote ${rel}`));
  console.log(`${written.length} of ${outputs.size} generated files changed.`);
  if (orphans.length) {
    console.error(`files in web/academy the build does not make (delete or add to the registry):\n  ${orphans.join('\n  ')}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
