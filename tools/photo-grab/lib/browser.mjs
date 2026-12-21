// Drive a fresh, private Chromium through a site and note every picture on it:
// <img>/srcset, <picture>, lazy-load data attributes, lightbox links, CSS backgrounds
// (incl. ::before/::after), video posters, <noscript> fallbacks, og/JSON-LD images,
// open shadow roots and every iframe, plus anything the browser itself downloads.
// Click mode opens each thumbnail and arrows through the gallery it opens, so
// pictures that only load full-size on click are caught too.
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IMAGE_EXT } from './originals.mjs'

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

// Analytics and ad beacons: blocked so a visit does not report us to third parties.
const TRACKERS = [
  'google-analytics.com', 'googletagmanager.com', 'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'connect.facebook.net', 'facebook.com/tr', 'hotjar.com', 'hotjar.io', 'clarity.ms', 'segment.com', 'segment.io',
  'mixpanel.com', 'amplitude.com', 'analytics.tiktok.com', 'ads.linkedin.com', 'snap.licdn.com', 'bat.bing.com',
  'ads-twitter.com', 'analytics.twitter.com', 'ct.pinterest.com', 'quantserve.com', 'scorecardresearch.com',
  'nr-data.net', 'newrelic.com', 'fullstory.com', 'mouseflow.com', 'crazyegg.com', 'frog.wix.com',
  'stats.wp.com', 'pixel.wp.com', 'sentry.io', 'plausible.io', 'heap.io', 'heapanalytics.com', 'matomo.cloud',
]
export const isTracker = (href) => {
  try {
    const u = new URL(href)
    const s = u.hostname + u.pathname
    return TRACKERS.some((t) => s === t || s.includes(`.${t}`) || s.startsWith(t))
  } catch { return false }
}

export async function loadChromium() {
  const tries = ['playwright', 'playwright-core']
  for (const name of tries) {
    try { return (await import(name)).chromium } catch { /* next */ }
  }
  const paths = [join(homedir(), '.claude/skills/gstack/node_modules/playwright/index.mjs')]
  try {
    const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    paths.push(join(root, 'playwright/index.mjs'))
  } catch { /* npm missing */ }
  for (const p of paths) {
    if (existsSync(p)) return (await import(pathToFileURL(p).href)).chromium
  }
  throw new Error('Playwright not found. Install it once with:  npm i -g playwright && npx playwright install chromium')
}

export async function openBrowser({ headful = false } = {}) {
  const chromium = await loadChromium()
  const sandbox = process.env.PHOTO_GRAB_SANDBOX === '1'
  const browser = await chromium.launch({
    headless: !headful,
    chromiumSandbox: sandbox,
    args: sandbox ? [] : ['--no-sandbox'],
  })
  // A brand-new context: no cookies, logins, history or extensions from your own browser.
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2, // sites hand retina screens their biggest srcset sizes
    locale: 'en-US',
    timezoneId: 'UTC',
    serviceWorkers: 'block',
    acceptDownloads: false,
  })
  await context.route('**/*', (route) => {
    const req = route.request()
    if (isTracker(req.url()) || ['media', 'websocket', 'eventsource'].includes(req.resourceType())) return route.abort()
    return route.continue()
  })
  return { browser, context }
}

