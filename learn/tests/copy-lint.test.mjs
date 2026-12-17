// House copy rules (AGENTS.md): no em dashes and no "--" in prose, no
// side-stripe accents, no four-up stat tiles. Code (<pre>, <code>, CLI flags)
// is exempt. The nine lesson fragments keep their prose for now and are
// allowlisted by exact path until they are rewritten.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { buildOutputs } from '../build.mjs';
import { sliceArticle } from '../scripts/extract-legacy.mjs';

const ALLOWLIST = [
  'learn/content/claude-code-101/00-welcome.html',
  'learn/content/claude-code-101/01-what-is-claude-code.html',
  'learn/content/claude-code-101/02-set-up.html',
  'learn/content/claude-code-101/03-first-conversation.html',
  'learn/content/claude-code-101/04-core-skills.html',
  'learn/content/claude-code-101/05-plan-your-app.html',
  'learn/content/claude-code-101/06-build-and-iterate.html',
  'learn/content/claude-code-101/07-put-it-online.html',
  'learn/content/claude-code-101/08-level-up.html',
];
const BAD = /—|--/;
// Both copies: folded above the lesson, and the rail beside it (outside the article since the third design round).
const SECTION_LIST = /<nav class="section-(?:list|rail)"[\s\S]*?<\/nav>/g;
const outputs = buildOutputs(REPO);
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

// Visible text plus the attributes people read, without code.
export function proseOf(html) {
  const s = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|pre|code)\b[\s\S]*?<\/\1>/gi, ' ');
  const attrs = [...s.matchAll(/\s(?:content|title|placeholder|aria-label|alt)="([^"]*)"/g)].map((m) => m[1]);
  return [s.replace(/<[^>]*>/g, ' '), ...attrs].join(' ');
}

// String literals of a JS file, skipping comments and regex literals.
export function stringLiterals(src) {
  const out = [];
  let i = 0;
  let prev = '';
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i === -1) break; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 2; continue; }
    if (c === '/' && (prev === '' || /[(,=:[!&|?{};+]/.test(prev))) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length && (src[j] !== '/' || inClass)) {
        if (src[j] === '\\') j++;
        else if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        j++;
      }
      i = j + 1; prev = '/';
      continue;
    }
    if (c === '\'' || c === '"' || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; j++; }
      out.push(src.slice(i + 1, j));
      i = j + 1; prev = c;
      continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

const offending = (text) => (text.match(/.{0,40}(—|--).{0,40}/g) || []).map((s) => s.trim());

