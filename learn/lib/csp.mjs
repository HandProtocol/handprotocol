// The /academy/* Content-Security-Policy and the pages' inline scripts.
//
// The pages carry small inline scripts in their head (learn/lib/templates.mjs:
// the boot script that sets the js and signed-in classes before first paint,
// and the door script on course pages). The policy allows exactly those by
// their SHA-256 hashes instead of 'unsafe-inline', so a script injected into a
// page does not run. When a template's inline script changes, its hash
// changes: the build fails (learn/build.mjs) and names the hash to put in
// netlify.toml.

import crypto from 'node:crypto';

// The text of every inline <script> (no src) in a page.
export function inlineScripts(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
    if (/\ssrc\s*=/i.test(m[1] || '')) continue;
    out.push(m[2]);
  }
  return out;
}

// 'sha256-<base64>' as a CSP source expression.
export function scriptHash(text) {
  return `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

// [[headers]] blocks of netlify.toml: { for, values: { name: value } }. Comments skipped.
export function headerBlocks(toml) {
  return String(toml).split(/^\[\[headers\]\]\s*$/m).slice(1).map((chunk) => {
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

// { name: [sources] } of a policy, in order.
export function directives(policy) {
  const out = {};
  for (const d of String(policy).split(';').map((x) => x.trim()).filter(Boolean)) {
    const [name, ...sources] = d.split(/\s+/);
    out[name] = sources;
  }
  return out;
}

export function learnPolicy(toml) {
  const block = headerBlocks(toml).find((b) => b.for === '/academy/*');
  return block ? block.values['Content-Security-Policy'] || '' : '';
}

// What is wrong between the built pages ({ rel: html }) and the /academy/*
// policy: a page's inline script whose hash is missing, a hash no page uses,
// or 'unsafe-inline' back in script-src. [] when they agree.
export function cspProblems(toml, pages) {
  const policy = learnPolicy(toml);
  if (!policy) return ['netlify.toml: no Content-Security-Policy for /academy/*'];
  const script = directives(policy)['script-src'] || [];
  const problems = [];
  if (script.includes("'unsafe-inline'")) problems.push("netlify.toml: /academy/* script-src must not allow 'unsafe-inline' (inline scripts go by hash)");
  const used = new Map();
  for (const [rel, html] of pages) {
    for (const text of inlineScripts(html)) {
      const h = scriptHash(text);
      if (!used.has(h)) used.set(h, rel);
    }
  }
  for (const [h, rel] of used) {
    if (!script.includes(h)) problems.push(`netlify.toml: /academy/* script-src lacks ${h}, the hash of an inline script in ${rel} (a template's script changed: put the new hash in, take the old one out)`);
  }
  for (const s of script) {
    if (/^'sha256-/.test(s) && !used.has(s)) problems.push(`netlify.toml: /academy/* script-src has ${s}, which no page uses any more; take it out`);
  }
  return problems;
}
