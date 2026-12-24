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

// HAND is not incorporated, is not a registered nonprofit and has no fiscal sponsor.
// "Working toward 501(c)(3)" and "not incorporated yet" are fine; saying it already is
// one is not. Checked on every page HAND writes, the ones behind a login too, and on
// the call scripts, the cold templates, the prompts that write new ones, the academy's
// source, the grant boilerplate and the pages a visitor to the repo reads first.
// When the status changes, change the words first and then this list.
const NOT_YET_TRUE = [
  /\bHAND(?: Protocol)?(?: Foundation)?(?:,| is) an? (?:small |local |registered )*(?:nonprofit|foundation|charity)\b(?! in formation)/i,
  /\ba nonprofit foundation supporting\b/i,
  /\bsmall foundation (?:in|filing)\b/i,
  /\bincorporating as a 501/i,
  /\bfiling for 501/i,
  /\ba fiscally sponsored\b|\bfiscally sponsored by\b/i,
  /\b(?:our|a 501\(c\)\(3\)) fiscal sponsor\b/i,
  /\btax-deductible (?:receipt|through|if you)/i,
  /HAND, una organizaci\u00f3n sin fines de lucro/i,
];
const notYetTrue = (line) => NOT_YET_TRUE.some((re) => re.test(line));

test('nothing says HAND is already a nonprofit, a foundation or sponsored', () => {
  const OTHERS = ['landingpage/', 'legacy/', 'discovery/', 'project/', '3handshealing/', 'kc-collective/', 'cafenenai/', 'fiscal/', 'grants/'];
  const files = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard', 'web', 'biz/_templates', 'command/src/lib', 'command/src/app',
    'learn/lib/templates.mjs', 'learn/content', 'README.md', 'PRODUCT.md', 'AGENTS.md', 'governance/grants'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\0').filter((f) => /\.(html|md|tsx?|mjs)$/.test(f) || /^web\/start\/[^/]+\.js$/.test(f))
    .filter((f) => !OTHERS.some((dir) => f.startsWith(`web/${dir}`)));
  for (const must of ['web/academy/about/index.html', 'web/start/app.js', 'biz/_templates/cold/voicemail.md', 'command/src/lib/develop/prompts.ts', 'learn/lib/templates.mjs', 'README.md']) {
    assert.ok(files.includes(must), `${must} is checked`);
  }
  assert.ok(files.filter((f) => /^web\/demos\/.+\/pitch\/index\.html$/.test(f)).length > 200, 'the call scripts are checked');
  const found = files.flatMap((file) => {
    const raw = readFileSync(path.join(ROOT, file), 'utf8');
    const lines = file.endsWith('.html') ? [words(raw).join(' ')] : raw.split('\n');
    return lines.flatMap((line) => NOT_YET_TRUE.map((re) => line.match(re)).filter(Boolean).map((m) => `${file}: ${line.slice(Math.max(0, m.index - 40), m.index + 100)}`));
  });
  assert.deepEqual(found, []);
});

test('the status check catches the old lines and leaves the honest ones', () => {
  for (const bad of [
    'HAND Protocol is a nonprofit in Austin, Texas', 'I am calling from HAND, a local nonprofit.', 'We\'re a small foundation filing as a 501(c)(3) this year.',
    'A nonprofit foundation supporting impact entrepreneurs', 'HAND Protocol, a fiscally sponsored organization', 'We\'re under a 501(c)(3) fiscal sponsor',
    'Routed portion is tax-deductible through our fiscal sponsor', 'Le habla ____, de HAND, una organizaci\u00f3n sin fines de lucro',
  ]) assert.ok(notYetTrue(bad), bad);
  for (const good of [
    'HAND Protocol is a community initiative in Austin, Texas.', 'Gifts to HAND are not tax-deductible today.', 'We are working toward 501(c)(3) status.',
    'We have no fiscal sponsor.', 'not a registered nonprofit yet', 'pool that funds free web work for nonprofits',
  ]) assert.ok(!notYetTrue(good), good);
});
