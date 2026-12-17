// The lesson text a coding agent reads (learn/lib/lesson-text.mjs), the
// generated netlify/functions/_learn-lessons.json, core.lessonTextForDoor and
// achievements with a door.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';
import { parseHtml, lessonText, lessonsData, SCORECARD_NOTE, INTRO_ID } from '../lib/lesson-text.mjs';
import { parseFragment } from '../lib/fragment.mjs';
import { buildOutputs, LESSONS_FILE } from '../build.mjs';
import { validateAchievements, achievementsForBrowser } from '../lib/achievements.mjs';
import { scorecardForBrowser } from '../lib/scorecard.mjs';
import { resolveTokensDeep } from '../lib/registry.mjs';

const core = loadCjs(path.join(REPO, 'learn/lib/core.js'));
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const reg = JSON.parse(read('learn/courses.json'));
const CHECKPOINT = '<div class="checkpoint" data-checkpoint><div class="checkpoint__body"></div></div>';
const one = (body, title = 'Mod') => lessonText(`<section data-pin id="s"><h2>Head</h2>${body}</section>${CHECKPOINT}`, title).sections[0];

describe('parseHtml', () => {
  test('nests elements, keeps void ones empty, skips comments', () => {
    const root = parseHtml('<p>a<br>b<!-- x --><input type="checkbox"></p>');
    assert.equal(root.children[0].tag, 'p');
    assert.deepEqual(root.children[0].children.map((c) => c.tag || c.text), ['a', 'br', 'b', 'input']);
  });
  test('a wrong or missing close tag throws', () => {
    assert.throws(() => parseHtml('<p><strong>x</p>'), /<\/p> closes <strong>/);
    assert.throws(() => parseHtml('<div><p>x</p>'), /<div> is never closed/);
  });
});

