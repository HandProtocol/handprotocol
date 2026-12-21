// Privacy-clean copies: drop location, names, serials, comments, edit history and embedded
// thumbnails, while keeping what a photo needs to look and sort right: date taken,
// orientation and colour profile. Pixel data is copied byte for byte, never re-encoded.
import { crc32 } from 'node:zlib'
import { jpegSegments, pngChunks, webpChunks, sniff } from './meta.mjs'
import { writeTiff, TAG } from './tiff.mjs'

const pad = (n) => String(n).padStart(2, '0')
export function exifDateString(date) {
  return `${date.getFullYear()}:${pad(date.getMonth() + 1)}:${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

// Smallest EXIF that keeps the date taken (and its UTC offset) and the orientation.
export function minimalExif(meta) {
  const ifd0 = []
  const exif = []
  if (meta.orientation && meta.orientation !== 1) ifd0.push({ tag: TAG.Orientation, type: 3, value: [meta.orientation] })
  if (meta.taken?.date) {
    const raw = /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(meta.taken.raw || '') ? meta.taken.raw : exifDateString(meta.taken.date)
    exif.push({ tag: TAG.DateTimeOriginal, type: 2, value: raw })
    exif.push({ tag: TAG.CreateDate, type: 2, value: raw })
    if (meta.taken.offset) exif.push({ tag: TAG.OffsetTimeOriginal, type: 2, value: meta.taken.offset })
  }
  if (!ifd0.length && !exif.length) return null
  return writeTiff({ ifd0, exif })
}

function segment(marker, payload) {
  const head = Buffer.alloc(4)
  head[0] = 0xff; head[1] = marker; head.writeUInt16BE(payload.length + 2, 2)
  return Buffer.concat([head, payload])
}

export function cleanJpeg(buf, meta) {
  const segs = jpegSegments(buf)
  const exif = minimalExif(meta)
  const exifSeg = exif ? segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exif])) : null
  const isJfif = (s) => s?.marker === 0xe0 && s.data.toString('latin1', 0, 5) === 'JFIF\0'
  const parts = [buf.subarray(0, 2)]
  // EXIF goes right after SOI, or right after the JFIF header when there is one.
  if (exifSeg && !isJfif(segs[0])) parts.push(exifSeg)
  for (const [i, s] of segs.entries()) {
    const m = s.marker
    if (m === 0xda) { parts.push(buf.subarray(s.start)); break }
    const tag = s.data.toString('latin1', 0, 14)
    const keep =
      isJfif(s) || // JFIF header (not JFXX thumbnails)
      (m === 0xe2 && tag.startsWith('ICC_PROFILE\0')) || // colour profile
      (m === 0xee && tag.startsWith('Adobe')) || // colour transform flag
      m < 0xe0 || (m > 0xef && m !== 0xfe) // tables, frame header, restart intervals
    if (keep) parts.push(buf.subarray(s.start, s.end))
    if (i === 0 && isJfif(s) && exifSeg) parts.push(exifSeg)
  }
  return Buffer.concat(parts)
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([len, body, crc])
}

export function cleanPng(buf, meta) {
  const drop = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf'])
  const exif = minimalExif({ ...meta, orientation: null })
  const parts = [buf.subarray(0, 8)]
  let placed = false
  for (const c of pngChunks(buf)) {
    if (c.type === 'IDAT' && !placed) { if (exif) parts.push(pngChunk('eXIf', exif)); placed = true }
    if (!drop.has(c.type)) parts.push(buf.subarray(c.start, c.end))
  }
  return Buffer.concat(parts)
}

function webpChunk(type, data) {
  const head = Buffer.alloc(8)
  head.write(type, 0, 'latin1'); head.writeUInt32LE(data.length, 4)
  return Buffer.concat([head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)])
}

export function cleanWebp(buf, meta) {
  const chunks = webpChunks(buf)
  const vp8x = chunks.find((c) => c.type === 'VP8X')
  if (!vp8x) return buf // simple WebP: no room for metadata, nothing to strip
  const exif = minimalExif(meta)
  const parts = []
  for (const c of chunks) {
    if (c.type === 'EXIF' || c.type === 'XMP ') continue
    if (c.type === 'VP8X') {
      const d = Buffer.from(c.data)
      d[0] = (d[0] & ~0x0c) | (exif ? 0x08 : 0) // clear XMP + EXIF flags, set EXIF if we write one
      parts.push(webpChunk('VP8X', d))
    } else parts.push(buf.subarray(c.start, c.end))
  }
  if (exif) parts.push(webpChunk('EXIF', exif))
  const body = Buffer.concat(parts)
  const head = Buffer.alloc(12)
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(body.length + 4, 4); head.write('WEBP', 8, 'latin1')
  return Buffer.concat([head, body])
}

export function cleanSvg(buf) {
  const text = buf
    .toString('utf8')
    .replace(/<metadata[\s\S]*?<\/metadata>/gi, '')
    .replace(/\s(?:inkscape:export-filename|inkscape:export-xdpi|inkscape:export-ydpi|sodipodi:docname)\s*=\s*"[^"]*"/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
  return Buffer.from(text, 'utf8')
}

// Returns { buf, cleaned: true } or { buf: null, cleaned: false, reason } when the format
// is one we cannot safely clean (the clean folder then leaves that photo out).
export function cleanImage(buf, meta) {
  const format = meta?.format || sniff(buf)
  if (format === 'jpeg') return { buf: cleanJpeg(buf, meta), cleaned: true }
  if (format === 'png') return { buf: cleanPng(buf, meta), cleaned: true }
  if (format === 'webp') return { buf: cleanWebp(buf, meta), cleaned: true }
  if (format === 'svg') return { buf: cleanSvg(buf), cleaned: true }
  if (format === 'bmp') return { buf, cleaned: true } // BMP has no metadata fields
  return { buf: null, cleaned: false, reason: `${format || 'unknown'} files are not cleaned yet` }
}
