import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEngine, compileMap, globRe, loadConfig, endOfDayTs, dayOfTs, EXAMPLE_SOURCES } from '../scripts/engine.mjs';
import { backfill } from '../scripts/backfill.mjs';
import { exportStats } from '../scripts/export-stats.mjs';
import { scrubText, scrubCandidates, denyOk, candidateLine, setDenyWords } from '../scripts/scrub.mjs';
import { focusOf, entryFor } from '../public/js/days.js';
import { makeRepo, code, scratch, cleanup } from './fixture.mjs';

test('globs: folders, one level, any depth', () => {
  assert.ok(globRe('web/').test('web/a/b.js'));
  assert.ok(!globRe('web/').test('webx/a.js'));
  assert.ok(globRe('*').test('README.md'));
  assert.ok(!globRe('*').test('web/index.html'));
  assert.ok(globRe('web/project/**').test('web/project/x/y.html'));
  assert.ok(globRe('**/*.md').test('a/b/c.md') && globRe('**/*.md').test('c.md'));
});

test('the public monorepo map: named projects, plumbing to HAND, private and unknown folders to private work', () => {
  const cfg = loadConfig(EXAMPLE_SOURCES);
  const mono = cfg.sources.find(s => s.id === 'monorepo');
  const { projectOf } = compileMap(mono);
  const cases = {
    'web/demos/some-taqueria/index.html': 'demo-sites', 'web/index.html': 'hand', 'web/assets/app.js': 'hand', 'web/brand-new-page/i.html': 'private-work', 'README.md': 'hand',
    'netlify/functions/x.mjs': 'hand', '.claude/skills/a/b.mjs': 'hand', 'web/mystichearts/a.js': 'mystic-hearts', 'mystichearts/x.html': 'mystic-hearts',
    'clients/3handshealing/a.mjs': 'three-hands-healing', 'web/3handshealing/i.html': 'three-hands-healing', 'clients/hamburguesas-emilia/index.html': 'hamburguesas-emilia',
    'web/project/legacycare/i.html': 'legacy-care', 'web/project/other/i.html': 'private-work', 'clients/some-new-client/a.js': 'private-work',
    'web/some-private-page/a.js': 'private-work', 'internal-notes/plan.py': 'private-work', 'brand-new-folder/x.js': 'private-work', 'sweetspot/src/a.tsx': 'sweetspot',
    'projects/spin/a.ts': 'spin', 'projects/waterfall/a.js': 'waterfall', 'biz/build-lead.mts': 'develop', 'kohdotlol/src/a.jsx': 'kohdotlol',
  };
  for (const [p, slug] of Object.entries(cases)) assert.equal(projectOf(p), slug, p);
  // Every project the example names is public or a group, never a private named one.
  for (const [slug, m] of Object.entries(cfg.projects)) assert.ok(m.group || m.visibility === 'public', slug);
});

test('a config can extend another: projects merge, a source with the same id overrides fields, prepend goes first', () => {
  const dir = scratch();
  try {
    writeFileSync(join(dir, 'base.json'), JSON.stringify({ projects: { a: { name: 'A', kind: 'core', visibility: 'public' }, z: { group: 'private' } },
      sources: [{ id: 'm', kind: 'git', path: '/x', default: 'a', map: [['z/', 'z']] }] }));
    writeFileSync(join(dir, 'top.json'), JSON.stringify({ extends: './base.json', projects: { b: { name: 'B', kind: 'client', visibility: 'public' } },
      sources: [{ id: 'm', path: '/y', prepend: [['b/', 'b']] }] }));
    const cfg = loadConfig(join(dir, 'top.json'));
    assert.deepEqual(Object.keys(cfg.projects).sort(), ['a', 'b', 'z']);
    assert.equal(cfg.sources[0].path, '/y');
    const { projectOf } = compileMap(cfg.sources[0]);
    assert.equal(projectOf('b/1.js'), 'b'); assert.equal(projectOf('z/1.js'), 'z'); assert.equal(projectOf('q.js'), 'a');
    writeFileSync(join(dir, 'bad.json'), JSON.stringify({ projects: {}, sources: [{ id: 'm', kind: 'git', path: '/x', default: 'nope' }] }));
    assert.throws(() => loadConfig(join(dir, 'bad.json')), /unknown default project/);
  } finally { cleanup(dir); }
});

