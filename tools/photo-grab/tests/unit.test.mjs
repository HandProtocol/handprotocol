import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readTiff, writeTiff, TAG } from '../lib/tiff.mjs'
import { readMeta, sniff, dimensions, jpegSegments, parseExifDate, pngChunks, webpChunks } from '../lib/meta.mjs'
import { cleanImage, cleanSvg } from '../lib/clean.mjs'
import { originalCandidates, canonicalKey } from '../lib/originals.mjs'
import { buildGroups, candidateOrder, baseName } from '../lib/output.mjs'
import { isTracker } from '../lib/browser.mjs'
import { fixture, jpegWithExif, pngWithMeta, webpWithMeta, decodesWithPillow } from './helpers.mjs'

const TAKEN = new Date('2021-06-15T14:30:00-05:00')

test('TIFF writer output reads back', () => {
  const t = writeTiff({
    ifd0: [{ tag: TAG.Orientation, type: 3, value: [6] }],
    exif: [{ tag: TAG.DateTimeOriginal, type: 2, value: '2020:02:03 04:05:06' }],
    gps: [{ tag: TAG.GPSLatitude, type: 5, value: [[1, 2], [3, 4], [5, 6]] }],
  })
  const r = readTiff(t)
  assert.deepEqual(r.ifd0.get(TAG.Orientation).value, [6])
  assert.equal(r.exif.get(TAG.DateTimeOriginal).value, '2020:02:03 04:05:06')
  assert.deepEqual(r.gps.get(TAG.GPSLatitude).value, [[1, 2], [3, 4], [5, 6]])
  assert.equal(r.hasThumbnail, false)
})

test('parseExifDate honours the UTC offset when there is one', () => {
  assert.equal(parseExifDate('2021:06:15 14:30:00', '-05:00').toISOString(), '2021-06-15T19:30:00.000Z')
  const local = parseExifDate('2021:06:15 14:30:00')
  assert.equal(local.getHours(), 14)
  assert.equal(parseExifDate('0000:00:00 00:00:00'), null)
  assert.equal(parseExifDate('garbage'), null)
})

test('sniff and dimensions for each format', () => {
  assert.equal(sniff(fixture('base.jpg')), 'jpeg')
  assert.deepEqual(dimensions(fixture('base.jpg')), { width: 640, height: 480 })
  assert.deepEqual(dimensions(fixture('base.png')), { width: 400, height: 300 })
  assert.deepEqual(dimensions(fixture('base.webp')), { width: 400, height: 300 })
  assert.deepEqual(dimensions(fixture('base-exif.webp')), { width: 400, height: 300 })
  assert.equal(sniff(Buffer.from('<?xml version="1.0"?><svg viewBox="0 0 10 20"></svg>')), 'svg')
  assert.equal(sniff(Buffer.from('<!doctype html><html><body>404</body></html>')), null)
})

test('JPEG: finds the date taken and every kind of private data', () => {
  const m = readMeta(jpegWithExif(fixture('base.jpg')))
  assert.equal(m.taken.date.toISOString(), TAKEN.toISOString())
  assert.equal(m.taken.source, 'exif date taken')
  assert.equal(m.orientation, 6)
  for (const f of ['GPS location', 'camera serial number', 'camera owner name', 'artist name', 'maker notes (can hold serial numbers)', 'comment', 'place names']) {
    assert.ok(m.findings.includes(f), `missing finding: ${f} in ${m.findings.join(' | ')}`)
  }
  assert.ok(m.findings.some((f) => f.startsWith('IPTC')))
})

test('JPEG clean: private data gone, date + orientation kept, pixels untouched', () => {
  const dirty = jpegWithExif(fixture('base.jpg'))
  const { buf, cleaned } = cleanImage(dirty, readMeta(dirty))
  assert.ok(cleaned)
  const m = readMeta(buf)
  assert.deepEqual(m.findings, [])
  assert.equal(m.taken.date.toISOString(), TAKEN.toISOString())
  assert.equal(m.taken.offset, '-05:00')
  assert.equal(m.orientation, 6)
  const scan = (b) => b.subarray(jpegSegments(b).find((s) => s.marker === 0xda).start)
  assert.ok(scan(buf).equals(scan(dirty)), 'scan data must be byte-identical')
  assert.ok(!buf.includes(Buffer.from('Jane Private')))
  assert.ok(!buf.includes(Buffer.from('Secret Lane')))
  const size = decodesWithPillow(buf)
  if (size !== null) assert.equal(size, '640 480')
})

