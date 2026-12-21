// Chapter versions and the open numbers (phase M8). A versioned course keeps
// a checked date on every chapter and a change list beside it; the build
// refuses a chapter last checked more than six months ago; /academy/numbers/
// shows plain counts (no names) and each chapter's freshness. Offline: a
// temporary repo copy for the builds, fake PostgREST for the API.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { setup, REPO } from './helpers/fake-backend.mjs';
import { fixtureRegistry, FIXTURE_COURSE } from './helpers/fixture-registry.mjs';
import { buildOutputs } from '../build.mjs';
import { loadRegistry, moduleUrl } from '../lib/registry.mjs';
import {
  isDate, checkedDate, withoutChecked, freshUntil, validateChanges, chapterVersions, longDate, FRESH_MONTHS, HISTORY_BASE,
} from '../lib/versions.mjs';

const REG = loadRegistry(REPO);
const VERSIONED = REG.courses.filter((c) => c.versioned);
const PRO = REG.courses.find((c) => c.key === 'marketing-pro');
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

// A temporary copy of what the build reads; edit(reg) may change the registry.
function tempRoot(t, edit = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-versions-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const rel of ['learn/content', 'learn/lib/core.js', 'learn/courses.json', 'web/academy', 'netlify.toml']) {
    fs.cpSync(path.join(REPO, rel), path.join(dir, rel), { recursive: true });
  }
  if (edit) {
    const reg = JSON.parse(fs.readFileSync(path.join(dir, 'learn/courses.json'), 'utf8'));
    edit(reg);
    fs.writeFileSync(path.join(dir, 'learn/courses.json'), JSON.stringify(reg, null, 2));
  }
  return dir;
}
const buildError = (root, today) => {
  try { buildOutputs(root, null, { today }); } catch (err) { return err.message; }
  return null;
};

describe('the rules for a change list', () => {
  const course = { key: 'c', modules: [{ key: 'a' }, { key: 'b' }] };
  const ok = { a: [{ version: 1, date: '2026-12-06', what: 'First published.' }], b: [{ version: 1, date: '2026-12-06', what: 'First published.' }] };
  const checked = { a: '2026-12-06', b: '2026-12-06' };

  test('dates are real calendar days', () => {
    assert.ok(isDate('2026-12-06'));
    for (const d of ['2026-02-30', '2026-13-01', '26-12-06', '2026-12-6', '', null]) assert.equal(isDate(d), false, String(d));
  });
  test('six months on, clamped to the end of a short month', () => {
    assert.equal(FRESH_MONTHS, 6);
    assert.equal(freshUntil('2026-12-06'), '2027-06-06');
    assert.equal(freshUntil('2026-08-31'), '2027-02-28');
    assert.equal(freshUntil('2027-08-31'), '2028-02-29');
  });
  test('the checked line is read from the first line only, and taken off the page', () => {
    assert.equal(checkedDate('<!-- checked: 2026-12-06 -->\n<p>x</p>'), '2026-12-06');
    assert.equal(checkedDate('<p>x</p>\n<!-- checked: 2026-12-06 -->\n'), null);
    assert.equal(withoutChecked('<!-- checked: 2026-12-06 -->\n<p>x</p>'), '<p>x</p>');
  });
  test('a sound list passes; versions newest first with the history link', () => {
    assert.deepEqual(validateChanges(ok, course, checked, '2026-12-07'), []);
    const v = chapterVersions({ ...ok, a: [...ok.a, { version: 2, date: '2026-12-07', what: 'Fixed a date.', suggestion: 3 }] }, course, { ...checked, a: '2026-12-07' });
    assert.equal(v.a.version, 2);
    assert.equal(v.a.changes[0].version, 2);
    assert.equal(v.a.history, `${HISTORY_BASE}learn/content/c/a.html`);
  });
  test('each broken rule is named', () => {
    const cases = [
      [{ ...ok, z: [] }, checked, /"z" is not a module/],
      [{ a: ok.a }, checked, /b: needs a list of changes/],
      [{ ...ok, a: [{ version: 2, date: '2026-12-06', what: 'x' }] }, checked, /version must be 1/],
      [{ ...ok, a: [...ok.a, { version: 2, date: '2026-12-01', what: 'x' }] }, checked, /before the change above it/],
      [{ ...ok, a: [{ version: 1, date: '2026-12-09', what: 'x' }] }, { ...checked, a: '2026-12-09' }, /in the future/],
      [{ ...ok, a: [{ version: 1, date: '2026-12-06', what: '<b>x</b>' }] }, checked, /plain text/],
      [{ ...ok, a: [{ version: 1, date: '2026-12-06', what: 'x'.repeat(301) }] }, checked, /longer than 300/],
      [{ ...ok, a: [{ version: 1, date: '2026-12-06', what: 'x', by: 'y' }] }, checked, /unknown field by/],
      [{ ...ok, a: [{ version: 1, date: '2026-12-06', what: 'x', suggestion: 0 }] }, checked, /suggestion must be/],
      [ok, { ...checked, a: null }, /first line must be <!-- checked/],
      [ok, { ...checked, a: '2026-11-30' }, /before its last change/],
    ];
    for (const [def, ch, re] of cases) assert.match(validateChanges(def, course, ch, '2026-12-08').join('\n'), re);
  });
  test('a chapter checked more than six months ago fails, and the message says what to do', () => {
    assert.deepEqual(validateChanges(ok, course, checked, '2027-06-06'), []);
    const msg = validateChanges(ok, course, checked, '2027-06-07').join('\n');
    assert.match(msg, /a: last checked 2026-12-06, more than 6 months ago/);
    assert.match(msg, /set <!-- checked: 2027-06-07 -->/);
  });
});

