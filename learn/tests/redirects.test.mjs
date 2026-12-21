// The /academy and /learn redirect rules must agree between web/_redirects and
// netlify.toml, and in _redirects they must sit above the final catch-all
// (/* /404.html 404), which otherwise shadows every rule after it, toml ones
// included. vercel.json carries the same addresses; learn/tests/academy-move.test.mjs checks all three.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { isLearn, ruleKey, parseRedirectsFile, parseToml } from './helpers/redirect-rules.mjs';

const key = ruleKey;
const fromRedirectsFile = () => parseRedirectsFile(fs.readFileSync(path.join(REPO, 'web/_redirects'), 'utf8'));
const fromToml = () => parseToml(fs.readFileSync(path.join(REPO, 'netlify.toml'), 'utf8'));

describe('/academy redirect parity', () => {
  const file = fromRedirectsFile();
  const toml = fromToml();

  test('both files have /academy rules to compare', () => {
    assert.ok(file.filter(isLearn).length >= 1);
    assert.ok(toml.filter(isLearn).length >= 1);
  });
  test('the /academy rules in web/_redirects and netlify.toml are the same set', () => {
    assert.deepEqual(file.filter(isLearn).map(key).sort(), toml.filter(isLearn).map(key).sort());
  });
  test('every /academy rule in web/_redirects is above the catch-all', () => {
    const catchAll = file.find((r) => r.from === '/*' && r.to === '/404.html');
    assert.ok(catchAll, 'catch-all present');
    assert.equal(catchAll, file[file.length - 1], 'catch-all is the last rule');
    for (const r of file.filter(isLearn)) assert.ok(r.line < catchAll.line, `${key(r)} (line ${r.line})`);
  });
});
