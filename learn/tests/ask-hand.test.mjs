// The Ask HAND bubble on lesson pages (2026-12-15): a reader with no account
// has a way to write to HAND. Run: node --test learn/tests/ask-hand.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ASK_HAND } from '../lib/templates.mjs';
import { learnPolicy, directives } from '../lib/csp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const pages = execFileSync('git', ['ls-files', 'web/academy/*.html'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
const css = read('web/academy/style.css');

test('every lesson page loads it once; no other Learn page does', () => {
  let lessons = 0;
  for (const rel of pages) {
    const html = read(rel);
    const lesson = /<body[^>]*\sdata-lesson="/.test(html);
    lessons += lesson ? 1 : 0;
    assert.equal(html.split('feedback-widget.js').length - 1, lesson ? 1 : 0, rel);
    if (lesson) assert.ok(html.includes(ASK_HAND), rel);
  }
  assert.ok(lessons > 20, `${lessons} lessons`);
});

test('it opens on Feedback, and asks for the same file as the rest of the site', () => {
  assert.match(ASK_HAND, /data-mode="feedback"/);
  const ours = /feedback-widget\.js\?v=\d+/.exec(ASK_HAND)[0];
  const site = execFileSync('git', ['grep', '-hoE', 'feedback-widget\\.js\\?v=[0-9]+', '--', 'web/*.html'], { cwd: ROOT, encoding: 'utf8' });
  assert.deepEqual([...new Set(site.split('\n').filter(Boolean))], [ours]);
});

test('the /academy/ policy allows it as it is: our own script, its style, our own endpoint', () => {
  const d = directives(learnPolicy(read('netlify.toml')));
  assert.ok(d['script-src'].includes("'self'"));
  assert.ok(d['style-src'].includes("'unsafe-inline'"));
  assert.ok(d['connect-src'].includes("'self'"));
  const widget = read('web/assets/feedback-widget.js').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(widget, /https?:\/\/|\beval\(|new Function/, 'nothing from another site');
});

test('signed in it is gone, on paper too; below 1080px it docks instead of floating', () => {
  assert.match(css, /html\.signed-in #hand-fb-root \{ display: none; \}/);
  const at = css.indexOf('"Ask HAND" (/assets/feedback-widget.js)');
  const dock = css.slice(css.indexOf('@media (max-width: 1079px)', at), css.indexOf('@media (min-width: 1080px)', at));
  assert.match(dock, /body\[data-lesson\] #hand-fb-btn \{\s*left: 0; right: 0; bottom: 0;[^}]*min-height: var\(--dock\)/);
  assert.match(css.slice(css.indexOf('@media print')), /#hand-fb-root/);
});

test('the terms say what is kept', () => {
  assert.match(read('web/academy/terms/index.html').replace(/\s+/g, ' '), /If you write to us with the Ask HAND button, we keep your note, the page you sent it from and what kind of browser it was, and your name or email only if you type them\./);
});
