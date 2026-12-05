// Second fix pass on the claude-code lessons: the facts a beginner's steps
// depend on stay in place (connector scope, Manual in the terminal, Build's
// stopping points and honest length, the Start here check, video chapters).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { textOf } from '../lib/fragment.mjs';

const DIR = 'learn/content/claude-code';
const read = (f) => fs.readFileSync(path.join(REPO, DIR, f), 'utf8');
const section = (html, id) => {
  const at = html.indexOf(`id="${id}"`);
  assert.notEqual(at, -1, `no section ${id}`);
  return html.slice(at, html.indexOf('</section>', at));
};
const course = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'))
  .courses.find((c) => c.key === 'claude-code');

describe('connectors: the free docs example works from any folder', () => {
  const html = read('connectors.html');
  test('every claude mcp add line uses --scope user', () => {
    const adds = html.match(/claude mcp add [^<]*/g) || [];
    const commands = adds.filter((l) => /https:\/\//.test(l));
    assert.ok(commands.length >= 1);
    for (const l of commands) assert.match(l, /--scope user/, l);
  });
  test('the learner is told how to see that it worked', () => {
    const b = section(html, 'add-a-connector');
    assert.match(b, /<code>claude mcp list<\/code>/);
    assert.match(b, /Connected/);
    assert.match(b, /<code>Added<\/code>/);
  });
});

describe('setup: the terminal route reaches Manual', () => {
  const b = section(read('setup.html'), 'terminal-way');
  test('names the key and the status line text from the docs', () => {
    assert.match(b, /<kbd>Shift<\/kbd> \+ <kbd>Tab<\/kbd>/);
    assert.match(b, /<code>manual mode on<\/code>/);
    assert.match(b, /Done when<\/strong>[^<]*<code>manual mode on<\/code>/);
  });
});

describe('build-the-app: consistent stops and an honest length', () => {
  const html = read('build-the-app.html');
  test('four stopping points, and the first one names only a file that exists by then', () => {
    assert.equal(html.split('A good place to stop for today').length - 1, 4);
    const brief = section(html, 'write-brief');
    assert.doesNotMatch(brief, /NOTES\.md/);
  });
  test('approving the plan says how to stay in Manual', () => {
    const b = section(html, 'scaffold');
    assert.match(b, /Yes, manually\s+approve edits/);
    assert.match(b, /manual mode on/);
  });
  test('the five-loop checklist item has a matching instruction', () => {
    assert.match(html, /at least five times/);
    assert.match(section(html, 'the-loop'), /at least five loops/);
  });
  test('module minutes are three hours or more, and the course total is stated the same everywhere', () => {
    const build = course.modules.find((m) => m.key === 'build-the-app');
    assert.ok(build.minutes >= 180, `${build.minutes}`);
    const hours = Math.round(course.modules.reduce((n, m) => n + m.minutes, 0) / 60);
    assert.ok(course.homeChips.some((c) => c.includes(`About ${hours} hours`)), course.homeChips.join(' | '));
    const words = { 6: 'six', 7: 'seven', 8: 'eight' }[hours];
    const start = textOf(read('start-here.html'));
    assert.ok(start.includes(`about ${words} hours`), `start-here should say about ${words} hours`);
    assert.doesNotMatch(start, /five and a half hours/);
  });
});

describe('the Start here check', () => {
  const def = JSON.parse(read('baseline.json'));
  test('knowledge questions only, one or two per module, nine or ten in all', () => {
    for (const q of def.questions) assert.doesNotMatch(q.text, /^(Have|Do) you\b/, q.id);
    const per = {};
    for (const q of def.questions) per[q.module] = (per[q.module] || 0) + 1;
    for (const m of course.modules.filter((x) => x.key !== 'start-here')) {
      assert.ok(per[m.key] >= 1 && per[m.key] <= 2, `${m.key}: ${per[m.key]}`);
    }
    assert.ok(def.questions.length >= 8 && def.questions.length <= 10);
  });
});

describe('video links match the video\'s published chapters', () => {
  // Chapter starts in the description and chapter list of youtube.com/watch?v=Cm-aOd5qSyY.
  const CHAPTERS = { setup: 43, prompting: 237, context: 484, connectors: 686, skills: 794,
    'build-the-app': 852, subagents: 1478, 'loop-engineering': 1543 };
  test('each watch points at its chapter start, and the lesson names the chapter', () => {
    for (const m of course.modules.filter((x) => x.watch)) {
      assert.equal(m.watch.seconds, CHAPTERS[m.key], m.key);
      assert.match(read(`${m.key}.html`), /covers this in its "[^"]+" chapter/, m.key);
    }
  });
  test('Start here says the video uses a terminal while the course starts in the desktop app', () => {
    const t = textOf(read('start-here.html'));
    assert.match(t, /video installs Claude Code in a terminal/);
    assert.match(t, /starts you in the desktop app/);
  });
});
