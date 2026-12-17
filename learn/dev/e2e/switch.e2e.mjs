// The switch, end to end, on a throwaway copy of the repo (never the shared
// worktree). Needs the stack up (learn/dev/stack.sh up) and a copy where
// `node learn/scripts/switch-to-rebuilt-course.mjs --apply` has run:
//   git clone -q --shared --branch feat/learn-engine <repo> /tmp/x && (cd /tmp/x && node learn/scripts/switch-to-rebuilt-course.mjs --apply)
//   LEARN_E2E_DIR=... node learn/dev/e2e/switch.e2e.mjs --copy /tmp/x
// It starts a second server on the copy (same database), re-runs migration
// 065 (runbook step 8), then checks the nine old URLs, three old pin links
// and a legacy learner's progress. Not part of learn/tests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ENV, STATE, PG_CONTAINER, ROOT, HERE, sql, sqlJson, api, freshIp, email } from './lib.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), '.cache/design-kit/node_modules/playwright'));
const args = process.argv.slice(2);
const COPY = path.resolve(args[args.indexOf('--copy') + 1] || '');
if (!fs.existsSync(path.join(COPY, 'learn/courses.json'))) throw new Error('--copy <switched checkout> is required');
const reg = JSON.parse(fs.readFileSync(path.join(COPY, 'learn/courses.json'), 'utf8'));
if (!reg.courses.some((c) => c.key === 'claude-code-101' && c.status === 'retired')) throw new Error('the copy is not switched');
const L = reg.courses.find((c) => c.key === 'claude-code').legacy;

