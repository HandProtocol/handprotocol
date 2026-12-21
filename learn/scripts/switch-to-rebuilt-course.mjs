#!/usr/bin/env node
// The switch: the rebuilt Claude Code course (claude-code) replaces the first
// one (claude-code-101).
//
//   node learn/scripts/switch-to-rebuilt-course.mjs                 print the plan (same as --dry-run)
//   node learn/scripts/switch-to-rebuilt-course.mjs --apply         make the change in this checkout
//   node learn/scripts/switch-to-rebuilt-course.mjs --apply --with-audit-live
//                                                                   also set local-audit live (/academy/ becomes the picker)
//
// --apply sets claude-code-101 to retired and claude-code to live, points
// defaultCourse and legacyDefaultCourse at claude-code, writes the redirect
// rules into web/_redirects and netlify.toml, rebuilds web/academy and deletes
// the pages the build no longer makes. It does not touch the database,
// commit or deploy: the runbook it prints says when to do those.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry, REGISTRY_FILE } from '../lib/registry.mjs';
import { switchedRegistry, retiredRedirects, withRetiredBlock, filePlan, shadowedRedirects } from '../lib/switch.mjs';
import { buildOutputs, writeOutputs, checkOutputs } from '../build.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const FROM = 'claude-code-101';
export const TO = 'claude-code';
const REDIRECTS_FILE = 'web/_redirects';
const TOML_FILE = 'netlify.toml';

// Tests whose fixtures are the legacy pages. Each is guarded on the legacy
// course's status (learn/tests/helpers/pre-switch.mjs LEGACY_RETIRED): once it
// is retired they build and check the registry as it was before the switch,
// so they pass before and after it. None needs editing for the switch; they
// can be retired in a later clean-up.
export const LEGACY_TESTS = [
  'learn/tests/build.test.mjs: round trip against the pre-engine pages, "Welcome" and "Module N of 8" crumbs, the --check cases on a temp copy',
  'learn/tests/build-multi, build-skip, build-doors-scorecard, claude-code-course, parity: page counts and first-course claims',
  'learn/tests/registry.test.mjs, migration.test.mjs: claude-code-101 as the live default course',
  'learn/tests/client.test.mjs, api*.test.mjs, golden.test.mjs: the fake backend and fixture registry use the pre-switch registry',
  'learn/tests/copy-lint.test.mjs: the allowlist for the nine legacy fragments stays valid (the fragments stay in learn/content)',
  'learn/tests/switch.test.mjs: the plan and dry-run checks of this checkout stop once it is switched',
];

export const RUNBOOK = [
  'Before anything else, prove the switched tree passes: LEARN_SWITCH_SUITE=1 node --test learn/tests/*.test.mjs (it runs the whole suite on a switched copy).',
  'Apply migration 064 if it is not applied yet (command/supabase/migrations/064_course_multi.sql).',
  'Apply migration 065 (command/supabase/migrations/065_course_claude_code_remap.sql).',
  "Verify counts: enrollments under claude-code = enrollments under claude-code-101; every learner with claude-code-101 progress has claude-code rows; pins under claude-code = pins under claude-code-101.",
  'Run this script with --apply (add --with-audit-live only if local-audit should go live too).',
  'Run the tests: node --test learn/tests/*.test.mjs, then node learn/build.mjs --check.',
  'Commit the registry, the two redirect files and web/academy in one commit (stage by path).',
  'Deploy (merge to main; Netlify builds nothing, the committed pages go out).',
  'Re-run migration 065 once after the deploy, to copy rows that open old tabs wrote in between.',
];

