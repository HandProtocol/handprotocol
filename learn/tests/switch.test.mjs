// The switch to the rebuilt course, proved without leaving the tree switched:
// the retired status in the registry, the redirect rules for a retired
// course (in step in both files, from the old URLs and nothing else, never
// shadowed by a leftover page), one home per course, and
// learn/scripts/switch-to-rebuilt-course.mjs planned on this checkout and
// applied to a copy of it, with the whole unit suite run on that copy.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO } from './helpers/fake-backend.mjs';
import { LEGACY_RETIRED, preSwitchRegistry } from './helpers/pre-switch.mjs';
import { isLearn, ruleKey, parseRedirectsFile, parseToml } from './helpers/redirect-rules.mjs';
import { validateRegistry, loadRegistry, courseHomeUrl, builtCourses } from '../lib/registry.mjs';
import { switchedRegistry, retiredRedirects, withRetiredBlock, shadowedRedirects, BEGIN, END } from '../lib/switch.mjs';
import { buildOutputs, checkOutputs } from '../build.mjs';
import { planSwitch, applySwitch, formatPlan } from '../scripts/switch-to-rebuilt-course.mjs';

const OLD = 'claude-code-101';
const NEW = 'claude-code';
const PRE = preSwitchRegistry();
const SWITCHED = switchedRegistry(PRE);
const WITH_AUDIT = switchedRegistry(PRE, { withAudit: true });
const OLD_KEYS = PRE.courses.find((c) => c.key === OLD).modules.map((m) => m.key);
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

describe('retired courses in the registry', () => {
  test('the switched registries are valid', () => {
    assert.deepEqual(validateRegistry(SWITCHED), []);
    assert.deepEqual(validateRegistry(WITH_AUDIT), []);
  });
  test('a retired course needs a course that replaces it, which is not retired itself', () => {
    const r = JSON.parse(JSON.stringify(SWITCHED));
    delete r.courses.find((c) => c.key === NEW).legacy;
    assert.ok(validateRegistry(r).some((e) => /claude-code-101: is retired, but no course has legacy\.course/.test(e)));
    const r2 = JSON.parse(JSON.stringify(PRE));
    r2.courses.find((c) => c.key === 'local-audit').status = 'retired';
    assert.ok(validateRegistry(r2).some((e) => /local-audit: is retired, but no course/.test(e)));
  });
  test('legacyDefaultCourse may not be a retired course; defaultCourse must be live', () => {
    assert.ok(validateRegistry({ ...SWITCHED, legacyDefaultCourse: OLD }).some((e) => /legacyDefaultCourse is retired/.test(e)));
    assert.ok(validateRegistry({ ...SWITCHED, defaultCourse: OLD }).some((e) => /defaultCourse must be a live course/.test(e)));
  });
  test('the switch changes statuses and defaults only', () => {
    const strip = (r) => ({ ...r, defaultCourse: null, legacyDefaultCourse: null, courses: r.courses.map((c) => ({ ...c, status: null })) });
    assert.deepEqual(strip(SWITCHED), strip(PRE));
    assert.deepEqual(SWITCHED.courses.map((c) => [c.key, c.status]), [[OLD, 'retired'], ['local-audit', 'draft'], [NEW, 'live'], ['marketing-basics', 'draft'], ['marketing-pro', 'draft'], ['ai-basics', 'draft'], ['design', 'draft']]);
    assert.deepEqual(WITH_AUDIT.courses.map((c) => c.status), ['retired', 'live', 'live', 'draft', 'draft', 'draft', 'draft']);
    assert.equal(SWITCHED.defaultCourse, NEW);
    assert.equal(SWITCHED.legacyDefaultCourse, NEW);
  });
});

