// Browser journeys against the real local stack (learn/dev/stack.sh up).
//   LEARN_E2E_DIR=... node learn/dev/e2e/browser.e2e.mjs [--shots <dir>] [--only <name,...>]
// Playwright comes from PLAYWRIGHT_DIR (default ~/.cache/design-kit/node_modules/playwright).
// Every page is watched for console errors, page errors, failed requests,
// HTTP errors and CSP violations; any of those fails the journey it is in.
// Results go to $LEARN_E2E_DIR/browser-results.json. Not part of learn/tests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { BASE, ENV, STATE, ROOT, sql, sqlJson, stack, email, mcp, lessonsJson } from './lib.mjs';

const require = createRequire(import.meta.url);
const PW = process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), '.cache/design-kit/node_modules/playwright');
const { chromium } = require(PW);

const args = process.argv.slice(2);
const argOf = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1]; };
const SHOTS = argOf('--shots');
const ONLY = (argOf('--only') || '').split(',').filter(Boolean);
const L = lessonsJson();
const HOSTILE = '<img src=x onerror=alert(1)>';
const LONG = 'W'.repeat(5000);
const PASS = 'river-otter-42';
const results = [];
const issues = [];

const answersFor = (course, mod, door) => L.courses[course].modules.find((m) => m.key === mod).checkpoint.quiz
  .filter((q) => !q.door || q.door === door).map((q) => [q.id, q.correct]);

// ---------------------------------------------------------------- watching --
function watch(page, label, allow = []) {
  const bag = [];
  const ok = (text) => allow.some((re) => re.test(text));
  page.on('console', (m) => {
    if (m.type() === 'error' && !ok(m.text())) bag.push(`console error: ${m.text().slice(0, 300)}`);
  });
  page.on('pageerror', (e) => bag.push(`page error: ${e.message.slice(0, 300)}`));
  page.on('requestfailed', (r) => {
    const t = `${r.url()} ${r.failure() && r.failure().errorText}`;
    if (!/ERR_ABORTED/.test(t) && !ok(t)) bag.push(`request failed: ${t}`);
  });
  page.on('response', (r) => {
    const t = `${r.status()} ${r.request().method()} ${r.url()}`;
    if (r.status() >= 400 && !ok(t)) bag.push(`http ${t}`);
  });
  page.on('dialog', (d) => { bag.push(`dialog opened (script ran?): ${d.message()}`); d.dismiss().catch(() => {}); });
  page.__bag = bag;
  page.__label = label;
  return bag;
}

async function newPage(ctx, label, allow) {
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    window.__printed = 0;
    window.print = () => { window.__printed += 1; };
    window.alert = (m) => { window.__alerted = (window.__alerted || 0) + 1; console.error(`alert(${m}) ran`); };
  });
  watch(page, label, allow);
  return page;
}

async function cspOf(page) {
  try { return await page.evaluate(() => window.__csp || []); } catch (_) { return []; }
}

// Elements wider than the viewport (outside a scrolling box) and page-level horizontal scroll.
async function layout(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const scroll = document.documentElement.scrollWidth > vw + 1;
    const wide = [];
    const clipped = (el) => {
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return true;
      }
      return false;
    };
    for (const el of document.body.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (!r.width || getComputedStyle(el).visibility === 'hidden') continue;
      // Off to the left on purpose (skip link, honeypot) does not scroll the page.
      if (r.right > vw + 1 && r.left > -1000 && !clipped(el) && getComputedStyle(el).position !== 'fixed') {
        wide.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''} (${Math.round(r.left)}..${Math.round(r.right)} of ${vw})`);
      }
    }
    return { scroll, wide: wide.slice(0, 6), vw, sw: document.documentElement.scrollWidth };
  });
}

async function finish(page, { checkLayout = false } = {}) {
  const out = [...page.__bag];
  for (const c of await cspOf(page)) out.push(`CSP violation: ${c}`);
  if (checkLayout) {
    const l = await layout(page);
    if (l.scroll) out.push(`horizontal scroll: scrollWidth ${l.sw} > ${l.vw}`);
    for (const w of l.wide) out.push(`wider than viewport: ${w}`);
  }
  page.__bag.length = 0;
  return out;
}

async function shot(page, state, width) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${state}-${width}.png`), fullPage: true });
}