const port = Number(execFileSync('node', ['-e', 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'], { encoding: 'utf8' }).trim());
const BASE = `http://127.0.0.1:${port}`;
const fails = [];
const check = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) fails.push(what); };

const server = spawn('node', [path.join(ROOT, 'learn/dev/server.mjs')], {
  env: { ...process.env, LEARN_E2E_DIR: STATE, LEARN_E2E_WEB_ROOT: COPY, LEARN_E2E_PORT: String(port) },
  stdio: ['ignore', fs.openSync(path.join(STATE, 'switch-server.log'), 'w'), fs.openSync(path.join(STATE, 'switch-server.log'), 'a')],
});

async function main() {
  for (let i = 0; i < 40; i++) {
    try { if ((await fetch(`${BASE}/academy/`)).ok) break; } catch (_) { /* starting */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  // A learner with legacy progress, made on the pre-switch server (the stack's own).
  const mail = email('switch-legacy');
  const pre = await api({ action: 'signup', name: 'Legacy Learner', email: mail, passcode: 'river-otter-42', mode: 'solo' }, { ip: freshIp() });
  check(pre.status === 200, `legacy sign-up on the old server: ${pre.status}`);
  for (const lesson of ['00-welcome', '01-what-is-claude-code', '02-set-up', '03-first-conversation']) {
    await api({ action: 'progress', lesson, status: 'complete', checkpoint: { quiz: {}, tasks_done: 4 }, token: pre.json.token });
  }
  await api({ action: 'pin', lesson: '04-core-skills', anchor: 'claude-md', title: 'CLAUDE.md', token: pre.json.token });
  // Runbook step 8: re-run 065 so rows written before the switch are copied.
  execFileSync('podman', ['exec', '-i', PG_CONTAINER, 'psql', '-U', 'postgres', '-h', 'localhost', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'],
    { input: fs.readFileSync(path.join(ROOT, 'command/supabase/migrations/065_course_claude_code_remap.sql')), stdio: ['pipe', 'ignore', 'inherit'] });
  const rows = Object.fromEntries(sqlJson(`select p.lesson_key, p.status from command.course_progress p join command.course_learners l on l.id=p.learner_id where l.email='${mail}' and p.course_key='claude-code'`).map((r) => [r.lesson_key, r.status]));
  check(rows['start-here'] === 'complete', `065: start-here (00 + 01 both complete) is complete: ${rows['start-here']}`);
  check(rows.setup === 'complete', `065: setup (02 complete) is complete: ${rows.setup}`);
  check(rows.prompting && rows.prompting !== 'complete', `065: prompting (03 done, 04 not) is held, not complete: ${rows.prompting}`);
  const pin = sql(`select p.lesson_key from command.course_pins p join command.course_learners l on l.id=p.learner_id where l.email='${mail}' and p.course_key='claude-code'`);
  check(pin === 'context', `065: the claude-md pin moved to context: ${pin}`);

  // Nine old URLs: a 301 each, to the module they fold into.
  for (const [old, mod] of Object.entries(L.lessons)) {
    const res = await fetch(`${BASE}/learn/${old}/`, { redirect: 'manual' });
    check(res.status === 301 && res.headers.get('location') === `/academy/claude-code/${mod}/`, `/learn/${old}/ -> ${res.status} ${res.headers.get('location')}`);
  }

  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  // Three old pin links: the anchors moved to context.
  for (const [anchor, mod] of Object.entries(L.anchors)) {
    await page.goto(`${BASE}/learn/04-core-skills/#${anchor}`, { waitUntil: 'networkidle' });
    await page.waitForURL(new RegExp(`/academy/claude-code/${mod}/#${anchor}$`), { timeout: 5000 }).catch(() => {});
    check(page.url() === `${BASE}/academy/claude-code/${mod}/#${anchor}`, `old pin link #${anchor} lands on ${page.url().replace(BASE, '')}`);
  }
  // The legacy learner signs in on the switched site and sees remapped progress.
  await page.goto(`${BASE}/academy/`, { waitUntil: 'networkidle' });
  check(/\/academy\/(claude-code\/)?$/.test(page.url()), `/academy/ after the switch: ${page.url().replace(BASE, '')}`);
  await page.click('[data-auth-tab="login"]');
  await page.fill('[data-login-form] input[type=email]', mail);
  await page.fill('[data-login-form] input[type=password]', 'river-otter-42');
  await page.click('[data-login-form] button[type=submit]');
  await page.waitForFunction(() => !!(JSON.parse(localStorage.getItem('hand_learn_v2') || '{}').token), null, { timeout: 10000 });
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);
  const cards = await page.$$eval('.module-card[data-lesson]', (els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-lesson'), e.className])));
  check(/complete|done/.test(cards['start-here'] || ''), `map shows start-here done: ${cards['start-here']}`);
  check(/complete|done/.test(cards.setup || ''), `map shows setup done: ${cards.setup}`);
  check(!/complete/.test(cards.prompting || ''), `map does not show prompting complete: ${cards.prompting}`);
  // An old tab (no course, old lesson key) on the switched server.
  const oldTab = await fetch(`${BASE}/.netlify/functions/learn-api`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-e2e-client-ip': freshIp() }, body: JSON.stringify({ action: 'progress', lesson: '05-plan-your-app', status: 'complete', checkpoint: { quiz: {}, tasks_done: 5 }, token: pre.json.token }) });
  check(oldTab.status === 200, `old tab progress after the switch: ${oldTab.status}`);
  const held = sqlJson(`select p.status, p.checkpoint->>'legacy_tab' as tab from command.course_progress p join command.course_learners l on l.id=p.learner_id where l.email='${mail}' and p.course_key='claude-code' and p.lesson_key='build-the-app'`)[0];
  check(held && held.status !== 'complete' && held.tab === '05-plan-your-app', `old tab complete of one of three is held: ${JSON.stringify(held)}`);
  check(errors.length === 0, `no console errors on the switched site: ${errors.slice(0, 3).join(' | ')}`);
  await browser.close();
}

main().catch((e) => { fails.push(String(e.stack || e)); console.error(e); }).finally(() => {
  server.kill();
  console.log(`\n${fails.length ? `${fails.length} failed` : 'all passed'}`);
  process.exitCode = fails.length ? 1 : 0;
});