describe('no em dash or "--" in copy', () => {
  test('generated chrome on every page (lesson bodies aside)', () => {
    for (const [rel, html] of outputs) {
      if (!rel.endsWith('.html')) continue;
      const body = /<article class="lesson/.test(html) ? sliceArticle(html) : '';
      // The "On this page" list repeats the lesson's own headings: it is
      // lesson text (fragment rules above), checked against the body below.
      const chrome = html.replace(body, '').replace(SECTION_LIST, '');
      assert.deepEqual(offending(proseOf(chrome)), [], rel);
    }
  });
  test('the "On this page" list only repeats headings from the lesson body', () => {
    for (const [rel, html] of outputs) {
      const list = SECTION_LIST.exec(html);
      SECTION_LIST.lastIndex = 0;
      if (!list) continue;
      const body = proseOf(sliceArticle(html)).replace(/\s+/g, ' ');
      const titles = [...list[0].matchAll(/data-section-link="([^"]+)">([^<]*)</g)];
      assert.ok(titles.length > 1, rel);
      for (const [, id, title] of titles) {
        if (id === 'checkpoint') { assert.equal(title, 'Checkpoint'); continue; }
        const text = title.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
        assert.ok(body.includes(text), `${rel}: "${text}" is not a heading in the lesson`);
      }
    }
  });
  test('fragments outside the allowlist', () => {
    const dir = path.join(REPO, 'learn/content');
    for (const course of fs.readdirSync(dir)) {
      // A file beside the course folders (agent-setup.json, agent-signin.json) is copy too. Its
      // `copy` values are commands to paste (CLI flags), not prose.
      if (!fs.statSync(path.join(dir, course)).isDirectory()) {
        const raw = read(`learn/content/${course}`);
        const prose = /^agent-(setup|signin)\.json$/.test(course)
          ? JSON.parse(raw).flatMap((a) => [a.name, ...a.steps.flatMap((s) => [s.text, s.label || ''])]).join('\n')
          : raw;
        assert.deepEqual(offending(proseOf(prose)), [], course);
        continue;
      }
      // A nugget course keeps each module's nuggets in a folder (<module>/<n>-<slug>.md).
      const files = fs.readdirSync(path.join(dir, course)).flatMap((f) => (fs.statSync(path.join(dir, course, f)).isDirectory()
        ? fs.readdirSync(path.join(dir, course, f)).map((g) => `${f}/${g}`) : [f]));
      for (const f of files) {
        const rel = `learn/content/${course}/${f}`;
        if (ALLOWLIST.includes(rel)) continue;
        // <module>.sources.md and .notes.md are research notes beside a
        // fragment, never built or served; sources quote pages word for word.
        if (/\.(sources|notes)\.md$/.test(f)) continue;
        // Captions: the cue timing line ("00:01.000 --> 00:04.000") is not copy.
        // A nugget's front matter fences (---) are structure, not copy.
        const text = f.endsWith('.vtt') ? read(rel).replace(/^.*-->.*$/gm, '') : f.endsWith('.md') ? read(rel).replace(/^---\n[\s\S]*?\n---\n/, '') : read(rel);
        assert.deepEqual(offending(proseOf(text)), [], rel);
      }
    }
  });
  test('the allowlist is exactly the nine lesson fragments, and each still needs it', () => {
    assert.equal(ALLOWLIST.length, 9);
    for (const rel of ALLOWLIST) assert.ok(BAD.test(proseOf(read(rel))), `${rel} is clean now: drop it from the allowlist`);
  });
  test('registry strings', () => {
    const walk = (v, where) => {
      if (typeof v === 'string') assert.ok(!BAD.test(v), `${where}: ${v}`);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${where}.${k}`);
    };
    walk(JSON.parse(read('learn/courses.json')), 'courses.json');
  });
  test('strings in learn.js and learn-api.js', () => {
    for (const rel of ['web/academy/learn.js', 'netlify/functions/learn-api.js', 'netlify/functions/_learn-shared.js', 'netlify/functions/learn-mcp.js']) {
      // Class names (btn--small, mod-dot--stuck) are BEM, not copy.
      const bad = stringLiterals(read(rel))
        .filter((s) => BAD.test(proseOf(s).replace(/[\w-]*[a-z0-9]--[a-z][\w-]*/g, '')));
      assert.deepEqual(bad, [], rel);
    }
  });
  test('the literal scanner skips comments and regexes but sees strings', () => {
    const lits = stringLiterals("// a — b\nvar x = 'one — two'; /* -- */ s.replace(/\"/g, '&quot;'); f(`t`);");
    assert.deepEqual(lits, ['one — two', '&quot;', 't']);
  });
  test('code is exempt: <pre> and <code> may carry CLI flags', () => {
    assert.equal(offending(proseOf('<p>Run <code>claude --help</code></p><pre>npm i --save</pre>')).length, 0);
    assert.equal(offending(proseOf('<p>Wait — no.</p>')).length, 1);
  });
});

describe('visual rules in the course stylesheet and chrome', () => {
  const css = read('web/academy/style.css');
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .map((m) => ({ selectors: m[1].split(',').map((s) => s.trim()), body: m[2] }));

  test('no side-stripe accents', () => {
    assert.doesNotMatch(css, /border-(left|right)\s*:\s*[2-9]px/);
    assert.doesNotMatch(css, /border-(left|right)-(color|width)\s*:/);
  });
  test('no stat-tile grid: the coach summary is a key-value list', () => {
    assert.doesNotMatch(css, /stat-tile/);
    assert.doesNotMatch(read('web/academy/learn.js'), /stat-tile/);
    assert.match(outputs.get('web/academy/coach/index.html'), /<dl class="key-value" data-coach-summary><\/dl>/);
  });
  test('classes that share an element with .container use padding longhand', () => {
    const shared = new Set();
    for (const [rel, html] of outputs) {
      if (!rel.endsWith('.html')) continue;
      for (const m of html.matchAll(/class="([^"]*)"/g)) {
        const list = m[1].split(/\s+/);
        if (list.includes('container')) list.filter((c) => !c.startsWith('container')).forEach((c) => shared.add(c));
      }
    }
    assert.ok(shared.size > 3);
    for (const cls of shared) {
      const own = new RegExp(`^[\\w.-]*\\.${cls}(?![\\w-])[\\w.:-]*$`);
      for (const r of rules) {
        if (r.selectors.some((s) => own.test(s))) {
          assert.doesNotMatch(r.body, /(^|[;\s])padding\s*:/, `.${cls} sits on a .container: use padding-top/-bottom`);
        }
      }
    }
  });
});