describe('redirect rules for a retired course', () => {
  const rules = retiredRedirects(SWITCHED);
  const lessons = SWITCHED.courses.find((c) => c.key === NEW).legacy.lessons;

  test('each old flat URL, with and without the slash, goes to its mapped module; and nothing else', () => {
    const expected = OLD_KEYS.flatMap((k) => [
      { from: `/learn/${k}`, to: `/academy/${NEW}/${lessons[k]}/` },
      { from: `/learn/${k}/`, to: `/academy/${NEW}/${lessons[k]}/` },
    ]);
    // /academy/ is the new course's home (no picker), so its own slug URL goes there too.
    for (const b of ['/learn', '/academy']) expected.push({ from: `${b}/${NEW}`, to: '/academy/' }, { from: `${b}/${NEW}/`, to: '/academy/' });
    assert.deepEqual(rules, expected);
  });
  test('with two live courses /academy/ is the picker and the new course keeps /academy/claude-code/ as its home', () => {
    const r = retiredRedirects(WITH_AUDIT);
    assert.equal(r.length, OLD_KEYS.length * 2);
    assert.ok(!r.some((x) => x.from.startsWith(`/academy/${NEW}`)));
  });
  test('no retired course, no rules', () => {
    assert.deepEqual(retiredRedirects(PRE), []);
  });

  test('both committed files are in step with the committed registry', () => {
    const reg = loadRegistry(REPO);
    const now = retiredRedirects(reg);
    assert.equal(withRetiredBlock(read('web/_redirects'), now, 'redirects'), read('web/_redirects'));
    assert.equal(withRetiredBlock(read('netlify.toml'), now, 'toml'), read('netlify.toml'));
    // Before the switch neither file has the block.
    if (!LEGACY_RETIRED) {
      assert.ok(!read('web/_redirects').includes(BEGIN));
      assert.ok(!read('netlify.toml').includes(BEGIN));
    }
  });

  test('switched, both files hold the same rules, above the catch-all, as 301s; removing them restores the files', () => {
    for (const reg of [SWITCHED, WITH_AUDIT]) {
      const r = retiredRedirects(reg);
      const file = withRetiredBlock(read('web/_redirects'), r, 'redirects');
      const toml = withRetiredBlock(read('netlify.toml'), r, 'toml');
      const fileRules = parseRedirectsFile(file);
      const tomlRules = parseToml(toml);
      assert.deepEqual(fileRules.filter(isLearn).map(ruleKey).sort(), tomlRules.filter(isLearn).map(ruleKey).sort());
      for (const x of r) {
        const key = `${x.from} -> ${x.to} 301`;
        assert.equal(fileRules.filter((y) => ruleKey(y) === key).length, 1, key);
        assert.equal(tomlRules.filter((y) => ruleKey(y) === key).length, 1, key);
      }
      const catchAll = fileRules.find((y) => y.from === '/*');
      assert.equal(catchAll, fileRules[fileRules.length - 1]);
      // Idempotent, and an empty list takes the block out again.
      assert.equal(withRetiredBlock(file, r, 'redirects'), file);
      assert.equal(withRetiredBlock(toml, r, 'toml'), toml);
      assert.equal(withRetiredBlock(file, [], 'redirects'), withRetiredBlock(read('web/_redirects'), [], 'redirects'));
      assert.equal(withRetiredBlock(toml, [], 'toml'), withRetiredBlock(read('netlify.toml'), [], 'toml'));
      assert.ok(file.indexOf(END) < file.indexOf('# 404 fallback'));
    }
  });
});

