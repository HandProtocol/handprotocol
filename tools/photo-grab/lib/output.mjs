// Group what the browser found, download the best version of each picture, and write
// originals/ (untouched bytes), clean/ (privacy-stripped), manifest.json, report.md and
// index.html. Every file gets the photo's own date as its modified time.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync, utimesSync, chmodSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { canonicalKey, originalCandidates } from './originals.mjs'
import { readMeta, sniff, EXT } from './meta.mjs'
import { cleanImage } from './clean.mjs'
import { USER_AGENT } from './browser.mjs'

const RANK = { link: 0, 'data-attr': 1, srcset: 2, img: 3, network: 4, 'css-bg': 5, poster: 5, noscript: 6, 'svg-image': 6, jsonld: 7, meta: 8 }

export function buildGroups(found, net = []) {
  const groups = new Map()
  const superseded = new Set()
  const get = (url) => {
    const key = canonicalKey(url)
    if (!groups.has(key)) groups.set(key, { key, urls: new Map(), pages: new Set(), alts: new Set(), kinds: new Set(), fallbacks: [] })
    return groups.get(key)
  }
  const note = (g, url, kind, width = 0, size = 0) => {
    const u = g.urls.get(url) || { url, width: 0, size: 0, rank: 99 }
    u.width = Math.max(u.width, width || 0)
    u.size = Math.max(u.size, size || 0)
    u.rank = Math.min(u.rank, RANK[kind] ?? 9)
    g.urls.set(url, u)
    g.kinds.add(kind)
  }
  for (const f of found) {
    const g = get(f.url)
    note(g, f.url, f.kind, f.width)
    g.pages.add(f.page)
    if (f.alt) g.alts.add(f.alt.trim())
    if (f.kind === 'link' && f.thumbOf) {
      for (const t of f.thumbOf) {
        const tk = canonicalKey(t)
        if (tk !== g.key) { superseded.add(tk); if (!g.fallbacks.includes(t)) g.fallbacks.push(t) }
      }
    }
  }
  for (const n of net) {
    const g = get(n.url)
    note(g, n.url, 'network', 0, n.size)
    g.pages.add(n.page)
  }
  // A thumbnail wrapped in a link to its full-size file is the same photo: keep the full one.
  for (const k of superseded) {
    const g = groups.get(k)
    if (g && !g.kinds.has('link')) {
      for (const owner of groups.values()) {
        if (owner.fallbacks.some((t) => canonicalKey(t) === k)) { for (const a of g.alts) owner.alts.add(a); for (const p of g.pages) owner.pages.add(p) }
      }
      groups.delete(k)
    }
  }
  return [...groups.values()]
}

// Best-first URLs to try for one group.
export function candidateOrder(group) {
  const observed = [...group.urls.values()].sort((a, b) => a.rank - b.rank || b.width - a.width || b.size - a.size)
  const seen = new Set()
  const order = []
  const add = (u) => { if (u && !seen.has(u)) { seen.add(u); order.push(u) } }
  for (const o of observed) for (const c of originalCandidates(o.url)) if (!group.urls.has(c)) add(c)
  for (const o of observed) add(o.url)
  for (const f of group.fallbacks) add(f)
  return order
}

async function fetchImage(url, referer) {
  const res = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8', ...(referer ? { referer } : {}) },
    redirect: 'follow',
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const len = Number(res.headers.get('content-length') || 0)
  if (len > 80 * 1024 * 1024) throw new Error('over 80 MB')
  const buf = Buffer.from(await res.arrayBuffer())
  const format = sniff(buf)
  if (!format) throw new Error('not an image')
  const lm = res.headers.get('last-modified')
  const lastModified = lm && !isNaN(new Date(lm)) ? new Date(lm) : null
  return { buf, format, finalUrl: res.url || url, lastModified }
}

const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export function baseName(url, hash) {
  let last = ''
  try {
    const u = new URL(url)
    const segs = u.pathname.split('/').filter(Boolean)
    last = decodeURIComponent(segs.at(-1) || '')
    if (/^(image|img|photo|picture|original|full|large|download|index|media|file)(\.\w+)?$/i.test(last) && segs.length > 1) {
      last = decodeURIComponent(segs.at(-2))
    }
  } catch { /* use hash */ }
  const stem = last
    .replace(/\.(jpe?g|png|webp|gif|avif|heic|heif|bmp|svg|tiff?)$/i, '')
    .replace(/~mv2$/, '')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60)
  return stem || hash.slice(0, 10)
}