test('Austin day ends across the clock changes', () => {
  assert.equal(new Date(endOfDayTs('2026-03-08') * 1000).toISOString(), '2026-03-09T04:59:59.000Z', 'spring forward: the day ends in CDT');
  assert.equal(new Date(endOfDayTs('2026-11-01') * 1000).toISOString(), '2026-11-02T05:59:59.000Z', 'fall back: the day ends in CST');
  assert.equal(dayOfTs(Date.parse('2026-03-09T04:30:00Z') / 1000), '2026-03-08');
  assert.equal(dayOfTs(Date.parse('2026-03-09T05:30:00Z') / 1000), '2026-03-09');
  assert.equal(dayOfTs(Date.parse('2026-11-02T05:30:00Z') / 1000), '2026-11-01');
  assert.equal(dayOfTs(Date.parse('2026-11-02T06:30:00Z') / 1000), '2026-11-02');
});

test('focus: the top three by lines changed, then commits, then name; idle projects never count', () => {
  assert.deepEqual(focusOf({ a: { added: 5, removed: 5, commits: 1 }, b: { added: 20, removed: 0, commits: 1 }, c: { added: 0, removed: 10, commits: 3 }, d: { added: 1, removed: 0, commits: 1 } }), ['b', 'c', 'a']);
  assert.deepEqual(focusOf({ y: { added: 0, removed: 0, commits: 2 }, x: { added: 0, removed: 0, commits: 2 }, z: { added: 0, removed: 0, commits: 0 } }), ['x', 'y']);
  assert.deepEqual(focusOf({}), []);
});

test('the cached scrub with the deny list applied keeps exactly what the direct scrub keeps', () => {
  const text = [
    "const zorblatCount = items.length + 1;", "const greeting = 'Hello There Friend';", "export function shape(a, b){ return a + b; }",
    "const plain = makeThing(alpha, beta);", "const named = lookup('zorblat-place-name');", "<div class=\"card\">{children}</div>",
  ].join('\n');
  setDenyWords(['zorblat'], []);
  try {
    assert.deepEqual(scrubCandidates(text, 'js').filter(denyOk).map(candidateLine), scrubText(text, 'web', 'js'));
    assert.ok(!scrubText(text, 'web', 'js').some(l => /zorblat/i.test(l)));
  } finally { setDenyWords([], []); }
});

// ---------- a two-repo fixture ----------
let dir, pub, priv, config;
before(() => {
  dir = scratch();
  pub = makeRepo(join(dir, 'pub'), [
    { at: '2026-03-07T18:00:00Z', files: { 'a/x.js': code('alpha', 10), 'b/y.js': code('beta', 5), 'p/one.js': code('hush', 4), 'web/demos/s1/index.html': '<p>one</p>\n', 'web/demos/s2/index.html': '<p>two</p>\n' } },
    { at: '2026-03-09T04:30:00Z', files: { 'a/x.js': code('alpha', 14), 'q/two.js': code('quiet', 3) } },   // 23:30 CDT on 8 March
    { at: '2026-03-09T05:30:00Z', files: { 'b/y.js': code('beta', 8) } },                                    // 00:30 CDT on 9 March
    { at: '2026-11-02T05:30:00Z', files: { 'a/x.js': code('alpha', 20) } },                                  // 23:30 CST on 1 November
    { at: '2026-11-02T06:30:00Z', files: { 'b/y.js': code('beta', 2) } },                                    // 00:30 CST on 2 November
  ]);
  priv = makeRepo(join(dir, 'zz-secret-repo-name'), [
    { at: '2026-03-08T15:00:00Z', author: 'Secret Person', msg: 'confidential roadmap subject line', files: { 'src/app.js': code('named', 6), 'tools/t.js': code('toolish', 2) } },
  ]);
  config = {
    projects: {
      alpha: { name: 'Alpha', kind: 'core', visibility: 'public', pigment: ['#c47f22', 'raw sienna'] },
      beta: { name: 'Beta', kind: 'client', visibility: 'public' },
      demos: { name: '{n} demo sites', kind: 'core', visibility: 'public', countDirs: 'web/demos/', written: false },
      'hidden-one': { group: 'private' }, 'hidden-two': { group: 'private' }, 'hidden-three': { group: 'private' },
      named: { name: 'Named', kind: 'anchor', visibility: 'private' },
    },
    sources: [
      { id: 'pub', kind: 'git', path: pub, ref: 'main', public: true, primary: true, default: 'alpha',
        map: [['a/', 'alpha'], ['b/', 'beta'], ['p/', 'hidden-one'], ['q/', 'hidden-two'], ['web/demos/', 'demos']] },
      { id: 'zz-secret-source', kind: 'git', path: priv, ref: 'main', map: [['tools/', 'hidden-three']], default: 'named' },
    ],
  };
});
after(() => cleanup(dir));