describe('the build with the old course retired', () => {
  const out = buildOutputs(REPO, SWITCHED);
  const outAudit = buildOutputs(REPO, WITH_AUDIT);

  test('the nine old pages and the second home are gone, so no file shadows a redirect', () => {
    for (const k of OLD_KEYS) assert.ok(!out.has(`web/academy/${k}/index.html`), k);
    assert.ok(!out.has(`web/academy/${NEW}/index.html`));
    assert.deepEqual(shadowedRedirects(retiredRedirects(SWITCHED), out), []);
    assert.deepEqual(shadowedRedirects(retiredRedirects(WITH_AUDIT), outAudit), []);
  });
  test('one home per course: /academy/ is the new course home, its modules link back there', () => {
    const home = out.get('web/academy/index.html');
    assert.match(home, new RegExp(`data-course="${NEW}"`));
    assert.match(home, /data-baseline/);
    const homes = [...out.keys()].filter((p) => /index\.html$/.test(p) && /data-page="home"/.test(out.get(p)));
    assert.deepEqual(homes.sort(), ['web/academy/ai-basics/index.html', 'web/academy/design/index.html', 'web/academy/index.html', 'web/academy/local-audit/index.html', 'web/academy/marketing-basics/index.html', 'web/academy/marketing-pro/index.html']);
    for (const c of builtCourses(SWITCHED)) {
      const url = courseHomeUrl(SWITCHED, c);
      assert.equal(homes.filter((p) => p === `web${url}index.html`).length, 1, c.key);
    }
    assert.match(out.get(`web/academy/${NEW}/setup/index.html`), /href="\/academy\/"/);
  });
  test('with local-audit live too, /academy/ is the picker and each course has its own home', () => {
    assert.match(outAudit.get('web/academy/index.html'), /Build your first app with Claude Code/);
    assert.ok(outAudit.has(`web/academy/${NEW}/index.html`));
    assert.ok(outAudit.has('web/academy/local-audit/index.html'));
    assert.doesNotMatch(outAudit.get('web/academy/index.html'), /data-page="home"/);
  });
  test('registry.js has no retired course pages, only its key', () => {
    const win = {};
    new Function('window', out.get('web/academy/registry.js'))(win);
    assert.deepEqual(win.HAND_LEARN.retired, [OLD]);
    assert.deepEqual(win.HAND_LEARN.courses.map((c) => c.key), ['local-audit', NEW, 'marketing-basics', 'marketing-pro', 'ai-basics', 'design']);
    assert.equal(win.HAND_LEARN.defaultCourse, NEW);
    // Every old section id is still on a module page, so the hop always has somewhere to go.
    const ids = new Set(win.HAND_LEARN.courses.find((c) => c.key === NEW).modules.flatMap((m) => m.sections.map((s) => s.id)));
    const old = Object.values(JSON.parse(read('learn/tests/fixtures/legacy-anchors.json')).modules).flat();
    assert.equal(old.length, 49);
    for (const id of old) assert.ok(ids.has(id), id);
  });
});