// Runs inside the page (and each frame). Must be self-contained.
function collectInPage() {
  const DATA_ATTRS = ['data-src', 'data-srcset', 'data-original', 'data-full', 'data-full-src', 'data-fullsrc', 'data-large',
    'data-large-src', 'data-large_image', 'data-hires', 'data-hi-res', 'data-highres', 'data-zoom', 'data-zoom-image',
    'data-zoom-src', 'data-big', 'data-big-src', 'data-lazy', 'data-lazy-src', 'data-lazy-srcset', 'data-image',
    'data-img', 'data-image-src', 'data-bg', 'data-background', 'data-background-image', 'data-href', 'data-pin-media',
    'data-orig-file', 'data-medium-file', 'data-large-file', 'data-mfp-src', 'data-lightbox', 'data-fancybox-href',
    'data-pswp-src', 'data-thumb', 'data-flickity-lazyload', 'data-lazyload', 'data-echo', 'data-sizes-src']
  const IMG_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp|svg)(\?|#|$)/i
  const out = []
  const base = document.baseURI
  const abs = (u) => { try { return new URL(u.trim(), base).href } catch { return null } }
  const push = (url, kind, extra = {}) => {
    const href = url && abs(url)
    if (href && /^https?:/.test(href)) out.push({ url: href, kind, ...extra })
  }
  const srcset = (s, kind, extra) => {
    if (!s) return
    // HTML srcset parsing: URLs may contain commas (Wix: w_400,h_300), so read a URL up to
    // whitespace, then a descriptor up to the next comma.
    let i = 0
    while (i < s.length) {
      while (i < s.length && /[\s,]/.test(s[i])) i++
      let j = i
      while (j < s.length && !/\s/.test(s[j])) j++
      let u = s.slice(i, j)
      let d = ''
      if (u.endsWith(',')) u = u.replace(/,+$/, '')
      else {
        let k = j
        while (k < s.length && s[k] !== ',') k++
        d = s.slice(j, k).trim()
        j = k
      }
      i = j + 1
      if (!u || u.startsWith('data:')) continue
      const w = /^\d+w$/.test(d) ? parseInt(d) : /^[\d.]+x$/.test(d) ? Math.round(parseFloat(d) * 1000) : 0
      push(u, kind, { ...extra, width: w })
    }
  }
  const cssUrls = (v) => {
    const urls = []
    if (!v || v === 'none') return urls
    for (const m of v.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)) if (!m[2].startsWith('data:')) urls.push(m[2])
    return urls
  }
  const imgLink = (el) => {
    const a = el.closest('a[href]')
    return a && IMG_EXT.test(a.getAttribute('href') || '') ? a.href : null
  }

  function walk(root) {
    for (const el of root.querySelectorAll('*')) {
      const tag = el.tagName
      if (tag === 'IMG') {
        const alt = el.getAttribute('alt') || ''
        const link = imgLink(el)
        const thumbs = [el.currentSrc, el.getAttribute('src')].filter((s) => s && !s.startsWith('data:'))
        if (link) push(link, 'link', { alt, thumbOf: thumbs.map(abs).filter(Boolean) })
        for (const s of thumbs) push(s, 'img', { alt, width: el.naturalWidth || 0 })
        srcset(el.getAttribute('srcset'), 'srcset', { alt })
      } else if (tag === 'SOURCE' && el.parentElement?.tagName === 'PICTURE') {
        srcset(el.getAttribute('srcset') || el.getAttribute('data-srcset'), 'srcset')
      } else if (tag === 'VIDEO' && el.poster) {
        push(el.poster, 'poster')
      } else if (tag === 'IMAGE' || tag === 'image') {
        push(el.getAttribute('href') || el.getAttribute('xlink:href'), 'svg-image')
      } else if (tag === 'A' && IMG_EXT.test(el.getAttribute('href') || '')) {
        push(el.href, 'link')
      } else if (tag === 'NOSCRIPT') {
        for (const m of el.textContent.matchAll(/\s(?:src|data-src)\s*=\s*["']([^"']+)["']/g)) push(m[1], 'noscript')
        for (const m of el.textContent.matchAll(/\ssrcset\s*=\s*["']([^"']+)["']/g)) srcset(m[1], 'noscript')
      } else if (tag === 'META') {
        const p = el.getAttribute('property') || el.getAttribute('name') || ''
        if (/^(og:image(:secure_url)?|twitter:image(:src)?)$/i.test(p)) push(el.content, 'meta')
      } else if (tag === 'LINK') {
        const rel = (el.getAttribute('rel') || '').toLowerCase()
        if (rel === 'image_src' || (rel === 'preload' && el.getAttribute('as') === 'image')) {
          push(el.getAttribute('href'), 'meta')
          srcset(el.getAttribute('imagesrcset'), 'srcset')
        }
      } else if (tag === 'SCRIPT' && el.type === 'application/ld+json') {
        try {
          const visit = (n, key) => {
            if (!n) return
            if (typeof n === 'string') { if (/^(image|contentUrl|thumbnailUrl|logo|photo)$/.test(key)) push(n, 'jsonld'); return }
            if (Array.isArray(n)) return n.forEach((x) => visit(x, key))
            if (typeof n === 'object') for (const [k, v] of Object.entries(n)) visit(v, /^(image|logo|photo)$/.test(key) && k === 'url' ? key : k)
          }
          visit(JSON.parse(el.textContent), '')
        } catch { /* bad JSON-LD */ }
      }
      for (const name of DATA_ATTRS) {
        const v = el.getAttribute(name)
        if (!v || v.startsWith('data:') || v.length > 4000) continue
        if (name.endsWith('srcset')) srcset(v, 'data-attr')
        else if (IMG_EXT.test(v) || /wixstatic|squarespace-cdn|cdn\.shopify|cloudinary|googleusercontent|wsimg/.test(v)) {
          push(v.split(',')[0].trim(), 'data-attr')
        }
      }
      const bgFor = (pseudo) => {
        const cs = getComputedStyle(el, pseudo)
        for (const u of [...cssUrls(cs.backgroundImage), ...cssUrls(cs.maskImage), ...cssUrls(cs.listStyleImage), ...cssUrls(cs.content)]) {
          push(u, 'css-bg', { width: Math.round(el.getBoundingClientRect().width * devicePixelRatio) })
        }
      }
      bgFor(null); bgFor('::before'); bgFor('::after')
      if (el.shadowRoot) walk(el.shadowRoot)
    }
  }
  walk(document)
  return out
}