describe('lessonText: every component the fragments use', () => {
  test('paragraphs, inline marks, links made absolute, line breaks', () => {
    const s = one('<p style="x">A <strong>bold</strong> and <em>soft</em> <code>npm  run</code> <kbd>Esc</kbd>,\n  see <a href="/academy/review/">your list</a> or <a href="https://x.test/a">https://x.test/a</a>.<br>Next line.</p>');
    assert.equal(s.title, 'Head');
    assert.equal(s.text, 'A **bold** and _soft_ `npm run` `Esc`, see [your list](https://handprotocol.org/academy/review/) or https://x.test/a.\nNext line.');
  });
  test('h3, lists (ordered, nested), and entities', () => {
    const s = one('<h3>Steps &amp; more</h3><ol><li>One</li><li>Two<ul><li>inner</li></ul></li></ol><ul><li>&#8220;x&#x201D; &lt;b&gt;</li></ul>');
    assert.equal(s.text, '### Steps & more\n\n1. One\n2. Two\n   - inner\n\n- \u201cx\u201d <b>');
  });
  test('tables become rows with a header line', () => {
    const s = one('<div class="table-scroll"><table class="term-table"><tr><th>A</th><th>B</th></tr><tr><td>x | y</td><td><code>z</code></td></tr></table></div>');
    assert.equal(s.text, '| A | B |\n| --- | --- |\n| x \\| y | `z` |');
  });
  test('a prompt card is its label and a fenced block, exactly as typed', () => {
    const s = one('<div class="prompt-card"><div class="prompt-card__bar"><span class="prompt-card__label">Copy into Claude Code</span><button class="prompt-card__copy" type="button">Copy</button></div><pre>Line &lt;one&gt;\n  two</pre></div>');
    assert.equal(s.text, 'Copy into Claude Code:\n```text\nLine <one>\n  two\n```');
    const fenced = one('<div class="prompt-card"><div class="prompt-card__bar"><span class="prompt-card__label">L</span></div><pre>```js\nx\n```</pre></div>');
    assert.match(fenced.text, /^L:\n````text\n```js\nx\n```\n````$/);
  });
  test('callouts and try-it boxes are quoted under their bold label; a pullquote is quoted', () => {
    const s = one('<div class="callout callout--rose"><span class="callout__label">Careful</span><p>Do not.</p></div>' +
      '<div class="try-it"><div class="try-it__head"><span class="eyebrow">Try it</span></div><div class="try-it__body"><p>Go.</p></div></div>' +
      '<blockquote class="pullquote">Said it.</blockquote><div class="callout callout--teal"><p>No label.</p></div>');
    assert.equal(s.text, '> **Careful**\n> Do not.\n\n> **Try it**\n> Go.\n\n> Said it.\n\n> No label.');
  });
  test('door blocks are fenced; a door section carries its door', () => {
    const r = lessonText('<section data-pin id="a" data-door="rep"><h2>A</h2><p>x</p></section>' +
      '<section data-pin id="b"><h2>B</h2><div data-door="owner"><p>mine</p></div><p>all</p></section>' + CHECKPOINT, 'M');
    assert.equal(r.sections[0].door, 'rep');
    assert.equal(r.sections[1].door, null);
    assert.equal(r.sections[1].text, ':::door owner\nmine\n:::\n\nall');
    assert.throws(() => one('<div data-door="a"><div data-door="b"><p>x</p></div></div>'), /door block inside a door block/);
  });
  test('the scorecard slot becomes a pointer to the audit tool', () => {
    assert.equal(one('<div data-scorecard></div>').text, SCORECARD_NOTE);
  });
  test('words before the first section become the intro; words after a section join it', () => {
    const r = lessonText(`<p>Lead.</p><p class="eyebrow">Eye</p><section data-pin id="s"><h2>S</h2><p>x</p></section><p>After.</p>${CHECKPOINT}`, 'Module title');
    assert.deepEqual(r.sections.map((s) => [s.id, s.title]), [[INTRO_ID, 'Module title'], ['s', 'S']]);
    assert.equal(r.sections[0].text, 'Lead.\n\nEye');
    assert.equal(r.sections[1].text, 'x\n\nAfter.');
  });
  test('the checkpoint: questions (numbers stripped, doors kept), options, answer, why, checklist and title', () => {
    const r = lessonText('<div class="checkpoint" data-checkpoint><div class="checkpoint__head"><p class="eyebrow eyebrow--accent">Checkpoint</p><h2>Check</h2></div><div class="checkpoint__body">' +
      '<div class="quiz-q" data-correct="b" data-door="rep"><p class="quiz-q__text">1 · Which?</p><label><input type="radio" name="q1" value="a"> Not <strong>this</strong></label><label><input type="radio" name="q1" value="b"> This</label><p class="quiz-q__why">Because.</p></div>' +
      '<div class="check-list"><label><input type="checkbox"> Did it</label><label data-door="owner"><input type="checkbox"> Owner thing</label></div>' +
      '<div class="checkpoint__actions"><button class="btn btn--primary" data-check type="button">Complete</button><span class="checkpoint__result"></span></div><div class="lesson-done" data-lesson-done>Done.</div></div></div>', 'M');
    assert.deepEqual(r.checkpoint, {
      title: 'Check',
      quiz: [{ id: 'q1', text: 'Which?', options: [{ value: 'a', label: 'Not **this**' }, { value: 'b', label: 'This' }], correct: 'b', why: 'Because.', door: 'rep' }],
      checklist: [{ text: 'Did it', door: null }, { text: 'Owner thing', door: 'owner' }],
    });
    const ul = lessonText('<div class="checkpoint" data-checkpoint><ul class="check-list"><li><label><input type="checkbox"> I read it</label></li></ul></div>', 'M');
    assert.deepEqual(ul.checkpoint.checklist, [{ text: 'I read it', door: null }]);
  });
  test('markup it does not know throws instead of dropping words', () => {
    for (const bad of ['<img src="x">', '<div class="mystery"><p>x</p></div>', '<p><span class="new">x</span></p>', '<iframe></iframe>',
      '<p class="lede">x</p>', '<pre><b>x</b></pre>', '<ul><p>x</p></ul>', '<table><caption>x</caption></table>', '<p><button>x</button></p>']) {
      assert.throws(() => one(bad), /not something the lesson text knows|inside a|directly inside/, bad);
    }
    assert.throws(() => lessonText('<section id="s"><p>x</p></section>' + CHECKPOINT, 'M'), /without data-pin/);
    assert.throws(() => lessonText('<p>x</p>', 'M'), /no checkpoint/);
    assert.throws(() => lessonText(`<section data-pin id="intro"><h2>x</h2></section>${CHECKPOINT}`, 'M'), /kept for the words before/);
  });
});