function readText(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function registryChanges(before, after) {
  const lines = [];
  for (const k of ['defaultCourse', 'legacyDefaultCourse']) {
    if (before[k] !== after[k]) lines.push(`${k}: ${before[k]} -> ${after[k]}`);
  }
  for (const c of after.courses) {
    const was = before.courses.find((x) => x.key === c.key);
    if (was && was.status !== c.status) lines.push(`course ${c.key}: ${was.status} -> ${c.status}`);
  }
  return lines;
}

// Everything --apply would do, worked out without writing anything.
export function planSwitch(root = ROOT, { withAudit = false } = {}) {
  const before = loadRegistry(root);
  const after = switchedRegistry(before, { from: FROM, to: TO, withAudit });
  const rules = retiredRedirects(after);
  const redirectsBefore = readText(root, REDIRECTS_FILE);
  const tomlBefore = readText(root, TOML_FILE);
  const outputsBefore = buildOutputs(root);
  const outputsAfter = buildOutputs(root, after);
  const shadowed = shadowedRedirects(rules, outputsAfter);
  if (shadowed.length) throw new Error(`a page would shadow a redirect: ${shadowed.map((r) => r.from).join(', ')}`);
  return {
    before,
    after,
    registryText: JSON.stringify(after, null, 2) + '\n',
    registryChanges: registryChanges(before, after),
    rules,
    redirectsText: withRetiredBlock(redirectsBefore, rules, 'redirects'),
    tomlText: withRetiredBlock(tomlBefore, rules, 'toml'),
    files: filePlan(outputsBefore, outputsAfter),
    outputsAfter,
  };
}

export function formatPlan(plan, { withAudit = false } = {}) {
  const out = [];
  out.push(`Switch: ${TO} replaces ${FROM}${withAudit ? ', and local-audit goes live' : ''}. Dry run: nothing written.`);
  out.push('', `${REGISTRY_FILE}:`, ...plan.registryChanges.map((l) => `  ${l}`));
  out.push('', `Redirect rules to add, in both ${REDIRECTS_FILE} (above the 404 catch-all) and ${TOML_FILE} (${plan.rules.length}):`);
  for (const r of plan.rules) out.push(`  ${r.from} -> ${r.to} 301`);
  const f = plan.files;
  out.push('', `Generated files in web/academy: ${f.add.length} to add, ${f.change.length} to change, ${f.remove.length} to remove.`);
  if (f.add.length) out.push('  add:', ...f.add.map((p) => `    ${p}`));
  if (f.remove.length) out.push('  remove:', ...f.remove.map((p) => `    ${p}`));
  out.push('  change: every other page (stamps, links and the course in registry.js).');
  out.push('', 'Tests tied to the legacy pages (guarded on the legacy course status; they pass before and after, no edits needed):');
  out.push(...LEGACY_TESTS.map((t) => `  ${t}`));
  out.push('', 'Runbook, in order:');
  RUNBOOK.forEach((s, i) => out.push(`  ${i + 1}. ${s}`));
  out.push('', 'Undo: git revert the switch commit and deploy. Rows 065 copied stay under claude-code and are harmless;');
  out.push('the old rows under claude-code-101 were never changed. Do not delete the claude-code rows unless the switch is abandoned for good.');
  return out.join('\n');
}

function removeEmptyDirs(dir) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) removeEmptyDirs(path.join(dir, ent.name));
  }
  if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
}

export function applySwitch(root = ROOT, opts = {}) {
  const plan = planSwitch(root, opts);
  fs.writeFileSync(path.join(root, REGISTRY_FILE), plan.registryText);
  fs.writeFileSync(path.join(root, REDIRECTS_FILE), plan.redirectsText);
  fs.writeFileSync(path.join(root, TOML_FILE), plan.tomlText);
  const outputs = buildOutputs(root);
  writeOutputs(root, outputs);
  for (const rel of plan.files.remove) fs.rmSync(path.join(root, rel), { force: true });
  removeEmptyDirs(path.join(root, 'web/academy'));
  const problems = checkOutputs(root, outputs);
  if (problems.length) throw new Error(`web/academy is not in step after the switch:\n  ${problems.join('\n  ')}`);
  return plan;
}

function main(argv) {
  const withAudit = argv.includes('--with-audit-live');
  const unknown = argv.filter((a) => !['--apply', '--dry-run', '--with-audit-live'].includes(a));
  if (unknown.length || (argv.includes('--apply') && argv.includes('--dry-run'))) {
    console.error('usage: node learn/scripts/switch-to-rebuilt-course.mjs [--dry-run | --apply] [--with-audit-live]');
    return 2;
  }
  try {
    if (argv.includes('--apply')) {
      const plan = applySwitch(ROOT, { withAudit });
      console.log(formatPlan(plan, { withAudit }).replace('Dry run: nothing written.', 'Applied to this checkout.'));
      console.log('\nNext: run the tests, then commit (see the runbook above).');
    } else {
      console.log(formatPlan(planSwitch(ROOT, { withAudit }), { withAudit }));
    }
  } catch (err) {
    console.error(err.message);
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