function linksInPage() {
  return [...document.querySelectorAll('a[href]')].map((a) => a.href)
}

async function autoScroll(page, maxSteps = 60) {
  await page.evaluate(async (maxSteps) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    let last = -1
    let still = 0
    for (let i = 0; i < maxSteps && still < 3; i++) {
      window.scrollBy(0, Math.round(window.innerHeight * 0.85))
      await sleep(250)
      const h = document.documentElement.scrollHeight
      const atBottom = window.scrollY + window.innerHeight >= h - 4
      still = atBottom && h === last ? still + 1 : 0
      last = h
    }
    window.scrollTo(0, 0)
  }, maxSteps).catch(() => {})
}

const settle = (page, ms = 6000) => page.waitForLoadState('networkidle', { timeout: ms }).catch(() => {})

const RISKY = /(cart|checkout|basket|login|log-in|logout|signin|sign-in|signup|register|account|wp-admin|admin|delete|unsubscribe|book-online|booking|subscribe|donate|pay)/i

// Open each thumbnail. If it opens a lightbox, arrow right through the gallery while
// new pictures keep arriving. If it navigates, note it and come back.
async function clickThrough(page, net, { maxClicks, galleryMax, log }) {
  const mark = () => page.evaluate((RISKY) => {
    const risky = new RegExp(RISKY, 'i')
    const seen = new Set()
    let n = 0
    for (const img of document.querySelectorAll('img')) {
      const r = img.getBoundingClientRect()
      const key = img.currentSrc || img.src
      if (!key || seen.has(key) || r.width < 60 || r.height < 60) continue
      if (getComputedStyle(img).visibility === 'hidden') continue
      const a = img.closest('a[href]')
      if (a && risky.test(a.getAttribute('href'))) continue
      if (img.closest('form, button[type=submit], nav, header [role=navigation]')) continue
      seen.add(key)
      img.setAttribute('data-photo-grab', String(n++))
    }
    return n
  }, RISKY.source).catch(() => 0)

  let total = await mark()
  const start = page.url()
  let clicks = 0
  for (let i = 0; i < total && clicks < maxClicks; i++) {
    const loc = page.locator(`img[data-photo-grab="${i}"]`).first()
    if (!(await loc.count().catch(() => 0))) continue
    const before = net.count()
    clicks++
    try {
      await loc.scrollIntoViewIfNeeded({ timeout: 2000 })
      await loc.click({ timeout: 2500 })
    } catch { continue }
    await page.waitForTimeout(900)
    if (page.url() !== start) {
      await settle(page, 4000)
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => page.goto(start, { waitUntil: 'domcontentloaded' }).catch(() => {}))
      await settle(page, 4000)
      total = await mark()
      continue
    }
    if (net.count() > before) {
      // A lightbox opened. Walk the gallery.
      let quiet = 0
      for (let k = 0; k < galleryMax && quiet < 2; k++) {
        const c = net.count()
        await page.keyboard.press('ArrowRight').catch(() => {})
        await page.waitForTimeout(700)
        quiet = net.count() > c ? 0 : quiet + 1
      }
    }
    await page.keyboard.press('Escape').catch(() => {})
    await page.waitForTimeout(200)
    await page.keyboard.press('Escape').catch(() => {})
  }
  if (clicks) log(`    clicked ${clicks} thumbnail${clicks === 1 ? '' : 's'}`)
}

