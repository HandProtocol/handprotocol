// Using AI, the basics (koH 2026-12-11): the tool-agnostic core course,
// written as bite-size nuggets with Standard, Simple and Advanced texts, and
// the nuggets.json the app and Kohsi read. Offline: the real content, and a
// temporary repo copy for the builds that must fail.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { buildOutputs } from '../build.mjs';
import { loadRegistry } from '../lib/registry.mjs';
import { modelNamesIn } from '../lib/about.mjs';
import { parseNugget, readModule, answerKeyProblems, wordCount, markdownProblems, modelNamesInText, MODES } from '../lib/nuggets.mjs';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const TODAY = '2026-12-14';
const COURSE = 'ai-basics';
const JSON_REL = `web/academy/${COURSE}/nuggets.json`;
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const reg = loadRegistry(REPO);
const course = reg.courses.find((c) => c.key === COURSE);
const out = buildOutputs(REPO, null, { today: TODAY });
const data = JSON.parse(out.get(JSON_REL));
const nuggets = data.modules.flatMap((m) => m.nuggets);
const mdFiles = course.modules.flatMap((m) => fs.readdirSync(path.join(REPO, 'learn/content', COURSE, m.key))
  .map((f) => `learn/content/${COURSE}/${m.key}/${f}`));

const isMdOrNull = (v) => v === null || (typeof v === 'string' && v.trim().length > 0);

describe('the course in the registry', () => {
  test('a versioned draft written as nuggets, 5 to 8 per module', () => {
    assert.equal(course.status, 'draft');
    assert.equal(course.versioned, true);
    assert.equal(course.nuggets, true);
    for (const m of data.modules) assert.ok(m.nuggets.length >= 5 && m.nuggets.length <= 8, m.slug);
  });
});

