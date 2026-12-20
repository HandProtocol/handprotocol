#!/usr/bin/env node
/**
 * The opening film on an iPhone, as far as a computer can check it: Playwright's WebKit with an
 * iPhone profile, in the ways a phone's browser can answer play().
 *
 *   PLAYWRIGHT=/path/to/node_modules/playwright node scripts/ios-film-check.mjs http://127.0.0.1:4391 out [mode...]
 *
 * Playwright has no "block autoplay" switch for WebKit, so the refusals are acted out in the page:
 *   normal   the browser as it is
 *   header   play() is allowed, but nothing past the film's header loads until play() is called (iPhones)
 *   blocked  play() is refused without a tap, and nothing loads until then (Brave, Low Power Mode)
 *   silent   play() without a tap neither plays nor answers
 * BROWSER=chromium and DEVICE='iPhone SE' (any Playwright device name) check other screens; JOBS=1 takes
 * one page at a time, which is the only fair way to read the times. ONLY='skip' picks visits by name.
 *
 * The screen's safe areas are 0 in Playwright, so env(safe-area-inset-*) is replaced with a notched phone's.
 * No booking is ever sent: anything but a read to kohsi.net is refused.
 */
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
const playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const profile = playwright.devices[process.env.DEVICE ?? 'iPhone 14']

const [base, out, ...wanted] = process.argv.slice(2)
const MODES = wanted.length ? wanted : ['normal', 'header', 'blocked', 'silent']
const INSET = !profile.isMobile ? { top: 0, right: 0, bottom: 0, left: 0 } : profile.viewport.width > profile.viewport.height ? { top: 0, right: 59, bottom: 21, left: 59 } : { top: 59, right: 0, bottom: 34, left: 0 }
mkdirSync(out, { recursive: true })

function actOut(mode) {
  const t0 = performance.now()
  window.__log = []
  const log = (what) => window.__log.push(`${Math.round(performance.now() - t0)} ${what}`)
  const main = (el) => el.classList?.contains('flow-stage__video')
  for (const type of ['play', 'playing', 'loadedmetadata']) {
    document.addEventListener(type, (e) => main(e.target) && log(type), true)
  }
  // frames with no picture after the first one was there
  let had = false
  window.__blank = 0
  const watch = () => {
    const covered = Number(getComputedStyle(document.querySelector('.flow-stage__film') ?? document.head).opacity) > 0.95 && document.querySelector('.flow[data-media=ready]')
    const ok = covered || [...document.querySelectorAll('#flow-first img, .flow-stage__poster[src]')].some((el) => el.complete && el.naturalWidth > 0 && el.offsetWidth > 0 && Number(getComputedStyle(el).opacity) > 0.95)
    if (ok) had = true
    else if (had) window.__blank += 1
    const film = document.querySelector('.flow-stage__film')
    if (!window.__filmAt && film && Number(getComputedStyle(film).opacity) > 0.95 && [...film.querySelectorAll('video')].some((v) => !v.paused && v.currentTime > 0)) window.__filmAt = Math.round(performance.now())
    if (!window.__skipAt && [...document.querySelectorAll('button')].some((b) => /^Skip/.test(b.textContent.trim()) && b.offsetWidth > 0)) window.__skipAt = Math.round(performance.now())
    requestAnimationFrame(watch)
  }
  requestAnimationFrame(watch)
  if (mode === 'normal') return
  const proto = HTMLMediaElement.prototype
  const play = proto.play
  const allowed = new WeakSet()
  let tapUntil = 0
  for (const type of ['touchend', 'pointerup', 'click', 'keydown']) {
    window.addEventListener(type, (e) => { if (e.isTrusted) tapUntil = performance.now() + 900 }, true)
  }
  const tapped = () => performance.now() < tapUntil
  const may = (el) => mode === 'header' || allowed.has(el) || tapped()
  // what is loaded for: a play() that has a film to load, or any play() inside a tap
  const allow = (el) => { if (tapped() || el.getAttribute('src')) allowed.add(el) }
  const get = (name) => Object.getOwnPropertyDescriptor(proto, name).get
  const [ready, buffered] = [get('readyState'), get('buffered')]
  const none = { length: 0, start() {}, end() {} }
  Object.defineProperty(proto, 'readyState', { get() { const r = ready.call(this); return allowed.has(this) ? r : Math.min(1, r) } })
  Object.defineProperty(proto, 'buffered', { get() { return allowed.has(this) ? buffered.call(this) : none } })
  for (const type of ['loadeddata', 'canplay', 'canplaythrough', 'progress', 'playing', 'timeupdate']) {
    window.addEventListener(type, (e) => { if (e.target instanceof HTMLMediaElement && !allowed.has(e.target)) e.stopImmediatePropagation() }, true)
  }
  // the autoplay attribute is refused the same way play() is
  window.addEventListener('play', (e) => {
    const el = e.target
    if (!(el instanceof HTMLMediaElement) || allowed.has(el)) return
    if (may(el)) allow(el)
    else el.pause()
  }, true)
  proto.play = function () {
    if (may(this)) { allow(this); return play.call(this) }
    log(`play refused (${mode})`)
    return mode === 'silent' ? new Promise(() => {}) : Promise.reject(new DOMException('The request is not allowed by the user agent', 'NotAllowedError'))
  }
}

