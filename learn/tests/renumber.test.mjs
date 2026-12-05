// The renumbering (founder, December 2026: "it says nine modules but starts
// at 0, that's confusing, 8 modules with a welcome intro"). In every course
// the first module is an unnumbered welcome and the rest are Module 1 to N;
// counts name the numbered modules only. Numbers come from the registry: a
// fragment or a content file never types one ({{module:<key>}} instead).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { fixtureRoot, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';
import { buildOutputs, LESSONS_FILE } from '../build.mjs';
import { loadRegistry, builtCourses, modulePagePath, HARD_MODULE_NUMBER_RE } from '../lib/registry.mjs';
import { validateBaseline } from '../lib/baseline.mjs';
import { coachOutputs } from '../scripts/build-coach.mjs';

const reg = loadRegistry(REPO);
const outputs = buildOutputs(REPO);

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs, out);
    else out.push(abs);
  }
  return out;
}

describe('no typed module numbers in the course content', () => {
  test('no fragment, home or content JSON in learn/content says "Module <digit>"', () => {
    const files = walk(path.join(REPO, 'learn/content')).filter((f) => /\.(html|json)$/.test(f));
    assert.ok(files.length > 30, `${files.length} files`);
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      const hit = HARD_MODULE_NUMBER_RE.exec(text);
      assert.equal(hit, null, `${path.relative(REPO, f)}: "${hit && hit[0]}"; write {{module:<key>}}`);
    }
  });
  test('a typed number in a fragment fails the build, and so does an unknown token', (t) => {
    const root = fixtureRoot(t);
    const rel = `learn/content/${FIXTURE_COURSE.key}/wrap-up.html`;
    const file = path.join(root, rel);
    const before = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, before.replace('</section>', '<p>See Module 1 again.</p></section>'));
    assert.throws(() => buildOutputs(root), /wrap-up\.html: "Module 1" is typed in; write \{\{module:<key>\}\}/);
    fs.writeFileSync(file, before.replace('</section>', '<p>See {{module:nope}}.</p></section>'));
    assert.throws(() => buildOutputs(root), /wrap-up\.html: \{\{module:nope\}\}: "nope" is not a module of/);
    fs.writeFileSync(file, before.replace('</section>', '<p>See {{module:start}} and {{module:wrap-up}}.</p></section>'));
    const page = buildOutputs(root).get(`web/learn/${FIXTURE_COURSE.key}/wrap-up/index.html`);
    assert.match(page, /See the welcome and Module 1\./);
  });
  test('a typed number in a content JSON fails the build', (t) => {
    const root = fixtureRoot(t);
    const file = path.join(root, 'learn/content/local-audit/scorecard.json');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('({{module:google-business-profile}})', '(Module 2)'));
    assert.throws(() => buildOutputs(root), /scorecard\.json: "Module 2" is typed in/);
  });
});

describe('built pages', () => {
  const pages = [...outputs].filter(([rel]) => rel.endsWith('.html') || rel.endsWith('.js') || rel.endsWith('.json'));
  test('no page, registry.js or lessons file says Module 0, Module 00 or a padded number', () => {
    for (const [rel, text] of pages) {
      assert.doesNotMatch(text, /Module 0\d?\b/, rel);
      assert.doesNotMatch(text, /\b0\d of 0\d\b|of 08\b/, rel);
    }
  });
  test('every course: the welcome has no number and its button reads "Finish the welcome"; the rest are Module 1 to N of N', () => {
    for (const course of builtCourses(reg)) {
      const n = course.modules.length - 1;
      course.modules.forEach((m, i) => {
        const html = outputs.get(modulePagePath(course, m));
        const final = m.key === course.final ? ' · Final module' : '';
        if (i === 0) {
          assert.ok(html.includes(`<span>Welcome${final}</span>`), `${course.key}/${m.key} crumb`);
          assert.match(html, /data-check type="button">Finish the welcome</, `${course.key}/${m.key} button`);
        } else {
          assert.ok(html.includes(`<span>Module ${i} of ${n}${final}</span>`), `${course.key}/${m.key} crumb`);
          // Buttons that name a module ("Check my answers" and "Graduate" do not) name this one.
          for (const [, k] of html.matchAll(/data-check type="button">Complete Module (\d+)/g)) assert.equal(Number(k), i, `${course.key}/${m.key} button`);
        }
      });
    }
  });
  test('the coding-agent lessons carry the welcome by label, numbers from 1', () => {
    const lessons = JSON.parse(outputs.get(LESSONS_FILE));
    for (const [key, c] of Object.entries(lessons.courses)) {
      assert.equal(c.modules[0].num, null, key);
      assert.equal(c.modules[0].label, 'Welcome', key);
      c.modules.slice(1).forEach((m, i) => assert.equal(m.label, `Module ${i + 1}`, `${key}/${m.key}`));
    }
  });
});

describe('the Start here check counts its own questions', () => {
  const course = { key: 'x', modules: [{ key: 'a' }] };
  const q = (id) => ({ id, module: 'a', text: 'T', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], knows: 'a' });
  test('a typed count is refused; {{question_count}} is the way', () => {
    assert.match(validateBaseline({ intro: 'Nine quick questions, about three minutes.', questions: [q('b1')] }, course)[0],
      /"Nine quick questions" types the count; write \{\{question_count\}\}/);
    assert.match(validateBaseline({ intro: '12 short questions.', questions: [q('b1')] }, course)[0], /types the count/);
    assert.deepEqual(validateBaseline({ intro: '{{Question_count}} quick questions.', questions: [q('b1')] }, course), []);
  });
  test('the built intros say the real count', () => {
    for (const c of builtCourses(reg).filter((x) => x.baseline)) {
      const def = JSON.parse(fs.readFileSync(path.join(REPO, `learn/content/${c.key}/baseline.json`), 'utf8'));
      const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
      const want = words[def.questions.length];
      const home = [...outputs].find(([rel, text]) => rel.endsWith('index.html') && text.includes(`data-course="${c.key}"`) && text.includes('data-page="home"'))[1];
      assert.match(home, new RegExp(`class="baseline__intro">${want[0].toUpperCase()}${want.slice(1)} quick questions`), c.key);
    }
  });
});

describe('the coach notes', () => {
  test('the coding agents are told the welcome has no number', () => {
    for (const [rel, text] of coachOutputs(REPO)) {
      assert.match(text, /first module of each course is the welcome/, rel);
      assert.doesNotMatch(text, /Module 0\d/, rel);
    }
  });
});