describe('the committed courses', () => {
  test('both marketing courses and ai-basics keep versions; the Claude Code courses do not (yet)', () => {
    assert.deepEqual(VERSIONED.map((c) => c.key), ['marketing-basics', 'marketing-pro', 'ai-basics', 'design']);
  });
  test('every versioned chapter has a checked line and a change list', () => {
    for (const c of VERSIONED) {
      const changes = JSON.parse(read(`learn/content/${c.key}/changes.json`));
      for (const m of c.modules) {
        assert.ok(isDate(checkedDate(read(`learn/content/${c.key}/${m.key}.html`))), `${c.key}/${m.key}`);
        assert.equal(changes[m.key][0].version, 1, `${c.key}/${m.key}`);
      }
    }
  });
  test('each chapter page shows its version, its checked date and its changes; the comment is gone', () => {
    const out = buildOutputs(REPO);
    for (const c of VERSIONED) {
      const changes = JSON.parse(read(`learn/content/${c.key}/changes.json`));
      for (const m of c.modules) {
        const html = out.get(`web${moduleUrl(c, m)}index.html`);
        const v = changes[m.key].length;
        assert.match(html, new RegExp(`<p class="lesson-header__version">Version ${v} · Checked against its sources on <time datetime="\\d{4}-\\d{2}-\\d{2}">`), `${c.key}/${m.key}`);
        assert.ok(html.includes('<section class="chapter-changes" id="chapter-changes"'), `${c.key}/${m.key}`);
        assert.ok(html.includes(`${HISTORY_BASE}learn/content/${c.key}/${m.key}.html`), `${c.key}/${m.key}`);
        assert.ok(!html.includes('<!-- checked:'), `${c.key}/${m.key}`);
        // Exactly one, after the lesson and before the module links.
        assert.equal(html.split('id="chapter-changes"').length, 2);
        assert.ok(html.indexOf('id="chapter-changes"') < html.indexOf('<nav class="lesson-nav"'));
      }
    }
    const plain = REG.courses.find((c) => c.status === 'live' && !c.versioned);
    const page = out.get(`web${moduleUrl(plain, plain.modules[1])}index.html`);
    assert.ok(!page.includes('lesson-header__version') && !page.includes('chapter-changes'));
  });
  test('no section of a versioned course takes the change list\'s id', () => {
    for (const c of VERSIONED) {
      for (const m of c.modules) assert.ok(!/id="chapter-changes(-title)?"/.test(read(`learn/content/${c.key}/${m.key}.html`)), `${c.key}/${m.key}`);
    }
  });
});

