import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shellPaths, shellHash, currentVersion } from '../scripts/stamp.mjs';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

test('every app-shell file exists', () => {
  const paths = shellPaths();
  assert.ok(paths.includes('/') && !paths.includes('/index.html'));
  for (const p of paths) assert.ok(existsSync(join(PUBLIC, p === '/' ? 'index.html' : p.slice(1))), p);
});

test('sw.js VERSION matches the shell files (run npm run stamp after changing any)', () => {
  assert.equal(currentVersion(), shellHash());
});

// Shipped text files must not leak where they were built: no home folders, user paths or emails.
test('shipped text files name no machine paths or emails', () => {
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
  const text = walk(PUBLIC).concat(join(PUBLIC, '..', 'netlify.toml')).filter(f => /\.(html|js|mjs|css|json|webmanifest|svg|toml|txt)$/.test(f));
  assert.ok(text.length > 5);
  for (const f of text){
    const s = readFileSync(f, 'utf8');
    assert.doesNotMatch(s, /\/home\/|\/Users\/|[A-Z]:\\\\Users|\.local\/bin/, f);
    assert.doesNotMatch(s, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, f);
  }
});
