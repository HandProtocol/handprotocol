// The /learn redirect rules must agree between web/_redirects and
// netlify.toml, and in _redirects they must sit above the final catch-all
// (/* /404.html 404), which otherwise shadows every rule after it, toml ones
// included. vercel.json is left alone on purpose.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';

const isLearn = (r) => /^\/learn(\/|$)/.test(r.from) || /^\/learn(\/|$)/.test(r.to);
const key = (r) => `${r.from} -> ${r.to} ${r.status}${r.force ? '!' : ''}`;

function fromRedirectsFile() {
  const lines = fs.readFileSync(path.join(REPO, 'web/_redirects'), 'utf8').split('\n');
  return lines.map((line, i) => ({ line: i + 1, text: line.replace(/#.*/, '').trim() }))
    .filter((l) => l.text)
    .map(({ line, text }) => {
      const [from, to, code] = text.split(/\s+/);
      const m = /^(\d{3})(!?)$/.exec(code || '301');
      return { line, from, to, status: Number(m ? m[1] : 301), force: !!(m && m[2]) };
    });
}

function fromToml() {
  const src = fs.readFileSync(path.join(REPO, 'netlify.toml'), 'utf8');
  return src.split(/^\[\[redirects\]\]\s*$/m).slice(1).map((block) => {
    const body = block.split(/^\[/m)[0];
    const field = (name) => {
      const m = new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, 'm').exec(body);
      return m ? m[1].replace(/^"(.*)"$/, '$1') : null;
    };
    return { from: field('from'), to: field('to'), status: Number(field('status') || 301), force: field('force') === 'true' };
  });
}

describe('/learn redirect parity', () => {
  const file = fromRedirectsFile();
  const toml = fromToml();

  test('both files have /learn rules to compare', () => {
    assert.ok(file.filter(isLearn).length >= 1);
    assert.ok(toml.filter(isLearn).length >= 1);
  });
  test('the /learn rules in web/_redirects and netlify.toml are the same set', () => {
    assert.deepEqual(file.filter(isLearn).map(key).sort(), toml.filter(isLearn).map(key).sort());
  });
  test('every /learn rule in web/_redirects is above the catch-all', () => {
    const catchAll = file.find((r) => r.from === '/*' && r.to === '/404.html');
    assert.ok(catchAll, 'catch-all present');
    assert.equal(catchAll, file[file.length - 1], 'catch-all is the last rule');
    for (const r of file.filter(isLearn)) assert.ok(r.line < catchAll.line, `${key(r)} (line ${r.line})`);
  });
});
