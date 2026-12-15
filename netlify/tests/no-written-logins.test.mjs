// This repository is public. The shared logins of the gated pages live in Netlify's
// environment and are never written here, not in notes either.
// With a login in the environment the test also looks for its exact value:
//   DEMOS_PITCH_PASSWORD=... node --test netlify/tests/no-written-logins.test.mjs
// Run: node --test netlify/tests/no-written-logins.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TEXT = /(\.(md|mdx|txt|html|js|mjs|cjs|ts|mts|tsx|jsx|json|sql|toml|ya?ml|sh|py|css|example)|_redirects)$/i;
const SELF = 'netlify/tests/no-written-logins.test.mjs';

// A gate's env var with a value beside it, or the gates' user name with a password
// beside it. A variable, a <placeholder> or a test's 'fake-...' is fine.
const GATE_VAR = '\\b(?:DEMOS_PITCH|GRANTS|FISCAL|KITTIES|PRIVATE_PREVIEW|AIRSTREAMSTUDIO|MYSTICHEARTS_BRIEF|LEARN_COACH)_PASSWORD';
const NOT_A_VALUE = '(?!["\'`]?(?:[$<{(]|fake|undefined|null|your))';
const WRITTEN = [
  new RegExp(`${GATE_VAR}=${NOT_A_VALUE}["']?[^\\s"'\`]{4,}`),
  new RegExp(`${GATE_VAR}: ?${NOT_A_VALUE}["'\`][^"'\`]{4,}["'\`]`),
  new RegExp(`env:set ${GATE_VAR} ${NOT_A_VALUE}\\S{4,}`),
  /\blogin(?: is)?:? \**`?hand`? ?\/ ?`?(?![$<(])[^\s`"'()$<]{4,}/i,
  /\(`?hand`? ?\/ ?`?(?![$<(])[^\s`"'()$<]{4,}`?\)/i,
  /-u ["']?hand:(?![$<{"'])[^\s`"']{4,}/,
];
const written = (line) => WRITTEN.some((pattern) => pattern.test(line));

const files = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 27 })
  .split('\0').filter((file) => TEXT.test(file) && file !== SELF)
  .filter((file) => statSync(path.join(ROOT, file), { throwIfNoEntry: false })?.size < 2_000_000);

// Places only, never the line: a test log is public too.
function places(match, list = files) {
  return list.flatMap((file) => readFileSync(path.join(ROOT, file), 'utf8').split('\n')
    .flatMap((line, i) => (match(line) ? [`${file}:${i + 1}`] : [])));
}

test('no file holds a gated page login', () => {
  // Test files use made-up passwords; the next test covers them with the real value.
  assert.ok(files.length > 500);
  assert.deepEqual(places(written, files.filter((file) => !/(^|\/)tests\//.test(file))), [], 'take the password out; say which Netlify env var holds it');
});

test('no file holds the value in the environment', { skip: !process.env.DEMOS_PITCH_PASSWORD && 'DEMOS_PITCH_PASSWORD is not set' }, () => {
  const value = process.env.DEMOS_PITCH_PASSWORD.toLowerCase();
  assert.equal(places((line) => line.toLowerCase().includes(value)).join('\n'), '');
});

test('the patterns catch a written login and leave placeholders alone', () => {
  for (const line of [
    'Basic-Auth login **`hand` / `tulip99`**', 'same gate (login hand / tulip99).', '(hand/tulip99)',
    ['curl -u hand', 'tulip99 https://example.org'].join(':'), 'netlify env:set DEMOS_PITCH_PASSWORD tulip99', 'GRANTS_PASSWORD=tulip99', 'the env `DEMOS_PITCH_PASSWORD=tulip99`',
  ]) assert.ok(written(line), line);
  for (const line of [
    'netlify env:set DEMOS_PITCH_PASSWORD "$NEW"', 'curl -u "hand:$DEMOS_PITCH_PASSWORD" https://example.org', 'DEMOS_PITCH_PASSWORD=', "{ DEMOS_PITCH_PASSWORD: 'fake-demos-password' }", 'DEMOS_PITCH_PASSWORD=<value>',
    'const expected = Netlify.env.get("DEMOS_PITCH_PASSWORD");', 'Pitch page is misconfigured: DEMOS_PITCH_PASSWORD env var is not set.', '(DEMOS_PITCH_PASSWORD) on the public site',
    'login: user `hand`, password in the Netlify env', '`login:    ${pitchUser} / ${pitchPassword}`',
  ]) assert.ok(!written(line), line);
});