const SKIP_PAGE = /\.(pdf|zip|rar|7z|docx?|xlsx?|pptx?|mp3|mp4|mov|avi|webm|ics|vcf|xml|rss|json|txt)(\?|#|$)/i

function sameSite(a, b) {
  return a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '')
}

// Crawl from startUrl. Returns { found: [{url, kind, page, ...}], pages: [url], net: [{url, page, size}] }
export async function scrapeSite(context, startUrl, opts) {
  const { maxPages = 20, maxDepth = 2, click = true, maxClicks = 120, galleryMax = 60, log = () => {} } = opts
  const start = new URL(startUrl)
  const queue = [{ url: start.href, depth: 0 }]
  const queued = new Set([start.href.replace(/#.*$/, '')])
  const found = []
  const pages = []
  const netHits = []
  let currentPage = start.href

  context.on('response', async (res) => {
    try {
      const req = res.request()
      const ct = res.headers()['content-type'] || ''
      if (req.resourceType() !== 'image' && !ct.startsWith('image/')) return
      if (!res.ok() || res.url().startsWith('data:')) return
      netHits.push({ url: res.url(), page: currentPage, size: Number(res.headers()['content-length'] || 0) })
    } catch { /* response gone */ }
  })
  const net = { count: () => netHits.length }

  const page = await context.newPage()
  page.on('popup', async (p) => {
    // Popups opened by a click: let their pictures load, then close them.
    await p.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {})
    await p.waitForTimeout(1200).catch(() => {})
    await p.close().catch(() => {})
  })
  while (queue.length && pages.length < maxPages) {
    const { url, depth } = queue.shift()
    currentPage = url
    log(`  page ${pages.length + 1}: ${url}`)
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
    } catch (e) {
      log(`    could not open (${e.message.split('\n')[0]})`)
      continue
    }
    pages.push(url)
    await settle(page)
    await autoScroll(page)
    await settle(page, 4000)

    for (const frame of page.frames()) {
      const items = await frame.evaluate(collectInPage).catch(() => [])
      for (const it of items) found.push({ ...it, page: url, frame: frame === page.mainFrame() ? null : frame.url() })
    }
    if (click) await clickThrough(page, net, { maxClicks, galleryMax, log })

    if (depth < maxDepth) {
      const links = await page.evaluate(linksInPage).catch(() => [])
      for (const href of links) {
        let u
        try { u = new URL(href) } catch { continue }
        u.hash = ''
        if (!/^https?:$/.test(u.protocol) || !sameSite(u, start)) continue
        if (SKIP_PAGE.test(u.pathname) || IMAGE_EXT.test(u.pathname) || RISKY.test(u.pathname)) continue
        if (queued.has(u.href)) continue
        queued.add(u.href)
        queue.push({ url: u.href, depth: depth + 1 })
      }
    }
  }
  await page.close().catch(() => {})
  return { found, pages, net: netHits }
}
