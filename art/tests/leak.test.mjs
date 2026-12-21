// Scans every public file the app ships or the repo holds for the private parts of the real
// sources config: private repo names, paths and source ids, authors and their emails, commit
// subjects, branch names, and the names and slugs of grouped private projects. Skipped on a
// machine with no sources config (only the public example).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, defaultSourcesPath, expand, GROUPS } from '../scripts/engine.mjs';

const ART = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const CONFIG = defaultSourcesPath();
// Service accounts that commit (web merges, co-authors): not people, and their names are ordinary words here.
const SERVICE = new Set(['GitHub', 'Claude', 'github-actions[bot]', 'dependabot[bot]']);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function forbidden(cfg){
  const named = new Set();
  for (const [slug, p] of Object.entries(cfg.projects)) if (!p.group){ named.add(slug.toLowerCase()); named.add(p.name.toLowerCase()); }
  const loose = new Set(), exact = new Set(); // loose: any case, anywhere; exact: case-sensitive whole word
  const pools = new Set(Object.values(GROUPS).map(g => g.slug)); // the pool's own slug is what ships
  for (const [slug, p] of Object.entries(cfg.projects)) if (p.group === 'private' && !pools.has(slug)){ loose.add(slug); if (p.name) loose.add(p.name); }
  for (const s of cfg.sources){
    if (s.public === true || s.path === '@self') continue;
    const path = expand(s.path);
    // /sources/<slug> is the nightly container's documented mount point for a read-only checkout of a
    // named project (server/README.md, server/install.sh), public by design; any other path is not.
    if (!/^\/sources\/[a-z0-9-]+$/.test(path) || !named.has(basename(path))) loose.add(path);
    for (const n of [s.id, basename(path).replace(/\.(git|json)$/, '')]) if (!named.has(n.toLowerCase())) loose.add(n);
    if (s.kind !== 'git' || !existsSync(path)) continue;
    const git = args => execFileSync('git', ['-c', 'safe.directory=' + path, ...args], { cwd: path, maxBuffer: 1 << 28 }).toString().split('\n').filter(Boolean);
    for (const l of git(['log', '-n', '500', '--format=%an%n%cn', s.ref || 'HEAD'])) if (l.length >= 3 && !named.has(l.toLowerCase()) && !SERVICE.has(l)) exact.add(l);
    for (const l of git(['log', '-n', '500', '--format=%ae%n%ce', s.ref || 'HEAD'])) loose.add(l);
    for (const l of git(['log', '-n', '300', '--format=%s', s.ref || 'HEAD'])) if (l.length >= 24) loose.add(l);
    for (const b of git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'])) if (!/^(main|master|HEAD)$/.test(b) && b.length >= 4) loose.add(b);
  }
  return { loose: [...loose].filter(Boolean), exact: [...exact] };
}

function publicFiles(){
  const out = [];
  const data = join(ART, 'public', 'data');
  if (existsSync(join(data, 'repo.json'))) out.push(join(data, 'repo.json'));
  const arch = join(data, 'archive');
  if (existsSync(arch)) for (const f of readdirSync(arch)) if (f.endsWith('.json')) out.push(join(arch, f));
  for (const f of execFileSync('git', ['ls-files', '-z', '.'], { cwd: ART }).toString().split('\0')) if (f && existsSync(join(ART, f)) && !/\.(png|webp|woff2|svg|ico)$/.test(f)) out.push(join(ART, f));
  return [...new Set(out)];
}

test('no private repo name, path, author, message, branch or grouped project in any public file', { skip: !existsSync(CONFIG) && `no sources config at ${CONFIG}` }, () => {
  const { loose, exact } = forbidden(loadConfig(CONFIG));
  assert.ok(loose.length > 0);
  const looseRe = new RegExp(loose.sort((a, b) => b.length - a.length).map(esc).join('|'), 'i');
  const exactRe = exact.length ? new RegExp(`(?<![A-Za-z0-9])(?:${exact.map(esc).join('|')})(?![A-Za-z0-9])`) : null;
  const files = publicFiles();
  assert.ok(files.some(f => f.endsWith('repo.json')));
  for (const f of files){
    const text = readFileSync(f, 'utf8');
    const m = looseRe.exec(text) || exactRe?.exec(text) || null;
    // The message names the file, never the match: test output can end up in shared logs.
    assert.equal(m, null, `${f.slice(ART.length + 1)} holds a private string at offset ${m?.index}`);
  }
});

// The monorepo's own private folders fall into the private-work pool by default and are named in no
// config, so the test above cannot know them. List every folder at the top, under web/ and under
// clients/ that the monorepo's map sends to a private pool, and check that no shipped data file
// names one (a dictionary word such as "start" is too common to check).
test('no monorepo folder that goes to private work is named in any shipped data file', async () => {
  const { compileMap, SELF_ROOT } = await import('../scripts/engine.mjs');
  const cfg = loadConfig(existsSync(CONFIG) ? CONFIG : join(ART, 'sources.example.json'));
  const mono = cfg.sources.find(s => s.path === '@self');
  const privateSlugs = new Set(Object.entries(cfg.projects).filter(([, p]) => p.group === 'private' || p.visibility === 'private' && p.group).map(([s]) => s));
  const map = compileMap(mono), root = SELF_ROOT(), ref = mono.ref || 'HEAD';
  const ls = dir => { try { return execFileSync('git', ['ls-tree', '-d', '--name-only', `${ref}:${dir}`], { cwd: root }).toString().split('\n').filter(Boolean); } catch { return []; } };
  const dict = existsSync('/usr/share/dict/words') ? new Set(readFileSync('/usr/share/dict/words', 'utf8').toLowerCase().split('\n')) : new Set();
  const names = new Set();
  for (const dir of ['', 'web/', 'clients/']) for (const n of ls(dir)){
    if (!privateSlugs.has(map.projectOf(`${dir}${n}/index.html`)) || n.length < 3 || dict.has(n.toLowerCase()) || n.startsWith('.')) continue;
    names.add(n); if (n.includes('-')) names.add(n.replace(/-/g, ' '));
  }
  assert.ok(names.size > 0, 'the monorepo has private folders to check');
  const re = new RegExp(`(?<![A-Za-z0-9])(?:${[...names].sort((a, b) => b.length - a.length).map(esc).join('|')})(?![A-Za-z0-9])`, 'i');
  for (const f of publicFiles().filter(f => f.includes(join('public', 'data')))){
    const m = re.exec(readFileSync(f, 'utf8'));
    assert.equal(m, null, `${f.slice(ART.length + 1)} names a private folder at offset ${m?.index}`);
  }
});
