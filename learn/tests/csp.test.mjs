// The /academy/* Content-Security-Policy in netlify.toml: the site-wide policy,
// narrowed. script-src allows our own files and the pages' inline head
// scripts by hash only (never 'unsafe-inline'); img-src our own origin and the
// learn-media bucket; media-src that bucket; and object-src, base-uri,
// frame-ancestors and form-action are set. style-src and font-src drop the
// Google font hosts (Learn serves its own fonts from /academy/fonts/). Every
// other directive is the site-wide one.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { loadRegistry, builtCourses, courseHomePath, modulePagePath } from '../lib/registry.mjs';
import { headerBlocks, directives, inlineScripts, scriptHash, cspProblems } from '../lib/csp.mjs';

export { headerBlocks };

const MEDIA_ORIGIN = 'https://vconmgerblqbworcqkvr.supabase.co';
const TOML = fs.readFileSync(path.join(REPO, 'netlify.toml'), 'utf8');

function pages() {
  const out = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (ent.name.endsWith('.html')) out.push([path.relative(REPO, abs), fs.readFileSync(abs, 'utf8')]);
    }
  };
  walk(path.join(REPO, 'web/academy'));
  return out;
}

describe('/academy/* CSP', () => {
  const blocks = headerBlocks(TOML);
  const global = blocks.find((b) => b.for === '/*');
  const learn = blocks.filter((b) => b.for === '/academy/*');
  const g = directives(global.values['Content-Security-Policy']);
  const l = directives(learn[0].values['Content-Security-Policy']);

  test('there is one /academy/* block and it sets only the policy', () => {
    assert.equal(learn.length, 1);
    assert.deepEqual(Object.keys(learn[0].values), ['Content-Security-Policy']);
    // So X-Frame-Options, nosniff, Referrer-Policy and Permissions-Policy
    // still come from the site-wide block for these paths.
    for (const name of ['X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy']) {
      assert.ok(global.values[name], `global block sets ${name}`);
    }
  });

  test('every site-wide directive it does not narrow on purpose is the same', () => {
    const own = ['script-src', 'img-src', 'style-src', 'font-src'];
    for (const [name, sources] of Object.entries(g)) {
      if (own.includes(name)) continue;
      assert.deepEqual(l[name], sources, name);
    }
    assert.ok(!g['media-src'], 'global has no media-src of its own');
  });

  test('script-src: our files and the inline scripts by hash, never unsafe-inline or another host', () => {
    assert.equal(l['script-src'][0], "'self'");
    assert.ok(!l['script-src'].includes("'unsafe-inline'"));
    assert.ok(l['script-src'].slice(1).every((s) => /^'sha256-[A-Za-z0-9+/]{43}='$/.test(s)), l['script-src'].join(' '));
  });

  test('every inline script in the built pages is allowed by its hash, and no hash is left over', () => {
    const all = pages();
    // Every page the registry builds is checked (before or after the switch).
    const reg = loadRegistry(REPO);
    const have = new Set(all.map(([p]) => p));
    for (const c of builtCourses(reg)) {
      assert.ok(have.has(courseHomePath(reg, c)), courseHomePath(reg, c));
      for (const m of c.modules) assert.ok(have.has(modulePagePath(c, m)), modulePagePath(c, m));
    }
    assert.ok(all.some(([, html]) => inlineScripts(html).length), 'the pages do have inline scripts');
    assert.deepEqual(cspProblems(TOML, all), []);
  });

  test('a changed inline script is caught with the hash to put in', () => {
    const changed = [['web/academy/x/index.html', '<script>window.x=1</script>']];
    const problems = cspProblems(TOML, changed);
    assert.ok(problems.some((p) => p.includes(scriptHash('window.x=1')) && p.includes('lacks')), problems.join('\n'));
    assert.ok(problems.some((p) => /no page uses any more/.test(p)));
    assert.match(cspProblems(TOML.replace("script-src 'self' 'sha256-", "script-src 'self' 'unsafe-inline' 'sha256-"), pages())[0], /must not allow 'unsafe-inline'/);
  });

  test('styles and fonts are same-origin: no Google font host on Learn pages', () => {
    assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(TOML.slice(TOML.indexOf('for = "/academy/*"'))), 'no third-party font host in the /academy/* policy');
    assert.deepEqual(l['font-src'], ["'self'"]);
    assert.equal(l['style-src'][0], "'self'");
    assert.ok(l['style-src'].every((s) => !/^https?:/.test(s)), l['style-src'].join(' '));
    for (const [rel, html] of pages()) assert.doesNotMatch(html, /fonts\.(googleapis|gstatic)\.com/, rel);
  });

  test('images from our origin and the learn-media bucket only; the four directives that were missing are set', () => {
    assert.deepEqual(l['img-src'], ["'self'", MEDIA_ORIGIN]);
    assert.deepEqual(l['media-src'], ["'self'", MEDIA_ORIGIN]);
    assert.deepEqual(l['object-src'], ["'none'"]);
    assert.deepEqual(l['base-uri'], ["'none'"]);
    assert.deepEqual(l['frame-ancestors'], ["'self'"]);
    assert.deepEqual(l['form-action'], ["'self'"]);
    for (const [rel, html] of pages()) {
      for (const m of html.matchAll(/<(?:img|video)\b[^>]*\s(?:src|poster)="(https?:[^"]+)"/g)) {
        assert.equal(new URL(m[1]).origin, MEDIA_ORIGIN, `${rel}: ${m[1]}`);
      }
      assert.doesNotMatch(html, /\son[a-z]+="/, `${rel}: an inline event handler would be blocked`);
    }
  });

  test('a missing page under /academy/ is served Learn\'s own not-found page, which works under this policy', () => {
    // The site-wide /404.html loads Google Fonts and runs an inline script:
    // both blocked here, so /academy/* has a not-found page of its own.
    const rule = /\[\[redirects\]\]\s*from = "\/academy\/\*"\s*to = "\/academy\/404\.html"\s*status = 404/;
    assert.match(TOML, rule);
    assert.ok(TOML.search(rule) < TOML.search(/\[\[redirects\]\]\s*from = "\/\*"\s*to = "\/404\.html"/), 'above the site-wide catch-all');
    const file = fs.readFileSync(path.join(REPO, 'web/_redirects'), 'utf8');
    assert.match(file, /^\/academy\/\*\s+\/academy\/404\.html\s+404$/m);
    const html = fs.readFileSync(path.join(REPO, 'web/academy/404.html'), 'utf8');
    assert.deepEqual(cspProblems(TOML, [['web/academy/404.html', html]]).filter((p) => !/no page uses any more/.test(p)), []);
    assert.doesNotMatch(html, /https?:\/\/fonts\./);
    assert.doesNotMatch(html, /<script[^>]*\ssrc=/, 'no script but the head one: a mistyped address counts no visit');
    assert.match(html, /<link rel="stylesheet" href="\/academy\/style\.css\?v=[0-9a-f]{8}">/);
    assert.match(html, /<h1>This page is not here<\/h1>/);
  });

  test('the media origin is the one the registry plays videos from', () => {
    const base = loadRegistry(REPO).media.base;
    assert.equal(new URL(base).origin, MEDIA_ORIGIN);
  });

  test('the block parser reads values and skips comments', () => {
    const b = headerBlocks('[[headers]]\n  for = "/x/*"\n  # c\n  [headers.values]\n    A-B = "1; 2"\n');
    assert.deepEqual(b, [{ for: '/x/*', values: { 'A-B': '1; 2' } }]);
  });

  test('no Learn page or the stylesheet asks a third-party font host for anything', () => {
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
    for (const f of walk(path.join(REPO, 'web/academy')).filter((x) => /\.(html|css|js)$/.test(x))) {
      assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /fonts\.(googleapis|gstatic)\.com/, f);
    }
  });
});