export function insideGitRepo(dir) {
  let d = resolve(dir)
  while (!existsSync(d) && dirname(d) !== d) d = dirname(d)
  try {
    return execFileSync('git', ['-C', d, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true'
  } catch {
    return false
  }
}

async function pool(items, n, fn) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k) }
  }))
}

function writePrivate(path, data, date) {
  writeFileSync(path, data, { mode: 0o600 })
  chmodSync(path, 0o600)
  if (date) utimesSync(path, date, date)
}

export async function saveAll(groups, opts) {
  const { outDir, minSize = 300, keepOriginals = true, keepClean = true, includeSvg = false, log = () => {} } = opts
  mkdirSync(outDir, { recursive: true, mode: 0o700 })
  chmodSync(outDir, 0o700)
  const origDir = join(outDir, 'originals')
  const cleanDir = join(outDir, 'clean')
  if (keepOriginals) mkdirSync(origDir, { recursive: true, mode: 0o700 })
  if (keepClean) mkdirSync(cleanDir, { recursive: true, mode: 0o700 })

  const photos = []
  const skipped = []
  const hashes = new Map()
  const names = new Set()

  await pool(groups, 4, async (g) => {
    const referer = [...g.pages][0]
    let got = null
    const errors = []
    for (const url of candidateOrder(g)) {
      try { got = await fetchImage(url, referer); got.tried = url; break } catch (e) { errors.push(`${url}: ${e.message}`) }
    }
    if (!got) { skipped.push({ key: g.key, reason: 'download failed', detail: errors.slice(0, 3) }); return }
    if (got.format === 'svg' && !includeSvg) { skipped.push({ key: g.key, reason: 'svg (use --svg to keep)' }); return }
    const meta = readMeta(got.buf)
    const longest = Math.max(meta.width || 0, meta.height || 0)
    if (got.format !== 'svg' && longest && longest < minSize) { skipped.push({ key: g.key, reason: `small (${meta.width}x${meta.height})` }); return }
    const sha256 = createHash('sha256').update(got.buf).digest('hex')
    if (hashes.has(sha256)) { hashes.get(sha256).pages.push(...g.pages); return }

    const date = meta.taken?.date || got.lastModified || null
    const dateSource = meta.taken?.date ? meta.taken.source : got.lastModified ? 'server upload date (Last-Modified)' : null
    let name = `${date ? ymd(date) : 'undated'}_${baseName(got.finalUrl, sha256)}`
    const ext = EXT[got.format] || 'img'
    let unique = name
    for (let n = 2; names.has(`${unique}.${ext}`); n++) unique = `${name}-${n}`
    name = `${unique}.${ext}`
    names.add(name)

    const entry = {
      file: keepOriginals ? `originals/${name}` : null,
      clean_file: null,
      source_url: got.finalUrl,
      found_on: [...g.pages],
      found_as: [...g.kinds],
      alt: [...g.alts].filter(Boolean),
      format: got.format,
      width: meta.width,
      height: meta.height,
      bytes: got.buf.length,
      sha256,
      date: date ? date.toISOString() : null,
      date_source: dateSource,
      date_taken_raw: meta.taken?.raw || null,
      server_last_modified: got.lastModified ? got.lastModified.toISOString() : null,
      private_data_found: meta.findings,
      cleaned: false,
      clean_note: null,
      pages: [...g.pages],
    }
    hashes.set(sha256, entry)
    if (keepOriginals) writePrivate(join(origDir, name), got.buf, date)
    if (keepClean) {
      const c = cleanImage(got.buf, meta)
      if (c.cleaned) {
        writePrivate(join(cleanDir, name), c.buf, date)
        entry.clean_file = `clean/${name}`
        entry.cleaned = true
      } else entry.clean_note = c.reason
    }
    photos.push(entry)
    log(`    saved ${name}${meta.findings.length ? `  (private data: ${meta.findings.length})` : ''}`)
  })
  for (const p of photos) { p.found_on = [...new Set(p.pages)]; delete p.pages }
  photos.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.file?.localeCompare(b.file || ''))
  return { photos, skipped }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

