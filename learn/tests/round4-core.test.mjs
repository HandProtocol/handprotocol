// Round 4 (research items 1, 2, 3, 7, 16): one grading rule for every item
// type, the review schedule, "Check me", "Gone quiet", and the fragment
// grammar that feeds them (learn/content/GRAMMAR.md).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import core from '../lib/core-esm.mjs';
import { parseFragment, shapeQuizzes, reviewItems } from '../lib/fragment.mjs';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-12-01T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

describe('grading: one rule for the page, the server and the agent endpoint', () => {
  test('a choice question is right only on its own value; "I\'m not sure" is always a miss', () => {
    assert.equal(core.gradeAnswer({ correct: 'b' }, 'b'), true);
    assert.equal(core.gradeAnswer({ correct: 'b' }, 'a'), false);
    assert.equal(core.gradeAnswer({ correct: 'b' }, core.UNSURE), false);
    assert.equal(core.gradeAnswer({ correct: core.UNSURE }, core.UNSURE), false);
    assert.equal(core.gradeAnswer({ correct: 'b' }, null), false);
    assert.equal(core.gradeAnswer({ correct: 'b' }, ''), false);
  });
  test('a typed answer ignores case, spaces, quotes, backticks and a final full stop', () => {
    const q = { type: 'text', accept: core.parseAccept('CLAUDE.md; the claude md file') };
    for (const a of ['claude.md', ' CLAUDE.MD ', '`claude.md`', '"Claude.md".', 'The  Claude   MD file']) {
      assert.equal(core.gradeAnswer(q, a), true, a);
    }
    for (const a of ['claude', 'claude.md file', '', core.UNSURE, 42, 'x'.repeat(core.TYPED_MAX + 1)]) {
      assert.equal(core.gradeAnswer(q, a), false, String(a));
    }
  });
  test('a /pattern/ entry matches the whole answer, any case; a broken one matches nothing', () => {
    const q = { type: 'text', accept: ['/\\/?init/', '/(/'] };
    assert.equal(core.gradeAnswer(q, '/init'), true);
    assert.equal(core.gradeAnswer(q, 'INIT'), true);
    assert.equal(core.gradeAnswer(q, 'run /init now'), false);
    assert.equal(core.acceptPattern('/(/'), null);
  });
  test('a typed question with no type given is never right (old callers grade choice questions only)', () => {
    assert.equal(core.gradeAnswer({ correct: null, accept: ['x'] }, 'x'), false);
  });
  test('gradeCheckpoint: "not sure" is a miss with a mark, never saved; typed answers are saved clipped', () => {
    const g = core.gradeCheckpoint({
      questions: [
        { name: 'q1', correct: 'a', chosen: core.UNSURE },
        { name: 'q2', type: 'text', accept: ['plan mode'], chosen: 'Plan mode' },
      ],
    });
    assert.equal(g.outcome, 'retry_answers');
    assert.deepEqual(g.questions[0], { name: 'q1', answered: true, right: false, unsure: true });
    assert.equal(g.questions[1].right, true);
    assert.deepEqual(g.checkpoint.quiz, { q2: 'Plan mode' });
    const pass = core.gradeCheckpoint({ questions: [{ name: 'q2', type: 'text', accept: ['plan mode'], chosen: 'plan mode' }] });
    assert.equal(pass.outcome, 'pass');
  });
  test('old saved answers keep grading the same way', () => {
    const g = core.gradeCheckpoint({ questions: [{ name: 'q1', correct: 'a', chosen: 'a' }, { name: 'q2', correct: 'c', chosen: 'c' }] });
    assert.equal(g.outcome, 'pass');
    assert.deepEqual(g.checkpoint.quiz, { q1: 'a', q2: 'c' });
  });
  test('shuffled keeps every option and makes a new order', () => {
    const list = ['a', 'b', 'c', 'd'];
    let i = 0;
    const seq = [0.1, 0.9, 0.5];
    const out = core.shuffled(list, () => seq[i++ % seq.length]);
    assert.deepEqual([...out].sort(), list);
    assert.deepEqual(list, ['a', 'b', 'c', 'd'], 'the input is not changed');
  });
});

