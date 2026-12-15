#!/usr/bin/env node
// Builds art/public/data/repo.json: the data the watercolour painting is made from, one pool per
// project across every source in the sources config (see engine.mjs and README.md).
// Usage: node scripts/build-data.mjs [--sources file] [--ref origin/main] [--date YYYY-MM-DD] [--code 44] [--out path/to/repo.json]
//   --ref   overrides the primary (monorepo) source's ref
//   --date  the Austin day to paint (default today); the snapshot is the code as it stood at the end of it
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chicagoDate } from '../public/js/days.js';
import { createEngine, resolveSources, CODE_N } from './engine.mjs';

export { CODE_EXT, isCodePath, extOf, buildDeny, FALLBACK, GROUPS } from './engine.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_JSON = join(here, '..', 'public', 'data', 'repo.json');

// One snapshot. config: a loaded sources config (default: resolveSources()).
export function build({ config, ref = null, day = chicagoDate(), codeN = CODE_N, cacheDir, log = () => {} } = {}){
  const cfg = config || resolveSources(undefined, log).config;
  const eng = createEngine(cfg, { refOverride: ref, log, ...(cacheDir ? { cacheDir } : {}) });
  try { return eng.snapshot(day, { codeN }); }
  finally { eng.flush(); }
}

export const snapshotText = data => JSON.stringify(data, null, 1) + '\n';

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : undefined; };
  const t0 = Date.now();
  const { config } = resolveSources(arg('sources'), m => console.log('build-data: ' + m));
  const data = build({ config, ref: arg('ref') || null, day: arg('date') || chicagoDate(), codeN: Number(arg('code') || CODE_N), log: m => console.log('build-data: ' + m) });
  const out = arg('out') || REPO_JSON;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, snapshotText(data));
  const written = data.projects.reduce((s, f) => s + f.code.length, 0);
  console.log(`repo.json: ${data.totals.lines} lines, ${data.totals.files} files, ${data.totals.projects} projects, ${data.totals.commits} commits on ${data.generatedAt} (${data.ref} ${data.commit}); ${written} code lines written; ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${out}`);
}
