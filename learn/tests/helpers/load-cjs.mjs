// Loads a CommonJS file with a fresh module cache, without Node's own
// resolver deciding the module type. A package.json with "type": "module"
// in a folder above a checkout would otherwise make Node parse the Netlify
// functions as ES modules here, while Netlify (no package.json at the repo
// root) bundles them as CommonJS. Relative requires and .json files are
// loaded by this loader; bare names (crypto, ...) go to Node.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export function loadCjs(file, cache = new Map()) {
  const abs = path.resolve(file);
  const hit = cache.get(abs);
  if (hit) return hit.exports;

  const source = fs.readFileSync(abs, 'utf8');
  const module = { exports: {} };
  cache.set(abs, module);
  if (abs.endsWith('.json')) {
    module.exports = JSON.parse(source);
    return module.exports;
  }
  const dir = path.dirname(abs);
  const localRequire = (id) =>
    id.startsWith('.') ? loadCjs(path.resolve(dir, id), cache) : nodeRequire(id);
  // eslint-disable-next-line no-new-func
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', source);
  fn.call(module.exports, localRequire, module, module.exports, abs, dir);
  return module.exports;
}
