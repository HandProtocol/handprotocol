// Minimal TIFF/EXIF reader and writer. No dependencies.
// Reads IFD0, the Exif IFD, the GPS IFD and notes whether IFD1 (embedded thumbnail) exists.
// Writes a small big-endian TIFF with only the tags it is given.

export const TAG = {
  Make: 0x010f, Model: 0x0110, Orientation: 0x0112, Software: 0x0131, DateTime: 0x0132,
  Artist: 0x013b, Copyright: 0x8298, ExifIFD: 0x8769, GPSIFD: 0x8825,
  DateTimeOriginal: 0x9003, CreateDate: 0x9004, OffsetTime: 0x9010, OffsetTimeOriginal: 0x9011,
  OffsetTimeDigitized: 0x9012, MakerNote: 0x927c, UserComment: 0x9286, ImageUniqueID: 0xa420,
  CameraOwnerName: 0xa430, BodySerialNumber: 0xa431, LensSerialNumber: 0xa435,
  GPSLatitude: 0x0002, GPSLongitude: 0x0004,
}

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8 }

export function readTiff(buf) {
  if (!buf || buf.length < 8) return null
  const order = buf.toString('latin1', 0, 2)
  if (order !== 'II' && order !== 'MM') return null
  const le = order === 'II'
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o))
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o))
  const s32 = (o) => (le ? buf.readInt32LE(o) : buf.readInt32BE(o))
  if (u16(2) !== 42) return null
  const seen = new Set()

  function readIfd(off) {
    const tags = new Map()
    if (!off || off + 2 > buf.length || seen.has(off)) return { tags, next: 0 }
    seen.add(off)
    const n = u16(off)
    if (off + 2 + n * 12 + 4 > buf.length) return { tags, next: 0 }
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12
      const tag = u16(e)
      const type = u16(e + 2)
      const count = u32(e + 4)
      const size = (TYPE_SIZE[type] || 1) * count
      const vo = size <= 4 ? e + 8 : u32(e + 8)
      if (vo + size > buf.length) continue
      tags.set(tag, { type, count, value: decode(type, count, vo) })
    }
    return { tags, next: u32(off + 2 + n * 12) }
  }

  function decode(type, count, o) {
    if (type === 2) return buf.toString('latin1', o, o + count).replace(/\0+$/, '')
    if (type === 3) return Array.from({ length: count }, (_, i) => u16(o + i * 2))
    if (type === 4) return Array.from({ length: count }, (_, i) => u32(o + i * 4))
    if (type === 9) return Array.from({ length: count }, (_, i) => s32(o + i * 4))
    if (type === 5 || type === 10) {
      return Array.from({ length: count }, (_, i) => [u32(o + i * 8), u32(o + i * 8 + 4)])
    }
    return buf.subarray(o, o + Math.min(count, 1 << 20))
  }

  const ifd0 = readIfd(u32(4))
  const ptr = (tags, t) => (tags.has(t) ? tags.get(t).value[0] : 0)
  const exif = readIfd(ptr(ifd0.tags, TAG.ExifIFD)).tags
  const gps = readIfd(ptr(ifd0.tags, TAG.GPSIFD)).tags
  const hasThumbnail = ifd0.next > 0 && ifd0.next < buf.length
  return { ifd0: ifd0.tags, exif, gps, hasThumbnail }
}

// entries: [{ tag, type, value }]  value: string (ASCII), number[] (SHORT/LONG), [n,d][] (RATIONAL), Buffer (UNDEFINED)
export function writeTiff({ ifd0 = [], exif = [], gps = [] }) {
  const main = ifd0.filter((e) => e.tag !== TAG.ExifIFD && e.tag !== TAG.GPSIFD)
  if (exif.length) main.push({ tag: TAG.ExifIFD, type: 4, value: [0] })
  if (gps.length) main.push({ tag: TAG.GPSIFD, type: 4, value: [0] })
  const ifds = [main, exif, gps].map((l) => [...l].sort((a, b) => a.tag - b.tag))

  const raw = (e) => {
    if (e.type === 2) return Buffer.from(String(e.value) + '\0', 'latin1')
    if (e.type === 7 || e.type === 1) return Buffer.from(e.value)
    const vals = e.value
    if (e.type === 3) { const b = Buffer.alloc(vals.length * 2); vals.forEach((v, i) => b.writeUInt16BE(v, i * 2)); return b }
    if (e.type === 4) { const b = Buffer.alloc(vals.length * 4); vals.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b }
    if (e.type === 5) {
      const b = Buffer.alloc(vals.length * 8)
      vals.forEach(([n, d], i) => { b.writeUInt32BE(n, i * 8); b.writeUInt32BE(d, i * 8 + 4) })
      return b
    }
    throw new Error(`writeTiff: unsupported type ${e.type}`)
  }
  const count = (e, bytes) => (e.type === 3 ? bytes.length / 2 : e.type === 4 ? bytes.length / 4 : e.type === 5 ? bytes.length / 8 : bytes.length)
  const sizeOf = (list) => 2 + list.length * 12 + 4 + list.reduce((s, e) => { const n = raw(e).length; return s + (n > 4 ? n + (n % 2) : 0) }, 0)

  const starts = [8]
  starts[1] = starts[0] + sizeOf(ifds[0])
  starts[2] = starts[1] + (ifds[1].length ? sizeOf(ifds[1]) : 0)
  for (const e of ifds[0]) {
    if (e.tag === TAG.ExifIFD) e.value = [starts[1]]
    if (e.tag === TAG.GPSIFD) e.value = [starts[2]]
  }
  const total = starts[2] + (ifds[2].length ? sizeOf(ifds[2]) : 0)
  const out = Buffer.alloc(total)
  out.write('MM', 0, 'latin1'); out.writeUInt16BE(42, 2); out.writeUInt32BE(8, 4)

  ifds.forEach((list, k) => {
    if (k > 0 && !list.length) return
    const start = starts[k]
    let data = start + 2 + list.length * 12 + 4
    out.writeUInt16BE(list.length, start)
    list.forEach((e, i) => {
      const p = start + 2 + i * 12
      const bytes = raw(e)
      out.writeUInt16BE(e.tag, p); out.writeUInt16BE(e.type, p + 2); out.writeUInt32BE(count(e, bytes), p + 4)
      if (bytes.length <= 4) bytes.copy(out, p + 8)
      else { out.writeUInt32BE(data, p + 8); bytes.copy(out, data); data += bytes.length + (bytes.length % 2) }
    })
    out.writeUInt32BE(0, start + 2 + list.length * 12)
  })
  return out
}
