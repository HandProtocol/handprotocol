// Fragment rules the build enforces: pinnable sections, one checkpoint,
// quiz answers that exist, radio names that don't collide.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseFragment, textOf } from '../lib/fragment.mjs';

const quiz = (name, correct, values = ['a', 'b', 'c']) =>
  `<div class="quiz-q" data-correct="${correct}">
    <p class="quiz-q__text">Q</p>
    ${values.map((v) => `<label><input type="radio" name="${name}" value="${v}"> ${v}</label>`).join('\n    ')}
  </div>`;
const checkpoint = (inner) =>
  `<div class="checkpoint" data-checkpoint><div class="checkpoint__body">${inner}
  <div class="checkpoint__actions"><button data-check>Go</button></div></div></div>`;
const section = (id, title = 'Title') => `<section data-pin id="${id}"><h2>${title}</h2><p>x</p></section>`;

describe('parseFragment', () => {
  test('a good fragment: sections with titles, one checkpoint, quiz and checks', () => {
    const f = parseFragment(
      section('one', 'Skill 1 &middot; Be <em>specific</em> &amp; kind') + section('two') +
      checkpoint(quiz('q1', 'b') + quiz('q2', 'a') + '<label><input type="checkbox"> done</label>')
    );
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.sections.map((s) => s.id), ['one', 'two']);
    assert.equal(f.sections[0].title, 'Skill 1 &middot; Be specific & kind');
    assert.equal(f.checkpoint.quizzes.length, 2);
    assert.deepEqual(f.checkpoint.quizzes[0], { name: 'q1', correct: 'b', options: ['a', 'b', 'c'] });
    assert.equal(f.checkpoint.checks, 1);
  });
  test('sections without data-pin are ignored', () => {
    const f = parseFragment('<section id="intro"><h2>x</h2></section>' + section('a') + checkpoint(''));
    assert.deepEqual(f.sections.map((s) => s.id), ['a']);
  });
  test('duplicate and unsafe ids', () => {
    const f = parseFragment(section('a') + section('a') + section('Bad_Id') + checkpoint(''));
    assert.match(f.errors.join('\n'), /"a" is used twice/);
    assert.match(f.errors.join('\n'), /"Bad_Id" is not safe as an anchor/);
  });
  test('a pinnable section with no id', () => {
    assert.match(parseFragment('<section data-pin><h2>x</h2></section>' + checkpoint('')).errors.join(), /has no id/);
  });
  test('zero or two checkpoints', () => {
    assert.match(parseFragment(section('a')).errors.join(), /exactly one .*found 0/);
    assert.match(parseFragment(checkpoint('') + checkpoint('')).errors.join(), /found 2/);
    assert.match(parseFragment('<div class="box" data-checkpoint></div>').errors.join(), /class "checkpoint"/);
  });
  test('data-correct must match an option', () => {
    assert.match(parseFragment(checkpoint(quiz('q1', 'd'))).errors.join(), /data-correct="d" matches none/);
    assert.match(parseFragment(checkpoint('<div class="quiz-q"><input type="radio" name="q1" value="a"></div>')).errors.join(), /no data-correct/);
  });
  test('radio names: one per question, unique per page', () => {
    assert.match(parseFragment(checkpoint(quiz('q1', 'a') + quiz('q1', 'b'))).errors.join(), /"q1" is also used by question 1/);
    const mixed = '<div class="quiz-q" data-correct="a"><input type="radio" name="q1" value="a"><input type="radio" name="q2" value="b"></div>';
    assert.match(parseFragment(checkpoint(mixed)).errors.join(), /must share one name/);
  });
  test('textOf strips tags and decodes entities', () => {
    assert.equal(textOf('<b>Level up</b> &amp;\n  graduate&#39;s'), "Level up & graduate's");
  });
});