describe('"Check me" on a section', () => {
  test('passes only when every tagged item is right; a miss points at its step', () => {
    const items = [{ step: null }, { step: 'step-3' }, { step: 'step-4' }];
    assert.deepEqual(core.checkMeOutcome(items, [{ right: true }, { right: true }, { right: true }]), { passed: true, step: null, missed: 0 });
    assert.deepEqual(core.checkMeOutcome(items, [{ right: true }, { right: false }, { right: false }]), { passed: false, step: 'step-3', missed: 2 });
    assert.deepEqual(core.checkMeOutcome(items, [{ right: false }, { right: true }, { right: true }]), { passed: false, step: null, missed: 1 });
  });
  test('a section with no tagged items never passes (the page shows "Skip this section" instead)', () => {
    assert.equal(core.checkMeOutcome([], []).passed, false);
  });
});

describe('spaced review: about 1 day, 1 week, 1 month after a module', () => {
  const seeded = core.reviewSeed(null, { setup: iso(T0), context: null }, T0);
  test('seeding records when each module was finished, once', () => {
    assert.deepEqual(seeded.m.setup, { d: iso(T0), s: 0 });
    assert.equal(seeded.m.context.d, iso(T0));
    const again = core.reviewSeed(seeded, { setup: iso(T0 + 5 * DAY) }, T0 + 5 * DAY);
    assert.equal(again.m.setup.d, iso(T0), 'an existing entry is kept');
  });
  test('nothing is due the same day; a round is due after a day, then after a week, then a month', () => {
    assert.deepEqual(core.reviewDue(seeded, T0 + 2 * 60 * 60 * 1000), []);
    assert.deepEqual(core.reviewDue(seeded, T0 + DAY), ['setup', 'context']);
    let r = core.recordReview(seeded, ['setup', 'context'], 3, 4, T0 + DAY);
    assert.equal(r.m.setup.s, 1);
    assert.deepEqual([r.m.setup.r, r.m.setup.t], [3, 4]);
    assert.deepEqual(core.reviewDue(r, T0 + 3 * DAY), []);
    assert.deepEqual(core.reviewDue(r, T0 + 7 * DAY), ['setup', 'context']);
    r = core.recordReview(r, ['setup'], 4, 4, T0 + 7 * DAY);
    r = core.recordReview(r, ['setup'], 4, 4, T0 + 30 * DAY);
    assert.equal(r.m.setup.s, 3);
    assert.deepEqual(core.reviewDue(r, T0 + 400 * DAY), ['context'], 'three rounds and done: no more');
  });
  test('back after two months: one round, not three in a row', () => {
    const r = core.recordReview(seeded, ['setup'], 1, 3, T0 + 60 * DAY);
    assert.equal(r.m.setup.s, 3);
  });
  test('a saved review is cleaned: unknown keys, bad dates and bad numbers dropped', () => {
    const clean = core.normalizeReview({ m: { 'Bad Key': { d: iso(T0) }, ok: { d: 'nope' }, good: { d: iso(T0), s: 9, r: 5, t: 2, x: 1 } }, extra: 1 });
    assert.deepEqual(clean, { m: { good: { d: iso(T0), s: 0 } } });
  });
  test('merge keeps the further-along round per module', () => {
    const a = core.recordReview(seeded, ['setup'], 1, 1, T0 + DAY);
    const merged = core.mergeReview(seeded, a);
    assert.equal(merged.m.setup.s, 1);
    assert.equal(merged.m.context.s, 0);
  });
  const bank = [
    { id: 'setup/q1', module: 'setup', review: true }, { id: 'setup/q2', module: 'setup', review: true },
    { id: 'context/q1', module: 'context', review: true }, { id: 'context/q2', module: 'context', section: 'claude-md' },
    { id: 'skills/q1', module: 'skills', section: 'what-a-skill-is' },
  ];
  test('the pool is review items from the modules, plus items tagged to skipped sections', () => {
    assert.deepEqual(core.reviewPool(bank, ['setup'], []).map((i) => i.id), ['setup/q1', 'setup/q2']);
    assert.deepEqual(core.reviewPool(bank, ['context'], ['what-a-skill-is']).map((i) => i.id), ['context/q1', 'skills/q1']);
    assert.deepEqual(core.reviewPool(bank, [], []), []);
  });
  test('a round spreads over the modules and stops at the count', () => {
    const picked = core.pickSpread(core.reviewPool(bank, ['setup', 'context'], []), 2, () => 0.5);
    assert.equal(picked.length, 2);
    assert.deepEqual(picked.map((i) => i.module).sort(), ['context', 'setup']);
    assert.equal(core.pickSpread([], 3).length, 0);
  });
  test('"Quiz me on my pins" asks the items tagged to pinned sections', () => {
    assert.deepEqual(core.pinItems(bank, [{ anchor: 'claude-md' }, { anchor: 'nothing-here' }]).map((i) => i.id), ['context/q2']);
  });
});