describe('nuggets.json', () => {
  test('is built, and committed as built', () => {
    assert.ok(out.has(JSON_REL));
    assert.equal(read(JSON_REL), out.get(JSON_REL));
  });
  test('has exactly the agreed shape', () => {
    assert.deepEqual(Object.keys(data), ['v', 'course', 'title', 'lang', 'version', 'checked', 'modules']);
    assert.equal(data.v, 1);
    assert.equal(data.course, COURSE);
    assert.equal(data.title, course.title);
    assert.equal(data.lang, 'en');
    assert.match(data.version, /^start-talking v\d+$/);
    assert.match(data.checked, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(data.modules.map((m) => m.slug), course.modules.map((m) => m.key));
    for (const m of data.modules) {
      assert.deepEqual(Object.keys(m), ['slug', 'title', 'nuggets']);
      for (const n of m.nuggets) {
        // takeaway is optional (still "v": 1): a one-line string when written, no key when not.
        const keys = ['slug', 'title', 'minutes', 'body', 'tryIt', 'check', 'sources'];
        assert.deepEqual(Object.keys(n), 'takeaway' in n ? [...keys, 'takeaway'] : keys, n.slug);
        if ('takeaway' in n) assert.ok(typeof n.takeaway === 'string' && n.takeaway.trim() && !n.takeaway.includes('\n'), `${n.slug} takeaway`);
        assert.ok(n.title.trim(), n.slug);
        assert.ok(Number.isInteger(n.minutes) && n.minutes >= 1 && n.minutes <= 4, `${n.slug} minutes`);
        for (const k of ['body', 'tryIt']) {
          assert.deepEqual(Object.keys(n[k]), MODES, `${n.slug} ${k}`);
          assert.ok(typeof n[k].standard === 'string' && n[k].standard.trim(), `${n.slug} ${k} has Standard`);
          assert.ok(isMdOrNull(n[k].simple) && isMdOrNull(n[k].advanced), `${n.slug} ${k} modes are text or null`);
        }
        assert.deepEqual(Object.keys(n.check), ['q', 'choices', 'answer', 'why'], n.slug);
        assert.ok(n.check.q.trim() && n.check.why.trim(), n.slug);
        assert.ok(n.check.choices.length === 3 || n.check.choices.length === 4, `${n.slug} has 3 or 4 choices`);
        assert.ok(n.check.choices.every((c) => typeof c === 'string' && c.trim()), n.slug);
        assert.ok(Number.isInteger(n.check.answer) && n.check.answer >= 0 && n.check.answer < n.check.choices.length, `${n.slug} answer index`);
        assert.ok((n.check.why.match(/[.!?](\s|$)/g) || []).length <= 2, `${n.slug} why is one or two sentences`);
        assert.ok(n.sources.length >= 1, `${n.slug} has a source`);
        for (const s of n.sources) {
          assert.deepEqual(Object.keys(s), ['title', 'url']);
          assert.ok(s.title.trim(), n.slug);
          assert.match(s.url, /^https:\/\/\S+$/, `${n.slug} ${s.url}`);
        }
      }
    }
  });
  test('version and checked follow the chapter versions (M8)', () => {
    const changes = JSON.parse(read(`learn/content/${COURSE}/changes.json`));
    assert.equal(data.version, course.modules.map((m) => `${m.key} v${changes[m.key].length}`).join(', '));
    const page = out.get(`web/academy/${COURSE}/start-talking/index.html`);
    assert.ok(page.includes(`<time datetime="${data.checked}">`), 'the chapter page shows the same checked date');
  });
  test('Standard body is 250 words or fewer, Simple 150 or fewer', () => {
    for (const n of nuggets) {
      assert.ok(wordCount(n.body.standard) <= 250, `${n.slug} standard ${wordCount(n.body.standard)}`);
      if (n.body.simple) assert.ok(wordCount(n.body.simple) <= 150, `${n.slug} simple ${wordCount(n.body.simple)}`);
    }
  });
  test('slugs are unique across the course, and not a reserved section id', () => {
    const slugs = [...data.modules.map((m) => m.slug), ...nuggets.map((n) => n.slug)];
    assert.equal(new Set(slugs).size, slugs.length);
    for (const s of nuggets.map((n) => n.slug)) assert.match(s, /^[a-z0-9][a-z0-9-]*$/);
    assert.ok(!nuggets.some((n) => n.slug === 'checkpoint' || n.slug.startsWith('sources-')));
  });
  test('the markdown is the agreed subset: no HTML, headings or images; https links only', () => {
    for (const n of nuggets) {
      for (const k of ['body', 'tryIt']) {
        for (const mode of MODES) if (n[k][mode]) assert.deepEqual(markdownProblems(n[k][mode]), [], `${n.slug} ${k} ${mode}`);
      }
    }
  });
});

describe('the source files', () => {
  test('no HTML in any md', () => {
    assert.ok(mdFiles.length >= 5);
    for (const rel of mdFiles) assert.doesNotMatch(read(rel), /<\/?[a-z!][^>]*>/i, rel);
  });
  test('no AI model or product name anywhere in the course: md, JSON words, built pages', () => {
    for (const rel of mdFiles) {
      // Link targets are not words a reader reads (the deny list's own rule).
      const words = read(rel).replace(/\]\([^)]*\)/g, ']');
      assert.deepEqual(modelNamesInText(words), [], rel);
    }
    for (const n of nuggets) {
      const words = [n.title, ...MODES.flatMap((m) => [n.body[m], n.tryIt[m]]), n.takeaway, n.check.q, ...n.check.choices, n.check.why, ...n.sources.map((s) => s.title)]
        .filter(Boolean).join('\n').replace(/\]\([^)]*\)/g, ']');
      assert.deepEqual(modelNamesInText(words), [], n.slug);
    }
    for (const [rel, html] of out) {
      if (rel.startsWith(`web/academy/${COURSE}/`) && rel.endsWith('.html')) assert.deepEqual(modelNamesIn(html), [], rel);
    }
    assert.deepEqual(modelNamesIn(read(`learn/content/${COURSE}/start-talking.html`)), []);
  });
  test('never refer, referral, reward, earn or bonus; no em dash', () => {
    for (const rel of [...mdFiles, `learn/content/${COURSE}/home.html`]) {
      assert.doesNotMatch(read(rel), /\b(?:refer|referral|reward|earn|earns|earned|bonus)\b|—/i, rel);
    }
  });
  test('the chapter fragment is made from the nuggets and committed as made', () => {
    const made = out.made.get(`learn/content/${COURSE}/start-talking.html`);
    assert.ok(made);
    assert.equal(read(`learn/content/${COURSE}/start-talking.html`), made);
    for (const n of nuggets) assert.ok(made.includes(`<section data-pin id="${n.slug}">`), n.slug);
    assert.ok(made.includes('<h2>Sources</h2>'));
    assert.equal((made.match(/class="quiz-q"/g) || []).length, nuggets.length, 'one checkpoint question per nugget');
  });
});