export function writeReports(outDir, run, photos, skipped) {
  const manifest = { tool: 'photo-grab', ...run, photos, skipped }
  writePrivate(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2))

  const withPrivate = photos.filter((p) => p.private_data_found.length)
  const gps = photos.filter((p) => p.private_data_found.includes('GPS location'))
  const dated = photos.filter((p) => p.date_source && !p.date_source.startsWith('server'))
  const notCleaned = photos.filter((p) => p.clean_note)
  const lines = [
    `# photo-grab: ${run.site}`,
    '',
    `Run ${run.finished_local}. ${run.pages.length} page${run.pages.length === 1 ? '' : 's'} visited, ${photos.length} photo${photos.length === 1 ? '' : 's'} saved, ${skipped.length} skipped.`,
    '',
    '## Dates',
    '',
    `- ${dated.length} photo${dated.length === 1 ? ' carries its' : 's carry their'} own date taken (EXIF/XMP). The file name and modified time use it.`,
    `- ${photos.length - dated.length - photos.filter((p) => !p.date).length} use the date the site's server says the file was uploaded.`,
    `- ${photos.filter((p) => !p.date).length} have no date at all and are named \`undated_…\`.`,
    '',
    '## Privacy',
    '',
    `- ${withPrivate.length} photo${withPrivate.length === 1 ? '' : 's'} carried private data; ${gps.length} had a GPS location.`,
    run.keepClean ? '- `clean/` has copies with that data removed (date taken, orientation and colour kept). Share or publish from `clean/`.' : '- No clean copies were made (--no-clean).',
    run.keepOriginals ? '- `originals/` holds the files exactly as the site served them, private data included. Keep that folder to yourself.' : '- Originals were not kept (--no-originals).',
    '- Files and folders are readable only by your user account. The browser used a fresh profile with no cookies or logins, and analytics trackers were blocked.',
    ...(notCleaned.length ? ['', `Not cleaned (left out of clean/): ${notCleaned.map((p) => `\`${p.file}\` (${p.clean_note})`).join(', ')}`] : []),
    '',
    ...(withPrivate.length ? ['| Photo | Private data found |', '|---|---|', ...withPrivate.map((p) => `| ${p.file || p.clean_file} | ${p.private_data_found.join('; ')} |`), ''] : []),
    '## Pages visited',
    '',
    ...run.pages.map((p) => `- ${p}`),
    '',
  ]
  writePrivate(join(outDir, 'report.md'), lines.join('\n'))

  const cards = photos.map((p) => {
    const src = p.clean_file || p.file
    const flag = p.private_data_found.length ? `<span class="flag" title="${esc(p.private_data_found.join('; '))}">private data removed in clean/</span>` : ''
    return `<figure><a href="${esc(src)}"><img loading="lazy" src="${esc(src)}" alt="${esc(p.alt[0] || '')}"></a>
<figcaption><b>${esc(p.date ? p.date.slice(0, 10) : 'undated')}</b> · ${esc(p.width)}×${esc(p.height)} · ${esc(p.format)}${flag}<br><span class="src">${esc(p.date_source || 'no date')}</span></figcaption></figure>`
  })
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>photo-grab · ${esc(run.site)}</title>
<style>
:root{color-scheme:dark;font:14px/1.4 system-ui,sans-serif;background:#111;color:#ddd}
body{margin:0;padding:24px}h1{font-size:18px;margin:0 0 4px}p{margin:0 0 20px;color:#999}
main{columns:280px;column-gap:14px}figure{break-inside:avoid;margin:0 0 14px;background:#1b1b1b;border-radius:8px;overflow:hidden}
img{display:block;width:100%;height:auto}figcaption{padding:8px 10px;font-size:12px;color:#aaa}
.flag{display:inline-block;margin-left:6px;padding:0 6px;border-radius:4px;background:#5a3b12;color:#f5c06a}.src{color:#777}
</style></head><body><h1>${esc(run.site)}</h1><p>${photos.length} photos · oldest first · showing ${run.keepClean ? 'clean copies' : 'originals'} · ${esc(run.finished_local)}</p>
<main>${cards.join('\n')}</main></body></html>`
  writePrivate(join(outDir, 'index.html'), html)
}
