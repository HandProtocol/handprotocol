// "Read by a person" (2026-12-14): who read a chapter in full, and when. A
// reading covers the exact words that were read; a later change takes the
// mark off. Offline, on temporary copies.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { REPO } from './helpers/fake-backend.mjs';
import { buildOutputs } from '../build.mjs';
import { loadRegistry, builtCourses, moduleUrl } from '../lib/registry.mjs';
import { REVIEWS_FILE, chapterPrints, chapterReviews, textPrint, validateReviews } from '../lib/reviews.mjs';
import { recordReview } from '../scripts/record-review.mjs';

const TODAY = '2026-12-14';
const PAGE = 'web/academy/design/picture-to-page/index.html';
const HOME = 'web/academy/design/index.html';
const NOT_READ = 'Not yet read in full by one of us at HAND';

function tempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-reviews-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const rel of ['learn/content', 'learn/lib/core.js', 'learn/courses.json', 'web/academy', 'netlify.toml']) {
    fs.cpSync(path.join(REPO, rel), path.join(dir, rel), { recursive: true });
  }
  for (const c of loadRegistry(REPO).courses) fs.rmSync(path.join(dir, 'learn/content', c.key, REVIEWS_FILE), { force: true });
  return dir;
}
const build = (root) => buildOutputs(root, null, { today: TODAY });

describe('a reading on record', () => {
  test('with none, the chapter and its course home say so', (t) => {
    const out = build(tempRoot(t));
    assert.ok(out.get(PAGE).includes(NOT_READ));
    assert.match(out.get(HOME), /<section class="reviewed container" id="reviewed"/);
    assert.ok(out.get(HOME).includes('<strong>0 of 1</strong> lesson read so far'));
  });
  test('once recorded, the pages name the reader and the day', (t) => {
    const root = tempRoot(t);
    recordReview(root, { courseKey: 'design', moduleKey: 'picture-to-page', by: 'Pat', date: TODAY });
    const out = build(root);
    const said = `Read in full by Pat on <time datetime="${TODAY}">14 December 2026</time>`;
    for (const rel of [PAGE, HOME, 'web/academy/about/index.html']) assert.ok(out.get(rel).includes(said), rel);
    assert.ok(out.get(HOME).includes('<strong>1 of 1</strong>'));
  });
  test('a changed word takes the mark off; a new checked date alone does not', (t) => {
    const root = tempRoot(t);
    const file = path.join(root, 'learn/content/design/picture-to-page.html');
    recordReview(root, { courseKey: 'design', moduleKey: 'all', by: 'Pat', date: TODAY });
    const text = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, text.replace(/^<!-- checked: \S+ -->/, `<!-- checked: ${TODAY} -->`));
    assert.ok(build(root).get(PAGE).includes('Read in full by Pat'));
    fs.writeFileSync(file, text.replace('Six short parts', 'Six small parts'));
    const out = build(root);
    assert.ok(out.get(PAGE).includes('Changed since Pat read it on'));
    assert.ok(!out.get(PAGE).includes('Read in full by Pat'));
    assert.ok(out.get(HOME).includes('<strong>0 of 1</strong>'));
  });
  test('a course with no versions says nothing until one of its chapters is read', (t) => {
    const root = tempRoot(t);
    const rel = 'web/academy/claude-code/index.html';
    assert.ok(!build(root).get(rel).includes('id="reviewed"'));
    recordReview(root, { courseKey: 'claude-code', moduleKey: 'setup', by: 'Pat', date: TODAY });
    assert.ok(build(root).get(rel).includes('<strong>1 of 10</strong> lessons read so far'));
  });
});

describe('the rules', () => {
  const course = { key: 'c', modules: [{ key: 'a' }] };
  const ok = { by: 'Pat', date: TODAY, text: textPrint('x') };
  test('each broken entry is named', () => {
    assert.deepEqual(validateReviews({ a: [ok] }, course, TODAY), []);
    for (const [def, re] of [
      [[], /must be an object/], [{ z: [ok] }, /"z" is not a module/], [{ a: [] }, /needs a list/],
      [{ a: [{ ...ok, by: ' ' }] }, /must name the person/], [{ a: [{ ...ok, by: '<b>' }] }, /must name the person/],
      [{ a: [{ ...ok, date: '2026-12-15' }] }, /in the future/], [{ a: [ok, { ...ok, date: '2026-12-01' }] }, /before the review above/],
      [{ a: [{ ...ok, text: 'nope' }] }, /fingerprint/], [{ a: [{ ...ok, ok: true }] }, /unknown field ok/],
    ]) assert.match(validateReviews(def, course, TODAY).join('\n'), re);
  });
  test('a broken file fails the build, and an unknown chapter is refused', (t) => {
    const root = tempRoot(t);
    assert.throws(() => recordReview(root, { courseKey: 'design', moduleKey: 'nope', by: 'Pat' }), /no module "nope"/);
    fs.writeFileSync(path.join(root, 'learn/content/design', REVIEWS_FILE), '{"nope": []}');
    assert.throws(() => build(root), /reviews\.json: "nope" is not a module of design/);
  });
  test('the last reading counts', () => {
    const r = chapterReviews({ a: [{ ...ok, by: 'Old', text: textPrint('y') }, ok] }, course, { a: textPrint('x') });
    assert.deepEqual(r.a, { state: 'read', by: 'Pat', date: TODAY });
  });
});

describe('the pages never claim more than the record', () => {
  test('a chapter page says "Read in full" only with a matching entry', () => {
    const reg = loadRegistry(REPO);
    const out = buildOutputs(REPO);
    for (const c of builtCourses(reg)) {
      const file = path.join(REPO, 'learn/content', c.key, REVIEWS_FILE);
      const def = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
      const now = chapterReviews(def, c, chapterPrints(REPO, c));
      for (const m of c.modules) {
        assert.equal(out.get(`web${moduleUrl(c, m)}index.html`).includes('Read in full by'), now[m.key].state === 'read', `${c.key}/${m.key}`);
      }
    }
  });
  test('no page says every chapter is read by a person', () => {
    for (const [rel, html] of buildOutputs(REPO)) {
      if (rel.endsWith('.html')) assert.doesNotMatch(html.replace(/\s+/g, ' '), /a person (?:reads|last checked|last read)/i, rel);
    }
  });
});