const byslug = d => Object.fromEntries(d.projects.map(p => [p.slug, p]));

test('snapshots map paths to projects, group the private ones, and end each day in Austin', () => {
  const cache = join(dir, 'cache-a');
  const eng = createEngine(config, { cacheDir: cache });
  const d8 = eng.snapshot('2026-03-08', { codeN: 44 });
  const p = byslug(d8);
  assert.equal(p.alpha.lines, 14, 'the 23:30 CDT commit is in 8 March');
  assert.equal(p.beta.lines, 5, 'the 00:30 CDT commit is not');
  assert.equal(p['private-work'].lines, 4 + 3 + 2, 'the private pool is one total across repos');
  assert.equal(p.named.lines, 6);
  assert.equal(p.demos.name, '2 demo sites'); assert.equal(p.demos.memberCount, 2); assert.deepEqual(p.demos.code, []);
  assert.deepEqual(p.named.code, [], 'a private repo is never written');
  assert.deepEqual(p['private-work'].code, []);
  assert.equal(p['private-work'].memberCount, undefined, 'the private pool does not say how many projects it holds');
  assert.ok(p.alpha.code.length > 0 && p.alpha.code.every(l => l.includes('alphaValue')));
  assert.deepEqual(d8.day, { date: '2026-03-08', projects: {
    alpha: { added: 4, removed: 0, commits: 1 }, named: { added: 6, removed: 0, commits: 1 }, 'private-work': { added: 5, removed: 0, commits: 2 } } });
  assert.deepEqual(entryFor('2026-03-08', d8).focus, ['named', 'private-work', 'alpha']);
  assert.deepEqual(eng.snapshot('2026-03-09').day.projects, { beta: { added: 3, removed: 0, commits: 1 } });
  assert.equal(byslug(eng.snapshot('2026-11-01')).alpha.lines, 20, 'the 23:30 CST commit is in 1 November');
  assert.equal(byslug(eng.snapshot('2026-11-01')).beta.lines, 8);
  assert.equal(byslug(eng.snapshot('2026-11-02')).beta.lines, 2);
  assert.deepEqual(eng.snapshot('2026-07-01').day.projects, {}, 'a quiet day has no activity');
  assert.equal(d8.totals.commits, 3, 'commits up to the end of the day, every source');
  assert.deepEqual(d8.months.map(m => m.key), ['2026-03']);
  assert.equal(d8.history['2026-03'].alpha, 14);
  eng.flush();
});

test('nothing private leaks: no private repo name, path, source id, author, message or grouped slug in a snapshot', () => {
  const eng = createEngine(config, { cacheDir: join(dir, 'cache-a') });
  const text = ['2026-03-07', '2026-03-08', '2026-11-02'].map(d => JSON.stringify(eng.snapshot(d))).join('\n');
  for (const bad of ['zz-secret', priv, dir, 'Secret Person', 'secret.person', 'confidential roadmap', 'hidden-one', 'hidden-two', 'hidden-three', 'namedValue', 'toolishValue', 'hushValue', 'quietValue', 'tools/', 'src/app'])
    assert.ok(!text.includes(bad), 'leaked: ' + bad);
});