describe('Gone quiet (coach view)', () => {
  const now = T0 + 10 * DAY;
  test('asked for help, still open, quiet for 2 days', () => {
    assert.equal(core.quietReason({ stuckOpenAt: iso(T0), lastActivity: iso(now - 2 * DAY) }, now), 'stuck');
    assert.equal(core.quietReason({ stuckOpenAt: iso(T0), lastActivity: iso(now - DAY) }, now), null);
  });
  test('part way through a module, quiet for 5 days', () => {
    assert.equal(core.quietReason({ midModule: true, lastActivity: iso(now - 5 * DAY) }, now), 'paused');
    assert.equal(core.quietReason({ midModule: true, lastActivity: iso(now - 4 * DAY) }, now), null);
    assert.equal(core.quietReason({ midModule: false, lastActivity: iso(now - 50 * DAY) }, now), null);
  });
  test('a graduate or a learner with no activity on record is never listed', () => {
    assert.equal(core.quietReason({ graduated: true, midModule: true, lastActivity: iso(T0) }, now), null);
    assert.equal(core.quietReason({ midModule: true }, now), null);
  });
  test('median', () => {
    assert.equal(core.median([]), null);
    assert.equal(core.median([5, 1, 3]), 3);
    assert.equal(core.median([4, 1, 3, 2]), 2.5);
  });
});

// A small fragment with every part of the grammar.
const SECTION = (id, extra = '') => `<section data-pin id="${id}">\n  <h2>${id}</h2>\n  <p id="${id}-step-2">Step 2</p>${extra}\n</section>`;
const CP = (items) => `<div class="checkpoint" data-checkpoint>\n<div class="checkpoint__body">\n<div class="check-list">\n  <label data-verify="ran-init"><input type="checkbox"> I ran it</label>\n</div>\n${items}\n<div class="checkpoint__actions"><button data-check type="button">Complete this module</button></div>\n</div>\n</div>`;
const RADIO = (name, attrs = '', whys = true) => `<div class="quiz-q" data-correct="a"${attrs}>
  <p class="quiz-q__text">1 · Pick one</p>
  <label${whys ? ' data-why="Yes, because."' : ''}><input type="radio" name="${name}" value="a"> A</label>
  <label${whys ? ' data-why="No, because."' : ''}><input type="radio" name="${name}" value="b"> B</label>
  <p class="quiz-q__why">Because.</p>
</div>`;
const TYPED = (name, attrs = ' data-accept="claude.md; /\\/?init/"') => `<div class="quiz-q" data-type="text"${attrs}>
  <p class="quiz-q__text">2 · Name the file</p>
  <label>Your answer <input type="text" name="${name}"></label>
  <p class="quiz-q__why">It is CLAUDE.md.</p>
</div>`;

