// Image format, size, dates and privacy findings, read straight from the bytes.
import { readTiff, TAG } from './tiff.mjs'

export function sniff(buf) {
  if (!buf || buf.length < 12) return null
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg'
  if (buf.readUInt32BE(0) === 0x89504e47) return 'png'
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  if (buf.toString('latin1', 0, 3) === 'GIF') return 'gif'
  if (buf.toString('latin1', 0, 2) === 'BM') return 'bmp'
  if (buf.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buf.toString('latin1', 8, 12)
    if (/avi[fs]/.test(brand)) return 'avif'
    if (/hei[cx]|mif1|msf1|heim|heis/.test(brand)) return 'heic'
  }
  const head = buf.toString('utf8', 0, Math.min(buf.length, 1024)).trimStart()
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'svg'
  return null
}

export const EXT = { jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', bmp: 'bmp', avif: 'avif', heic: 'heic', svg: 'svg' }

// JPEG segments up to (not including) the scan. Each: { marker, start, end, data }
export function jpegSegments(buf) {
  const segs = []
  let p = 2
  while (p + 4 <= buf.length) {
    if (buf[p] !== 0xff) break
    const marker = buf[p + 1]
    if (marker === 0xff) { p++; continue }
    if (marker === 0xda) { segs.push({ marker, start: p, end: buf.length, data: null }); break }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { p += 2; continue }
    const len = buf.readUInt16BE(p + 2)
    const end = p + 2 + len
    if (end > buf.length) break
    segs.push({ marker, start: p, end, data: buf.subarray(p + 4, end) })
    p = end
  }
  return segs
}

export function pngChunks(buf) {
  const chunks = []
  let p = 8
  while (p + 12 <= buf.length) {
    const len = buf.readUInt32BE(p)
    const type = buf.toString('latin1', p + 4, p + 8)
    const end = p + 12 + len
    if (end > buf.length) break
    chunks.push({ type, start: p, end, data: buf.subarray(p + 8, p + 8 + len) })
    p = end
    if (type === 'IEND') break
  }
  return chunks
}

export function webpChunks(buf) {
  const chunks = []
  let p = 12
  while (p + 8 <= buf.length) {
    const type = buf.toString('latin1', p, p + 4)
    const len = buf.readUInt32LE(p + 4)
    const end = p + 8 + len + (len % 2)
    chunks.push({ type, start: p, end: Math.min(end, buf.length), data: buf.subarray(p + 8, Math.min(p + 8 + len, buf.length)) })
    p = end
  }
  return chunks
}

export function dimensions(buf, format = sniff(buf)) {
  try {
    if (format === 'jpeg') {
      for (const s of jpegSegments(buf)) {
        if (s.marker >= 0xc0 && s.marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(s.marker)) {
          return { width: s.data.readUInt16BE(3), height: s.data.readUInt16BE(1) }
        }
      }
    }
    if (format === 'png') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
    if (format === 'gif') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) }
    if (format === 'bmp') return { width: buf.readInt32LE(18), height: Math.abs(buf.readInt32LE(22)) }
    if (format === 'webp') {
      for (const c of webpChunks(buf)) {
        const d = c.data
        if (c.type === 'VP8X') return { width: 1 + d.readUIntLE(4, 3), height: 1 + d.readUIntLE(7, 3) }
        if (c.type === 'VP8 ') return { width: d.readUInt16LE(6) & 0x3fff, height: d.readUInt16LE(8) & 0x3fff }
        if (c.type === 'VP8L') {
          const b = d.readUInt32LE(1)
          return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) }
        }
      }
    }
    if (format === 'avif' || format === 'heic') {
      const i = buf.indexOf('ispe', 0, 'latin1')
      if (i > 0) return { width: buf.readUInt32BE(i + 8), height: buf.readUInt32BE(i + 12) }
    }
    if (format === 'svg') {
      const head = buf.toString('utf8', 0, Math.min(buf.length, 4096))
      const vb = head.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i)
      if (vb) return { width: Math.round(+vb[1]), height: Math.round(+vb[2]) }
    }
  } catch { /* fall through */ }
  return null
}

// "2019:01:02 03:04:05" (+ optional "+02:00") -> Date. Without an offset the camera's
// clock is taken as local time on this machine, which is what photo apps do.
export function parseExifDate(s, offset) {
  const m = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(s || '').trim())
  if (!m || m[1] === '0000') return null
  const [, y, mo, d, h, mi, se] = m.map(Number)
  if (offset && /^[+-]\d{2}:\d{2}$/.test(offset.trim())) {
    const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${offset.trim()}`
    const dt = new Date(iso)
    return isNaN(dt) ? null : dt
  }
  const dt = new Date(y, mo - 1, d, h, mi, se)
  return isNaN(dt) ? null : dt
}

function parseIsoish(s) {
  if (!s) return null
  const dt = new Date(String(s).trim())
  return isNaN(dt) || dt.getFullYear() < 1900 ? null : dt
}

function exifPayloadFromApp1(data) {
  return data.toString('latin1', 0, 6) === 'Exif\0\0' ? data.subarray(6) : null
}

function xmpFromApp1(data) {
  const ns = 'http://ns.adobe.com/xap/1.0/\0'
  return data.toString('latin1', 0, ns.length) === ns ? data.toString('utf8', ns.length) : null
}

const xmpValue = (xmp, name) => {
  const attr = new RegExp(`${name}\\s*=\\s*"([^"]*)"`).exec(xmp)
  if (attr) return attr[1]
  const el = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xmp)
  return el ? el[1] : null
}

