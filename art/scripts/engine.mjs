// The data engine behind the painting: reads every source in the sources config (git repos and
// precomputed stats), maps their paths to projects, and makes a snapshot of any Austin day.
// build-data.mjs (today's repo.json), backfill.mjs (one snapshot per day) and daily.mjs (the
// nightly piece) all go through snapshot() here, so they always agree.
//
// The site is public. Code lines are written only from public projects in public sources, through
// the scrub. Private projects ship a name and numbers; the private-work pool ships one total and
// is never named. No source id, path, repo name, author, branch or commit message is ever written
// into a snapshot.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrubCandidates, denyOk, candidateLine, pickCode, isUnwritten, hash, setDenyWords, splitWords } from './scrub.mjs';
import { chicagoDate, isDay } from '../public/js/days.js';

const here = dirname(fileURLToPath(import.meta.url));
export const ART = join(here, '..');
export const SELF_ROOT = () => execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: here }).toString().trim();

// Bump when what the cache stores per blob changes.
const ANALYSE_VERSION = 2;
export const CODE_N = 44, ARCHIVE_CODE_N = 16, MAX_LINKS = 20;

export const CODE_EXT = new Set(['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'html', 'sql', 'py', 'sh', 'vue', 'svelte']);
const SKIP_DIR = /(^|\/)(node_modules|vendor|vendors|dist|build|generated|\.next|\.netlify|coverage|out|\.output|__generated__)(\/|$)/;
const SKIP_FILE = /\.min\.|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb)$|\.generated\.|(^|\/)generated\.\w+$|\.d\.ts$|\.map$/;
// Test files are full of fixtures: they count as lines but are never written into the wash.
export const TEST_FILE = /(^|\/)(tests?|__tests__|spec|fixtures?|e2e)\/|\.(test|spec)\.\w+$/;

export const extOf = p => { const b = p.slice(p.lastIndexOf('/') + 1), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; };
export const topOf = p => p.includes('/') ? p.slice(0, p.indexOf('/')) : '';
export function isCodePath(p){
  if (p.startsWith('art/public/data/')) return false;
  if (SKIP_DIR.test(p) || SKIP_FILE.test(p)) return false;
  return CODE_EXT.has(extOf(p));
}
// Minified or machine-written files: very long lines.
export const looksGenerated = text => {
  if (text.length > 2e6) return true;
  const ls = text.split('\n'); let max = 0;
  for (const l of ls) if (l.length > max) max = l.length;
  return max > 2000 || text.length / ls.length > 250;
};

// The pools that projects can be grouped into. Members of a group never ship their own name or numbers.
export const GROUPS = {
  private: { slug: 'private-work', name: 'private work', kind: 'private', visibility: 'private', pigment: ['#7b5532', 'raw umber'] },
  legacy: { slug: 'earlier-work', name: 'earlier work', kind: 'legacy', visibility: 'public', pigment: ['#b02f69', 'quinacridone magenta'] },
};
// Real watercolour pigments, mid to deep values that hold up under multiply on cream paper, for
// projects whose config gives none.
export const FALLBACK = [
  ['#6e2a2c', 'perylene maroon'], ['#b8841c', 'quinacridone gold'], ['#2f7a5f', 'viridian'], ['#24476b', 'prussian blue'],
  ['#5c3b26', 'burnt umber'], ['#2e3554', 'indigo'], ['#a8322d', 'cadmium red deep'], ['#c08f2c', 'yellow ochre'],
  ['#3460a8', 'cobalt blue'], ['#6b6f2a', 'olive green'], ['#b0705f', "potter's pink"], ['#6f8a6a', 'terre verte'],
  ['#6b3f4a', 'mars violet'], ['#3a8fb0', 'manganese blue'], ['#c04a72', 'quinacridone rose'], ['#9a8f1c', 'green gold'],
  ['#a5482a', 'transparent red oxide'], ['#4d6b57', 'perylene green'], ['#9a5c9e', 'cobalt violet'], ['#7c8a3a', 'serpentine'],
];
const KINDS = new Set(['core', 'platform', 'anchor', 'reciprocate', 'client', 'founder', 'legacy', 'private']);
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------- time (Austin days) ----------
// The last second of `day` in Austin, as a Unix time.
export function endOfDayTs(day){
  if (!isDay(day)) throw new Error('not a day: ' + day);
  const [y, m, d] = day.split('-').map(Number);
  for (const off of [5, 6]){ // CDT, CST: midnight after `day` in Austin is that many hours past UTC midnight
    const t = Date.UTC(y, m - 1, d + 1, off);
    if (chicagoDate(new Date(t - 1000)) === day && chicagoDate(new Date(t)) !== day) return t / 1000 - 1;
  }
  throw new Error('cannot find the end of ' + day);
}
export const dayOfTs = ts => chicagoDate(new Date(ts * 1000));
export function nextDay(day){
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}
export function daysBetween(from, to){ const out = []; for (let d = from; d <= to; d = nextDay(d)) out.push(d); return out; }
const lastDayOfMonth = key => { const [y, m] = key.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
export function monthKeys(first, last){
  const out = []; let [y, m] = first.split('-').map(Number); const [ly, lm] = last.split('-').map(Number);
  while (y < ly || (y === ly && m <= lm)){ out.push(`${y}-${String(m).padStart(2, '0')}`); if (++m > 12){ m = 1; y++; } }
  return out;
}

// ---------- config ----------
export const expand = p => typeof p === 'string' && p.startsWith('~/') ? join(homedir(), p.slice(2)) : p;
export const EXAMPLE_SOURCES = join(ART, 'sources.example.json');
export const defaultSourcesPath = () => process.env.ART_SOURCES || join(homedir(), '.config', 'hand-art', 'sources.json');

// The sources config: { extends?, projects: { slug: meta }, sources: [...] }. "extends" names a
// base config ("@art/" is this folder); projects merge by slug, sources by id (fields of a source
// with the same id override the base's; `prepend` rules go before the base's map).
export function loadConfig(file){
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  let cfg = { projects: {}, sources: [] };
  if (raw.extends){
    const f = raw.extends.startsWith('@art/') ? join(ART, raw.extends.slice(5)) : resolve(dirname(file), expand(raw.extends));
    cfg = loadConfig(f);
  }
  const projects = { ...cfg.projects, ...(raw.projects || {}) };
  const sources = cfg.sources.map(s => ({ ...s }));
  for (const s of raw.sources || []){
    const i = sources.findIndex(x => x.id === s.id);
    if (i < 0){ sources.push({ ...s }); continue; }
    const { prepend, ...rest } = s;
    sources[i] = { ...sources[i], ...rest, map: [...(prepend || []), ...(rest.map || sources[i].map || [])] };
  }
  return checkConfig({ projects, sources });
}

export function checkConfig(cfg){
  const bad = m => { throw new Error('sources config: ' + m); };
  for (const [slug, p] of Object.entries(cfg.projects)){
    if (!SLUG.test(slug)) bad(`bad project slug "${slug}"`);
    if (p.group){ if (!GROUPS[p.group]) bad(`${slug}: unknown group ${p.group}`); continue; }
    if (typeof p.name !== 'string' || !p.name) bad(`${slug}: needs a name`);
    if (!KINDS.has(p.kind)) bad(`${slug}: unknown kind ${p.kind}`);
    if (p.visibility !== 'public' && p.visibility !== 'private') bad(`${slug}: visibility is public or private`);
    if (p.pigment && !(Array.isArray(p.pigment) && /^#[0-9a-f]{6}$/.test(p.pigment[0]) && /^[a-z' ]+$/.test(p.pigment[1]))) bad(`${slug}: bad pigment`);
  }
  const ids = new Set();
  for (const s of cfg.sources){
    if (!s.id || ids.has(s.id)) bad('every source needs a unique id'); ids.add(s.id);
    if (s.kind === 'static'){ if (!cfg.projects[s.project]) bad(`${s.id}: unknown project ${s.project}`); continue; }
    if (s.kind !== 'git') bad(`${s.id}: kind is git or static`);
    if (!s.path) bad(`${s.id}: needs a path`);
    for (const r of s.map || []){ const slug = Array.isArray(r) ? r[1] : r.slug; if (!cfg.projects[slug]) bad(`${s.id}: unknown project ${slug}`); }
    if (s.default && !cfg.projects[s.default]) bad(`${s.id}: unknown default project ${s.default}`);
  }
  return cfg;
}

// Glob to RegExp: ** any depth, * within one folder, ? one character; a pattern ending in / is a folder.
export function globRe(g){
  if (g.endsWith('/')) g += '**';
  let s = '';
  for (let i = 0; i < g.length; i++){
    const c = g[i];
    if (c === '*'){
      if (g[i + 1] === '*'){ i++; if (g[i + 1] === '/'){ i++; s += '(?:.*/)?'; } else s += '.*'; }
      else s += '[^/]*';
    } else if (c === '?') s += '[^/]';
    else s += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + s + '$');
}
const literalPrefix = g => { const i = g.search(/[*?]/); const p = i < 0 ? g : g.slice(0, i); return p.endsWith('/') && p.length > 1 ? p : null; };

// path -> project slug for one source: the first rule that matches, else the source's default.
export function compileMap(source){
  const rules = (source.map || []).map(r => Array.isArray(r) ? { slug: r[1], include: [r[0]] } : r).map(r => ({
    slug: r.slug, inc: r.include.map(globRe), exc: (r.exclude || []).map(globRe), prefixes: r.include.map(literalPrefix).filter(Boolean),
  }));
  const memo = new Map();
  const projectOf = p => {
    let v = memo.get(p);
    if (v !== undefined) return v;
    v = source.default || null;
    for (const r of rules) if (r.inc.some(re => re.test(p)) && !r.exc.some(re => re.test(p))){ v = r.slug; break; }
    memo.set(p, v);
    return v;
  };
  return { projectOf, rules };
}

// ---------- the blob cache ----------
// One JSON line per blob: [sha, { n, r?, c?, cp? }]. n is the count of non-empty lines (-1 for a
// generated file), r the path and domain references, c the scrub candidates (cp for Python, whose
// docstrings strip differently). The file name carries a version made from the scrub, this engine
// and the reference set, so any change to them starts a fresh cache.
export class BlobCache {
  constructor(dir, version){
    this.dir = dir; this.file = join(dir, `blobs-${version}.jsonl`); this.map = new Map(); this.pending = [];
    this.hits = 0; this.misses = 0; this.loaded = 0;
    if (existsSync(this.file)){
      const text = readFileSync(this.file, 'utf8');
      this.torn = text.length > 0 && !text.endsWith('\n'); // the next write starts on a new line
      for (const line of text.split('\n')){
        if (!line) continue;
        try { const [k, v] = JSON.parse(line); this.map.set(k, v); this.loaded++; } catch { /* a torn last line from a killed run */ }
      }
    }
  }
  // Cache files of any other version are never read again: remove them.
  prune(){
    if (!existsSync(this.dir)) return;
    const mine = this.file.slice(this.dir.length + 1);
    for (const f of readdirSync(this.dir)) if (/^blobs-[0-9a-f]+\.jsonl$/.test(f) && f !== mine) rmSync(join(this.dir, f), { force: true });
  }
  get(sha){ const v = this.map.get(sha); if (v) this.hits++; return v; }
  set(sha, v){ this.map.set(sha, v); this.pending.push(JSON.stringify([sha, v])); this.misses++; if (this.pending.length >= 2000) this.flush(); }
  flush(){
    if (!this.pending.length) return;
    mkdirSync(this.dir, { recursive: true });
    appendFileSync(this.file, (this.torn ? '\n' : '') + this.pending.join('\n') + '\n');
    this.torn = false;
    this.pending = [];
  }
}
export const defaultCacheDir = () => process.env.ART_CACHE || join(homedir(), '.cache', 'hand-art', 'blobs');

// ---------- git ----------
function gitFor(dir){
  return (args, opts = {}) => execFileSync('git', ['-c', 'core.quotePath=false', '-c', 'safe.directory=' + dir, ...args],
    { cwd: dir, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}
const lines = buf => buf.toString().split('\n').filter(Boolean);

// Read blobs by SHA in one batch. -> Map sha -> Buffer
function readBlobs(git, shas){
  const out = new Map();
  for (let i = 0; i < shas.length; i += 4000){
    const part = shas.slice(i, i + 4000);
    const buf = git(['cat-file', '--batch'], { input: part.join('\n') + '\n' });
    let pos = 0;
    for (const sha of part){
      const nl = buf.indexOf(10, pos), head = buf.subarray(pos, nl).toString();
      pos = nl + 1;
      if (head.endsWith('missing')) continue;
      const size = Number(head.split(' ')[2]);
      out.set(sha, buf.subarray(pos, pos + size));
      pos += size + 1;
    }
  }
  return out;
}

// Imported histories: a merge that brought in a repo with its own root (koh.lol came in with its
// full history). Before that merge lands on the main line, the imported repo's own state stands
// in, its paths moved under the folder it landed in.
function detectImports(git, ref, fp){
  const roots = lines(git(['rev-list', '--max-parents=0', ref]));
  const mainRoot = fp.length ? fp[0].sha : null;
  const out = [];
  for (const r of roots){
    if (r === mainRoot) continue;
    let merge = null;
    for (const m of lines(git(['rev-list', '--merges', '--ancestry-path', '--reverse', `${r}..${ref}`]))){
      try { git(['merge-base', '--is-ancestor', r, m + '^1']); } catch { merge = m; break; }
    }
    if (!merge) continue;
    const tip = git(['rev-parse', merge + '^2']).toString().trim();
    // Where did it land? Match a blob of the imported tree in the merge's tree.
    const theirs = treeEntries(git, tip).filter(e => e.path.includes('/') || isCodePath(e.path)).slice(0, 40);
    const ours = new Map(); for (const e of treeEntries(git, merge)) if (!ours.has(e.sha)) ours.set(e.sha, e.path);
    let prefix = null;
    for (const e of theirs){ const p = ours.get(e.sha); if (p && p.endsWith('/' + e.path)){ prefix = p.slice(0, p.length - e.path.length); break; } }
    if (prefix === null) continue;
    const commits = lines(git(['log', '--format=%H %ct', `${merge}^1..${tip}`])).map(l => { const [sha, ct] = l.split(' '); return { sha, ct: Number(ct) }; }).sort((a, b) => a.ct - b.ct);
    // The main-line commit that brought it in.
    let lo = 0, hi = fp.length - 1, landed = null;
    const contains = i => { try { git(['merge-base', '--is-ancestor', merge, fp[i].sha]); return true; } catch { return false; } };
    while (lo <= hi){ const mid = (lo + hi) >> 1; if (contains(mid)){ landed = fp[mid]; hi = mid - 1; } else lo = mid + 1; }
    if (landed) out.push({ prefix, tip, merge, commits, landed });
  }
  return out;
}

function treeEntries(git, commit, prefix = ''){
  const out = [];
  for (const rec of git(['ls-tree', '-r', '-z', commit]).toString().split('\0')){
    if (!rec) continue;
    const tab = rec.indexOf('\t'), [, type, sha] = rec.slice(0, tab).split(' ');
    if (type === 'blob') out.push({ sha, path: prefix + rec.slice(tab + 1) });
  }
  return out;
}

// ---------- the engine ----------
export function createEngine(config, { cacheDir = defaultCacheDir(), refOverride = null, log = () => {} } = {}){
  const projects = config.projects;
  const poolOf = slug => { const g = projects[slug]?.group; return g ? GROUPS[g].slug : slug; };
  const sources = config.sources.map(s => ({ ...s, path: s.path === '@self' ? SELF_ROOT() : expand(s.path) })).filter(s => {
    if (existsSync(s.path)) return true;
    if (s.optional){ log(`source ${s.id} is not here (${s.path}); left out`); return false; }
    throw new Error(`source ${s.id}: nothing at ${s.path}`);
  });
  const primary = sources.find(s => s.primary) || sources.find(s => s.kind === 'git');
  if (refOverride && primary) primary.ref = refOverride;

  // References: folder paths of each git source's projects (within that source) and project domains (anywhere).
  const literals = new Map(); // literal text -> [{ source|null, slug }]
  const addLit = (lit, src, slug) => { if (!literals.has(lit)) literals.set(lit, []); literals.get(lit).push({ src, slug }); };
  for (const s of sources){
    if (s.kind !== 'git') continue;
    s.mapper = compileMap(s);
    for (const r of s.mapper.rules) for (const p of r.prefixes){
      addLit(p, s.id, r.slug);
      if (!p.slice(0, -1).includes('/')) addLit('../' + p.slice(0, -1), s.id, r.slug);
      else if (p.startsWith('web/')) addLit(p.slice(3), s.id, r.slug); // '/mystichearts/' as a site path
    }
  }
  for (const [slug, p] of Object.entries(projects)) for (const d of p.domains || []) addLit(d, null, slug);
  const litList = [...literals.keys()].sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
  const refRe = litList.length ? new RegExp(`(?<![\\w.-])(?:${litList.map(l => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (l.startsWith('../') || !l.endsWith('/') ? '(?![\\w/-])' : '')).join('|')})`, 'g') : null;
  const refsIn = text => { if (!refRe) return undefined; const r = {}; let any = false; for (const m of text.matchAll(refRe)){ r[m[0]] = (r[m[0]] || 0) + 1; any = true; } return any ? r : undefined; };

  const version = createHash('sha256').update(readFileSync(join(here, 'scrub.mjs'))).update(readFileSync(fileURLToPath(import.meta.url))).update(String(ANALYSE_VERSION)).update(litList.join('\n')).digest('hex').slice(0, 12);
  const cache = new BlobCache(cacheDir, version);
  cache.prune();

  // Per-source timelines.
  for (const s of sources){
    if (s.kind === 'static'){
      const st = JSON.parse(readFileSync(s.path, 'utf8'));
      if (st.format !== 'hand-art-static/1') throw new Error(`static source ${s.id}: not a hand-art-static/1 file`);
      s.static = st;
      s.states = (st.states || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
      s.dayDeltas = new Map(Object.entries(st.days || {}).map(([d, v]) => [d, { [s.project]: { added: v.added | 0, removed: v.removed | 0, commits: v.commits | 0 } }]));
      s.dayCommits = new Map(Object.entries(st.days || {}).map(([d, v]) => [d, v.commits | 0]));
      continue;
    }
    s.git = gitFor(s.path);
    s.ref = s.ref || 'HEAD';
    s.fp = lines(s.git(['log', '--first-parent', '--format=%H %ct', s.ref])).map(l => { const [sha, ct] = l.split(' '); return { sha, ct: Number(ct) }; }).reverse();
    s.imports = s.imports === false ? [] : detectImports(s.git, s.ref, s.fp);
    // Commits per day. A source whose every path lands somewhere (it has a default) counts every
    // commit; a source mapped only in part counts only the commits that touch a mapped path, so an
    // unrelated repo's work never adds to the public commit counts. A rule that matches nothing in
    // the source's history is said out loud, since its project would be left out without a word.
    const partial = !s.default;
    const specs = partial ? s.mapper.rules.flatMap(r => r.prefixes) : [];
    if (partial && s.mapper.rules.some(r => !r.prefixes.length)) specs.length = 0; // a glob-only rule: count every commit
    if (partial) for (const p of specs) if (!lines(s.git(['log', '-1', '--format=%H', s.ref, '--', p])).length) log(`source ${s.id}: the map rule ${p} matches no path at ${s.ref}; its project gets nothing from this source`);
    s.dayCommits = new Map();
    for (const l of lines(s.git(['log', '--format=%ct', s.ref, ...(specs.length ? ['--', ...specs] : [])]))){ const d = dayOfTs(Number(l)); s.dayCommits.set(d, (s.dayCommits.get(d) || 0) + 1); }
    s.dayDeltas = new Map();
    // Main line: first-parent, each merge one change against its first parent. Paths an import
    // brought in are left out of the merge that landed it (their history is counted on its own days).
    const skipPrefixes = new Map(s.imports.map(im => [im.landed.sha, im.prefix]));
    const fpLog = s.git(['log', '--first-parent', '--diff-merges=first-parent', '--no-renames', '--numstat', '--format=@%H %ct', s.ref]).toString();
    addNumstat(s, fpLog, '', skipPrefixes);
    for (const im of s.imports) addNumstat(s, s.git(['log', '--no-merges', '--no-renames', '--numstat', '--format=@%H %ct', `${im.merge}^1..${im.tip}`]).toString(), im.prefix, new Map());
  }

  function addNumstat(s, text, prefix, skipPrefixes){
    let day = null, touched = null, skipPrefix = null;
    const flush = () => { if (touched && touched.size){ const dd = s.dayDeltas.get(day) || {}; for (const slug of touched){ (dd[slug] ||= { added: 0, removed: 0, commits: 0 }).commits++; } s.dayDeltas.set(day, dd); } };
    for (const line of text.split('\n')){
      if (line.startsWith('@')){
        flush();
        const [sha, ct] = line.slice(1).split(' ');
        day = dayOfTs(Number(ct)); touched = new Set(); skipPrefix = skipPrefixes.get(sha) ?? null;
        continue;
      }
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
      if (!m || !touched) continue;
      const path = prefix + m[3];
      if (skipPrefix && path.startsWith(skipPrefix)) continue;
      const slug = s.mapper.projectOf(path); if (!slug) continue;
      touched.add(slug);
      if (m[1] === '-' || !isCodePath(path)) continue;
      const dd = s.dayDeltas.get(day) || {}; s.dayDeltas.set(day, dd);
      const d = dd[slug] ||= { added: 0, removed: 0, commits: 0 };
      d.added += Number(m[1]); d.removed += Number(m[2]);
    }
    flush();
  }

  // The first day anything was committed, across every source.
  const allDays = new Set(); for (const s of sources) for (const d of s.dayCommits.keys()) allDays.add(d);
  const firstDay = [...allDays].sort()[0] || chicagoDate();

  // A source's state at the end of a day: a list of trees ({ commit, prefix }), or a static state.
  function stateAt(s, end){
    if (s.kind === 'static'){
      const day = dayOfTs(end); let st = null;
      for (const x of s.states) if (x.date <= day) st = x;
      return st ? { key: 'static:' + s.id + ':' + st.date, static: st } : null;
    }
    let tip = null;
    for (const c of s.fp){ if (c.ct <= end) tip = c; else break; }
    const trees = tip ? [{ commit: tip.sha, prefix: '' }] : [];
    for (const im of s.imports){
      if (im.landed.ct <= end && tip && tip.ct >= im.landed.ct) continue;
      let t = null; for (const c of im.commits){ if (c.ct <= end) t = c; else break; }
      if (t) trees.push({ commit: t.sha, prefix: im.prefix });
    }
    return trees.length ? { key: trees.map(t => t.commit.slice(0, 12) + t.prefix).join('+'), trees, tip: tip?.sha || trees[0].commit } : null;
  }

  // Tree listings, the last few kept (aggregate and every pool's candidates read the same trees).
  const treeMemo = new Map();
  const entriesOf = (s, t) => {
    const k = s.id + '\0' + t.commit + '\0' + t.prefix;
    let v = treeMemo.get(k);
    if (!v){ v = treeEntries(s.git, t.commit, t.prefix); treeMemo.set(k, v); if (treeMemo.size > 24) treeMemo.delete(treeMemo.keys().next().value); }
    return v;
  };

  // Blob facts, from the cache or the repo. needCode: also the scrub candidates.
  function ensureBlobs(s, wanted){ // wanted: [{ sha, py, code }]
    const missing = [];
    for (const w of wanted){
      const e = cache.map.get(w.sha);
      if (!e || (w.code && e.n > 0 && !(w.py ? e.cp : e.c))) missing.push(w);
    }
    if (!missing.length){ for (const w of wanted) cache.get(w.sha); return; }
    const bufs = readBlobs(s.git, [...new Set(missing.map(w => w.sha))]);
    for (const w of missing){
      const buf = bufs.get(w.sha); if (!buf) continue;
      let e = cache.map.get(w.sha);
      const text = buf.toString('utf8');
      if (!e){
        if (looksGenerated(text)) e = { n: -1 };
        else { e = { n: 0 }; for (const l of text.split('\n')) if (l.trim()) e.n++; const r = refsIn(text); if (r) e.r = r; }
      } else e = { ...e };
      if (w.code && e.n > 0) e[w.py ? 'cp' : 'c'] = scrubCandidates(text, w.py ? 'py' : '');
      cache.set(w.sha, e);
    }
  }

  // Numbers per project for one source state (memoised by state key).
  const aggMemo = new Map();
  function aggregate(s, st){
    if (aggMemo.has(st.key)) return aggMemo.get(st.key);
    const per = new Map();
    const P = slug => { let p = per.get(slug); if (!p){ p = { lines: 0, files: 0, langs: {}, refs: new Map(), dirs: null }; per.set(slug, p); } return p; };
    if (st.static){
      const p = P(s.project); p.lines = st.static.lines | 0; p.files = st.static.files | 0; p.langs = { ...(st.static.langs || {}) };
      aggMemo.set(st.key, per); return per;
    }
    const entries = [];
    for (const t of st.trees) for (const e of entriesOf(s, t)){
      const slug = s.mapper.projectOf(e.path); if (!slug) continue;
      const cd = projects[slug].countDirs;
      if (cd && e.path.startsWith(cd)){ const rest = e.path.slice(cd.length); if (rest.includes('/')){ const p = P(slug); (p.dirs ||= new Set()).add(rest.slice(0, rest.indexOf('/'))); } }
      if (isCodePath(e.path)) entries.push({ ...e, slug });
    }
    ensureBlobs(s, entries.map(e => ({ sha: e.sha })));
    for (const e of entries){
      const b = cache.map.get(e.sha); if (!b || b.n <= 0) continue;
      const p = P(e.slug), ext = extOf(e.path);
      p.lines += b.n; p.files++; p.langs[ext] = (p.langs[ext] || 0) + b.n;
      if (b.r) for (const [lit, hits] of Object.entries(b.r)) for (const t of literals.get(lit) || []){
        if (t.src !== null && t.src !== s.id) continue;
        p.refs.set(t.slug, (p.refs.get(t.slug) || 0) + hits);
      }
    }
    for (const p of per.values()) if (p.dirs){ p.dirCount = p.dirs.size; p.dirs = null; }
    aggMemo.set(st.key, per);
    return per;
  }

  const writtenProject = slug => { const m = projects[slug]; return !m.group && m.visibility === 'public' && m.written !== false && !isUnwritten(slug); };
  const writtenPool = pool => { if (pool === GROUPS.private.slug) return false; if (pool === GROUPS.legacy.slug) return true; return writtenProject(pool); };

  // Scrubbed code candidates of a pool at one set of source states (only public sources, only
  // written projects and files), through the deny list.
  function candidates(pool, states){
    const out = [];
    for (const [s, st] of states){
      if (!st || st.static || s.public !== true) continue;
      const files = [];
      for (const t of st.trees) for (const e of entriesOf(s, t)){
        const slug = s.mapper.projectOf(e.path);
        if (!slug || poolOf(slug) !== pool || !isCodePath(e.path)) continue;
        if (projects[slug].group === 'private' || (projects[slug].group !== 'legacy' && !writtenProject(slug))) continue;
        if (isUnwritten(topOf(e.path)) || TEST_FILE.test(e.path)) continue;
        files.push({ sha: e.sha, py: extOf(e.path) === 'py', code: true });
      }
      ensureBlobs(s, files);
      for (const f of files){ const b = cache.map.get(f.sha); const c = b && (f.py ? b.cp : b.c); if (c) for (const x of c) if (denyOk(x)) out.push(candidateLine(x)); }
    }
    return out;
  }

  // The deny list for the scrub, built once per engine from the public sources (see buildDeny).
  let denyInfo = null;
  function deny(){
    if (denyInfo) return denyInfo;
    const texts = [], allPaths = new Set(), names = new Set();
    for (const s of sources){
      if (s.kind !== 'git') continue;
      for (const l of lines(s.git(['log', '--format=%an%n%cn', s.ref]))) names.add(l);
      if (s.public !== true) continue;
      for (const p of lines(s.git(['log', '--name-only', '--format=', s.ref]))) allPaths.add(p);
      const st = stateAt(s, Infinity);
      if (!st) continue;
      const entries = st.trees.flatMap(t => entriesOf(s, t)).filter(e => isCodePath(e.path));
      for (const e of entries) allPaths.add(e.path);
      for (const buf of readBlobs(s.git, [...new Set(entries.map(e => e.sha))]).values()) texts.push(buf.toString('utf8'));
    }
    denyInfo = buildDeny(texts, [...allPaths], [...names]);
    setDenyWords(denyInfo.deny, denyInfo.phrases);
    return denyInfo;
  }

  const codeMemo = new Map();
  function codeFor(pool, states, n){
    const key = pool + '|' + n + '|' + states.map(([, st]) => st?.key || '-').join('|');
    if (codeMemo.has(key)) return codeMemo.get(key);
    const seedKey = states.filter(([s, st]) => st && !st.static && s.public === true).map(([, st]) => st.tip.slice(0, 7)).join('+');
    const v = writtenPool(pool) ? pickCode(candidates(pool, states), n, hash(seedKey + ':' + pool)) : [];
    codeMemo.set(key, v);
    return v;
  }

  // Lines, files and languages per pool at the end of a day (plus links and member counts).
  const statsMemo = new Map();
  function statsAt(day){
    if (statsMemo.has(day)) return statsMemo.get(day);
    const end = endOfDayTs(day);
    const states = sources.map(s => [s, stateAt(s, end)]);
    const pools = new Map(), refs = new Map();
    for (const [s, st] of states){
      if (!st) continue;
      for (const [slug, p] of aggregate(s, st)){
        const pool = poolOf(slug);
        let q = pools.get(pool);
        if (!q){ q = { lines: 0, files: 0, langs: {}, members: new Set(), dirCount: 0 }; pools.set(pool, q); }
        q.lines += p.lines; q.files += p.files;
        for (const [k, v] of Object.entries(p.langs)) q.langs[k] = (q.langs[k] || 0) + v;
        if (p.lines > 0) q.members.add(slug);
        if (p.dirCount) q.dirCount += p.dirCount;
        for (const [target, w] of p.refs){
          const tp = poolOf(target);
          if (tp === pool || tp === GROUPS.private.slug || pool === GROUPS.private.slug) continue;
          const k = [pool, tp].sort().join('\0'); refs.set(k, (refs.get(k) || 0) + w);
        }
      }
    }
    const v = { day, states, pools, refs };
    statsMemo.set(day, v);
    return v;
  }

  const poolMeta = pool => {
    for (const g of Object.values(GROUPS)) if (g.slug === pool) return { ...g, group: Object.keys(GROUPS).find(k => GROUPS[k] === g) };
    return { slug: pool, ...projects[pool] };
  };
  const used = new Set(Object.values(projects).filter(p => p.pigment).map(p => p.pigment[0]));
  const pigmentMemo = new Map();
  const pigmentFor = pool => {
    if (pigmentMemo.has(pool)) return pigmentMemo.get(pool);
    const m = poolMeta(pool);
    let pg = m.pigment;
    if (!pg){
      const start = hash(pool) % FALLBACK.length;
      pg = FALLBACK[start];
      for (let i = 0; i < FALLBACK.length; i++){ const p = FALLBACK[(start + i) % FALLBACK.length]; if (!used.has(p[0])){ pg = p; break; } }
      used.add(pg[0]);
    }
    pigmentMemo.set(pool, pg);
    return pg;
  };
  const topLangs = langs => Object.fromEntries(Object.entries(langs).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 4));

  // What each pool did on one day: lines added and removed in code, and commits.
  function dayActivity(day){
    const out = {};
    for (const s of sources){
      const dd = s.dayDeltas.get(day); if (!dd) continue;
      for (const [slug, d] of Object.entries(dd)){
        const pool = poolOf(slug), o = out[pool] ||= { added: 0, removed: 0, commits: 0 };
        o.added += d.added; o.removed += d.removed; o.commits += d.commits;
      }
    }
    return Object.fromEntries(Object.entries(out).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  }

  // The full snapshot of a day: the repo.json contract.
  function snapshot(day, { codeN = CODE_N } = {}){
    if (!isDay(day)) throw new Error('not a day: ' + day);
    const { dictSha } = deny();
    const now = statsAt(day);
    const list = [...now.pools].filter(([, q]) => q.lines > 0);
    const projectsOut = list.map(([pool, q]) => {
      const m = poolMeta(pool), [color, pigment] = pigmentFor(pool);
      const o = { slug: pool, name: m.countDirs ? m.name.replace('{n}', String(q.dirCount)) : m.name, lines: q.lines, files: q.files, langs: topLangs(q.langs), color, pigment,
        code: codeFor(pool, now.states, codeN), kind: m.kind, visibility: m.visibility };
      if (m.group) o.group = m.group;
      if (m.group === 'legacy') o.memberCount = q.members.size;
      if (m.countDirs) o.memberCount = q.dirCount;
      return o;
    }).sort((a, b) => b.lines - a.lines || (a.slug < b.slug ? -1 : 1));
    const present = new Set(projectsOut.map(p => p.slug));
    const links = [...now.refs].map(([k, w]) => [...k.split('\0'), w]).filter(l => present.has(l[0]) && present.has(l[1]) && l[2] >= 2)
      .sort((a, b) => b[2] - a[2] || (a[0] + a[1] < b[0] + b[1] ? -1 : 1)).slice(0, MAX_LINKS);

    // Commits by month across every source, up to the end of the day.
    const commitsByMonth = {};
    for (const s of sources) for (const [d, n] of s.dayCommits) if (d <= day) commitsByMonth[d.slice(0, 7)] = (commitsByMonth[d.slice(0, 7)] || 0) + n;
    const keys = monthKeys(firstDay.slice(0, 7), day.slice(0, 7));
    const months = keys.map((key, i) => { const [y, m] = key.split('-').map(Number); return { key, label: MON[m - 1] + (i === 0 || m === 1 ? ' ' + String(y).slice(2) : ''), commits: commitsByMonth[key] || 0 }; });
    // Lines per pool at each month end, read off that day's trees (the last month: this day).
    const history = {};
    for (const key of keys){
      const st = key === keys.at(-1) ? now : statsAt(lastDayOfMonth(key) < firstDay ? firstDay : lastDayOfMonth(key));
      history[key] = Object.fromEntries(projectsOut.map(p => [p.slug, st.pools.get(p.slug)?.lines || 0]));
    }
    const prim = now.states.find(([s]) => s === primary)?.[1];
    const act = dayActivity(day);
    return {
      generatedAt: day, ref: primary?.ref || 'HEAD', commit: prim && prim.tip ? prim.tip.slice(0, 9) : '0000000', dict: dictSha,
      totals: { lines: projectsOut.reduce((s, p) => s + p.lines, 0), files: projectsOut.reduce((s, p) => s + p.files, 0), projects: projectsOut.length, commits: months.reduce((s, m) => s + m.commits, 0) },
      projects: projectsOut, links, months, history,
      day: { date: day, projects: act },
    };
  }

  return { snapshot, dayActivity, statsAt, firstDay, cache, sources, deny, poolOf, flush: () => cache.flush() };
}

export { focusOf } from '../public/js/days.js';

// Words that would tie a painted line to a person, a place or a business. Built from the code and
// the system word list at build time so that no name lives in this public code.
//  - proper nouns from the word list, when the code uses the capitalised form more than the
//    lower-case one (so Maria and Austin go, max and grant stay);
//  - the names of the people in the commit logs;
//  - words in client, demo and project folder names that are not ordinary dictionary words, and
//    top folder names that are not dictionary words.
export function buildDeny(texts, allPaths, people){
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
  for (const name of people) for (const w of splitWords(name)) if (w.length >= 3) deny.add(w);
  const parents = new Set(['clients', 'web', 'web/demos', 'web/project', 'web/develop', 'web/clients', 'projects']);
  const tops = new Set(allPaths.filter(p => p.includes('/')).map(topOf));
  for (const t of tops) for (const w of t.toLowerCase().split(/[^a-z]+/)) if (w.length >= 4 && !lower.has(w) && w !== 'netlify') deny.add(w);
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

// Load the sources config the way every script does: --sources <file>, then $ART_SOURCES, then
// ~/.config/hand-art/sources.json; with none of those, the public example (public sources only).
export function resolveSources(argPath, log = () => {}){
  const p = argPath || defaultSourcesPath();
  if (existsSync(p)) return { config: loadConfig(p), file: p, example: false };
  if (argPath || process.env.ART_SOURCES) throw new Error(`no sources config at ${p}`);
  log(`no sources config at ${p}; painting the public sources only (sources.example.json)`);
  return { config: loadConfig(EXAMPLE_SOURCES), file: EXAMPLE_SOURCES, example: true };
}

// Bring each git source that has a fetch setting up to date (bare clones: every branch). With
// fetch.sshKey the key is the only one ssh offers. -> list of failures (source ids; never shipped).
export function fetchSources(config, log = () => {}){
  const failed = [];
  for (const s of config.sources){
    if (s.kind !== 'git' || !s.fetch) continue;
    const dir = s.path === '@self' ? SELF_ROOT() : expand(s.path);
    const env = { ...process.env };
    if (s.fetch.sshKey) env.GIT_SSH_COMMAND = `ssh -i ${expand(s.fetch.sshKey)} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new`;
    try {
      execFileSync('git', ['-c', 'safe.directory=' + dir, 'fetch', '--prune', '--quiet', 'origin', s.fetch.refspec || '+refs/heads/*:refs/heads/*'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
    } catch (err) {
      failed.push(s.id);
      log(`fetch failed for source ${s.id}: ${String(err.stderr || err.message).trim().split('\n')[0]}`);
    }
  }
  return failed;
}