describe('the nugget parser', () => {
  const good = read(mdFiles[0]);
  const slug = /^\d+-(.+)\.md$/.exec(path.basename(mdFiles[0]))[1];
  test('the real first nugget parses clean; a missing Simple text is null', () => {
    const r = parseNugget(good, slug);
    assert.deepEqual(r.problems, []);
    const bare = parseNugget(good.replace(/::: body simple\n[\s\S]*?\n:::\n/, ''), slug);
    assert.deepEqual(bare.problems, []);
    assert.equal(bare.nugget.body.simple, null);
  });
  test('refuses what breaks the rules', () => {
    const cases = [
      [good.replace('::: body\n', '::: body\n<b>hi</b>\n'), /has HTML/],
      [good.replace('::: body\n', '::: body\n## A heading\n'), /has a heading/],
      [good.replace('::: body\n', '::: body\nA great chatbot is ChatGPT.\n\n'), /names an AI product or model \(ChatGPT\)/],
      [good.replace('::: body\n', '::: body\nYou could earn a bonus.\n\n'), /"earn", "bonus"/],
      [good.replace('minutes: 2', 'minutes: 6'), /minutes must be a whole number from 1 to 4/],
      [good.replace(/^- \( \) .*\n/gm, ''), /needs 3 or 4 choices, found 1/],
      [good.replace(/::: takeaway\n[\s\S]*?\n:::/, `::: takeaway\n${'word '.repeat(30)}\n:::`), /takeaway: \d+ words, more than 25/],
      [good.replace(/::: takeaway\n[\s\S]*?\n:::/, '::: takeaway\nOne line.\nAnd another.\n:::'), /takeaway: one line only/],
      [good.replace(/::: takeaway\n[\s\S]*?\n:::/, '::: takeaway\nAsk ChatGPT.\n:::'), /names an AI product or model \(ChatGPT\)/],
      [good.replace('- (x)', '- ( )'), /mark the right choice/],
      [good.replace(/::: sources\n[\s\S]*?\n:::/, '::: sources\n- [A page](http://example.org)\n:::'), /not an https URL/],
      [good.replace('::: body\n', `::: body\n${'word '.repeat(260)}\n\n`), /body standard: \d+ words, more than 250/],
      [good.replace('::: body simple\n', `::: body simple\n${'word '.repeat(160)}\n\n`), /body simple: \d+ words, more than 150/],
    ];
    for (const [src, re] of cases) assert.match(parseNugget(src, slug).problems.join('\n'), re);
  });
  test('a module needs 5 to 8 nuggets, numbered without gaps, with unique slugs', () => {
    const files = mdFiles.slice(0, 4).map((rel) => ({ name: path.basename(rel), source: read(rel) }));
    assert.match(readModule(files).problems.join('\n'), /5 to 8 nuggets, found 4/);
    const gap = mdFiles.map((rel) => ({ name: path.basename(rel), source: read(rel) })).filter((f) => !f.name.startsWith('2-'));
    assert.match(readModule(gap).problems.join('\n'), /no gaps/);
  });
  test('a takeaway is optional: without the block there is no takeaway, and the JSON has no key', () => {
    assert.match(good, /::: takeaway\n/);
    const bare = parseNugget(good.replace(/::: takeaway\n[\s\S]*?\n:::\n/, ''), slug);
    assert.deepEqual(bare.problems, []);
    assert.equal(bare.nugget.takeaway, null);
    assert.ok(nuggets.every((n) => typeof n.takeaway === 'string'), 'every nugget in this module has a takeaway');
  });
  test('the answer key is spread: no position over half, the right choice longest in no more than a third', () => {
    const files = mdFiles.map((rel) => ({ name: path.basename(rel), source: read(rel) }));
    assert.deepEqual(answerKeyProblems(readModule(files).nuggets), []);
    const mk = (slug, choices, answer) => ({ slug, check: { choices, answer } });
    const same = [0, 1, 2, 3, 4].map((i) => mk(`n${i}`, ['aa', 'bb', 'cc'], i < 3 ? 1 : 0));
    assert.match(answerKeyProblems(same).join('\n'), /choice 2 in 3 of 5 checks \(n0, n1, n2\); no position may hold more than half/);
    const long = [0, 1, 2, 3, 4, 5].map((i) => mk(`n${i}`, ['a', 'bbbb', 'cc'], [1, 1, 1, 0, 2, 0][i]));
    assert.match(answerKeyProblems(long).join('\n'), /the right choice is the longest in 3 of 6 checks .*at most a third/);
    // A tie for longest is not "the longest".
    const tie = [0, 1, 2, 3, 4].map((i) => mk(`n${i}`, ['aaaa', 'bbbb', 'cc'], i % 3));
    assert.deepEqual(answerKeyProblems(tie), []);
  });
  test('the module refuses an answer key that sits in one spot', () => {
    const files = mdFiles.map((rel) => ({ name: path.basename(rel), source: read(rel) }))
      .map((f) => {
        const lines = f.source.split('\n');
        const choice = lines.map((l, i) => (/^- \([ x]\) /.test(l) ? i : -1)).filter((i) => i >= 0);
        choice.forEach((i, k) => { lines[i] = lines[i].replace(/^- \([ x]\) /, k === 0 ? '- (x) ' : '- ( ) '); });
        return { name: f.name, source: lines.join('\n') };
      });
    assert.match(readModule(files).problems.join('\n'), /answer key: the right answer is choice 1 in 7 of 7 checks/);
  });
  test('words a reader reads are counted, link targets are not', () => {
    assert.equal(wordCount('Read [the guide](https://example.org/a/b/c) **now**.'), 4);
  });
});