// Returns { format, width, height, orientation, taken: {date, source, raw, offset}, findings: [string] }
export function readMeta(buf) {
  const format = sniff(buf)
  const dims = dimensions(buf, format) || {}
  const out = { format, width: dims.width || null, height: dims.height || null, orientation: null, taken: null, findings: [] }
  const tiffs = []
  const xmps = []
  const add = (f) => { if (!out.findings.includes(f)) out.findings.push(f) }

  if (format === 'jpeg') {
    for (const s of jpegSegments(buf)) {
      if (!s.data) continue
      if (s.marker === 0xe1) {
        const t = exifPayloadFromApp1(s.data)
        if (t) tiffs.push(t)
        const x = xmpFromApp1(s.data)
        if (x) xmps.push(x)
        if (s.data.toString('latin1', 0, 34).startsWith('http://ns.adobe.com/xmp/extension/')) add('extended XMP block')
      }
      if (s.marker === 0xed) add('IPTC block (can hold names, captions, places)')
      if (s.marker === 0xfe) add('comment')
      if (s.marker === 0xe2 && s.data.toString('latin1', 0, 4) === 'MPF\0') add('extra embedded images (MPF)')
    }
  } else if (format === 'png') {
    for (const c of pngChunks(buf)) {
      if (c.type === 'eXIf') tiffs.push(c.data)
      if (c.type === 'tEXt' || c.type === 'zTXt' || c.type === 'iTXt') {
        const key = c.data.toString('latin1', 0, Math.max(0, c.data.indexOf(0)))
        if (c.type === 'iTXt' && key === 'XML:com.adobe.xmp') xmps.push(c.data.toString('utf8'))
        else add(`text field "${key}"`)
        if (key === 'Creation Time' && c.type === 'tEXt' && !out.taken) {
          const raw = c.data.toString('latin1', key.length + 1)
          const date = parseExifDate(raw) || parseIsoish(raw)
          if (date) out.taken = { date, source: 'png text', raw }
        }
      }
    }
  } else if (format === 'webp') {
    for (const c of webpChunks(buf)) {
      if (c.type === 'EXIF') tiffs.push(c.data.toString('latin1', 0, 6) === 'Exif\0\0' ? c.data.subarray(6) : c.data)
      if (c.type === 'XMP ') xmps.push(c.data.toString('utf8'))
    }
  } else if (format === 'svg') {
    const text = buf.toString('utf8')
    if (/<metadata[\s>]/i.test(text)) add('SVG metadata block')
    if (/(export-filename|docname)\s*=/i.test(text)) add('editor file names (can show folder paths)')
  }

  for (const t of tiffs) {
    const tiff = readTiff(t)
    if (!tiff) continue
    const { ifd0, exif, gps } = tiff
    const v = (m, tag) => (m.has(tag) ? m.get(tag).value : null)
    if (gps.size) add(gps.has(TAG.GPSLatitude) ? 'GPS location' : 'GPS block')
    if (v(ifd0, TAG.Make) || v(ifd0, TAG.Model)) add(`camera: ${[v(ifd0, TAG.Make), v(ifd0, TAG.Model)].filter(Boolean).join(' ').trim()}`)
    if (v(exif, TAG.BodySerialNumber) || v(exif, TAG.LensSerialNumber)) add('camera serial number')
    if (v(exif, TAG.CameraOwnerName)) add('camera owner name')
    if (v(ifd0, TAG.Artist)) add('artist name')
    if (v(ifd0, TAG.Copyright)) add('copyright text')
    if (exif.has(TAG.MakerNote)) add('maker notes (can hold serial numbers)')
    if (exif.has(TAG.UserComment)) add('user comment')
    if (exif.has(TAG.ImageUniqueID)) add('unique image ID')
    if (tiff.hasThumbnail) add('embedded thumbnail (can show the uncropped original)')
    const orient = v(ifd0, TAG.Orientation)
    if (orient && !out.orientation) out.orientation = orient[0]
    if (!out.taken) {
      for (const [tag, offTag, source] of [
        [TAG.DateTimeOriginal, TAG.OffsetTimeOriginal, 'exif date taken'],
        [TAG.CreateDate, TAG.OffsetTimeDigitized, 'exif date digitized'],
      ]) {
        const raw = v(exif, tag)
        const offset = v(exif, offTag)
        const date = parseExifDate(raw, offset)
        if (date) { out.taken = { date, source, raw, offset: offset || null }; break }
      }
    }
    if (!out.modified) {
      const raw = v(ifd0, TAG.DateTime)
      const date = parseExifDate(raw, v(exif, TAG.OffsetTime))
      if (date) out.modified = { date, source: 'exif date modified', raw }
    }
  }

  for (const x of xmps) {
    add('XMP block (can hold names, places, edit history)')
    if (/GPSLatitude/.test(x)) add('GPS location')
    if (/<dc:creator|photoshop:Credit|photoshop:AuthorsPosition/.test(x)) add('creator name')
    if (/photoshop:(City|State|Country)|Iptc4xmpCore:Location|Iptc4xmpExt:LocationShown/.test(x)) add('place names')
    if (/xmpMM:History|xmpMM:DocumentID/.test(x)) add('edit history / document IDs')
    if (!out.taken) {
      for (const [name, source] of [['exif:DateTimeOriginal', 'xmp date taken'], ['photoshop:DateCreated', 'xmp date created'], ['xmp:CreateDate', 'xmp create date']]) {
        const raw = xmpValue(x, name)
        const date = parseIsoish(raw)
        if (date) {
          const offset = /([+-]\d{2}:\d{2}|Z)$/.exec(raw || '')?.[1]
          out.taken = { date, source, raw, offset: offset === 'Z' ? '+00:00' : offset || null }
          break
        }
      }
    }
  }
  return out
}
