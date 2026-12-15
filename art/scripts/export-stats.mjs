#!/usr/bin/env node
// Exports a repo's history as a static source for the painting: per Austin day, the lines added
// and removed in code and the commits; and at the end of each day the code changed, the lines,
// files and languages. No path, file name, author, branch or commit message goes in the file, so
// a repo that is gone (or private) can still be painted from it by name and numbers.
//
// Usage: node scripts/export-stats.mjs <repo> <slug> [--ref HEAD] [--out file.json]
//   The sources config then names it: { "id": "...", "kind": "static", "path": "file.json", "project": "<slug>" }
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine, daysBetween } from './engine.mjs';

export function exportStats(repo, slug, { ref = 'HEAD', cacheDir } = {}){
  const config = {
    projects: { [slug]: { name: slug, kind: 'client', visibility: 'private' } },
    sources: [{ id: 'export', kind: 'git', path: resolve(repo), ref, default: slug }],
  };
  const eng = createEngine(config, cacheDir ? { cacheDir } : {});
  const src = eng.sources[0];
  const commitDays = [...src.dayCommits.keys()].sort();
  const days = {}, states = [];
  if (commitDays.length){
    let last = null;
    for (const day of daysBetween(eng.firstDay, commitDays.at(-1))){
      const a = eng.dayActivity(day)[slug];
      if (a && (a.added || a.removed || a.commits)) days[day] = { added: a.added, removed: a.removed, commits: a.commits };
      const p = eng.statsAt(day).pools.get(slug);
      const st = { lines: p?.lines || 0, files: p?.files || 0, langs: Object.fromEntries(Object.entries(p?.langs || {}).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 6)) };
      const k = JSON.stringify(st);
      if (k !== last){ states.push({ date: day, ...st }); last = k; }
    }
  }
  eng.flush();
  return { format: 'hand-art-static/1', slug, days, states };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  const [repo, slug] = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] || '').startsWith('--'));
  const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
  if (!repo || !slug || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug)){ console.error('usage: export-stats.mjs <repo> <slug> [--ref HEAD] [--out file.json]'); process.exit(2); }
  const out = exportStats(repo, slug, { ref: arg('ref') || 'HEAD' });
  const text = JSON.stringify(out) + '\n';
  const file = arg('out');
  if (file){ mkdirSync(dirname(resolve(file)), { recursive: true }); writeFileSync(file, text); }
  else process.stdout.write(text);
  const last = out.states.at(-1);
  console.error(`export-stats: ${slug}: ${Object.keys(out.days).length} days with commits, ${out.states.length} states, now ${last?.lines || 0} lines in ${last?.files || 0} files${file ? ' -> ' + file : ''}`);
}
