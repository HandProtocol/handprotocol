import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { crc32 } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { writeTiff, TAG } from '../lib/tiff.mjs'
import { jpegSegments, webpChunks } from '../lib/meta.mjs'

export const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)))

// A "camera" EXIF block full of private data.
export function cameraTiff({ taken = '2021:06:15 14:30:00', offset = '-05:00', gps = true, orientation = 6 } = {}) {
  return writeTiff({
    ifd0: [
      { tag: TAG.Make, type: 2, value: 'Canon' },
      { tag: TAG.Model, type: 2, value: 'EOS R6' },
      { tag: TAG.Orientation, type: 3, value: [orientation] },
      { tag: TAG.Artist, type: 2, value: 'Jane Private' },
      { tag: TAG.DateTime, type: 2, value: '2022:01:01 09:00:00' },
    ],
    exif: [
      ...(taken ? [{ tag: TAG.DateTimeOriginal, type: 2, value: taken }] : []),
      ...(offset ? [{ tag: TAG.OffsetTimeOriginal, type: 2, value: offset }] : []),
      { tag: TAG.BodySerialNumber, type: 2, value: 'SN123456' },
      { tag: TAG.CameraOwnerName, type: 2, value: 'Jane Private' },
      { tag: TAG.MakerNote, type: 7, value: Buffer.from('secret maker note') },
    ],
    gps: gps
      ? [
          { tag: 0x0001, type: 2, value: 'N' },
          { tag: TAG.GPSLatitude, type: 5, value: [[30, 1], [16, 1], [1234, 100]] },
          { tag: 0x0003, type: 2, value: 'W' },
          { tag: TAG.GPSLongitude, type: 5, value: [[97, 1], [44, 1], [5678, 100]] },
        ]
      : [],
  })
}

const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" exif:GPSLatitude="30,16.2N" photoshop:City="Austin"/></rdf:RDF></x:xmpmeta>'

function seg(marker, payload) {
  const h = Buffer.alloc(4); h[0] = 0xff; h[1] = marker; h.writeUInt16BE(payload.length + 2, 2)
  return Buffer.concat([h, payload])
}

export function jpegWithExif(base, opts = {}) {
  const segs = jpegSegments(base)
  const afterApp0 = segs[0].marker === 0xe0 ? segs[0].end : 2
  const extra = [
    seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), cameraTiff(opts)])),
    seg(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\0${XMP}`, 'utf8')),
    seg(0xed, Buffer.from('Photoshop 3.0\0fake iptc', 'latin1')),
    seg(0xfe, Buffer.from('shot at 123 Secret Lane', 'latin1')),
  ]
  return Buffer.concat([base.subarray(0, afterApp0), ...extra, base.subarray(afterApp0)])
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([len, body, c])
}

export function pngWithMeta(base) {
  const ihdrEnd = 8 + 25
  return Buffer.concat([
    base.subarray(0, ihdrEnd),
    pngChunk('tEXt', Buffer.from('Author\0Jane Private', 'latin1')),
    pngChunk('eXIf', cameraTiff({ orientation: 1 })),
    base.subarray(ihdrEnd),
  ])
}

export function webpWithMeta(base) {
  const parts = []
  const chunk = (type, data) => {
    const h = Buffer.alloc(8); h.write(type, 0, 'latin1'); h.writeUInt32LE(data.length, 4)
    return Buffer.concat([h, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)])
  }
  for (const c of webpChunks(base)) {
    if (c.type === 'EXIF' || c.type === 'XMP ') continue
    if (c.type === 'VP8X') { const d = Buffer.from(c.data); d[0] |= 0x0c; parts.push(chunk('VP8X', d)) } else parts.push(base.subarray(c.start, c.end))
  }
  parts.push(chunk('EXIF', cameraTiff({ orientation: 1 })))
  parts.push(chunk('XMP ', Buffer.from(XMP, 'utf8')))
  const body = Buffer.concat(parts)
  const h = Buffer.alloc(12); h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(body.length + 4, 4); h.write('WEBP', 8, 'latin1')
  return Buffer.concat([h, body])
}

// Decodes the image with Pillow when it is installed: proves a cleaned file still opens.
export function decodesWithPillow(buf) {
  const py = spawnSync('python3', ['-I', '-c', 'import sys,io\nfrom PIL import Image\nim=Image.open(io.BytesIO(sys.stdin.buffer.read()));im.load();print(im.size[0],im.size[1])'], { input: buf })
  if (py.error || /No module named/.test(String(py.stderr))) return null
  if (py.status !== 0) throw new Error(String(py.stderr))
  return String(py.stdout).trim()
}