describe('the freshness guard in the build', () => {
  test('the day after six months the build stops and names the chapter; the day before it builds', (t) => {
    const root = tempRoot(t);
    const changes = JSON.parse(read('learn/content/marketing-pro/changes.json'));
    const oldest = PRO.modules.map((m) => checkedDate(read(`learn/content/marketing-pro/${m.key}.html`))).sort()[0];
    const limit = freshUntil(oldest);
    assert.equal(buildError(root, limit), null);
    const next = new Date(`${limit}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const msg = buildError(root, next.toISOString().slice(0, 10));
    assert.match(msg, /learn\/content\/marketing-pro\/changes\.json: [a-z-]+: last checked \d{4}-\d{2}-\d{2}, more than 6 months ago/);
    assert.ok(changes);
  });
  test('a versioned course without changes.json, or a plain course with one, fails', (t) => {
    const root = tempRoot(t);
    fs.rmSync(path.join(root, 'learn/content/marketing-basics/changes.json'));
    assert.match(buildError(root, '2026-12-07'), /marketing-basics\/changes\.json: missing; course marketing-basics has versioned: true/);
    const root2 = tempRoot(t);
    fs.writeFileSync(path.join(root2, 'learn/content/local-audit/changes.json'), '{}');
    assert.match(buildError(root2, '2026-12-07'), /local-audit\/changes\.json: course local-audit has no versioned: true/);
  });
  test('a chapter that loses its checked line fails', (t) => {
    const root = tempRoot(t);
    const rel = 'learn/content/marketing-pro/seo.html';
    fs.writeFileSync(path.join(root, rel), withoutChecked(read(rel)));
    assert.match(buildError(root, '2026-12-07'), /seo: the fragment's first line must be <!-- checked: YYYY-MM-DD -->/);
  });
  test('the registry takes versioned as true or false only', (t) => {
    const root = tempRoot(t, (reg) => { reg.courses.find((c) => c.key === 'marketing-pro').versioned = 'yes'; });
    assert.match(buildError(root, '2026-12-07'), /versioned must be true or false/);
  });
});

describe('the open numbers page', () => {
  test('lists live courses with count slots, and no names', () => {
    const html = buildOutputs(REPO).get('web/academy/numbers/index.html');
    assert.ok(html.includes('<body data-page="numbers">'));
    assert.ok(html.includes('data-count="learners"'));
    for (const c of REG.courses.filter((x) => x.status === 'live')) {
      assert.ok(html.includes(`data-count="started" data-course="${c.key}"`), c.key);
      assert.ok(html.includes(`data-count="finished" data-course="${c.key}"`), c.key);
    }
    for (const c of REG.courses.filter((x) => x.status === 'draft')) assert.ok(!html.includes(`data-course="${c.key}"`), `${c.key} is a draft`);
    assert.ok(html.includes('<meta name="robots" content="noindex">'));
  });
  test('a live versioned course gets a freshness table linking each chapter\'s changes', (t) => {
    const root = tempRoot(t, (reg) => { reg.courses.find((c) => c.key === 'marketing-pro').status = 'live'; });
    const html = buildOutputs(root, null, { today: '2026-12-14' }).get('web/academy/numbers/index.html');
    for (const m of PRO.modules) {
      const date = checkedDate(read(`learn/content/marketing-pro/${m.key}.html`));
      assert.ok(html.includes(`<a href="${moduleUrl(PRO, m)}#chapter-changes">`), m.key);
      assert.ok(html.includes(`<time datetime="${date}">${longDate(date)}</time>`), m.key);
    }
  });
  test('the page does not change with the day it is built', (t) => {
    const root = tempRoot(t);
    const a = buildOutputs(root, null, { today: '2026-12-14' }).get('web/academy/numbers/index.html');
    const b = buildOutputs(root, null, { today: '2027-01-15' }).get('web/academy/numbers/index.html');
    assert.equal(a, b);
  });
  test('the course homes link it', () => {
    const out = buildOutputs(REPO);
    const home = out.get('web/academy/index.html');
    assert.ok(home.includes('<a href="/academy/numbers/">Open numbers</a>'));
  });
});

describe('the numbers action', () => {
  function withApi(t) {
    const h = setup({ registry: fixtureRegistry({ live: true }) });
    t.after(() => {
      h.restore();
      assert.deepEqual(h.backend.unexpected, [], 'no unexpected network calls');
    });
    return h;
  }
  const seed = (h) => {
    const { tables } = h.backend;
    const ids = ['a', 'b', 'c'].map((x) => `00000000-0000-4000-8000-00000000000${x}`);
    ids.forEach((id, i) => tables.course_learners.push({ id, email: `n${i}@example.com`, name: `Learner ${i}`, created_at: new Date().toISOString(), session_version: 0 }));
    tables.course_enrollments.push(
      { learner_id: ids[0], course_key: 'claude-code-101', graduated_at: new Date().toISOString() },
      { learner_id: ids[1], course_key: 'claude-code-101', graduated_at: null },
      { learner_id: ids[2], course_key: FIXTURE_COURSE.key, graduated_at: null },
    );
  };

  test('counts accounts and, per live course, who started and finished; no names, no addresses', async (t) => {
    const h = withApi(t);
    seed(h);
    const res = await h.call({ action: 'numbers' });
    assert.equal(res.status, 200);
    assert.equal(res.json.learners, 3);
    assert.deepEqual(res.json.courses['claude-code-101'], { started: 2, finished: 1 });
    assert.deepEqual(res.json.courses[FIXTURE_COURSE.key], { started: 1, finished: 0 });
    assert.ok(!JSON.stringify(res.json).match(/@|Learner|0000-4000/));
    assert.match(res.headers['Cache-Control'], /public, max-age=300/);
    // Counts only: every read is a HEAD.
    assert.ok(h.backend.restCalls.every((c) => c.method === 'HEAD'));
  });
  test('draft courses are not counted', async (t) => {
    const h = setup({ registry: fixtureRegistry({ live: false }) });
    t.after(() => h.restore());
    seed(h);
    const res = await h.call({ action: 'numbers' });
    assert.equal(res.json.courses[FIXTURE_COURSE.key], undefined);
  });
  test('one answer serves a few minutes: the second ask reads nothing', async (t) => {
    const h = withApi(t);
    seed(h);
    await h.call({ action: 'numbers' });
    const reads = h.backend.restCalls.length;
    const res = await h.call({ action: 'numbers' });
    assert.equal(h.backend.restCalls.length, reads);
    assert.equal(res.json.learners, 3);
  });
  test('a table that is not there yet reads null for its counts alone', async (t) => {
    const h = withApi(t);
    delete h.backend.tables.course_enrollments;
    const res = await h.call({ action: 'numbers' });
    assert.equal(res.status, 200);
    assert.equal(res.json.learners, 0);
    assert.deepEqual(res.json.courses['claude-code-101'], { started: null, finished: null });
  });
  test('per network, past the limit: 429', async (t) => {
    const h = withApi(t);
    h.backend.rate = (bucket) => bucket !== 'learn:numbers:ip';
    assert.equal((await h.call({ action: 'numbers' })).status, 429);
  });
});
