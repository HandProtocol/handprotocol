#!/usr/bin/env node
// Writes VERSION in public/sw.js: a hash of every app-shell file the service worker caches, so
// installed copies update whenever the shell changes and nobody has to remember to bump it.
// Usage: node scripts/stamp.mjs        (npm run stamp; the tests check it is current)
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
export const SW = join(PUBLIC, 'sw.js');

export function shellPaths(swText = readFileSync(SW, 'utf8')){
  const m = /const SHELL = \[([\s\S]*?)\];/.exec(swText);
  if (!m) throw new Error('stamp: no SHELL list in sw.js');
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
}

// '/' -> index.html, '/daily/' -> daily/index.html, '/js/app.js' -> js/app.js.
export const shellFile = p => p.endsWith('/') ? p.slice(1) + 'index.html' : p.slice(1);

export function shellHash(swText = readFileSync(SW, 'utf8')){
  const h = createHash('sha256');
  for (const p of shellPaths(swText)){
    h.update(p + '\0');
    h.update(readFileSync(join(PUBLIC, shellFile(p))));
  }
  // The worker's own code counts too, minus its VERSION line.
  h.update(swText.replace(/const VERSION = '[^']*';/, ''));
  return h.digest('hex').slice(0, 12);
}

export const currentVersion = (swText = readFileSync(SW, 'utf8')) => /const VERSION = '([^']*)';/.exec(swText)?.[1];

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  const text = readFileSync(SW, 'utf8'), v = shellHash(text);
  if (currentVersion(text) === v) console.log(`sw.js VERSION ${v}: already current`);
  else { writeFileSync(SW, text.replace(/const VERSION = '[^']*';/, `const VERSION = '${v}';`)); console.log(`sw.js VERSION -> ${v}`); }
}