describe('the build', () => {
  function tempRoot(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-ai-basics-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const rel of ['learn/content', 'learn/lib/core.js', 'learn/courses.json', 'web/academy/style.css', 'web/academy/learn.js', 'netlify.toml']) {
      fs.cpSync(path.join(REPO, rel), path.join(dir, rel), { recursive: true });
    }
    return dir;
  }
  const errorOf = (root) => { try { buildOutputs(root, null, { today: TODAY }); } catch (err) { return err.message; } return ''; };
  test('fails when a nugget in any mode names a model', (t) => {
    const root = tempRoot(t);
    const rel = path.join(root, mdFiles[1]);
    fs.writeFileSync(rel, fs.readFileSync(rel, 'utf8').replace('::: body advanced\n', '::: body advanced\nTry Gemini for this.\n\n'));
    assert.match(errorOf(root), /names an AI product or model \(Gemini\)/);
  });
  test('fails when a module folder is missing', (t) => {
    const root = tempRoot(t);
    fs.rmSync(path.join(root, 'learn/content', COURSE, 'start-talking'), { recursive: true });
    assert.match(errorOf(root), /ai-basics\/start-talking\/: missing; course ai-basics has nuggets: true/);
  });
  test('nuggets needs versioned', (t) => {
    const root = tempRoot(t);
    const regPath = path.join(root, 'learn/courses.json');
    const r = JSON.parse(fs.readFileSync(regPath, 'utf8'));
    delete r.courses.find((c) => c.key === COURSE).versioned;
    fs.writeFileSync(regPath, JSON.stringify(r));
    assert.match(errorOf(root), /nuggets needs versioned: true/);
  });
});