describe('the build and _learn-lessons.json', () => {
  const outputs = buildOutputs(REPO);
  const committed = JSON.parse(read(LESSONS_FILE));
  const built = reg.courses.filter((c) => c.status !== 'retired');

  test('is generated, committed and fresh', () => {
    assert.equal(outputs.get(LESSONS_FILE), read(LESSONS_FILE));
  });
  test('holds every built course, drafts too, in registry order; no retired course', () => {
    assert.deepEqual(Object.keys(committed.courses), built.map((c) => c.key));
    for (const c of reg.courses.filter((x) => x.status === 'retired')) assert.equal(committed.courses[c.key], undefined);
  });
  test('each module: title, minutes, the fragment\'s sections and questions, its achievements', () => {
    for (const course of built) {
      const ach = fs.existsSync(path.join(REPO, `learn/content/${course.key}/achievements.json`))
        ? achievementsForBrowser(JSON.parse(read(`learn/content/${course.key}/achievements.json`)), course) : {};
      course.modules.forEach((mod, i) => {
        const m = committed.courses[course.key].modules[i];
        const html = read(`learn/content/${course.key}/${mod.key}.html`);
        const parsed = parseFragment(html);
        assert.equal(m.key, mod.key);
        assert.equal(m.title, mod.title);
        assert.equal(m.minutes, mod.minutes);
        const ids = m.sections.map((s) => s.id).filter((id) => id !== INTRO_ID);
        assert.deepEqual(ids, parsed.sections.map((s) => s.id), `${course.key}/${mod.key}`);
        assert.deepEqual(m.checkpoint.quiz.map((q) => [q.id, q.correct, q.door]),
          parsed.checkpoint.quizzes.map((q) => [q.name, q.correct, q.door || null]));
        assert.equal(m.checkpoint.checklist.length, parsed.checkpoint.checks);
        assert.deepEqual(m.achievements.map((a) => a.key), (ach[mod.key] || []).map((a) => a.key));
        for (const s of m.sections) assert.ok(s.text.length > 0, `${mod.key}#${s.id} has words`);
      });
    }
  });
  test('the audit course carries the same scorecard the site scores with', () => {
    const la = reg.courses.find((c) => c.key === 'local-audit');
    const errors = [];
    assert.deepEqual(committed.courses['local-audit'].scorecard, scorecardForBrowser(resolveTokensDeep(JSON.parse(read('learn/content/local-audit/scorecard.json')), la, errors)));
    assert.deepEqual(errors, []);
    assert.equal(committed.courses['local-audit'].modules.find((m) => m.scorecard).key, 'run-the-audit');
  });
  test('no page chrome leaks into the text', () => {
    // "<slug>" in a code span is a placeholder in the lesson, not markup.
    assert.doesNotMatch(read(LESSONS_FILE), /door-tag|prompt-card__|data-check|Copy<\/button>|<(p|div|span|section|label|input|button|a|li|ul|table|tr|td)[ >]/);
  });
  // Every course's text rides in two functions (learn-api through
  // _learn-shared.js, and learn-mcp) and is parsed on each cold start. The cap
  // is a tripwire for bloat (markup leaking in, a course copied twice), far
  // under Netlify's own function size limit. It was 400 KB until marketing-pro
  // (15 chapters) joined: about 634 KB measured then, so 800 KB leaves room
  // for one more short course before anyone has to look again.
  test('stays compact (under 800 KB)', () => {
    assert.ok(Buffer.byteLength(read(LESSONS_FILE)) < 800 * 1024);
  });
  test('lessonsData names the file when a fragment cannot be read', () => {
    const course = { key: 'x', title: 'X', short: 'X', status: 'draft', final: 'm', modules: [{ key: 'm', title: 'M', minutes: 1 }] };
    assert.throws(() => lessonsData([course], { 'x/m': '<video></video>' }, {}, {}), /learn\/content\/x\/m\.html: lesson text: <video>/);
  });
});

describe('core.lessonTextForDoor', () => {
  const text = 'All.\n\n:::door rep\nRep only.\n:::\n\n:::door owner\nOwner only.\n:::\n\nEnd.';
  test('keeps the learner\'s door, drops the other', () => {
    assert.equal(core.lessonTextForDoor(text, 'rep'), 'All.\n\nRep only.\n\nEnd.');
    assert.equal(core.lessonTextForDoor(text, 'owner'), 'All.\n\nOwner only.\n\nEnd.');
  });
  test('with no door, every block under a bold door line', () => {
    assert.equal(core.lessonTextForDoor(text, null), 'All.\n\n**Rep door**\nRep only.\n\n**Owner door**\nOwner only.\n\nEnd.');
  });
  test('text without doors is unchanged', () => {
    assert.equal(core.lessonTextForDoor('a\n\nb', 'rep'), 'a\n\nb');
  });
});

describe('achievements with a door', () => {
  const la = reg.courses.find((c) => c.key === 'local-audit');
  const cc = reg.courses.find((c) => c.key === 'claude-code');
  const ok = { key: 'a-thing', title: 'A thing', how: 'You did it.' };
  test('a door must be one of the course\'s doors', () => {
    assert.deepEqual(validateAchievements({ start: [{ ...ok, door: 'rep' }] }, { ...la, modules: [{ key: 'start' }] }), []);
    assert.match(validateAchievements({ 'start-here': [{ ...ok, door: 'boss' }] }, la).join(), /door "boss" is not one of local-audit's doors/);
    assert.match(validateAchievements({ setup: [{ ...ok, door: 'rep' }] }, cc).join(), /claude-code has no doors/);
  });
  test('the browser data keeps a door only where one is set', () => {
    const out = achievementsForBrowser({ 'start-here': [ok, { ...ok, key: 'b', door: 'owner' }] }, la);
    assert.deepEqual(out['start-here'], [ok, { ...ok, key: 'b', door: 'owner' }]);
    assert.ok(!('door' in out['start-here'][0]));
  });
  test('local-audit: 1 or 2 per module, every module, unique keys, both doors used', () => {
    const def = JSON.parse(read('learn/content/local-audit/achievements.json'));
    assert.deepEqual(validateAchievements(def, la), []);
    assert.deepEqual(Object.keys(def), la.modules.map((m) => m.key));
    for (const list of Object.values(def)) assert.ok(list.length >= 1 && list.length <= 2);
    const doors = Object.values(def).flat().map((a) => a.door).filter(Boolean);
    assert.deepEqual([...new Set(doors)].sort(), ['owner', 'rep']);
  });
});
