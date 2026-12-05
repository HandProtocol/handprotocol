// The /learn/* Content-Security-Policy in netlify.toml is the site-wide
// policy plus exactly one directive (media-src for the learn-media bucket),
// so the two cannot drift apart.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { loadRegistry } from '../lib/registry.mjs';

const MEDIA_ORIGIN = 'https://vconmgerblqbworcqkvr.supabase.co';
const EXTRA = `media-src 'self' ${MEDIA_ORIGIN}`;

// [[headers]] blocks: { for, values: { name: value } }. Comments skipped.
export function headerBlocks(toml) {
  return toml.split(/^\[\[headers\]\]\s*$/m).slice(1).map((chunk) => {
    const body = chunk.split(/^\[\[/m)[0];
    const block = { for: null, values: {} };
    let inValues = false;
    for (const line of body.split('\n')) {
      const l = line.trim();
      if (!l || l.startsWith('#')) continue;
      if (l === '[headers.values]') { inValues = true; continue; }
      const m = /^([A-Za-z-]+)\s*=\s*"(.*)"$/.exec(l);
      if (!m) continue;
      if (!inValues && m[1] === 'for') block.for = m[2];
      else if (inValues) block.values[m[1]] = m[2];
    }
    return block;
  });
}

const directives = (policy) => policy.split(';').map((d) => d.trim().replace(/\s+/g, ' ')).filter(Boolean);

describe('/learn/* CSP', () => {
  const blocks = headerBlocks(fs.readFileSync(path.join(REPO, 'netlify.toml'), 'utf8'));
  const global = blocks.find((b) => b.for === '/*');
  const learn = blocks.filter((b) => b.for === '/learn/*');

  test('there is one /learn/* block and it sets only the policy', () => {
    assert.equal(learn.length, 1);
    assert.deepEqual(Object.keys(learn[0].values), ['Content-Security-Policy']);
    // So X-Frame-Options, nosniff, Referrer-Policy and Permissions-Policy
    // still come from the site-wide block for these paths.
    for (const name of ['X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy']) {
      assert.ok(global.values[name], `global block sets ${name}`);
    }
  });

  test('equals the global policy plus exactly media-src for the learn-media bucket', () => {
    const g = global.values['Content-Security-Policy'];
    const l = learn[0].values['Content-Security-Policy'];
    assert.ok(g && l);
    assert.deepEqual(directives(l), [...directives(g), EXTRA]);
    assert.ok(!directives(g).some((d) => d.startsWith('media-src')), 'global has no media-src of its own');
  });

  test('the media origin is the one the registry plays videos from', () => {
    const base = loadRegistry(REPO).media.base;
    assert.equal(new URL(base).origin, MEDIA_ORIGIN);
  });

  test('the block parser reads values and skips comments', () => {
    const b = headerBlocks('[[headers]]\n  for = "/x/*"\n  # c\n  [headers.values]\n    A-B = "1; 2"\n');
    assert.deepEqual(b, [{ for: '/x/*', values: { 'A-B': '1; 2' } }]);
  });
});