test('the blob cache: a second run reads no blob and paints the same; a fresh cache agrees; a torn line is skipped', () => {
  const a = join(dir, 'cache-b'), b = join(dir, 'cache-c');
  const one = createEngine(config, { cacheDir: a }); const s1 = JSON.stringify(one.snapshot('2026-11-02')); one.flush();
  assert.ok(one.cache.misses > 0);
  const file = join(a, readdirSync(a)[0]);
  appendFileSync(file, '["deadbeef", {"n": 3'); // a run killed mid-write
  const two = createEngine(config, { cacheDir: a }); const s2 = JSON.stringify(two.snapshot('2026-11-02'));
  assert.equal(two.cache.misses, 0, 'every blob came from the cache');
  assert.ok(two.cache.hits > 0);
  assert.equal(s2, s1);
  const fresh = createEngine(config, { cacheDir: b });
  assert.equal(JSON.stringify(fresh.snapshot('2026-11-02')), s1);
});

test('backfill is resumable and idempotent, and keeps quiet days', () => {
  const out = join(dir, 'archive'), cacheDir = join(dir, 'cache-a');
  const r1 = backfill({ config, dir: out, from: '2026-03-07', to: '2026-03-10', cacheDir });
  assert.equal(r1.built, 4);
  const files = readdirSync(out).sort();
  assert.deepEqual(files, ['2026-03-07.json', '2026-03-08.json', '2026-03-09.json', '2026-03-10.json', 'index.json']);
  const before = Object.fromEntries(files.map(f => [f, [readFileSync(join(out, f), 'utf8'), statSync(join(out, f)).mtimeMs]]));
  const idx = JSON.parse(before['index.json'][0]);
  assert.deepEqual(idx.days.find(e => e.date === '2026-03-10').focus, [], 'a day with no commits still has a snapshot, focus empty');
  assert.deepEqual(idx.days.find(e => e.date === '2026-03-08').focus, ['named', 'private-work', 'alpha']);
  const r2 = backfill({ config, dir: out, from: '2026-03-07', to: '2026-03-10', cacheDir });
  assert.equal(r2.built, 0); assert.equal(r2.kept, 4);
  for (const f of files){ assert.equal(readFileSync(join(out, f), 'utf8'), before[f][0], f); assert.equal(statSync(join(out, f)).mtimeMs, before[f][1], f + ' not rewritten'); }
  const r3 = backfill({ config, dir: out, from: '2026-03-07', to: '2026-03-10', cacheDir, force: true });
  assert.equal(r3.built, 4);
  // Rebuilt the same, but for when it was built (which is what lets a newer build of a day win).
  const unbuilt = t => t.replace(/"builtAt": ?"[^"]*"/g, '"builtAt":""');
  for (const f of files) assert.equal(unbuilt(readFileSync(join(out, f), 'utf8')), unbuilt(before[f][0]), f + ' rebuilt the same');
  assert.ok(JSON.parse(readFileSync(join(out, '2026-03-08.json'), 'utf8')).builtAt > JSON.parse(before['2026-03-08.json'][0]).builtAt, 'a rebuild is newer');
  const d = JSON.parse(before['2026-03-08.json'][0]);
  assert.ok(d.projects.every(p => p.code.length <= 16), 'archive days keep at most 16 lines per project');
});

test('a static source exported from a repo paints the same numbers, and holds no names', () => {
  const st = exportStats(priv, 'named', { cacheDir: join(dir, 'cache-a') });
  const text = JSON.stringify(st);
  for (const bad of ['Secret', 'confidential', 'zz-secret', 'src/', 'tools/', 'app.js']) assert.ok(!text.includes(bad), bad);
  assert.deepEqual(st.days, { '2026-03-08': { added: 8, removed: 0, commits: 1 } });
  assert.equal(st.states.at(-1).lines, 8);
  const file = join(dir, 'named.json'); writeFileSync(file, text);
  const cfg = { ...config, sources: [config.sources[0], { id: 'static', kind: 'static', path: file, project: 'named' }] };
  const p = byslug(createEngine(cfg, { cacheDir: join(dir, 'cache-a') }).snapshot('2026-03-09'));
  assert.equal(p.named.lines, 8);
  assert.equal(p['private-work'].lines, 7);
});