test('JPEG clean with no date leaves no EXIF at all', () => {
  const dirty = jpegWithExif(fixture('base.jpg'), { taken: null, offset: null, orientation: 1 })
  const { buf } = cleanImage(dirty, readMeta(dirty))
  assert.ok(!jpegSegments(buf).some((s) => s.marker === 0xe1))
})

test('PNG clean: text and EXIF private data gone, date kept, still decodes', () => {
  const dirty = pngWithMeta(fixture('base.png'))
  const before = readMeta(dirty)
  assert.ok(before.findings.includes('GPS location'))
  assert.ok(before.findings.includes('text field "Author"'))
  const { buf } = cleanImage(dirty, before)
  const after = readMeta(buf)
  assert.deepEqual(after.findings, [])
  assert.equal(after.taken.date.toISOString(), TAKEN.toISOString())
  assert.ok(pngChunks(buf).findIndex((c) => c.type === 'eXIf') < pngChunks(buf).findIndex((c) => c.type === 'IDAT'))
  const size = decodesWithPillow(buf)
  if (size !== null) assert.equal(size, '400 300')
})

test('WebP clean: EXIF + XMP private data gone, date kept, still decodes', () => {
  const dirty = webpWithMeta(fixture('base-exif.webp'))
  const before = readMeta(dirty)
  assert.ok(before.findings.includes('GPS location'))
  assert.ok(before.findings.includes('place names'))
  const { buf } = cleanImage(dirty, before)
  const after = readMeta(buf)
  assert.deepEqual(after.findings, [])
  assert.equal(after.taken.date.toISOString(), TAKEN.toISOString())
  assert.ok(!webpChunks(buf).some((c) => c.type === 'XMP '))
  assert.equal(buf.readUInt32LE(4), buf.length - 8)
  const size = decodesWithPillow(buf)
  if (size !== null) assert.equal(size, '400 300')
})

test('SVG clean drops metadata and editor paths', () => {
  const svg = Buffer.from('<svg viewBox="0 0 1 1" sodipodi:docname="logo.svg" inkscape:export-filename="/home/jane/logo.png"><metadata><rdf:RDF>Jane</rdf:RDF></metadata><!-- note --><rect/></svg>')
  const out = cleanSvg(svg).toString()
  assert.ok(!out.includes('Jane') && !out.includes('/home/jane') && !out.includes('note'))
  assert.ok(out.includes('<rect/>'))
})

test('original-size URL rules for common site builders', () => {
  const first = (u) => originalCandidates(u)[0]
  assert.equal(first('https://static.wixstatic.com/media/abc_123~mv2.jpg/v1/fill/w_400,h_300,al_c,q_80/abc_123~mv2.jpg'), 'https://static.wixstatic.com/media/abc_123~mv2.jpg')
  assert.equal(first('https://images.squarespace-cdn.com/content/v1/5f/abc/photo.jpg?format=500w'), 'https://images.squarespace-cdn.com/content/v1/5f/abc/photo.jpg?format=original')
  assert.equal(first('https://cdn.shopify.com/s/files/1/0/products/shirt_400x.jpg?v=42&width=400'), 'https://cdn.shopify.com/s/files/1/0/products/shirt.jpg?v=42')
  assert.equal(first('https://example.com/wp-content/uploads/2020/05/team-300x200.jpg'), 'https://example.com/wp-content/uploads/2020/05/team.jpg')
  assert.equal(first('https://example.com/wp-content/uploads/2020/05/team-scaled.jpg'), 'https://example.com/wp-content/uploads/2020/05/team.jpg')
  assert.equal(first('https://i0.wp.com/example.com/wp-content/uploads/a-1024x768.jpg?resize=300,200'), 'https://example.com/wp-content/uploads/a.jpg')
  assert.equal(first('https://res.cloudinary.com/demo/image/upload/c_fill,w_300,h_200/v1580/sample.jpg'), 'https://res.cloudinary.com/demo/image/upload/v1580/sample.jpg')
  assert.equal(first('https://lh3.googleusercontent.com/abcDEF=w400-h300-c'), 'https://lh3.googleusercontent.com/abcDEF=s0')
  assert.equal(first('https://1.bp.blogspot.com/-x/AAA/s400/pic.jpg'), 'https://1.bp.blogspot.com/-x/AAA/s0/pic.jpg')
  assert.equal(first('https://site.com/_next/image?url=%2Fphotos%2Fa.jpg&w=640&q=75'), 'https://site.com/photos/a.jpg')
  assert.equal(first('https://img1.wsimg.com/isteam/ip/abc/photo.jpg/:/rs=w:400,h:300'), 'https://img1.wsimg.com/isteam/ip/abc/photo.jpg')
  assert.equal(first('https://cdn.example.com/a.jpg?w=400&h=300&v=2'), 'https://cdn.example.com/a.jpg?v=2')
  const plain = originalCandidates('https://example.com/a.jpg')
  assert.deepEqual(plain, ['https://example.com/a.jpg'])
})

