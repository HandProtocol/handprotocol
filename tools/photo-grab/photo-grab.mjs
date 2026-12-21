#!/usr/bin/env node
// photo-grab: save every photo from a website at full size, with its original date,
// plus privacy-clean copies. Runs entirely on this machine.
import { parseArgs } from 'node:util'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { openBrowser, scrapeSite } from './lib/browser.mjs'
import { buildGroups, saveAll, writeReports, insideGitRepo } from './lib/output.mjs'

const HELP = `photo-grab <url> [more urls] [options]

Saves every photo on a site at the biggest size it can find, named and dated by
when each photo was taken, with privacy-clean copies alongside.

  --out DIR          where to save (default ~/Pictures/photo-grab/<site>_<date>)
  --pages N          most pages to visit per site (default 20; 1 = just this page)
  --depth N          how many links deep to follow (default 2)
  --no-click         don't open thumbnails (faster; misses click-to-enlarge photos)
  --max-clicks N     most thumbnails to open per page (default 120)
  --min PX           skip images whose longest side is under PX (default 300; 0 keeps all)
  --svg              keep SVG images (logos, icons); skipped by default
  --no-originals     save only the clean copies
  --no-clean         save only the untouched originals
  --headful          show the browser window while it works
  --allow-git        allow saving inside a git repository (off: photos of people
                     do not belong in a repo, least of all a public one)
  -h, --help         this help

Output: originals/ (exact files), clean/ (location, names, serials, comments and
hidden thumbnails removed; date taken, orientation and colour kept), report.md,
manifest.json and index.html (a contact sheet). Files are private to your user.`

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      pages: { type: 'string', default: '20' },
      depth: { type: 'string', default: '2' },
      'no-click': { type: 'boolean', default: false },
      'max-clicks': { type: 'string', default: '120' },
      min: { type: 'string', default: '300' },
      svg: { type: 'boolean', default: false },
      'no-originals': { type: 'boolean', default: false },
      'no-clean': { type: 'boolean', default: false },
      headful: { type: 'boolean', default: false },
      'allow-git': { type: 'boolean', default: false },
      quiet: { type: 'boolean', short: 'q', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help || !positionals.length) { console.log(HELP); process.exit(values.help ? 0 : 1) }
  if (values['no-originals'] && values['no-clean']) { console.error('Nothing to save: --no-originals and --no-clean together.'); process.exit(1) }
  const num = (k) => { const n = Number(values[k]); if (!Number.isFinite(n) || n < 0) { console.error(`--${k} must be a number`); process.exit(1) } return n }
  return run(positionals, {
    out: values.out,
    maxPages: Math.max(1, num('pages')),
    maxDepth: num('depth'),
    click: !values['no-click'],
    maxClicks: num('max-clicks'),
    minSize: num('min'),
    includeSvg: values.svg,
    keepOriginals: !values['no-originals'],
    keepClean: !values['no-clean'],
    headful: values.headful,
    allowGit: values['allow-git'],
    log: values.quiet ? () => {} : (m) => console.log(m),
  })
}

const stamp = () => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`
}

export async function run(urls, opts) {
  const results = []
  for (let raw of urls) {
    if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`
    let start
    try { start = new URL(raw) } catch { console.error(`Not a web address: ${raw}`); process.exitCode = 1; continue }
    const site = start.hostname.replace(/^www\./, '')
    const outDir = resolve(opts.out ? (urls.length > 1 ? join(opts.out, site) : opts.out) : join(homedir(), 'Pictures', 'photo-grab', `${site}_${stamp()}`))
    if (!opts.allowGit && insideGitRepo(outDir)) {
      console.error(`Refusing to save into a git repository: ${outDir}\nPick a folder outside it with --out, or pass --allow-git.`)
      process.exitCode = 1
      continue
    }
    opts.log(`${site}`)
    const { browser, context } = await openBrowser({ headful: opts.headful })
    let scraped
    try {
      scraped = await scrapeSite(context, start.href, opts)
    } finally {
      await browser.close().catch(() => {})
    }
    const groups = buildGroups(scraped.found, scraped.net)
    opts.log(`  ${groups.length} distinct images seen on ${scraped.pages.length} page${scraped.pages.length === 1 ? '' : 's'}; downloading the best version of each`)
    const { photos, skipped } = await saveAll(groups, { ...opts, outDir })
    writeReports(outDir, {
      site,
      start_url: start.href,
      finished: new Date().toISOString(),
      finished_local: new Date().toLocaleString(),
      pages: scraped.pages,
      keepOriginals: opts.keepOriginals,
      keepClean: opts.keepClean,
    }, photos, skipped)
    const priv = photos.filter((p) => p.private_data_found.length).length
    opts.log(`  done: ${photos.length} photos, ${skipped.length} skipped${priv ? `, ${priv} carried private data (clean/ has it removed)` : ''}`)
    opts.log(`  ${outDir}/index.html`)
    results.push({ outDir, photos, skipped, pages: scraped.pages })
  }
  return results
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('photo-grab.mjs')) {
  main().catch((e) => { console.error(e.stack || e.message); process.exit(1) })
}
