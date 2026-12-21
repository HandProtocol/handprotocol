// The switch from one course to the course that replaces it (the course
// whose legacy.course names the old one): the registry change, the redirect
// rules a retired course needs, and how they sit in web/_redirects and
// netlify.toml. Pure; learn/scripts/switch-to-rebuilt-course.mjs does the writing.

import { hasPicker, moduleUrl, replacementOf } from './registry.mjs';

// Markers around the generated rules in both redirect files.
export const BEGIN = '# learn:retired BEGIN (written by learn/scripts/switch-to-rebuilt-course.mjs from learn/courses.json; do not edit by hand)';
export const END = '# learn:retired END';

// The registry after the switch: `from` retired, `to` live and the course
// /academy/ and old tabs mean. withAudit also sets local-audit live (then
// /academy/ is the picker).
export function switchedRegistry(reg, { from = 'claude-code-101', to = 'claude-code', withAudit = false } = {}) {
  const out = JSON.parse(JSON.stringify(reg));
  const oldCourse = out.courses.find((c) => c.key === from);
  const newCourse = out.courses.find((c) => c.key === to);
  if (!oldCourse || !newCourse) throw new Error(`no course ${!oldCourse ? from : to} in the registry`);
  if (!newCourse.legacy || newCourse.legacy.course !== from) throw new Error(`${to} has no legacy block for ${from}`);
  oldCourse.status = 'retired';
  newCourse.status = 'live';
  out.defaultCourse = to;
  out.legacyDefaultCourse = to;
  if (withAudit) {
    const audit = out.courses.find((c) => c.key === 'local-audit');
    if (!audit) throw new Error('no course local-audit in the registry');
    audit.status = 'live';
  }
  return out;
}

// What a retired course's URLs become: each old module page (with and
// without the trailing slash, as the /learn rule does) to the module its
// lesson folds into. While /academy/ is the replacing course's home (no
// picker), its own /academy/<slug>/ goes to /academy/ too, so one course never
// has two homes. Nothing else.
//   [{ from, to }] in course and module order
export function retiredRedirects(reg) {
  const rules = [];
  for (const old of reg.courses.filter((c) => c.status === 'retired')) {
    const by = replacementOf(reg, old.key);
    if (!by) continue;
    for (const m of old.modules) {
      const target = by.modules.find((x) => x.key === by.legacy.lessons[m.key]);
      if (!target) continue;
      // A retired course only ever lived under the old /learn/ address.
      const url = moduleUrl(old, m).replace(/^\/academy\//, '/learn/');
      const to = moduleUrl(by, target);
      rules.push({ from: url.replace(/\/$/, ''), to }, { from: url, to });
    }
    if (!hasPicker(reg) && reg.defaultCourse === by.key) {
      for (const base of ['/learn', '/academy']) {
        rules.push({ from: `${base}/${by.slug}`, to: '/academy/' }, { from: `${base}/${by.slug}/`, to: '/academy/' });
      }
    }
  }
  return rules;
}

function redirectsLines(rules) {
  return rules.map((r) => `${r.from.padEnd(23)} ${r.to.padEnd(38)} 301`);
}

function tomlLines(rules) {
  return rules.flatMap((r) => ['[[redirects]]', `  from = "${r.from}"`, `  to = "${r.to}"`, '  status = 301', '']);
}

// The file with its generated block set to `rules` (removed when there are
// none). A new block goes just above the comment that heads the final 404
// catch-all, so it is never shadowed by it.
export function withRetiredBlock(text, rules, format) {
  const lines = text.split('\n');
  const b = lines.indexOf(BEGIN);
  const e = lines.indexOf(END);
  let at;
  if (b !== -1 && e > b) {
    // The block plus the blank line after it.
    const drop = e - b + 1 + (lines[e + 1] === '' ? 1 : 0);
    lines.splice(b, drop);
    at = b;
  } else {
    at = lines.findIndex((l) => /^# 404 fallback/.test(l));
    if (at === -1) throw new Error(`no "# 404 fallback" comment to put the ${format} rules above`);
  }
  if (rules.length) {
    const body = format === 'toml' ? tomlLines(rules) : [...redirectsLines(rules), ''];
    if (format === 'toml' && body[body.length - 1] === '') body.pop();
    lines.splice(at, 0, BEGIN, ...body, END, '');
  }
  return lines.join('\n');
}

// Pages a course's switch adds and removes, given the build outputs before
// and after (Map path -> content).
export function filePlan(before, after) {
  const add = [];
  const change = [];
  const remove = [];
  for (const [rel, content] of after) {
    if (!before.has(rel)) add.push(rel);
    else if (before.get(rel) !== content) change.push(rel);
  }
  for (const rel of before.keys()) if (!after.has(rel)) remove.push(rel);
  return { add: add.sort(), change: change.sort(), remove: remove.sort() };
}

// Every page path the redirects come from must have no file left behind:
// Netlify serves a file at a path before a plain (not forced) 301.
export function shadowedRedirects(rules, outputs) {
  return rules.filter((r) => {
    const rel = `web${r.from.endsWith('/') ? r.from : r.from + '/'}index.html`;
    return outputs.has(rel);
  });
}