test('every size of one picture shares a key', () => {
  const a = canonicalKey('https://static.wixstatic.com/media/abc~mv2.jpg/v1/fill/w_400,h_300/abc~mv2.jpg')
  const b = canonicalKey('https://static.wixstatic.com/media/abc~mv2.jpg/v1/fill/w_1600,h_1200/abc~mv2.jpg')
  assert.equal(a, b)
  assert.equal(canonicalKey('https://images.squarespace-cdn.com/x/p.jpg?format=100w'), canonicalKey('https://images.squarespace-cdn.com/x/p.jpg?format=2500w'))
  assert.notEqual(canonicalKey('https://example.com/a.jpg'), canonicalKey('https://example.com/b.jpg'))
})

test('a thumbnail linked to its full-size file is folded into the full one', () => {
  const groups = buildGroups([
    { url: 'https://s.com/thumbs/a-small.jpg', kind: 'img', page: 'https://s.com/', alt: 'Maria at the garden' },
    { url: 'https://s.com/full/a.jpg', kind: 'link', page: 'https://s.com/', thumbOf: ['https://s.com/thumbs/a-small.jpg'] },
    { url: 'https://s.com/b-400.jpg', kind: 'srcset', width: 400, page: 'https://s.com/' },
  ], [{ url: 'https://s.com/thumbs/a-small.jpg', page: 'https://s.com/', size: 900 }])
  const keys = groups.map((g) => g.key).sort()
  assert.deepEqual(keys, ['s.com/b-400.jpg', 's.com/full/a.jpg'])
  const full = groups.find((g) => g.key === 's.com/full/a.jpg')
  assert.ok(full.alts.has('Maria at the garden'))
  assert.deepEqual(candidateOrder(full), ['https://s.com/full/a.jpg', 'https://s.com/thumbs/a-small.jpg'])
})

test('candidate order: original guess, then biggest served size', () => {
  const [g] = buildGroups([
    { url: 'https://static.wixstatic.com/media/x~mv2.jpg/v1/fill/w_400,h_300/x~mv2.jpg', kind: 'srcset', width: 400, page: 'p' },
    { url: 'https://static.wixstatic.com/media/x~mv2.jpg/v1/fill/w_1600,h_1200/x~mv2.jpg', kind: 'srcset', width: 1600, page: 'p' },
  ])
  const order = candidateOrder(g)
  assert.equal(order[0], 'https://static.wixstatic.com/media/x~mv2.jpg')
  assert.match(order[1], /w_1600/)
})

test('file names come from the photo, not the CDN noise', () => {
  assert.equal(baseName('https://static.wixstatic.com/media/abc_123~mv2.jpg', 'f'.repeat(64)), 'abc_123')
  assert.equal(baseName('https://example.com/photos/Maria%20%26%20Ana.JPG', 'f'.repeat(64)), 'Maria-Ana')
  assert.equal(baseName('https://example.com/garden/image.jpg', 'f'.repeat(64)), 'garden')
  assert.equal(baseName('https://example.com/', 'abcdef0123456789'), 'abcdef0123')
})

test('tracker blocklist', () => {
  assert.ok(isTracker('https://www.google-analytics.com/g/collect?v=2'))
  assert.ok(isTracker('https://www.facebook.com/tr?id=1'))
  assert.ok(isTracker('https://frog.wix.com/bolt'))
  assert.ok(!isTracker('https://static.wixstatic.com/media/a.jpg'))
  assert.ok(!isTracker('https://example.com/analytics-team.jpg'))
})
