// What handprotocol.org serves. Netlify publishes web/ as it is, so a note or a
// build script left next to a page is public at its own address. Every file that
// is not an ordinary web file must be on the list below (something reads it), or
// live outside web/ (docs/site/, scripts/). A forced 404 is only for the few files
// that cannot move: a rule matches one exact spelling, while Netlify finds a file
// whatever the capitals (/deck/notes.md finds NOTES.md).
// Run: node --test netlify/tests/published-files.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');

// Ordinary web files: pages, styles, scripts, pictures, sound, video, fonts.
const WEB_FILE = /\.(html|css|js|mjs|png|jpe?g|webp|avif|gif|svg|ico|mp4|webm|mp3|m4a|wav|ogg|vtt|srt|woff2?|ttf|otf|glb|gltf|hdr|pdf|webmanifest)$/i;

// Anything else that is served on purpose, and why.
const SERVED_ON_PURPOSE = [
  [/^\/_redirects$/, 'read by Netlify, never served'],
  [/^\/(robots\.txt|sitemap\.xml)$/, 'for search engines'],
  [/^\/academy\/fonts\/[^/]+\/OFL\.txt$/, 'font licence, must travel with the font'],
  [/^\/academy\/review\/[^/]+\.json$/, 'read by the Learn review page'],
  [/^\/academy\/[^/]+\/nuggets\.json$/, 'read by the Learn app and Kohsi'],
  [/^\/start\/event\.json$/, 'the one event file, read by the /start/ page and start-signup.js'],
  [/^\/version\.json$/, 'which build is live, read by the loop\'s fix worker'],
  [/^\/demos\/portfolio\.json$/, 'behind the demos login'],
  [/^\/demos\/[^/]+\/pitch\/img\/manifest\.json$/, 'behind the demos login'],
  [/^\/assets\/biz-samples\/manifest\.json$/, 'picture list for the demo builder'],
];

// The only files that stay under web/ with a forced 404 in netlify.toml and web/_redirects.
const CANNOT_MOVE = [
  '/landingpage/*', // retired homepage source, public on GitHub and tied to an old deployment (TODO.md)
  '/kc-collective/assets/README.md', // also behind the preview login
  '/kitties/README.md', // also behind the Kitty Express login
  '/kitties/package.json',
];

function tomlNotFoundRules(text) {
  return text.split('[[redirects]]').slice(1)
    .map((block) => block.split(/\n\[\[?/)[0])
    .filter((b) => /^\s*status = 404$/m.test(b) && /^\s*force = true$/m.test(b))
    .map((b) => b.match(/^\s*from = "([^"]+)"$/m)[1]);
}
function redirectsNotFoundRules(text) {
  return text.split('\n').map((l) => l.trim().split(/\s+/))
    .filter((p) => p[0].startsWith('/') && p[2] === '404!').map((p) => p[0]);
}
const covers = (rule, url) => (rule.endsWith('/*') ? url.startsWith(rule.slice(0, -1)) : rule === url);

const toml = tomlNotFoundRules(read('netlify.toml'));
const redirects = redirectsNotFoundRules(read('web/_redirects'));
const urls = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard', 'web'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\0').filter(Boolean).map((file) => file.slice('web'.length));

function unguarded(list, rules) {
  return list.filter((url) => !(WEB_FILE.test(url) && !url.includes('/.'))
    && !SERVED_ON_PURPOSE.some(([pattern]) => pattern.test(url))
    && !rules.some((rule) => covers(rule, url)));
}

test('no working file under web/ is served', () => {
  assert.ok(urls.length > 500, 'the file list is not empty');
  assert.deepEqual(unguarded(urls, toml), [], 'move the file out of web/ (docs/site/ or scripts/)');
  assert.deepEqual(unguarded(urls, redirects), [], 'move the file out of web/ (docs/site/ or scripts/)');
});

test('a new note, source or dotfile would be caught', () => {
  const fresh = ['/deck/NOTES.md', '/sprint/plan.ts', '/fund/.env', '/governance/board.csv', '/fund/.hidden.js'];
  assert.deepEqual(unguarded(fresh, toml), fresh);
  assert.deepEqual(unguarded(fresh, redirects), fresh);
});

test('both files hold the same forced 404 rules, and none hides a page', () => {
  assert.deepEqual([...toml].sort(), [...CANNOT_MOVE].sort());
  assert.deepEqual([...redirects].sort(), [...CANNOT_MOVE].sort());
  for (const page of ['/deck/', '/deck/index.html', '/deck/main.js', '/3d-test/', '/3d-test/index.html', '/reciprocates/', '/sprint/', '/sprint/index.html', '/academy/']) {
    assert.ok(!toml.some((rule) => covers(rule, page)), page);
  }
});

test('demo sites are kept out of search engines', () => {
  const block = read('netlify.toml').split('[[headers]]').find((b) => /for = "\/demos\/\*"/.test(b));
  assert.ok(block, 'a headers block for /demos/*');
  assert.match(block, /X-Robots-Tag = "noindex, nofollow"/);
  assert.doesNotMatch(read('web/sitemap.xml'), /\/demos\//);
  // A crawler barred by robots.txt never sees the header.
  assert.doesNotMatch(read('web/robots.txt'), /Disallow:\s*\/demos/);
});

test('version.json says which build is live and is never held in a cache', () => {
  const version = JSON.parse(read('web/version.json'));
  assert.match(version.build, /^(manual|loop-[1-9]\d*-[0-9a-f]{7}(-taken-back)?)$/);
  const block = read('netlify.toml').split('[[headers]]').find((b) => /for = "\/version\.json"/.test(b));
  assert.match(block, /Cache-Control = "public, max-age=0, must-revalidate"/);
});