const look = () => {
  const flow = document.querySelector('.flow')
  const video = document.querySelector('.flow-stage__video')
  const buttons = [...document.querySelectorAll('button, a')].flatMap((el) => {
    const r = el.getBoundingClientRect()
    const label = el.textContent.trim()
    if (!/skip|enter|play video|stop video|one moment/i.test(label) || r.width < 1) return []
    let alpha = 1
    for (let n = el; n instanceof Element; n = n.parentElement) alpha *= Number(getComputedStyle(n).opacity)
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    const seen = alpha > 0.5 && (hit === el || el.contains(hit))
    return [{ label, seen, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(innerHeight - r.bottom) }]
  })
  // is there a picture at all: the first paint's still, a poster, or the film?
  const shown = (el) => el && el.offsetWidth > 0 && Number(getComputedStyle(el).opacity) > 0.95
  const picture = shown(document.querySelector('#flow-first img')) || [...document.querySelectorAll('.flow-stage__poster[src]')].some(shown)
  return {
    picture: Boolean(picture), blank: window.__blank ?? 0,
    at: Math.round(performance.now()), state: flow?.dataset.state ?? 'no app yet', media: flow?.dataset.media, ui: flow?.dataset.ui,
    time: video ? Number(video.currentTime.toFixed(2)) : null, playing: video ? !video.paused : null,
    film: Number(getComputedStyle(document.querySelector('.flow-stage__film') ?? document.body).opacity),
    attrs: video && ['muted', 'playsinline', 'webkit-playsinline', 'autoplay', 'preload', 'poster'].filter((a) => video.hasAttribute(a)).join(' '),
    buttons: buttons.filter((b) => b.seen),
  }
}

