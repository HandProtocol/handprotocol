#!/usr/bin/env node
// Builds art/public/data/repo.json: the data the watercolour painting is made from.
// Usage: node scripts/build-data.mjs [--ref origin/main] [--out path/to/repo.json]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrubText, pickCode, isUnwritten, hash, setDenyWords, splitWords } from './scrub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt; };
// quotePath off: paths with non-ASCII letters come out as written, not C-quoted.
const git = (args, opts = {}) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: ROOT, maxBuffer: 1 << 30, ...opts });

const ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: here }).toString().trim();
const REF = arg('ref', 'origin/main');
const OUT = arg('out', join(here, '..', 'public', 'data', 'repo.json'));

export const CODE_EXT = new Set(['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'html', 'sql', 'py', 'sh', 'vue', 'svelte']);
const SKIP_DIR = /(^|\/)(node_modules|vendor|vendors|dist|build|generated|\.next|\.netlify|coverage|out|\.output|__generated__)(\/|$)/;
const SKIP_FILE = /\.min\.|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb)$|\.generated\.|(^|\/)generated\.\w+$|\.d\.ts$|\.map$/;
const SMALL = 600, CODE_N = 44, MAX_LINKS = 20;
// Internal folders: painted together as one unnamed, unwritten pool, with no channels.
export const PRIVATE = new Set(['rr', 'kc-collective']);

// Pigments from the approved reference painting, kept exactly.
export const PIGMENTS = {
  web: ['#c47f22', 'raw sienna'], clients: ['#b04a26', 'burnt sienna'], kohdotlol: ['#5a3d91', 'dioxazine violet'],
  command: ['#2c3d6e', 'indanthrone blue'], yuhm: ['#5d7d27', 'sap green'], sweetspot: ['#b02f69', 'quinacridone magenta'],
  waterdrop: ['#2a86bb', 'cerulean'], mystichearts: ['#c84d68', 'rose madder'], projects: ['#4b5661', "payne's grey"],
  '.claude': ['#6d6a66', 'neutral tint'], netlify: ['#17857f', 'phthalo turquoise'], accispace: ['#35999c', 'cobalt teal'], docs: ['#5f6a73', "davy's grey"],
  '3handshealing': ['#8571b6', 'ultramarine violet'], governance: ['#6b4a33', 'sepia'], solarpunk: ['#e0921a', 'new gamboge'],
};
export const GROUP_PIGMENT = ['#9a4d3a', 'light red'];
export const PRIVATE_PIGMENT = ['#7b5532', 'raw umber'];
// Real watercolour pigments, mid to deep values that hold up under multiply on cream paper.
export const FALLBACK = [
  ['#6e2a2c', 'perylene maroon'], ['#b8841c', 'quinacridone gold'], ['#2f7a5f', 'viridian'], ['#24476b', 'prussian blue'],
  ['#5c3b26', 'burnt umber'], ['#2e3554', 'indigo'], ['#a8322d', 'cadmium red deep'], ['#c08f2c', 'yellow ochre'],
  ['#3460a8', 'cobalt blue'], ['#6b6f2a', 'olive green'], ['#b0705f', "potter's pink"], ['#6f8a6a', 'terre verte'],
  ['#6b3f4a', 'mars violet'], ['#3a8fb0', 'manganese blue'], ['#c04a72', 'quinacridone rose'], ['#9a8f1c', 'green gold'],
  ['#a5482a', 'transparent red oxide'], ['#4d6b57', 'perylene green'], ['#9a5c9e', 'cobalt violet'], ['#7c8a3a', 'serpentine'],
];

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const spell = n => NUMBERS[n] || String(n);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isCodePath(p){
  if (!p.includes('/')) return false;                       // root files belong to no folder
  if (p.startsWith('art/public/data/')) return false;
  if (SKIP_DIR.test(p) || SKIP_FILE.test(p)) return false;
  return CODE_EXT.has(extOf(p));
}
export const extOf = p => { const b = p.slice(p.lastIndexOf('/') + 1), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; };
const topOf = p => p.slice(0, p.indexOf('/'));

// Minified or machine-written files: very long lines.
const looksGenerated = text => {
  if (text.length > 2e6) return true;
  const ls = text.split('\n'); let max = 0;
  for (const l of ls) if (l.length > max) max = l.length;
  return max > 2000 || text.length / ls.length > 250;
};

function readBlobs(ref, paths){
  const buf = git(['cat-file', '--batch'], { input: paths.map(p => `${ref}:${p}`).join('\n') + '\n' });
  const out = new Map(); let pos = 0;
  for (const p of paths){
    const nl = buf.indexOf(10, pos), head = buf.subarray(pos, nl).toString();
    pos = nl + 1;
    if (head.endsWith('missing')) continue;
    const size = Number(head.split(' ')[2]);
    out.set(p, buf.subarray(pos, pos + size).toString('utf8'));
    pos += size + 1;
  }
  return out;
}

// Test files are full of fixtures: they count as lines but are never written into the wash.
const TEST_FILE = /(^|\/)(tests?|__tests__|spec|fixtures?|e2e)\/|\.(test|spec)\.\w+$/;

// Words that would tie a painted line to a person, a place or a business. Built from the repo
// and the system word list at build time so that no name lives in this public code.
//  - proper nouns from the word list, when the repo's code uses the capitalised form more than
//    the lower-case one (so Maria and Austin go, max and grant stay);
//  - the names of the people in the commit log;
//  - words in client, demo and project folder names that are not ordinary dictionary words.
export function buildDeny(ref, texts, allPaths, topFolders){
  const dictPath = process.env.ART_DICT || '/usr/share/dict/words';
  if (!existsSync(dictPath)) throw new Error(`build-data: no word list at ${dictPath}. Install one (apt install wamerican) or set ART_DICT; the scrub needs it to catch names.`);
  const dictText = readFileSync(dictPath, 'utf8');
  const dictSha = createHash('sha256').update(dictText).digest('hex').slice(0, 16);
  const dict = dictText.split('\n').map(w => w.trim()).filter(w => /^[A-Za-z]+$/.test(w));
  const lower = new Set(dict.filter(w => w === w.toLowerCase()));
  const counts = new Map();
  for (const t of texts) for (const m of t.matchAll(/(?<![A-Za-z])[A-Za-z]{3,}(?![A-Za-z])/g)) counts.set(m[0], (counts.get(m[0]) || 0) + 1);
  const deny = new Set(), phrases = new Set();
  for (const w of dict){
    if (w.length < 3 || !/^[A-Z][a-z]+$/.test(w)) continue;
    const lw = w.toLowerCase();
    if (!lower.has(lw) || (counts.get(w) || 0) > (counts.get(lw) || 0)) deny.add(lw);
  }
  for (const name of git(['log', ref, '--format=%an%n%cn']).toString().split('\n')) for (const w of splitWords(name)) if (w.length >= 3) deny.add(w);
  const parents = new Set(['clients', 'web', 'web/demos', 'web/project', 'web/develop', 'web/clients', 'projects']);
  // Top folder names that are not dictionary words are project names too; netlify is a platform.
  for (const t of topFolders) for (const w of t.toLowerCase().split(/[^a-z]+/)) if (w.length >= 4 && !lower.has(w) && w !== 'netlify') deny.add(w);
  for (const p of allPaths){
    const parts = p.split('/');
    for (let i = 1; i < parts.length - 1; i++){
      if (!parents.has(parts.slice(0, i).join('/'))) continue;
      const ws = parts[i].toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      for (const w of ws) if (w.length >= 4 && /^[a-z]+$/.test(w) && !lower.has(w) && w !== 'netlify') deny.add(w);
      if (ws.length >= 2){ phrases.add(ws.join(' ')); if (ws[0].length + ws[1].length >= 7) phrases.add(ws[0] + ' ' + ws[1]); }
    }
  }
  return { deny, phrases, dictSha };
}

const monthKeys = (first, last) => {
  const out = []; let [y, m] = first.split('-').map(Number); const [ly, lm] = last.split('-').map(Number);
  while (y < ly || (y === ly && m <= lm)){ out.push(`${y}-${String(m).padStart(2, '0')}`); if (++m > 12){ m = 1; y++; } }
  return out;
};

export function build(ref = REF){
  const commit = git(['rev-parse', '--short', ref]).toString().trim();
  const generatedAt = git(['log', '-1', '--format=%cs', ref]).toString().trim();
  const allPaths = git(['ls-tree', '-r', '-z', '--name-only', ref]).toString().split('\0').filter(Boolean);
  const topFolders = [...new Set(allPaths.filter(p => p.includes('/')).map(topOf))];
  const blobs = readBlobs(ref, allPaths.filter(isCodePath));
  const { deny, phrases, dictSha } = buildDeny(ref, blobs.values(), allPaths, topFolders);
  setDenyWords(deny, phrases);

  const stat = new Map(), samples = new Map(), linkCount = new Map();
  const linkRes = topFolders.map(b => {
    const e = b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return [b, new RegExp(`(?<![\\w.-])${e}/|\\.\\./${e}(?![\\w/-])`, 'g')];
  });
  for (const [p, text] of blobs){
    if (looksGenerated(text)) continue;
    const top = topOf(p), ext = extOf(p);
    const n = text.split('\n').filter(l => l.trim()).length;
    if (!n) continue;
    const s = stat.get(top) || { lines: 0, files: 0, langs: {} };
    s.lines += n; s.files++; s.langs[ext] = (s.langs[ext] || 0) + n; stat.set(top, s);
    if (!isUnwritten(top) && !TEST_FILE.test(p)){ const arr = samples.get(top) || []; for (const l of scrubText(text, top, ext)) arr.push(l); samples.set(top, arr); }
    for (const [b, re] of linkRes){
      if (b === top) continue;
      const hits = text.match(re)?.length || 0;
      if (hits){ const k = [top, b].sort().join('\0'); linkCount.set(k, (linkCount.get(k) || 0) + hits); }
    }
  }

  // Folders, biggest first; small ones fall together as a few drops.
  const sorted = [...stat].sort((a, b) => b[1].lines - a[1].lines || (a[0] < b[0] ? -1 : 1));
  const priv = sorted.filter(([n]) => PRIVATE.has(n)), open = sorted.filter(([n]) => !PRIVATE.has(n));
  const big = open.filter(([, s]) => s.lines >= SMALL), small = open.filter(([, s]) => s.lines < SMALL);
  const groupOf = new Map(); let groupName = null, privName = null;
  if (small.length === 1) big.push(small.pop());
  if (small.length){ groupName = `${spell(small.length)} small folders`; for (const [n] of small) groupOf.set(n, groupName); }
  if (priv.length){ privName = priv.length === 1 ? 'a private folder' : `${spell(priv.length)} private folders`; for (const [n] of priv) groupOf.set(n, privName); }
  const nameOf = f => groupOf.get(f) || f;

  const used = new Set(Object.values(PIGMENTS).map(p => p[0]));
  const pigmentFor = name => {
    if (PIGMENTS[name]) return PIGMENTS[name];
    const start = hash(name) % FALLBACK.length;
    for (let i = 0; i < FALLBACK.length; i++){ const p = FALLBACK[(start + i) % FALLBACK.length]; if (!used.has(p[0])){ used.add(p[0]); return p; } }
    return FALLBACK[start];
  };
  const topLangs = langs => Object.fromEntries(Object.entries(langs).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 4));

  const folders = big.map(([name, s]) => {
    const [color, pigment] = pigmentFor(name);
    return { name, lines: s.lines, files: s.files, langs: topLangs(s.langs), color, pigment,
      code: isUnwritten(name) ? [] : pickCode(samples.get(name) || [], CODE_N, hash(commit + ':' + name)) };
  });
  // A grouped pool ships only how many folders it holds, never their names.
  const group = (name, members, [color, pigment], written) => {
    const g = { lines: 0, files: 0, langs: {} }, pool = [];
    for (const [n, s] of members){
      g.lines += s.lines; g.files += s.files;
      for (const [k, v] of Object.entries(s.langs)) g.langs[k] = (g.langs[k] || 0) + v;
      if (written && !isUnwritten(n)) pool.push(...(samples.get(n) || []));
    }
    folders.push({ name, lines: g.lines, files: g.files, langs: topLangs(g.langs), color, pigment,
      code: written ? pickCode(pool, CODE_N, hash(commit + ':' + name)) : [], memberCount: members.length });
  };
  if (groupName) group(groupName, small, GROUP_PIGMENT, true);
  if (privName) group(privName, priv, PRIVATE_PIGMENT, false);
  folders.sort((a, b) => b.lines - a.lines);

  // Channels between folders whose code names each other's paths.
  const merged = new Map();
  for (const [k, w] of linkCount){
    const [a, b] = k.split('\0').map(nameOf);
    if (a === b || a === privName || b === privName || !stat.has(k.split('\0')[0]) || !stat.has(k.split('\0')[1])) continue;
    const key = [a, b].sort().join('\0'); merged.set(key, (merged.get(key) || 0) + w);
  }
  const links = [...merged].map(([k, w]) => [...k.split('\0'), w]).filter(l => l[2] >= 2)
    .sort((a, b) => b[2] - a[2] || (a[0] + a[1] < b[0] + b[1] ? -1 : 1)).slice(0, MAX_LINKS);

  // Commits by month (every commit, imported history included), and estimated lines per folder
  // at each month end. History follows main's first-parent line, with each merge counted as one
  // change on the day it landed, so code that came in through a merge is not lost.
  const commitsBy = {}, deltaBy = {};
  for (const m of git(['log', ref, '--format=%ad', '--date=format:%Y-%m']).toString().split('\n')) if (m) commitsBy[m] = (commitsBy[m] || 0) + 1;
  const log = git(['log', ref, '--first-parent', '--diff-merges=first-parent', '--no-renames', '--numstat', '--format=@%ad', '--date=format:%Y-%m']).toString().split('\n');
  let month = null;
  for (const line of log){
    if (line.startsWith('@')){ month = line.slice(1); continue; }
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    if (!m || m[1] === '-' || !isCodePath(m[3])) continue;
    const top = topOf(m[3]); if (!stat.has(top)) continue;
    const f = nameOf(top), d = (deltaBy[month] ||= {});
    d[f] = (d[f] || 0) + Number(m[1]) - Number(m[2]);
  }
  const keys = monthKeys(Object.keys(commitsBy).sort()[0], generatedAt.slice(0, 7) > Object.keys(commitsBy).sort().at(-1) ? generatedAt.slice(0, 7) : Object.keys(commitsBy).sort().at(-1));
  const months = keys.map((key, i) => {
    const [y, m] = key.split('-').map(Number);
    return { key, label: MON[m - 1] + (i === 0 || m === 1 ? ' ' + String(y).slice(2) : ''), commits: commitsBy[key] || 0 };
  });
  const history = Object.fromEntries(keys.map(k => [k, {}]));
  for (const f of folders){
    let run = 0; const series = keys.map(k => (run = Math.max(0, run + (deltaBy[k]?.[f.name] || 0))));
    const last = series.at(-1);
    keys.forEach((k, i) => { history[k][f.name] = last > 0 ? Math.round(series[i] * f.lines / last) : (i === keys.length - 1 ? f.lines : 0); });
    history[keys.at(-1)][f.name] = f.lines;
  }

  return {
    generatedAt, ref, commit, dict: dictSha,
    totals: { lines: folders.reduce((s, f) => s + f.lines, 0), files: folders.reduce((s, f) => s + f.files, 0), folders: stat.size, commits: Number(git(['rev-list', '--count', ref]).toString().trim()) },
    folders, links, months, history,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  const data = build(REF);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(data, null, 1) + '\n');
  const written = data.folders.reduce((s, f) => s + f.code.length, 0);
  console.log(`repo.json: ${data.totals.lines} lines, ${data.totals.files} files, ${data.totals.folders} folders, ${data.totals.commits} commits at ${data.ref} ${data.commit}; ${written} code lines written -> ${OUT}`);
}
