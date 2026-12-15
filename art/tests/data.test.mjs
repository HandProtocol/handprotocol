import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrubLine, isUnwritten } from '../scripts/scrub.mjs';
import { build } from '../scripts/build-data.mjs';
import { loadConfig, EXAMPLE_SOURCES, GROUPS } from '../scripts/engine.mjs';

const ART = join(dirname(fileURLToPath(import.meta.url)), '..');
const COMMITTED = join(ART, 'public', 'data', 'repo.json');
const HEX = /^#[0-9a-f]{6}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KINDS = new Set(['core', 'platform', 'anchor', 'reciprocate', 'client', 'founder', 'legacy', 'private']);
const LEAKS = [/[\w.+-]+@[\w-]+\.[\w.-]+/, /\b[a-z][a-z0-9+.-]*:\/\//i, /\bwww\./i, /\d{7,}/, /\b\d{1,3}(\.\d{1,3}){3}\b/];

function checkContract(d){
  assert.match(d.generatedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(typeof d.ref, 'string');
  assert.match(d.commit, /^[0-9a-f]{7,}$/);
  assert.match(d.dict, /^[0-9a-f]{16}$/);
  for (const k of ['lines', 'files', 'projects', 'commits']) assert.ok(Number.isInteger(d.totals[k]) && d.totals[k] > 0, k);
  assert.ok(!('folders' in d), 'v2 ships projects, not folders');

  assert.ok(Array.isArray(d.projects) && d.projects.length > 1);
  assert.equal(d.totals.projects, d.projects.length);
  const slugs = new Set();
  for (let i = 0; i < d.projects.length; i++){
    const p = d.projects[i];
    assert.match(p.slug, SLUG); assert.ok(!slugs.has(p.slug), 'unique ' + p.slug); slugs.add(p.slug);
    assert.equal(typeof p.name, 'string'); assert.ok(p.name.length > 0);
    assert.ok(Number.isInteger(p.lines) && p.lines > 0); assert.ok(Number.isInteger(p.files) && p.files > 0);
    if (i) assert.ok(d.projects[i - 1].lines >= p.lines, 'sorted by lines');
    assert.ok(Object.keys(p.langs).length >= 1 && Object.keys(p.langs).length <= 4);
    assert.ok(Object.values(p.langs).reduce((s, n) => s + n, 0) <= p.lines);
    assert.match(p.color, HEX); assert.match(p.pigment, /^[a-z' ]+$/);
    assert.ok(Array.isArray(p.code) && p.code.length <= 44);
    assert.ok(KINDS.has(p.kind), p.slug + ' kind');
    assert.ok(p.visibility === 'public' || p.visibility === 'private');
    assert.ok(!('members' in p), p.slug + ': grouped project names never ship');
    if (p.visibility === 'private') assert.deepEqual(p.code, [], p.slug + ': a private project is never written');
    if (isUnwritten(p.slug)) assert.deepEqual(p.code, [], p.slug + ' must stay unwritten');
    if (p.group === 'private'){
      assert.equal(p.slug, GROUPS.private.slug); assert.equal(p.name, GROUPS.private.name);
      assert.equal(p.memberCount, undefined, 'the private pool does not count its projects');
    }
    if (p.group === 'legacy'){ assert.equal(p.slug, GROUPS.legacy.slug); assert.ok(p.memberCount >= 1); }
    if (p.group) assert.ok(p.group in GROUPS);
  }
  assert.equal(d.totals.lines, d.projects.reduce((s, p) => s + p.lines, 0));
  assert.equal(d.totals.files, d.projects.reduce((s, p) => s + p.files, 0));

  assert.ok(d.links.length <= 20);
  for (const [a, b, w] of d.links){
    assert.ok(slugs.has(a) && slugs.has(b) && a !== b, `${a} ${b}`);
    assert.ok(a !== GROUPS.private.slug && b !== GROUPS.private.slug, 'no channels to the private pool');
    assert.ok(Number.isInteger(w) && w >= 2);
  }

  assert.ok(d.months.length >= 1);
  assert.equal(d.months.reduce((s, m) => s + m.commits, 0), d.totals.commits);
  for (let i = 0; i < d.months.length; i++){
    const m = d.months[i], [y, mo] = m.key.split('-').map(Number);
    assert.match(m.key, /^\d{4}-\d{2}$/);
    if (i){ const [py, pm] = d.months[i - 1].key.split('-').map(Number); assert.equal(y * 12 + mo, py * 12 + pm + 1, 'consecutive months'); }
    const withYear = i === 0 || mo === 1;
    assert.match(m.label, withYear ? /^[A-Z][a-z]{2} \d{2}$/ : /^[A-Z][a-z]{2}$/, m.key + ' ' + m.label);
  }
  assert.equal(d.months.at(-1).key, d.generatedAt.slice(0, 7));

  assert.deepEqual(Object.keys(d.history), d.months.map(m => m.key));
  const keys = d.months.map(m => m.key);
  assert.ok(d.projects.filter(p => keys.slice(0, -1).some(k => d.history[k][p.slug] > 0)).length >= d.projects.length / 2, 'history is not all in the last month');
  const last = d.history[keys.at(-1)];
  for (const p of d.projects){
    assert.equal(last[p.slug], p.lines, 'history ends at the day\'s lines for ' + p.slug);
    for (const k of keys) assert.ok(Number.isInteger(d.history[k][p.slug]) && d.history[k][p.slug] >= 0);
  }

  assert.equal(d.day.date, d.generatedAt);
  for (const [slug, a] of Object.entries(d.day.projects)){
    assert.match(slug, SLUG);
    for (const k of ['added', 'removed', 'commits']) assert.ok(Number.isInteger(a[k]) && a[k] >= 0, `${slug}.${k}`);
  }
}

function checkCode(d){
  for (const p of d.projects){
    for (const line of p.code){
      assert.equal(scrubLine(line, 'web'), line, `${p.slug}: survives a second scrub: ${line}`);
      for (const re of LEAKS) assert.doesNotMatch(line, re, `${p.slug}: ${line}`);
    }
  }
}

// The builder runs in this process, so the scrub keeps the build's deny list (names from the
// word list, the commit logs and client folders) for the second scrub of every painted line.
// Public sources only (the example config), at this checkout's HEAD.
let built;
test('the builder writes a valid snapshot for HEAD, and its code survives a second scrub with the deny list', () => {
  built = build({ config: loadConfig(EXAMPLE_SOURCES), ref: 'HEAD' });
  assert.equal(built.ref, 'HEAD');
  checkContract(built);
  checkCode(built);
  const names = built.projects.map(p => p.slug);
  for (const s of ['hand', 'learn', 'mystic-hearts', 'three-hands-healing', 'hamburguesas-emilia', 'demo-sites', 'earlier-work']) assert.ok(names.includes(s), s);
  assert.match(built.projects.find(p => p.slug === 'demo-sites').name, /^\d+ demo sites$/);
});

test('committed repo.json matches the contract and its code is clean', { skip: !existsSync(COMMITTED) && 'run npm run data first' }, () => {
  const d = JSON.parse(readFileSync(COMMITTED, 'utf8'));
  checkContract(d);
  checkCode(d);
  if (built) assert.equal(d.dict, built.dict, 'built with the same word list as this machine (set ART_DICT to match)');
});