describe('learn/scripts/switch-to-rebuilt-course.mjs', () => {
  test('the plan for this checkout', () => {
    if (LEGACY_RETIRED) return; // already switched: nothing left to plan
    const plan = planSwitch(REPO);
    assert.deepEqual(plan.registryChanges, [
      `defaultCourse: ${OLD} -> ${NEW}`, `legacyDefaultCourse: ${OLD} -> ${NEW}`,
      `course ${OLD}: live -> retired`, `course ${NEW}: draft -> live`,
    ]);
    assert.deepEqual(plan.rules, retiredRedirects(SWITCHED));
    assert.deepEqual(plan.files.add, []);
    assert.deepEqual(plan.files.remove, [...OLD_KEYS.map((k) => `web/academy/${k}/index.html`), `web/academy/${NEW}/index.html`, `web/academy/review/${OLD}.json`].sort());
    assert.ok(plan.files.change.includes('web/academy/index.html'));
    const text = formatPlan(plan);
    for (const s of ['Apply migration 064', 'Apply migration 065', 'Verify counts', '--apply', 'Run the tests', 'Commit', 'Deploy', 'Re-run migration 065']) {
      assert.ok(text.includes(s), s);
    }
    assert.doesNotMatch(text, /—|--(?!apply|with-audit-live|dry-run|check|test)/, 'plain copy');
  });

  test('the dry run (the default) writes nothing', () => {
    if (LEGACY_RETIRED) return;
    const before = ['learn/courses.json', 'web/_redirects', 'netlify.toml', 'web/academy/registry.js'].map(read);
    const run = spawnSync(process.execPath, [path.join(REPO, 'learn/scripts/switch-to-rebuilt-course.mjs')], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Dry run: nothing written/);
    assert.deepEqual(['learn/courses.json', 'web/_redirects', 'netlify.toml', 'web/academy/registry.js'].map(read), before);
  });

  // The runbook runs the unit tests right after --apply, so every test has to
  // hold on a switched tree too. This copies what the tests read, applies the
  // switch there with the real script, rebuilds and runs the whole suite in
  // the copy. The run inside the copy skips this test (no recursion), and a
  // checkout that is already switched has nothing to prove here. It doubles
  // the suite's run time, so it runs in CI (CI=true) and when asked for with
  // LEARN_SWITCH_SUITE=1; the switch runbook asks for it.
  const wanted = process.env.CI === 'true' || process.env.LEARN_SWITCH_SUITE === '1';
  test('the whole unit suite passes on a switched copy of this checkout', { skip: LEGACY_RETIRED || process.env.LEARN_SWITCHED_COPY === '1' || (!wanted && 'set LEARN_SWITCH_SUITE=1 (CI runs it)') }, (t) => {
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'learn-switched-suite-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const rel of ['learn', 'web/academy', 'web/_redirects', 'netlify', 'netlify.toml', 'command/supabase', '.claude-plugin']) {
      fs.cpSync(path.join(REPO, rel), path.join(dir, rel), { recursive: true });
    }
    // The round-trip tests read the legacy pages from git: give the copy an
    // empty repository that borrows this checkout's objects (read-only).
    const common = spawnSync('git', ['-C', REPO, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' });
    assert.equal(common.status, 0, common.stderr);
    assert.equal(spawnSync('git', ['init', '-q', dir]).status, 0);
    fs.writeFileSync(path.join(dir, '.git/objects/info/alternates'), path.join(common.stdout.trim(), 'objects') + '\n');
    const env = { ...process.env, LEARN_SWITCHED_COPY: '1' };
    // NODE_TEST_CONTEXT would make the inner runner report to this one instead of printing.
    for (const k of Object.keys(env)) if (/^(TELEGRAM|RESEND|EMAIL|NODE_TEST_CONTEXT)/.test(k)) delete env[k];
    const run = (args) => spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const apply = run([path.join(dir, 'learn/scripts/switch-to-rebuilt-course.mjs'), '--apply']);
    assert.equal(apply.status, 0, apply.stderr);
    const build = run([path.join(dir, 'learn/build.mjs')]);
    assert.equal(build.status, 0, build.stderr);
    const files = fs.readdirSync(path.join(dir, 'learn/tests')).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join(dir, 'learn/tests', f));
    const suite = run(['--test', '--test-reporter=tap', ...files]);
    const failed = suite.stdout.split('\n').filter((l) => /^\s*not ok /.test(l));
    assert.equal(suite.status, 0, `failing on the switched copy:\n${failed.join('\n')}\n${suite.stderr.slice(0, 2000)}`);
    assert.match(suite.stdout, /^# fail 0$/m);
  });

  for (const withAudit of [false, true]) {
    test(`--apply${withAudit ? ' --with-audit-live' : ''} on a copy leaves a tree that is up to date and switched`, (t) => {
      const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'learn-switch-'));
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      for (const rel of ['learn/courses.json', 'learn/content', 'learn/lib/core.js', 'web/academy', 'web/_redirects', 'netlify.toml']) {
        fs.cpSync(path.join(REPO, rel), path.join(dir, rel), { recursive: true });
      }
      fs.writeFileSync(path.join(dir, 'learn/courses.json'), JSON.stringify(PRE, null, 2) + '\n');
      const plan = applySwitch(dir, { withAudit });
      const reg = loadRegistry(dir);
      assert.deepEqual(reg, withAudit ? WITH_AUDIT : SWITCHED);
      assert.deepEqual(checkOutputs(dir, buildOutputs(dir)), []);
      for (const k of OLD_KEYS) assert.ok(!fs.existsSync(path.join(dir, `web/academy/${k}`)), `${k} folder removed`);
      const redirects = fs.readFileSync(path.join(dir, 'web/_redirects'), 'utf8');
      const toml = fs.readFileSync(path.join(dir, 'netlify.toml'), 'utf8');
      assert.equal(redirects, withRetiredBlock(read('web/_redirects'), plan.rules, 'redirects'));
      assert.equal(toml, withRetiredBlock(read('netlify.toml'), plan.rules, 'toml'));
      // Applying again changes nothing.
      const snap = ['learn/courses.json', 'web/_redirects', 'netlify.toml', 'web/academy/index.html'].map((r) => fs.readFileSync(path.join(dir, r), 'utf8'));
      const again = applySwitch(dir, { withAudit });
      assert.deepEqual(again.registryChanges, []);
      assert.deepEqual(['learn/courses.json', 'web/_redirects', 'netlify.toml', 'web/academy/index.html'].map((r) => fs.readFileSync(path.join(dir, r), 'utf8')), snap);
    });
  }
});
