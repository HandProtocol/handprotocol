import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrubLine, isUnwritten } from '../scripts/scrub.mjs';
import { build, PRIVATE } from '../scripts/build-data.mjs';

const ART = join(dirname(fileURLToPath(import.meta.url)), '..');
const COMMITTED = join(ART, 'public', 'data', 'repo.json');
const HEX = /^#[0-9a-f]{6}$/;
const LEAKS = [/[\w.+-]+@[\w-]+\.[\w.-]+/, /\b[a-z][a-z0-9+.-]*:\/\//i, /\bwww\./i, /\d{7,}/, /\b\d{1,3}(\.\d{1,3}){3}\b/];
const NUMS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty';

function checkContract(d){
  assert.match(d.generatedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(typeof d.ref, 'string');
  assert.match(d.commit, /^[0-9a-f]{7,}$/);
  for (const k of ['lines', 'files', 'folders', 'commits']) assert.ok(Number.isInteger(d.totals[k]) && d.totals[k] > 0, k);

  assert.ok(Array.isArray(d.folders) && d.folders.length > 1);
  const names = new Set();
  let groups = 0;
  for (let i = 0; i < d.folders.length; i++){
    const f = d.folders[i];
    assert.equal(typeof f.name, 'string'); assert.ok(!names.has(f.name), 'unique ' + f.name); names.add(f.name);
    assert.ok(Number.isInteger(f.lines) && f.lines > 0); assert.ok(Number.isInteger(f.files) && f.files > 0);
    if (i) assert.ok(d.folders[i - 1].lines >= f.lines, 'sorted by lines');
    assert.ok(Object.keys(f.langs).length >= 1 && Object.keys(f.langs).length <= 4);
    assert.ok(Object.values(f.langs).reduce((s, n) => s + n, 0) <= f.lines);
    assert.match(f.color, HEX); assert.match(f.pigment, /^[a-z' ]+$/);
    assert.ok(Array.isArray(f.code) && f.code.length <= 44);
    assert.ok(!('members' in f), f.name + ': grouped folder names never ship');
    assert.ok(!PRIVATE.has(f.name), f.name + ' is painted only inside the private pool');
    if (f.memberCount){
      groups++;
      const m = new RegExp(`^(${NUMS}|a) (small|private) folders?$`).exec(f.name);
      assert.ok(m, f.name);
      if (m[1] !== 'a') assert.equal(m[1], NUMS.split('|')[f.memberCount - 1], 'spelled count matches memberCount');
      if (m[2] === 'private') assert.deepEqual(f.code, [], 'the private pool stays unwritten');
    } else {
      assert.ok(f.lines >= 600, f.name + ' should be grouped');
      if (isUnwritten(f.name)) assert.deepEqual(f.code, [], f.name + ' must stay unwritten');
    }
  }
  assert.ok(groups <= 2);
  assert.ok(d.links.length <= 20);
  assert.match(d.dict, /^[0-9a-f]{16}$/);
  assert.equal(d.totals.lines, d.folders.reduce((s, f) => s + f.lines, 0));

  for (const [a, b, w] of d.links){
    assert.ok(names.has(a) && names.has(b) && a !== b, `${a} ${b}`);
    assert.ok(!/private folder/.test(a + b), 'no channels to the private pool');
    assert.ok(Number.isInteger(w) && w > 0);
  }

  assert.ok(d.months.length >= 1);
  const sum = d.months.reduce((s, m) => s + m.commits, 0);
  assert.equal(sum, d.totals.commits);
  for (let i = 0; i < d.months.length; i++){
    const m = d.months[i], [y, mo] = m.key.split('-').map(Number);
    assert.match(m.key, /^\d{4}-\d{2}$/);
    if (i){ const [py, pm] = d.months[i - 1].key.split('-').map(Number); assert.equal(y * 12 + mo, py * 12 + pm + 1, 'consecutive months'); }
    const withYear = i === 0 || mo === 1;
    assert.match(m.label, withYear ? /^[A-Z][a-z]{2} \d{2}$/ : /^[A-Z][a-z]{2}$/, m.key + ' ' + m.label);
    if (withYear) assert.equal(m.label.slice(4), String(y).slice(2));
  }

  assert.deepEqual(Object.keys(d.history), d.months.map(m => m.key));
  // Every folder with commits before the last month shows lines before it too.
  const keys = d.months.map(m => m.key);
  assert.ok(d.folders.filter(f => keys.slice(0, -1).some(k => d.history[k][f.name] > 0)).length >= d.folders.length / 2, 'history is not all in the last month');
  const last = d.history[d.months.at(-1).key];
  for (const f of d.folders){
    assert.equal(last[f.name], f.lines, 'history ends at current lines for ' + f.name);
    for (const k of Object.keys(d.history)) assert.ok(Number.isInteger(d.history[k][f.name]) && d.history[k][f.name] >= 0);
  }
}

function checkCode(d){
  for (const f of d.folders){
    for (const line of f.code){
      const folder = f.memberCount ? 'web' : f.name;
      assert.equal(scrubLine(line, folder), line, `${f.name}: survives a second scrub: ${line}`);
      for (const re of LEAKS) assert.doesNotMatch(line, re, `${f.name}: ${line}`);
    }
  }
}

// The builder runs in this process, so the scrub keeps the build's deny list (names from the
// word list, the commit log and client folders) for the second scrub of every painted line.
let built;
test('the builder writes a valid repo.json for HEAD, and its code survives a second scrub with the deny list', () => {
  built = build('HEAD');
  assert.equal(built.ref, 'HEAD');
  checkContract(built);
  checkCode(built);
});

test('committed repo.json matches the contract and its code is clean', { skip: !existsSync(COMMITTED) && 'run npm run data first' }, () => {
  const d = JSON.parse(readFileSync(COMMITTED, 'utf8'));
  checkContract(d);
  checkCode(d);
  if (built) assert.equal(d.dict, built.dict, 'built with the same word list as this machine (set ART_DICT to match)');
});