describe('the grammar (learn/content/GRAMMAR.md)', () => {
  const good = SECTION('one') + SECTION('two') + CP(RADIO('q1', ' data-section="one" data-step="one-step-2" data-review') + TYPED('q2', ' data-accept="claude.md" data-section="two"'));
  test('a fragment using every attribute parses clean', () => {
    const p = parseFragment(good);
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.checkpoint.quizzes[0], { name: 'q1', correct: 'a', options: ['a', 'b'], section: 'one', step: 'one-step-2', review: true });
    assert.deepEqual(p.checkpoint.quizzes[1], { name: 'q2', correct: null, options: [], type: 'text', accept: ['claude.md'], section: 'two' });
    assert.deepEqual(p.checkpoint.verifies, ['ran-init']);
  });
  test('a module with no tagged items still parses (nothing is required)', () => {
    assert.deepEqual(parseFragment(SECTION('one') + CP(RADIO('q1', '', false))).errors, []);
  });
  const bad = [
    ['data-section naming no section', CP(RADIO('q1', ' data-section="nope"')), /data-section="nope" is not a section/],
    ['data-step outside its section', SECTION('one') + SECTION('two') + CP(RADIO('q1', ' data-section="two" data-step="one-step-2"')), /data-step="one-step-2" is not an id inside section "two"/],
    ['data-step without data-section', SECTION('one') + CP(RADIO('q1', ' data-step="one-step-2"')), /data-step needs data-section/],
    ['data-why on some options only', CP(RADIO('q1').replace(' data-why="No, because."', '')), /data-why on 1 of 2 options/],
    ['the reserved value', CP(RADIO('q1').replace('value="b"', 'value="unsure"')), /kept for the "I'm not sure" choice/],
    ['a typed answer without data-accept', CP(TYPED('q2', '')), /needs data-accept/],
    ['a typed answer with a broken pattern', CP(TYPED('q2', ' data-accept="/(/"')), /does not compile/],
    ['a typed answer with data-correct', CP(TYPED('q2', ' data-accept="x" data-correct="a"')), /takes data-accept, not data-correct/],
    ['a typed answer with no label', CP(TYPED('q2').replace(/<label>Your answer (<input[^>]*>)<\/label>/, '$1')), /inside a <label>/],
    ['an unknown data-type', CP(TYPED('q2').replace('data-type="text"', 'data-type="essay"')), /data-type="essay" is not known/],
    ['data-verify off a label', CP(RADIO('q1')).replace('<div class="check-list">', '<div class="check-list" data-verify="x">'), /data-verify goes on a checklist <label>/],
  ];
  for (const [what, html, re] of bad) {
    test(`refused: ${what}`, () => {
      const errors = parseFragment(html).errors;
      assert.ok(errors.some((e) => re.test(e)), errors.join('\n'));
    });
  }
  test('the page form: a fieldset with a legend, and a native "I\'m not sure" radio on choice questions only', () => {
    const page = shapeQuizzes(good);
    assert.equal((page.match(/<fieldset class="quiz-q"/g) || []).length, 2);
    assert.equal((page.match(/<\/fieldset>/g) || []).length, 2);
    assert.match(page, /<legend class="quiz-q__text">1 · Pick one<\/legend>/);
    assert.equal((page.match(/value="unsure"/g) || []).length, 1);
    assert.match(page, /<label class="quiz-q__unsure"><input type="radio" name="q1" value="unsure"> I’m not sure<\/label>\s*<p class="quiz-q__why">/);
    assert.doesNotMatch(page, /<div class="quiz-q"/);
    assert.equal(shapeQuizzes('<p>no quiz</p>'), '<p>no quiz</p>');
  });
  test('the review bank holds tagged items only, with each option\'s explanation', () => {
    const items = reviewItems(good + CP(RADIO('q9')).replace(/data-checkpoint/, ''), 'mod');
    assert.deepEqual(items.map((i) => i.id), ['mod/q1', 'mod/q2']);
    assert.deepEqual(items[0].options, [{ value: 'a', html: 'A', why: 'Yes, because.' }, { value: 'b', html: 'B', why: 'No, because.' }]);
    assert.equal(items[0].text, 'Pick one');
    assert.equal(items[0].review, true);
    assert.equal(items[0].step, 'one-step-2');
    assert.equal(items[1].type, 'text');
    assert.deepEqual(items[1].accept, ['claude.md']);
    assert.equal(items[1].prompt, 'Your answer');
  });
});

describe('typed answers in the built lesson content', () => {
  test('a caller that passes only { correct } (the agent endpoint) grades a typed item by the same rule', () => {
    const correct = core.typedCorrect('/clear; clear');
    assert.equal(core.gradeAnswer({ correct }, ' /Clear '), true);
    assert.equal(core.gradeAnswer({ correct }, 'compact'), false);
    assert.equal(core.gradeAnswer({ correct: 'typed:not json' }, 'typed:not json'), false);
    const g = core.gradeCheckpoint({ questions: [{ name: 'q5', correct, chosen: 'clear' }] });
    assert.equal(g.outcome, 'pass');
  });
});