async function journey(name, fn) {
  if (ONLY.length && !ONLY.some((o) => name.startsWith(o))) return; // a name or its start (names may hold commas)
  const t0 = Date.now();
  const notes = [];
  try {
    await fn(notes);
    results.push({ name, ok: notes.length === 0, notes, ms: Date.now() - t0 });
  } catch (err) {
    results.push({ name, ok: false, notes: [...notes, `threw: ${err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err}`], ms: Date.now() - t0 });
  }
  const r = results[results.length - 1];
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name} (${r.ms} ms)${r.ok ? '' : '\n  - ' + r.notes.slice(0, 12).join('\n  - ')}`);
}

function expect(notes, cond, what) { if (!cond) notes.push(what); }

const go = async (page, url) => {
  const res = await page.goto(`${BASE}${url}`, { waitUntil: 'networkidle' });
  return res;
};
const settle = (page) => page.waitForLoadState('networkidle').catch(() => {});
const store = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hand_learn_v2') || 'null'));

async function newCtx(browser, width, ip) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 600 ? 844 : 900 },
    deviceScaleFactor: 1,
    isMobile: width < 600,
    hasTouch: width < 600,
  });
  // Each context is its own client address, on our own function calls only.
  await ctx.route(`${BASE}/.netlify/functions/**`, (route) =>
    route.continue({ headers: { ...route.request().headers(), 'x-e2e-client-ip': ip } }));
  return ctx;
}

let ipN = 0;
const ip = () => `10.77.${(process.pid & 127)}.${++ipN}`;

async function signUpVia(page, home, name, mail) {
  await go(page, home);
  await page.click('[data-auth-tab="signup"]');
  await page.fill('#su-name', name);
  await page.fill('#su-email', mail);
  await page.fill('#su-pass', PASS);
  await page.click('[data-signup-form] button[type=submit]');
  await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('hand_learn_v2') || '{}'); return !!s.token; }, null, { timeout: 15000 });
  await settle(page);
}

async function signInVia(page, home, mail, pass = PASS) {
  await go(page, home);
  await page.click('[data-auth-tab="login"]');
  const form = page.locator('[data-login-form]');
  await form.locator('input[type=email]').fill(mail);
  await form.locator('input[type=password]').fill(pass);
  await form.locator('button[type=submit]').click();
}

async function answerCheckpoint(page, course, mod, door) {
  for (const [id, val] of answersFor(course, mod, door)) {
    const input = page.locator(`[data-checkpoint] input[name="${id}"][value="${val}"]`);
    if (await input.count()) await input.check({ force: true });
  }
  for (const box of await page.locator('[data-checkpoint] .check-list input[type=checkbox]').all()) {
    if (await box.isVisible()) await box.check({ force: true });
  }
  await page.click('[data-checkpoint] [data-check]');
}

const dbProgress = (mail) => Object.fromEntries(sqlJson(
  `select p.course_key || '/' || p.lesson_key as k, p.status, p.checkpoint from command.course_progress p join command.course_learners l on l.id = p.learner_id where l.email = '${mail}'`
).map((r) => [r.k, r]));

// ------------------------------------------------------------------ journeys --
const PAGES = fs.readdirSync(path.join(ROOT, 'web/learn'), { recursive: true })
  .filter((f) => f.endsWith('index.html')).map((f) => `/learn/${f.replace(/index\.html$/, '')}`).sort();

async function main() {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const anonMail = email('browser-anon');
  let anonToken = null;

  await journey('every page loads clean at 1280 and 390', async (notes) => {
    for (const width of [1280, 390]) {
      const ctx = await newCtx(browser, width, ip());
      const page = await newPage(ctx, 'pages');
      for (const url of PAGES) {
        const res = await go(page, url);
        expect(notes, res.status() === 200, `${url} @${width}: HTTP ${res.status()}`);
        if (url === '/learn/review/') await shot(page, 'review-empty', width);
        if (url === '/learn/coach/') await shot(page, 'coach-sign-in', width);
        for (const n of await finish(page, { checkLayout: true })) notes.push(`${url} @${width}: ${n}`);
      }
      await ctx.close();
    }
  });

  // The /learn/* policy allows inline scripts by hash only (learn/lib/csp.mjs):
  // every page signed in too, plus the scorecard's print view, without a
  // single CSP violation (finish() fails on any).
  await journey('every page loads clean signed in, and the scorecard print view', async (notes) => {
    for (const width of [1280, 390]) {
      const ctx = await newCtx(browser, width, ip());
      const page = await newPage(ctx, 'pages-signed-in');
      await signUpVia(page, '/learn/claude-code/', 'Every Page', email(`browser-pages-${width}`));
      for (const url of PAGES) {
        const res = await go(page, url);
        expect(notes, res.status() === 200, `${url} @${width} signed in: HTTP ${res.status()}`);
        for (const n of await finish(page, { checkLayout: false })) notes.push(`${url} @${width} signed in: ${n}`);
      }
      if (width === 1280) {
        await go(page, '/learn/local-audit/run-the-audit/');
        await page.click('[data-scorecard-print]');
        await page.emulateMedia({ media: 'print' });
        await page.waitForTimeout(300);
        for (const n of await finish(page, { checkLayout: false })) notes.push(`scorecard print view: ${n}`);
        await page.emulateMedia({ media: 'screen' });
      }
      await ctx.close();
    }
  });

  await journey('anonymous learner then sign-up syncs everything', async (notes) => {
    const ctx = await newCtx(browser, 1280, ip());
    const page = await newPage(ctx, 'anon');
    // Baseline, claude-code.
    await go(page, '/learn/claude-code/');
    await shot(page, 'empty-course-home', 1280);
    await page.click('[data-baseline-start]');
    const names = await page.$$eval('[data-baseline-form] input[type=radio]', (els) => [...new Set(els.map((e) => e.name))]);
    for (const n of names) await page.locator(`[data-baseline-form] input[name="${n}"]`).last().check({ force: true });
    await page.click('[data-baseline-form] button[type=submit]');
    await page.waitForSelector('[data-baseline-result]:not([hidden])', { timeout: 5000 });
    await shot(page, 'baseline-result', 1280);
    // Baseline, local-audit, after a door pick.
    await go(page, '/learn/local-audit/');
    await page.click('[data-door-choice="rep"]');
    if (await page.locator('[data-baseline-start]').count()) {
      await page.click('[data-baseline-start]');
      const n2 = await page.$$eval('[data-baseline-form] input[type=radio]', (els) => [...new Set(els.map((e) => e.name))]);
      for (const n of n2) await page.locator(`[data-baseline-form] input[name="${n}"]`).first().check({ force: true });
      await page.click('[data-baseline-form] button[type=submit]');
      await page.waitForSelector('[data-baseline-result]:not([hidden])', { timeout: 5000 });
    } else notes.push('local-audit home has no baseline start button');
    // Door switch on a module page.
    await go(page, '/learn/local-audit/google-business-profile/');
    const chip = page.locator('[data-door-chip]');
    if (await chip.isVisible()) {
      await chip.click();
      await page.locator('[data-door-switch] [data-door-choice="owner"]').click();
    } else notes.push('no door chip on a local-audit module page');
    let s = await store(page);
    expect(notes, s.local['local-audit'] && s.local['local-audit'].door === 'owner', `door not switched to owner on device: ${JSON.stringify(s.local['local-audit'])}`);
    // I know this, on claude-code/setup.
    await go(page, '/learn/claude-code/setup/');
    const firstKnow = page.locator('.section-tools button', { hasText: 'I know this' }).first();
    const knownId = await page.locator('.lesson section[data-pin]').first().getAttribute('id');
    await firstKnow.click();
    await shot(page, 'module-midway-section-list', 1280);
    // Pin a section signed out, with a note: kept on the device, on the review list.
    await go(page, '/learn/claude-code/prompting/');
    const anonPinId = await page.locator('.lesson section[data-pin]').nth(1).getAttribute('id');
    await page.locator(`#${anonPinId} > .pin-btn`).click();
    await page.locator(`#${anonPinId} .pin-note.is-visible input`).fill('fuzzy on this one');
    await page.locator(`#${anonPinId} .pin-note.is-visible button`).click();
    s = await store(page);
    const devPin = s.local['claude-code'] && s.local['claude-code'].pins && s.local['claude-code'].pins[`prompting#${anonPinId}`];
    expect(notes, devPin && devPin.note === 'fuzzy on this one', `signed-out pin not kept on the device: ${JSON.stringify(s.local['claude-code'])}`);
    await go(page, '/learn/review/');
    expect(notes, await page.locator(`.pin-item a[href$="#${anonPinId}"]`).count() === 1, 'signed-out pin not on the review list');
    await shot(page, 'review-device-pins', 1280);
    // Skip prompting.
    await go(page, '/learn/claude-code/prompting/');
    await page.click('[data-skip-module]');
    await page.waitForFunction(() => /skipped/i.test(document.querySelector('[data-skip-status]').textContent));
    // Test out of context.
    await go(page, '/learn/claude-code/context/');
    await page.click('[data-jump-checkpoint]');
    await shot(page, 'test-out-offer', 1280);
    await answerCheckpoint(page, 'claude-code', 'context');
    await page.waitForSelector('.checkpoint__result.is-pass');
    // Scorecard on run-the-audit (owner door now).
    await go(page, '/learn/local-audit/run-the-audit/');
    const sc = page.locator('[data-scorecard]');
    // Questions that do not apply (an answer above hides them) are skipped,
    // as a learner would; only the answered ones are expected back.
    const allNames = await sc.locator('input[type=radio]').evaluateAll((els) => [...new Set(els.map((e) => e.name))]);
    const radioNames = [];
    for (const [i, n] of allNames.entries()) {
      const opts = sc.locator(`input[name="${n}"]`);
      if (!(await opts.first().isVisible())) continue;
      await opts.nth(i % 3 === 2 ? 2 : i % 2).check({ force: true });
      radioNames.push(n);
    }
    // An answer can hide a question answered earlier: count what is still shown.
    const shown = await sc.locator('input[type=radio]:checked').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => e.name));
    radioNames.splice(0, radioNames.length, ...shown);
    await page.fill('[data-scorecard-biz]', HOSTILE);
    await page.fill('[data-scorecard-date]', '2026-12-05').catch(() => {});
    await page.locator('[data-scorecard-biz]').blur();
    const total1 = await page.locator('[data-scorecard-total]').textContent();
    await shot(page, 'scorecard-scored', 1280);
    // The scorecard saves 0.8 s after the last change (without --shots the
    // screenshot no longer covers that pause).
    await page.waitForTimeout(1200);
    await page.reload({ waitUntil: 'networkidle' });
    const total2 = await page.locator('[data-scorecard-total]').textContent();
    expect(notes, total1 && total1 === total2, `scorecard total changed on reload: ${total1} -> ${total2}`);
    expect(notes, (await page.inputValue('[data-scorecard-biz]')) === HOSTILE, 'business name not kept on reload');
    await page.click('[data-scorecard-print]');
    expect(notes, (await page.evaluate(() => window.__printed)) >= 1, 'print button did not call window.print');
    // The print stylesheet: render the page as print and make sure nothing throws.
    await page.emulateMedia({ media: 'print' });
    await page.pdf({ path: path.join(STATE, 'scorecard-print.pdf') }).catch((e) => notes.push(`print render: ${e.message}`));
    await page.emulateMedia({ media: 'screen' });
    for (const n of await finish(page)) notes.push(`anon: ${n}`);

    s = await store(page);
    const localSnap = JSON.stringify(s.local);
    // Sign up on the claude-code home.
    await signUpVia(page, '/learn/claude-code/', `${HOSTILE} ${'N'.repeat(70)}`, anonMail);
    await page.waitForTimeout(1500);
    await settle(page);
    s = await store(page);
    anonToken = s.token;
    expect(notes, s.outbox.length === 0, `outbox not empty after sign-up: ${JSON.stringify(s.outbox).slice(0, 300)}`);
    const db = dbProgress(anonMail);
    expect(notes, db['claude-code/prompting'] && db['claude-code/prompting'].status === 'skipped', `skip not synced: ${JSON.stringify(db['claude-code/prompting'])}`);
    expect(notes, db['claude-code/context'] && db['claude-code/context'].status === 'complete' && db['claude-code/context'].checkpoint.via === 'testout', `test-out not synced: ${JSON.stringify(db['claude-code/context'])}`);
    expect(notes, db['claude-code/setup'] && (db['claude-code/setup'].checkpoint || {}).known && db['claude-code/setup'].checkpoint.known.includes(knownId), `I know this not synced: ${JSON.stringify(db['claude-code/setup'])}`);
    const scRow = db['local-audit/run-the-audit'];
    expect(notes, scRow && scRow.checkpoint && scRow.checkpoint.scorecard && Object.keys(scRow.checkpoint.scorecard.a).length >= radioNames.length, `scorecard not synced: ${JSON.stringify(scRow).slice(0, 300)}`);
    const ens = Object.fromEntries(sqlJson(`select e.course_key, e.door, e.baseline from command.course_enrollments e join command.course_learners l on l.id = e.learner_id where l.email = '${anonMail}'`).map((r) => [r.course_key, r]));
    expect(notes, ens['claude-code'] && ens['claude-code'].baseline, `claude-code baseline not synced: ${JSON.stringify(ens['claude-code'])}`);
    expect(notes, ens['local-audit'] && ens['local-audit'].baseline, `local-audit baseline not synced: ${JSON.stringify(ens['local-audit'])}`);
    expect(notes, ens['local-audit'] && ens['local-audit'].door === 'owner', `door not synced: ${JSON.stringify(ens['local-audit'])}`);
    const devPinRows = sqlJson(`select p.anchor, p.note from command.course_pins p join command.course_learners l on l.id=p.learner_id where l.email='${anonMail}' and p.anchor='${anonPinId}'`);
    expect(notes, devPinRows.length === 1 && devPinRows[0].note === 'fuzzy on this one', `signed-out pin not synced: ${JSON.stringify(devPinRows)}`);
    expect(notes, !(s.local['claude-code'] && s.local['claude-code'].pins && Object.keys(s.local['claude-code'].pins).length), 'device pins not cleared after sync');
    notes.push(...(await finish(page)).map((n) => `after sign-up: ${n}`));
    fs.writeFileSync(path.join(STATE, 'anon-local.json'), localSnap);

    // Pins (signed in): pin two sections, note one, unpin one.
    await go(page, '/learn/claude-code/setup/');
    const pins = page.locator('section[data-pin]:not(.is-collapsed) > .pin-btn');
    await pins.nth(0).click();
    await page.waitForTimeout(400);
    await page.locator('.pin-note.is-visible input').fill(HOSTILE + LONG);
    await page.locator('.pin-note.is-visible button').click();
    await page.waitForTimeout(600);
    await pins.nth(1).click();
    await page.waitForTimeout(600);
    await pins.nth(1).click();
    await page.waitForTimeout(600);
    const pinRows = sqlJson(`select p.anchor, p.note, p.resolved_at from command.course_pins p join command.course_learners l on l.id=p.learner_id where l.email='${anonMail}' and p.anchor<>'${anonPinId}' order by p.created_at`);
    expect(notes, pinRows.length === 2 && pinRows[0].note && !pinRows[0].resolved_at && pinRows[1].resolved_at, `pins wrong: ${JSON.stringify(pinRows).slice(0, 300)}`);
    // Stuck on in-progress setup and completed context.
    for (const mod of ['setup', 'context']) {
      await go(page, `/learn/claude-code/${mod}/`);
      await page.click('[data-stuck-fab]');
      await page.fill('[data-stuck-modal] textarea', `${HOSTILE} ${LONG}`);
      await page.click('[data-stuck-send]');
      await page.waitForSelector('[data-stuck-done]:visible', { timeout: 5000 });
    }
    const db2 = dbProgress(anonMail);
    expect(notes, db2['claude-code/context'].status === 'complete' && db2['claude-code/context'].checkpoint.quiz && db2['claude-code/context'].checkpoint.stuck_note, `stuck on complete lost data: ${JSON.stringify(db2['claude-code/context']).slice(0, 300)}`);
    expect(notes, db2['claude-code/setup'].status === 'stuck' && db2['claude-code/setup'].checkpoint.known, `stuck on in-progress lost data: ${JSON.stringify(db2['claude-code/setup']).slice(0, 300)}`);
    await go(page, '/learn/review/');
    await shot(page, 'review-with-pins', 1280);
    await go(page, '/learn/claude-code/');
    await shot(page, 'course-home-signed-in', 1280);
    notes.push(...(await finish(page)).map((n) => `pins/stuck: ${n}`));
    await ctx.close();
  });

  await journey('sign in on a fresh browser: state comes back and matches', async (notes) => {
    for (const width of [1280, 390]) {
      const ctx = await newCtx(browser, width, ip());
      const page = await newPage(ctx, 'signin');
      await signInVia(page, '/learn/claude-code/', anonMail);
      await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('hand_learn_v2') || '{}'); return !!s.token; }, null, { timeout: 15000 });
      await settle(page);
      const s = await store(page);
      const db = dbProgress(anonMail);
      for (const [k, row] of Object.entries(db)) {
        const [course, lesson] = k.split('/');
        const mine = s.progress.find((p) => p.course_key === course && p.lesson_key === lesson);
        expect(notes, mine && mine.status === row.status, `@${width} ${k}: store ${mine && mine.status} vs db ${row.status}`);
      }
      expect(notes, s.enrollments['local-audit'] && s.enrollments['local-audit'].door === 'owner', `@${width} door missing from store`);
      expect(notes, s.pins.length === 3, `@${width} pins in store: ${s.pins.length} (two signed in, one made signed out)`);
      const cards = await page.$$eval('.module-card[data-lesson]', (els) => els.map((e) => `${e.getAttribute('data-lesson')}:${e.className}`));
      expect(notes, cards.some((c) => /context:.*(complete|done)/.test(c)), `@${width} map does not show context done: ${cards.join(' ')}`);
      await shot(page, 'course-home-signed-in', width);
      await go(page, '/learn/claude-code/setup/');
      await shot(page, 'module-midway-section-list', width);
      await go(page, '/learn/review/');
      await shot(page, 'review-with-pins', width);
      notes.push(...(await finish(page, { checkLayout: true })).map((n) => `@${width}: ${n}`));
      // Sign out.
      await go(page, '/learn/claude-code/');
      await settle(page);
      if (await page.locator('[data-signout]').isVisible()) {
        await page.locator('[data-signout]').click({ timeout: 5000 }).catch((e) => { throw new Error(e.message.split('\n').slice(0, 12).join(' / ')); });
        const after = await store(page);
        expect(notes, !after.token && after.progress.length === 0, `@${width} sign-out left data: token ${!!after.token}, progress ${after.progress.length}`);
      } else notes.push(`@${width} no sign-out button visible`);
      await ctx.close();
    }
  });

  await journey('auth errors: wrong passcode and duplicate sign-up show an error', async (notes) => {
    for (const width of [1280, 390]) {
      const ctx = await newCtx(browser, width, ip());
      const page = await newPage(ctx, 'auth-errors', [/401 POST .*learn-api/, /409 POST .*learn-api/, /status of 40[19]/]);
      await signInVia(page, '/learn/claude-code/', anonMail, 'wrong-passcode');
      await page.waitForTimeout(1200);
      const err1 = await page.locator('[data-login-form] .form-error, [data-login-form] [role=alert]').first().textContent().catch(() => '');
      expect(notes, /match/i.test(err1 || ''), `@${width} wrong passcode error not shown: "${err1}"`);
      await shot(page, 'sign-in-error', width);
      await page.click('[data-auth-tab="signup"]');
      await page.fill('#su-name', 'Dup');
      await page.fill('#su-email', anonMail);
      await page.fill('#su-pass', PASS);
      await page.click('[data-signup-form] button[type=submit]');
      await page.waitForTimeout(1200);
      const err2 = await page.locator('[data-signup-form] .form-error, [data-signup-form] [role=alert]').first().textContent().catch(() => '');
      expect(notes, /already/i.test(err2 || ''), `@${width} duplicate sign-up error not shown: "${err2}"`);
      await shot(page, 'sign-up-error', width);
      notes.push(...(await finish(page, { checkLayout: true })).map((n) => `@${width}: ${n}`));
      await ctx.close();
    }
  });

  await journey('save failure and retry: PostgREST down mid-session, outbox delivers once', async (notes) => {
    const mail = email('browser-outbox');
    const ctx = await newCtx(browser, 1280, ip());
    const page = await newPage(ctx, 'outbox', [/50[03] POST .*learn-api/, /status of 50[03]/, /syncing saved progress failed/]);
    await signUpVia(page, '/learn/claude-code/', 'Outbox Tester', mail);
    await go(page, '/learn/claude-code/setup/');
    stack('rest-stop');
    try {
      await page.locator('.section-tools button', { hasText: 'I know this' }).first().click();
      await page.waitForTimeout(800);
      await answerCheckpoint(page, 'claude-code', 'setup');
      await page.waitForTimeout(1200);
      await go(page, '/learn/claude-code/connectors/');
      await page.click('[data-skip-module]');
      await page.waitForTimeout(1200);
      const s = await store(page);
      expect(notes, s.outbox.length >= 2, `outbox while down: ${s.outbox.length}`);
      notes.push(...(await finish(page)).map((n) => `while down: ${n}`));
    } finally {
      stack('rest-start');
    }
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    const s2 = await store(page);
    expect(notes, s2.outbox.length === 0, `outbox after recovery: ${JSON.stringify(s2.outbox).slice(0, 300)}`);
    const db = dbProgress(mail);
    expect(notes, db['claude-code/setup'] && db['claude-code/setup'].status === 'complete' && db['claude-code/setup'].checkpoint.known, `setup after retry: ${JSON.stringify(db['claude-code/setup']).slice(0, 300)}`);
    expect(notes, db['claude-code/connectors'] && db['claude-code/connectors'].status === 'skipped', `connectors after retry: ${JSON.stringify(db['claude-code/connectors'])}`);
    const completes = sql(`select count(*) from command.course_events e join command.course_learners l on l.id=e.learner_id where l.email='${mail}' and e.kind='complete' and e.lesson_key='setup'`);
    expect(notes, completes === '1', `complete events for setup: ${completes}`);
    notes.push(...(await finish(page)).map((n) => `after: ${n}`));
    await ctx.close();
  });

  await journey('on-device v1 store migrates to v2', async (notes) => {
    const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'learn/tests/fixtures/store-v1.json'), 'utf8'));
    for (const c of fx.cases.filter((x) => x.v1 && typeof x.v1 === 'object' && !x.v1.token)) {
      const ctx = await newCtx(browser, 1280, ip());
      await ctx.addInitScript((v1) => { if (!localStorage.getItem('hand_learn_v2')) localStorage.setItem('hand_learn_v1', JSON.stringify(v1)); }, c.v1);
      const page = await newPage(ctx, 'v1');
      await go(page, '/learn/');
      const s = await store(page);
      for (const k of ['progress', 'pins', 'outbox', 'enrollments', 'local']) {
        expect(notes, JSON.stringify(s[k]) === JSON.stringify(c.v2[k]), `${c.name}: ${k} ${JSON.stringify(s[k]).slice(0, 200)} != ${JSON.stringify(c.v2[k]).slice(0, 200)}`);
      }
      const done = await page.$$eval('.module-card[data-lesson]', (els) => els.filter((e) => /complete|done/.test(e.className)).map((e) => e.getAttribute('data-lesson')));
      const want = Object.entries((c.v1.localProgress || {})).filter(([, v]) => v === 'complete').map(([k]) => k);
      for (const k of want) expect(notes, done.includes(k), `${c.name}: map does not show ${k} done (${done.join(',')})`);
      notes.push(...(await finish(page)).map((n) => `${c.name}: ${n}`));
      await ctx.close();
    }
  });

  await journey('coach page: password, per course, hostile text, layout', async (notes) => {
    for (const width of [1280, 390]) {
      const ctx = await newCtx(browser, width, ip());
      const page = await newPage(ctx, 'coach', [/401 POST .*learn-api/, /status of 401/]);
      await go(page, '/learn/coach/');
      const pw = page.locator('[data-coach-form] input[type=password]');
      await pw.fill('wrong-password');
      await page.locator('[data-coach-form] button[type=submit]').click();
      await page.waitForTimeout(800);
      const errText = await page.locator('[data-coach-form]').textContent();
      expect(notes, /wrong/i.test(errText), `@${width} wrong coach password: no error shown`);
      await pw.fill(ENV.COACH_PASSWORD);
      await page.locator('[data-coach-form] button[type=submit]').click();
      await page.waitForSelector('[data-coach-dash]:not([hidden])', { timeout: 8000 });
      await settle(page);
      const courseSel = page.locator('[data-coach-course] select, [data-coach-course] button, [data-coach-course] a');
      const nCourses = await courseSel.count();
      expect(notes, nCourses >= 1, `@${width} no course switcher`);
      for (const key of ['claude-code', 'local-audit']) {
        const sel = page.locator('[data-coach-course] select');
        if (await sel.count()) await sel.selectOption(key).catch(() => {});
        else await page.locator(`[data-coach-course] [data-course="${key}"], [data-coach-course] button:has-text("${key === 'claude-code' ? 'Claude' : 'audit'}")`).first().click().catch(() => {});
        await page.waitForTimeout(1000);
        const text = await page.locator('[data-coach-dash]').innerText();
        if (key === 'claude-code') {
          expect(notes, text.includes(HOSTILE.slice(0, 10)), `@${width} hostile learner name not shown as text in ${key}`);
          expect(notes, /agent/i.test(text), `@${width} no agent-reported label in ${key}`);
          expect(notes, /skipped/i.test(text), `@${width} no skipped shown in ${key}`);
          await shot(page, 'coach-dashboard', width);
        } else {
          expect(notes, /score|scorecard|\/ ?100/i.test(text), `@${width} scorecard not visible in ${key}`);
          await shot(page, 'coach-local-audit', width);
        }
      }
      const injected = await page.evaluate(() => document.querySelectorAll('[data-coach-dash] img[src="x"]').length);
      expect(notes, injected === 0, `@${width} hostile <img> became an element (${injected})`);
      notes.push(...(await finish(page, { checkLayout: true })).map((n) => `@${width}: ${n}`));
      await ctx.close();
    }
  });

  await journey('connect your AI app: sign-in link, code fallback, MCP check-off shows on module, map and coach', async (notes) => {
    const ctx = await newCtx(browser, 1280, ip());
    const page = await newPage(ctx, 'agent');
    await signInVia(page, '/learn/claude-code/', anonMail);
    await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('hand_learn_v2') || '{}'); return !!s.token; }, null, { timeout: 15000 });
    await settle(page);
    // Sign-in first: the Claude tab is a button to claude.ai's own add box.
    await page.locator('[data-agent-connect]').scrollIntoViewIfNeeded();
    await shot(page, 'connect-agent-sign-in', 1280);
    const add = await page.locator('[data-agent-connect] a[href^="https://claude.ai/customize/connectors"]').getAttribute('href');
    expect(notes, /connectorUrl=http%3A%2F%2F127\.0\.0\.1%3A\d+%2Fapi%2Flearn-mcp$/.test(add || ''), `Claude add link: ${add}`);
    // The fallback: Claude Code's tab, Use a code instead, Make a code.
    await page.click('[data-agent-tab="1"]');
    await page.click('[data-agent-code] > summary');
    await page.click('[data-agent-link]');
    await page.waitForSelector('.agent-card__once + .agent-copy code');
    const token = (await page.locator('.agent-card__once + .agent-copy code').textContent()).trim();
    expect(notes, /^hl_[A-Za-z0-9_-]{43}$/.test(token), 'the code has its shape');
    await shot(page, 'connect-agent-token', 1280);
    const r = await mcp(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'learn_check_off', arguments: { course: 'claude-code', achievement: 'installed-claude-code', what_changed: 'Claude Code is installed now.', how_checked: 'Ran claude --version in a terminal.' } } }, { headers: { 'MCP-Protocol-Version': '2025-06-18' } });
    expect(notes, r.status === 200 && r.json.result && !r.json.result.isError, `check-off: ${r.status} ${r.text.slice(0, 200)}`);
    await go(page, '/learn/claude-code/setup/');
    const real = await page.locator('[data-do-real]').innerText().catch(() => '');
    expect(notes, /agent/i.test(real) || /done|✓/i.test(real), `module page does not show the check-off: "${real.slice(0, 200)}"`);
    await go(page, '/learn/claude-code/');
    const count = await page.locator('[data-real-count]').first().innerText().catch(() => '');
    expect(notes, /1/.test(count), `map count does not show 1: "${count}"`);
    // Revoke from the card.
    await page.locator('[data-agent-revoke]').first().click();
    await page.waitForTimeout(800);
    const after = await mcp(token, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const live = sql(`select count(*) from command.course_agent_tokens t join command.course_learners l on l.id=t.learner_id where l.email='${anonMail}' and t.revoked_at is null`);
    notes.push(...(await finish(page)).map((n) => `agent: ${n}`));
    if (after.status !== 401) notes.push(`revoked-by-card token still answers ${after.status} (live tokens left ${live}; the card revokes the first listed, which may be another)`);
    await ctx.close();
  });

  await journey('phone: anonymous flows at 390', async (notes) => {
    const ctx = await newCtx(browser, 390, ip());
    const page = await newPage(ctx, 'phone');
    await go(page, '/learn/claude-code/');
    await shot(page, 'empty-course-home', 390);
    await page.click('[data-baseline-start]');
    const names = await page.$$eval('[data-baseline-form] input[type=radio]', (els) => [...new Set(els.map((e) => e.name))]);
    for (const n of names) await page.locator(`[data-baseline-form] input[name="${n}"]`).first().check({ force: true });
    await page.click('[data-baseline-form] button[type=submit]');
    await page.waitForSelector('[data-baseline-result]:not([hidden])', { timeout: 5000 });
    await shot(page, 'baseline-result', 390);
    notes.push(...(await finish(page, { checkLayout: true })).map((n) => `home: ${n}`));
    await go(page, '/learn/claude-code/context/');
    await page.click('[data-jump-checkpoint]');
    await shot(page, 'test-out-offer', 390);
    await answerCheckpoint(page, 'claude-code', 'context');
    await page.waitForSelector('.checkpoint__result.is-pass');
    notes.push(...(await finish(page, { checkLayout: true })).map((n) => `test-out: ${n}`));
    await go(page, '/learn/local-audit/');
    await page.click('[data-door-choice="owner"]');
    await go(page, '/learn/local-audit/run-the-audit/');
    const sc = page.locator('[data-scorecard]');
    const radioNames = await sc.locator('input[type=radio]').evaluateAll((els) => [...new Set(els.map((e) => e.name))]);
    for (const n of radioNames) {
      const first = sc.locator(`input[name="${n}"]`).first();
      // An earlier answer may hide this one between the look and the tap.
      if (await first.isVisible()) await first.check({ force: true, timeout: 2000 }).catch(() => {});
    }
    await page.fill('[data-scorecard-biz]', LONG);
    await page.locator('[data-scorecard-biz]').blur();
    await shot(page, 'scorecard-scored', 390);
    notes.push(...(await finish(page, { checkLayout: true })).map((n) => `scorecard: ${n}`));
    await go(page, '/learn/claude-code/prompting/');
    await page.click('[data-skip-module]');
    await page.waitForTimeout(500);
    notes.push(...(await finish(page, { checkLayout: true })).map((n) => `skip: ${n}`));
    await ctx.close();
  });

  await journey('agent card and coach with several learners at 390', async (notes) => {
    const ctx = await newCtx(browser, 390, ip());
    const page = await newPage(ctx, 'phone-agent');
    await signUpVia(page, '/learn/claude-code/', 'Phone Agent', email('phone-agent'));
    const card = await page.evaluate(() => { const b = document.querySelector('[data-agent-connect]'); return b ? { hidden: b.hidden, text: b.innerText.slice(0, 300) } : null; });
    if (!(await page.locator('[data-agent-tab]').count())) notes.push(`no app tabs at 390: ${JSON.stringify(card)}`);
    await page.locator('[data-agent-connect]').scrollIntoViewIfNeeded();
    await shot(page, 'connect-agent-sign-in', 390);
    await page.click('[data-agent-tab="1"]', { timeout: 5000 });
    await page.click('[data-agent-code] > summary');
    await page.click('[data-agent-link]', { timeout: 5000 });
    await page.waitForSelector('.agent-card__once + .agent-copy code');
    await page.locator('[data-agent-connect]').scrollIntoViewIfNeeded();
    await shot(page, 'connect-agent-token', 390);
    notes.push(...(await finish(page, { checkLayout: true })).map((n) => `agent card: ${n}`));
    await ctx.close();
  });

  await journey('keyboard: tabs pattern and no trap and the stuck dialog keeps focus', async (notes) => {
    const here = () => ({ tag: document.activeElement.tagName, id: document.activeElement.id,
      label: (document.activeElement.innerText || document.activeElement.getAttribute('aria-label') || '').trim().slice(0, 40),
      ring: getComputedStyle(document.activeElement).outlineStyle !== 'none',
      inDialog: !!document.activeElement.closest('dialog') });
    for (const width of [1280, 390]) {
      const ctx = await newCtx(browser, width, ip());
      const page = await newPage(ctx, `kbd-${width}`);
      for (const url of ['/learn/', '/learn/claude-code/', '/learn/local-audit/website-basics/', '/learn/review/', '/learn/coach/']) {
        await go(page, url);
        const seen = [];
        for (let i = 0; i < 160; i++) {
          await page.keyboard.press('Tab');
          const s = await page.evaluate(here);
          if (s.tag === 'BODY') break;
          if (!s.ring) notes.push(`${url} @${width}: no focus ring on ${s.tag} ${s.label}`);
          seen.push(s);
        }
        expect(notes, seen.length > 3 && seen.length < 160, `${url} @${width}: Tab walk did not reach the end (${seen.length} stops)`);
        const tabStops = seen.filter((s) => /^auth-tab-/.test(s.id)).length;
        if (await page.locator('[data-auth-card]').count()) expect(notes, tabStops === 1, `${url} @${width}: the auth tabs take ${tabStops} Tab stops, not 1`);
      }
      await go(page, '/learn/claude-code/');
      await page.focus('#auth-tab-signup');
      await page.keyboard.press('ArrowRight');
      const sw = await page.evaluate(() => [document.activeElement.id, document.querySelector('#auth-panel-login').hidden, document.querySelector('#auth-tab-login').getAttribute('aria-selected')]);
      expect(notes, sw[0] === 'auth-tab-login' && sw[1] === false && sw[2] === 'true', `@${width}: ArrowRight did not open Sign in: ${sw}`);
      await page.keyboard.press('Tab');
      expect(notes, (await page.evaluate(() => document.activeElement.id)) === 'li-email', `@${width}: Tab from the Sign in tab did not reach its form`);
      // On a lesson, a section's pin comes straight after its heading.
      await go(page, '/learn/local-audit/website-basics/');
      const order = await page.evaluate(() => { const s = document.querySelector('section[data-pin]'); return [...s.children].slice(0, 3).map((c) => c.className || c.tagName); });
      expect(notes, order[1] === 'pin-btn', `@${width}: pin is not next to its heading: ${order}`);
      await page.focus('[data-stuck-fab]');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-stuck-modal][open]');
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab');
        const s = await page.evaluate(here);
        if (s.tag !== 'BODY' && !s.inDialog) { notes.push(`@${width}: focus left the open dialog to ${s.tag} ${s.label}`); break; }
      }
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      expect(notes, await page.evaluate(() => document.activeElement.matches('[data-stuck-fab]')), `@${width}: Escape did not return focus to I'm stuck`);
      notes.push(...(await finish(page)).map((n) => `@${width}: ${n}`));
      await ctx.close();
    }
  });

  await journey('pins and I\'m stuck made while PostgREST is stopped arrive exactly once', async (notes) => {
    const mail = email('browser-offline-pins');
    const ctx = await newCtx(browser, 1280, ip());
    const page = await newPage(ctx, 'offline-pins', [/50[03] POST .*learn-api/, /status of 50[03]/, /syncing saved progress failed/]);
    await signUpVia(page, '/learn/claude-code/', 'Offline Pins', mail);
    await go(page, '/learn/claude-code/context/');
    stack('rest-stop');
    try {
      const btns = page.locator('section[id] > .pin-btn');
      await btns.nth(0).click();
      await page.waitForTimeout(700);
      await btns.nth(1).click();
      await page.waitForTimeout(700);
      await page.click('[data-stuck-fab]');
      await page.fill('[data-stuck-modal] textarea', 'Stuck while offline');
      await page.click('[data-stuck-send]');
      await page.waitForSelector('[data-stuck-done]:not([hidden])', { timeout: 5000 });
      const done = await page.locator('[data-stuck-done]').innerText();
      expect(notes, /Kept on this device/.test(done), `stuck message while down: ${done}`);
      await page.click('[data-stuck-cancel]');
      const s = await store(page);
      const kinds = s.outbox.map((e) => e.action).sort().join(',');
      expect(notes, kinds === 'pin,pin,stuck', `outbox while down: ${kinds}`);
      notes.push(...(await finish(page)).map((n) => `while down: ${n}`));
    } finally {
      stack('rest-start');
    }
    const counts = () => sqlJson(`select (select count(*) from command.course_pins p join command.course_learners l on l.id=p.learner_id where l.email='${mail}' and p.resolved_at is null) as pins,
      (select count(*) from command.course_events e join command.course_learners l on l.id=e.learner_id where l.email='${mail}' and e.kind='stuck') as stuck_events,
      (select count(*) from command.course_events e join command.course_learners l on l.id=e.learner_id where l.email='${mail}' and e.kind='pin') as pin_events,
      (select p.checkpoint->>'stuck_note' from command.course_progress p join command.course_learners l on l.id=p.learner_id where l.email='${mail}' and p.lesson_key='context') as note`)[0];
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    const first = counts();
    expect(notes, (await store(page)).outbox.length === 0, 'outbox empty after recovery');
    expect(notes, first.pins === 2 && first.stuck_events === 1 && first.pin_events === 2 && first.note === 'Stuck while offline', `after recovery: ${JSON.stringify(first)}`);
    const shownPinned = await page.locator('section[id] > .pin-btn.is-pinned').count();
    expect(notes, shownPinned === 2, `pins shown on the page after recovery: ${shownPinned}`);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    const second = counts();
    expect(notes, JSON.stringify(second) === JSON.stringify(first), `second reload changed the database: ${JSON.stringify(second)}`);
    notes.push(...(await finish(page)).map((n) => `after: ${n}`));
    await ctx.close();
  });

  await journey('sign out on every device', async (notes) => {
    const mail = email('browser-signout-all');
    const ctxA = await newCtx(browser, 1280, ip());
    const a = await newPage(ctxA, 'signout-a');
    await signUpVia(a, '/learn/claude-code/', 'Two Devices', mail);
    const ctxB = await newCtx(browser, 390, ip());
    const b = await newPage(ctxB, 'signout-b', [/401 POST .*learn-api/, /status of 401/]);
    await signInVia(b, '/learn/claude-code/', mail);
    await b.waitForFunction(() => !!(JSON.parse(localStorage.getItem('hand_learn_v2') || '{}').token), null, { timeout: 10000 });
    await go(a, '/learn/claude-code/');
    await a.click('[data-signout-all]');
    await a.waitForFunction(() => !(JSON.parse(localStorage.getItem('hand_learn_v2') || '{}').token), null, { timeout: 10000 });
    const toastA = await a.locator('.toast').innerText().catch(() => '');
    expect(notes, /every device/.test(toastA), `device A message: ${toastA}`);
    expect(notes, sql(`select session_version from command.course_learners where email='${mail}'`) === '1', 'session_version moved on');
    await b.reload({ waitUntil: 'networkidle' });
    await b.waitForTimeout(800);
    const bStore = await store(b);
    expect(notes, !bStore.token, 'device B is signed out after its next load');
    expect(notes, !(await b.locator('[data-auth-card]').evaluate((n) => n.classList.contains('is-signed-in'))), 'device B shows the sign-in card');
    await signInVia(b, '/learn/claude-code/', mail);
    await b.waitForFunction(() => !!(JSON.parse(localStorage.getItem('hand_learn_v2') || '{}').token), null, { timeout: 10000 });
    notes.push(...(await finish(a)).map((n) => `A: ${n}`), ...(await finish(b, { checkLayout: true })).map((n) => `B: ${n}`));
    await ctxA.close();
    await ctxB.close();
  });

  const SC = L.courses['local-audit'].scorecard;
  const allIds = SC.areas.flatMap((a) => a.items.map((i) => i.id));
  async function fillScorecard(page, answers) {
    for (const id of allIds) {
      const v = answers[id];
      if (!v) continue;
      const input = page.locator(`[data-scorecard] input[name="sc-${id}"][value="${v}"]`);
      if (await input.count() && await input.isVisible()) await input.check({ force: true });
    }
  }
  async function pdfPages(page) {
    const buf = await page.pdf({ format: 'Letter', printBackground: true, preferCSSPageSize: true });
    return (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  }

  for (const [label, override, firstFix, naAreas] of [
    ['no website', { 'site-exists': 'n' }, 'site-exists', ['page', 'speed']],
    ['not on Google Maps', { 'gbp-exists': 'n' }, 'gbp-exists', []],
  ]) {
    await journey(`scorecard: a business with ${label}`, async (notes) => {
      for (const width of [1280, 390]) {
        const ctx = await newCtx(browser, width, ip());
        const page = await newPage(ctx, `scorecard-${label}`);
        await go(page, '/learn/local-audit/');
        await page.click('[data-door-choice="rep"]');
        await go(page, '/learn/local-audit/run-the-audit/');
        const answers = Object.fromEntries(allIds.map((id) => [id, 'y']));
        Object.assign(answers, override);
        // The gate first, then the rest (a gate hides the questions it skips).
        await fillScorecard(page, override);
        await fillScorecard(page, answers);
        await page.fill('[data-scorecard-biz]', `Test ${label}`);
        await page.locator('[data-scorecard-biz]').blur();
        await page.waitForTimeout(300);
        const res = await page.evaluate(() => {
          const box = document.querySelector('[data-scorecard]');
          const fixes = [...box.querySelectorAll('[data-scorecard-fixes] li')].map((li) => li.innerText.trim());
          return {
            total: (box.querySelector('[data-scorecard-total]') || {}).innerText,
            areas: [...box.querySelectorAll('[data-scorecard-areas] li')].map((li) => li.innerText.trim()),
            fixes,
            totalNote: ((box.querySelector('[data-scorecard-total-note]') || {}).innerText || '').trim(),
          };
        });
        const firstItem = SC.areas.flatMap((a) => a.items).find((i) => i.id === firstFix);
        expect(notes, res.fixes.length && res.fixes[0].includes(firstItem.fix.slice(0, 40)), `${width}: first fix is not ${firstFix}: ${JSON.stringify(res.fixes.slice(0, 2))}`);
        for (const k of naAreas) {
          const t = SC.areas.find((a) => a.key === k).title;
          expect(notes, res.areas.some((x) => x.startsWith(t) && /does not apply/.test(x)), `${width}: ${k} area does not say it does not apply: ${JSON.stringify(res.areas)}`);
        }
        // No website: the questions about it are hidden (no note in the
        // questions since fe4ff9cbc); the result says why they do not count.
        if (naAreas.length) expect(notes, /website detail questions count/.test(res.totalNote), `${width}: the result does not say the website questions do not count: ${res.totalNote}`);
        await shot(page, `scorecard-${label.replace(/\W+/g, '-')}`, width);
        notes.push(...(await finish(page, { checkLayout: true })).map((n) => `${width}: ${n}`));
        if (width === 1280) {
          await page.click('[data-scorecard-print]');
          const printing = await page.evaluate(() => document.documentElement.className);
          await page.emulateMedia({ media: 'print' });
          const pages = await pdfPages(page);
          expect(notes, pages >= 1 && pages <= 2, `printed scorecard takes ${pages} sheets (${printing})`);
          await page.emulateMedia({ media: 'screen' });
        }
        await ctx.close();
      }
    });
  }

  await journey('a scorecard saved before the change (22 old question ids) still loads', async (notes) => {
    // Added since that card was saved: the first rework's nine, then the split
    // halves (9b770f700) and two missing questions (a02746869).
    const NEW = ['gbp-phone-right', 'gbp-name', 'gbp-category', 'rev-count', 'gbp-service-area', 'list-apple', 'gbp-exists', 'biz-visit', 'site-exists',
      'gbp-pin-right', 'gbp-address-hidden', 'list-bing-phone', 'list-apple-phone', 'reach-profile-link', 'reach-hours-true'];
    const oldIds = allIds.filter((id) => !NEW.includes(id));
    expect(notes, oldIds.length === 22, `old ids: ${oldIds.length}`);
    const mail = email('browser-old-scorecard');
    const ctx = await newCtx(browser, 1280, ip());
    const page = await newPage(ctx, 'old-scorecard');
    await signUpVia(page, '/learn/local-audit/', 'Old Card', mail);
    const a = Object.fromEntries(oldIds.map((id, i) => [id, i % 3 === 0 ? 'n' : 'y']));
    const cp = JSON.stringify({ scorecard: { a, biz: 'Before Change Diner', at: '2026-11-20T10:00:00.000Z' } }).replace(/'/g, "''");
    sql(`insert into command.course_enrollments (learner_id, course_key, door) select id, 'local-audit', 'rep' from command.course_learners where email='${mail}' on conflict (learner_id, course_key) do update set door='rep'`);
    sql(`insert into command.course_progress (learner_id, course_key, lesson_key, status, checkpoint) select id, 'local-audit', 'run-the-audit', 'in_progress', '${cp}'::jsonb from command.course_learners where email='${mail}' on conflict (learner_id, course_key, lesson_key) do update set checkpoint=excluded.checkpoint`);
    await go(page, '/learn/local-audit/run-the-audit/');
    await page.waitForTimeout(800);
    const got = await page.evaluate((ids) => ids.map((id) => { const c = document.querySelector(`[data-scorecard] input[name="sc-${id}"]:checked`); return c ? c.value : null; }), oldIds);
    const want = oldIds.map((id) => a[id]);
    expect(notes, JSON.stringify(got) === JSON.stringify(want), `old answers on the page: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
    const biz = await page.inputValue('[data-scorecard-biz]');
    expect(notes, biz === 'Before Change Diner', `business name: ${biz}`);
    const total = await page.locator('[data-scorecard-total]').innerText();
    expect(notes, /\d/.test(total), `a total shows: ${total}`);
    // The new questions wait for an answer; answering them saves without losing the old ones.
    await fillScorecard(page, { 'gbp-exists': 'y', 'biz-visit': 'y', 'site-exists': 'y' });
    await page.waitForTimeout(1500);
    const saved = sqlJson(`select p.checkpoint->'scorecard'->'a' as a from command.course_progress p join command.course_learners l on l.id=p.learner_id where l.email='${mail}' and p.lesson_key='run-the-audit'`)[0];
    expect(notes, saved && oldIds.every((id) => saved.a[id] === a[id]) && saved.a['site-exists'] === 'y', `saved after an edit: ${JSON.stringify(saved).slice(0, 300)}`);
    notes.push(...(await finish(page, { checkLayout: true })));
    await ctx.close();
  });

  await journey('view transitions: back and forward and pin anchors', async (notes) => {
    const mail = email('browser-vt');
    const ctx = await newCtx(browser, 1280, ip());
    const page = await newPage(ctx, 'vt');
    if (process.env.VT_DEBUG) page.on('pageerror', (e) => console.log('PE', page.url(), e.name, String(e.stack).slice(0, 300)));
    await signUpVia(page, '/learn/claude-code/', 'View Transitions', mail);
    await go(page, '/learn/claude-code/');
    await page.click('a[href="/learn/claude-code/setup/"] >> nth=0');
    await page.waitForURL(/\/setup\/$/);
    await page.click('a[href="/learn/claude-code/prompting/"] >> nth=0');
    await page.waitForURL(/\/prompting\/$/);
    await page.goBack({ waitUntil: 'networkidle' });
    expect(notes, /\/setup\/$/.test(page.url()), `back went to ${page.url()}`);
    await page.goBack({ waitUntil: 'networkidle' });
    expect(notes, /\/claude-code\/$/.test(page.url()), `back again went to ${page.url()}`);
    await page.goForward({ waitUntil: 'networkidle' });
    expect(notes, /\/setup\/$/.test(page.url()), `forward went to ${page.url()}`);
    notes.push(...(await finish(page)).map((n) => `history: ${n}`));
    const h1 = await page.locator('h1').first().isVisible();
    expect(notes, h1, 'the page after forward shows its title');
    // A pin, then the review list link lands on the section.
    await go(page, '/learn/claude-code/context/');
    await page.locator('section#claude-md > .pin-btn').click();
    await page.waitForTimeout(800);
    notes.push(...(await finish(page)).map((n) => `back/forward: ${n}`));
    await go(page, '/learn/review/');
    const link = page.locator('a[href*="#claude-md"]').first();
    if (!(await link.count())) {
      notes.push(`no review link to #claude-md on the review page`);
    } else {
      await link.click();
      await page.waitForURL(/#claude-md$/);
      // The page scrolls smoothly to the section: wait for it to arrive (up to 5 s).
      const landed = () => page.waitForFunction(() => { const t = document.getElementById('claude-md').getBoundingClientRect().top; return t >= -2 && t < innerHeight / 2; }, null, { timeout: 5000 }).catch(() => {});
      await landed();
      const pos = await page.evaluate(() => { const r = document.getElementById('claude-md').getBoundingClientRect(); return { top: Math.round(r.top), vh: innerHeight }; });
      expect(notes, pos.top >= -2 && pos.top < pos.vh / 2, `#claude-md lands at ${pos.top} of ${pos.vh}`);
      await page.goBack({ waitUntil: 'networkidle' });
      expect(notes, /\/review\/$/.test(page.url()), `back from the anchor went to ${page.url()}`);
      await page.goForward({ waitUntil: 'networkidle' });
      await landed();
      const pos2 = await page.evaluate(() => Math.round(document.getElementById('claude-md').getBoundingClientRect().top));
      expect(notes, pos2 >= -2 && pos2 < 450, `#claude-md after forward at ${pos2}`);
    }
    notes.push(...(await finish(page)));
    await ctx.close();
  });

  await journey('third design pass: tour numbers, rail, checkpoint button, Tab walk, empty states', async (notes) => {
    // Tour numbers never over a word, 320 to 1440; gone on the next visit.
    for (const w of [320, 390, 768, 1024, 1280, 1440]) {
      const ctx = await newCtx(browser, w, ip());
      const page = await newPage(ctx, `tour-${w}`);
      await go(page, '/learn/local-audit/start-here/');
      const r = await page.evaluate(() => {
        const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const texts = [];
        const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n; (n = tw.nextNode());) {
          if (!n.textContent.trim() || n.parentElement.closest('.tour-n, .sr-only')) continue;
          const rg = document.createRange(); rg.selectNodeContents(n);
          for (const r of rg.getClientRects()) if (r.width > 0) texts.push({ r, n });
        }
        const badges = [...document.querySelectorAll('.tour-n')];
        const over = badges.flatMap((b) => {
          const fx = b.closest('.stuck-fab');
          return texts.filter((t) => (!fx || fx.contains(t.n)) && hit(b.getBoundingClientRect(), t.r)).map((t) => `${b.textContent} over "${t.n.textContent.trim().slice(0, 30)}"`);
        });
        const inNamed = badges.filter((b) => b.closest('button[aria-label]')).length;
        const rail = document.querySelector('.section-rail__inner');
        const first = document.querySelector('.lesson-body > .door-picker:not([hidden]) .door-picker__card, .skip-bar');
        return { count: badges.length, over, inNamed,
          railTop: rail && rail.offsetParent ? Math.round(rail.getBoundingClientRect().top) : null,
          firstTop: Math.round(first.getBoundingClientRect().top) };
      });
      expect(notes, r.count === 4, `${w}: ${r.count} tour numbers, expected 4`);
      expect(notes, r.over.length === 0, `${w}: ${r.over.join('; ')}`);
      expect(notes, r.inNamed === 0, `${w}: a tour number inside a named button`);
      if (w >= 1280) expect(notes, r.railTop !== null && Math.abs(r.railTop - r.firstTop) <= 2, `${w}: rail top ${r.railTop}, first content ${r.firstTop}`);
      if (w === 1280) {
        await page.locator('.tour-n').first().scrollIntoViewIfNeeded();
        await page.waitForTimeout(400);
        await page.reload({ waitUntil: 'networkidle' });
        expect(notes, (await page.locator('.tour-n').count()) === 0, 'tour numbers came back after they were seen');
      }
      notes.push(...(await finish(page, { checkLayout: true })).map((n) => `tour ${w}: ${n}`));
      await ctx.close();
    }
    // The checkpoint button: hover answers (fill, shadow, lift) once a scroll to it settles.
    {
      const ctx = await newCtx(browser, 1440, ip());
      const page = await newPage(ctx, 'check-hover');
      await go(page, '/learn/local-audit/reviews/');
      const btn = page.locator('[data-checkpoint] [data-check]');
      await btn.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(300);
      const y1 = (await btn.boundingBox()).y;
      await page.waitForTimeout(600);
      const box = await btn.boundingBox();
      expect(notes, Math.abs(box.y - y1) < 1, `the page was still scrolling: ${Math.round(y1)} then ${Math.round(box.y)}`);
      const look = () => btn.evaluate((e) => { const c = getComputedStyle(e); return `${c.backgroundColor}|${c.boxShadow}|${c.transform}`; });
      await page.mouse.move(2, 450); await page.waitForTimeout(400);
      const rest = await look();
      await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2, { steps: 4 }); await page.waitForTimeout(500);
      const hover = (await look()).split('|');
      const r0 = rest.split('|');
      expect(notes, hover[0] !== r0[0] && hover[1] !== r0[1] && hover[2] !== r0[2], `checkpoint hover: ${rest} -> ${hover.join('|')}`);
      notes.push(...(await finish(page)).map((n) => `check hover: ${n}`));
      await ctx.close();
    }
    // Coach and review signed out: composed, one next step, and a Tab walk with no trap.
    for (const w of [1280, 390]) {
      const ctx = await newCtx(browser, w, ip());
      const page = await newPage(ctx, `empty-${w}`);
      for (const url of ['/learn/review/', '/learn/coach/']) {
        await go(page, url);
        const r = await page.evaluate(() => {
          const card = document.querySelector('.empty-card, .coach-gate');
          return { card: !!card, key: card ? card.querySelectorAll('.empty-key li').length : 0,
            primary: card ? card.querySelectorAll('.btn--primary').length : 0 };
        });
        expect(notes, r.card && r.key >= 3 && r.primary === 1, `${w} ${url}: ${JSON.stringify(r)}`);
        const names = [];
        for (let i = 0; i < 60; i++) {
          await page.keyboard.press('Tab');
          const n = await page.evaluate(() => { const e = document.activeElement; return !e || e === document.body ? null : `${e.tagName}:${e.getAttribute('aria-label') || e.innerText || e.getAttribute('href')}`; });
          if (!n) break;
          names.push(n);
        }
        const trap = names.some((n, i) => i > 1 && n === names[i - 1] && n === names[i - 2]);
        expect(notes, !trap && names.length < 60, `${w} ${url}: Tab walk ${names.length} stops, trap ${trap}`);
        expect(notes, new Set(names.filter((n) => n.startsWith('INPUT'))).size === names.filter((n) => n.startsWith('INPUT')).length, `${w} ${url}: two fields read alike`);
        notes.push(...(await finish(page, { checkLayout: true })).map((n) => `${w} ${url}: ${n}`));
      }
      await ctx.close();
    }
  });

  await journey('an old tab (learn.js and pages from e71ce496b) against the new server', async (notes) => {
    const REV = 'e71ce496b';
    const fromGit = (rel) => { try { return execFileSync('git', ['-C', ROOT, 'show', `${REV}:web/learn/${rel}`]); } catch (_) { return null; } };
    const types = { html: 'text/html; charset=utf-8', js: 'application/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml' };
    const mail = email('browser-old-tab');
    const ctx = await newCtx(browser, 1280, ip());
    // The old tab already holds its old pages and script; only its API calls reach the new server.
    await ctx.route(`${BASE}/learn/**`, async (route) => {
      const u = new URL(route.request().url());
      let rel = u.pathname.replace(/^\/learn\/?/, '');
      if (rel === '' || rel.endsWith('/')) rel += 'index.html';
      const body = fromGit(rel);
      if (!body) return route.continue();
      const ext = rel.split('.').pop();
      return route.fulfill({ status: 200, body, headers: { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' } });
    });
    const page = await newPage(ctx, 'old-tab');
    await signUpVia(page, '/learn/claude-code/', 'Old Tab', mail);
    const s0 = await store(page);
    expect(notes, s0 && s0.v === 2 && s0.token, `old client store: ${JSON.stringify(s0).slice(0, 120)}`);
    await go(page, '/learn/claude-code/setup/');
    await answerCheckpoint(page, 'claude-code', 'setup');
    await page.waitForTimeout(1200);
    await go(page, '/learn/claude-code/context/');
    await page.locator('section[id] > .pin-btn').first().click();
    await page.waitForTimeout(800);
    await page.click('[data-stuck-fab]');
    await page.fill('[data-stuck-modal] textarea', 'Old tab stuck');
    await page.click('[data-stuck-send]');
    await page.waitForSelector('[data-stuck-done]:not([hidden])', { timeout: 5000 });
    await page.waitForTimeout(500);
    const db = dbProgress(mail);
    expect(notes, db['claude-code/setup'] && db['claude-code/setup'].status === 'complete', `old tab progress: ${JSON.stringify(db['claude-code/setup']).slice(0, 200)}`);
    expect(notes, db['claude-code/context'] && db['claude-code/context'].status === 'stuck', `old tab stuck: ${JSON.stringify(db['claude-code/context']).slice(0, 200)}`);
    const pins = sql(`select count(*) from command.course_pins p join command.course_learners l on l.id=p.learner_id where l.email='${mail}'`);
    expect(notes, pins === '1', `old tab pins: ${pins}`);
    notes.push(...(await finish(page)).map((n) => `learner: ${n}`));
    // The old coach page: raw password.
    const coach = await newPage(ctx, 'old-coach');
    await go(coach, '/learn/coach/');
    await coach.fill('input[type=password]', ENV.COACH_PASSWORD);
    await coach.locator('form button[type=submit], [data-coach-form] button').first().click();
    await coach.waitForTimeout(2000);
    const seen = await coach.evaluate((m) => document.body.innerText.includes('Old Tab'), mail);
    expect(notes, seen, 'the old coach page lists the learner');
    notes.push(...(await finish(coach)).map((n) => `coach: ${n}`));
    // The same browser opens the new pages: the old store carries over.
    await ctx.unroute(`${BASE}/learn/**`);
    const fresh = await newPage(ctx, 'old-tab-new-code');
    await go(fresh, '/learn/claude-code/');
    await fresh.waitForTimeout(800);
    const s1 = await store(fresh);
    expect(notes, s1 && s1.token && s1.learner && s1.learner.email === mail, 'new code keeps the old tab\'s session');
    const setupDone = await fresh.locator('.module-card[data-lesson="setup"]').evaluate((n) => /complete|done/.test(n.className)).catch(() => false);
    expect(notes, setupDone, 'new code shows the module the old tab finished');
    notes.push(...(await finish(fresh)).map((n) => `new code: ${n}`));
    await ctx.close();
  });

  await browser.close();
  fs.writeFileSync(path.join(STATE, 'browser-results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((err) => { console.error(err); process.exit(2); });
