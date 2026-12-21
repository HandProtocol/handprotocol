// HAND's public pages never name a specific AI model or its maker: say what it is
// (an open model, a hosted model) instead. Checked over every page a visitor can
// read without a login, except HAND Academy, whose courses are about those tools, and the
// sites made for other people (demos, client projects), which carry their own words.
// Run: node --test netlify/tests/public-copy.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const NAMES = /\b(claude|anthropic|openai|chatgpt|gpt(?:[- ]?\d[\w.]*)?|gemini|llama|mistral|mixtral|deepseek|qwen|grok|copilot|gemma|cohere|perplexity)\b/i;

const NOT_CHECKED = [
  'academy/', 'landingpage/', 'demos/', 'project/', '3handshealing/', 'kc-collective/', 'cafenenai/',
  'grants/', 'fiscal/decision/', 'mystichearts/brief/', 'mystichearts/airstreamstudio/', // behind a login
  'start/', 'onboarding-wireframe/', 'kitties/', // behind a login
];

// What a person, a screen reader or a search result shows: text, titles and
// descriptions. Addresses are left out (a link may go to the Claude Code course).
function words(html) {
  const shown = [...html.matchAll(/\b(?:content|alt|title|aria-label|placeholder)="([^"]*)"/g)].map((m) => m[1]).filter((v) => !/^https?:/.test(v));
  const text = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
  return [...text.split('\n'), ...shown].map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const pages = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard', 'web'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\0').filter((f) => f.endsWith('.html') && !NOT_CHECKED.some((dir) => f.startsWith(`web/${dir}`)));

test('no public page names an AI model or its maker', () => {
  for (const must of ['web/foundation-campaign/index.html', 'web/sovereign-reciprocates/index.html', 'web/governance/index.html', 'web/discovery/index.html']) {
    assert.ok(pages.includes(must), `${must} is checked`);
  }
  const found = pages.flatMap((file) => words(readFileSync(path.join(ROOT, file), 'utf8'))
    .filter((line) => NAMES.test(line)).map((line) => `${file}: ${line.slice(0, 160)}`));
  assert.deepEqual(found, []);
});

test('the check reads text, descriptions and alt, not addresses or comments', () => {
  const named = (html) => words(html).some((line) => NAMES.test(line));
  assert.ok(named('<p>Built on GPT-4o</p>'));
  assert.ok(named('<meta name="description" content="Runs on Claude">'));
  assert.ok(named('<img src="/a.png" alt="The Llama logo">'));
  assert.ok(!named('<a href="/academy/claude-code/">Start the course</a><!-- Claude -->'));
});

// Claims that went out of date or could not be shown to be true, taken down 2026-12-15.
const RETIRED = [/\$66K\b/i, /\$66,666/, /40\+ (sources )?cited/i, /other two are landing/i, /\bindiegogo\b/i, /refreshed (sundays|wednesdays)/i, /in legal review/i, /supporter wall/i, /up to \d+% rewards/i, /tax-deductible once HAND/i];

test('claims taken down do not come back', () => {
  const files = [...pages, 'web/assets/og-card.html'];
  const found = [...new Set(files)].filter((f) => !f.startsWith('web/legacy/')).flatMap((file) => words(readFileSync(path.join(ROOT, file), 'utf8'))
    .filter((line) => RETIRED.some((re) => re.test(line))).map((line) => `${file}: ${line.slice(0, 160)}`));
  assert.deepEqual(found, []);
});

test('the questions page promises no tax deduction and its money lines match the homepage', () => {
  const faq = words(readFileSync(path.join(ROOT, 'web/faq/index.html'), 'utf8')).join(' ');
  const home = words(readFileSync(path.join(ROOT, 'web/foundation-campaign/index.html'), 'utf8')).join(' ');
  assert.match(faq, /Is my gift tax-deductible\? No, not today\./);
  for (const amount of faq.match(/\$[\d,]+/g)) assert.ok(home.includes(amount), `${amount} is on the homepage`);
});