const browser = await playwright[process.env.BROWSER ?? 'webkit'].launch()
async function visit(mode, name, act, { slowScript = 0, reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({ ...profile, reducedMotion })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(actOut, mode)
  await page.route(/kohsi\.net/, async (route) => {
    if (!['GET', 'OPTIONS', 'HEAD'].includes(route.request().method())) return route.abort()
    const answer = await route.fetch({ headers: { ...route.request().headers(), origin: 'https://koh.lol' } }).catch(() => null)
    if (!answer) return route.abort()
    return route.fulfill({ response: answer, headers: { ...answer.headers(), 'access-control-allow-origin': '*' } })
  })
  await page.route((url) => url.href.startsWith(base) && (/\.css$/.test(url.pathname) || url.pathname === '/'), async (route) => {
    const answer = await route.fetch()
    const body = (await answer.text()).replace(/env\(safe-area-inset-(top|right|bottom|left)(,[^)]*)?\)/g, (_, side) => `${INSET[side]}px`)
    return route.fulfill({ response: answer, body })
  })
  if (slowScript) {
    await page.route(/assets\/index-.*\.js$/, async (route) => {
      await new Promise((r) => setTimeout(r, slowScript))
      return route.continue()
    })
  }
  await page.goto(base, { waitUntil: 'commit' })
  const seen = []
  const api = {
    page,
    async shot(label) {
      const now = await page.evaluate(look)
      seen.push({ label, ...now })
      await page.screenshot({ path: `${out}/${name}-${label}.png` })
      return now
    },
    until: (ms) => page.waitForFunction((t) => performance.now() >= t, ms, { polling: 50, timeout: ms + 20000 }),
    tap: (label) => page.locator('button, a').filter({ hasText: label }).filter({ visible: true }).first().click({ timeout: 2500 }),
  }
  let problem = null
  try { await act(api) } catch (e) { problem = e.message.split('\n')[0] }
  const log = await page.evaluate(() => window.__log)
  const times = await page.evaluate(() => ({ skip: window.__skipAt ?? null, film: window.__filmAt ?? null }))
  await context.close()
  return { name, mode, problem, errors, log, times, seen }
}

const watch = async ({ shot, until }) => {
  await until(700); await shot('0.7s')
  await until(2300); await shot('2.3s')
  await until(5000); await shot('5s')
  await until(9500); await shot('9.5s')
}
const tapThen = (label, start) => async ({ page, shot, until, tap }) => {
  await until(start); await shot('before-tap')
  const t = await page.evaluate(() => performance.now())
  await tap(label)
  await until(t + 900); await shot('tap+0.9s')
  await until(t + 3500); await shot('tap+3.5s')
}
const jobs = MODES.flatMap((mode) => [
  [mode, `${mode}`, watch],
  [mode, `${mode}-skip-early`, tapThen(/^Skip/, 700)],
  ...(mode === 'blocked' || mode === 'silent' ? [[mode, `${mode}-enter`, tapThen(/^Enter$/, 2300)]] : []),
])
jobs.push([MODES[0], 'slow-script', async ({ shot, until }) => { await until(900); await shot('0.9s'); await until(5500); await shot('5.5s') }, { slowScript: 2500 }])
jobs.push([MODES[0], 'slow-script-skip', tapThen(/^Skip/, 900), { slowScript: 2500 }])
jobs.push(['normal', 'less-motion', async (api) => { await api.until(2300); await api.shot('2.3s'); await api.tap(/^Enter without video$/); await api.until(6500); await api.shot('after') }, { reducedMotion: 'reduce' }])

const only = new RegExp(process.env.ONLY ?? '.')
const results = []
const queue = jobs.filter(([, name]) => only.test(name))
await Promise.all(Array.from({ length: Number(process.env.JOBS ?? 3) }).map(async () => { for (let job; (job = queue.shift()); ) results.push(await visit(...job)) }))
await browser.close()
results.sort((a, b) => a.name.localeCompare(b.name))
writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 1))
for (const r of results) {
  console.log(`\n## ${r.name}${r.problem ? `  PROBLEM: ${r.problem}` : ''}${r.errors.length ? `  ERRORS: ${r.errors.join(' | ')}` : ''}\n   Skip on screen at ${r.times.skip ?? '-'} ms, film moving at ${r.times.film ?? 'never'}${r.times.film ? ' ms' : ''} | ${r.log.slice(0, 8).join(', ')}`)
  for (const s of r.seen) console.log(`   ${s.label.padEnd(11)} ${s.state}/${s.media} booking:${s.ui} still:${s.picture ? 'yes' : 'NO'} blank-frames:${s.blank} film:${s.film} t=${s.time}${s.playing ? ' playing' : ''} | ${s.buttons.map((b) => `${b.label} ${b.w}x${b.h} top ${b.y} bottom ${b.bottom}`).join(' ; ') || 'NO BUTTONS'}`)
}
