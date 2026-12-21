// Reads an image by its bytes, never by its name or the type it claims, and
// returns a copy without anything that can say where or on what it was taken:
// EXIF, XMP, IPTC, comments, unknown blocks, and whatever is glued on after the
// end of the picture (phones put a whole video there). Colour profiles stay.
// A rotated photo keeps its rotation: a JPEG gets a new EXIF block holding
// that one number.
//
// JPG, PNG, WebP and GIF. AVIF and HEIC are refused: their metadata sits
// behind offsets that cannot be cut without rewriting the file.
//
//   cleanImage(Buffer) → { bytes, type, ext, width, height } or throws a 415

const bad = (message) => Object.assign(new Error(message), { status: 415, expose: true, extra: { code: 'bad_image' } });
const broken = () => bad('That photo could not be read. Save it again as a JPG or PNG and send that.');
export const MAX_SIDE = 12000;
export const MAX_PIXELS = 50e6;

export function cleanImage(input) {
  const b = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  let out;
  try {
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) out = jpeg(b);
    else if (b.length > 33 && b.subarray(0, 8).equals(PNG_SIG)) out = png(b);
    else if (b.length > 20 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') out = webp(b);
    else if (b.length > 13 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) out = gif(b);
  } catch (err) {
    if (err.status) throw err;
    throw broken(); // a read past the end
  }
  if (!out) throw bad('Use a JPG, PNG, WebP or GIF photo.');
  if (!(out.width > 0 && out.height > 0)) throw broken();
  if (out.width > MAX_SIDE || out.height > MAX_SIDE || out.width * out.height > MAX_PIXELS) throw bad('That photo is too large. Send it at 2400 pixels on the long side.');
  return out;
}

// --- JPEG --------------------------------------------------------------------

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

// Kept: the picture itself, JFIF, the colour profile, Adobe's colour marker.
function keepSegment(marker, body) {
  if (marker === 0xfe) return false;
  if (marker < 0xe0 || marker > 0xef) return true;
  const is = (s) => body.toString('latin1', 0, s.length) === s;
  return (marker === 0xe0 && is('JFIF\0')) || (marker === 0xe2 && is('ICC_PROFILE\0')) || (marker === 0xee && is('Adobe'));
}

function jpeg(b) {
  const out = [];
  let i = 2, width = 0, height = 0, orientation = 1, scans = 0;
  while (i < b.length) {
    if (b[i] !== 0xff) throw broken();
    while (b[i + 1] === 0xff) i++;
    const marker = b[i + 1];
    if (marker === 0xd9) break; // whatever follows the end is left behind
    const len = b.readUInt16BE(i + 2);
    const end = i + 2 + len;
    if (len < 2 || end > b.length) throw broken();
    const body = b.subarray(i + 4, end);
    if (marker === 0xe1 && body.toString('latin1', 0, 6) === 'Exif\0\0') orientation = exifOrientation(body.subarray(6));
    if (SOF.has(marker)) { height = body.readUInt16BE(1); width = body.readUInt16BE(3); }
    if (keepSegment(marker, body)) out.push(b.subarray(i, end));
    i = end;
    if (marker === 0xda) {
      scans++;
      const start = i;
      while (i < b.length && !(b[i] === 0xff && b[i + 1] !== 0x00 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7) && b[i + 1] !== 0xff)) i++;
      out.push(b.subarray(start, i));
    }
  }
  if (!scans || !width) throw broken();
  const head = [Buffer.from([0xff, 0xd8])];
  if (orientation > 1) head.push(orientationBlock(orientation));
  const turned = orientation >= 5;
  return { bytes: Buffer.concat([...head, ...out, Buffer.from([0xff, 0xd9])]), type: 'image/jpeg', ext: 'jpg', width: turned ? height : width, height: turned ? width : height };
}

function exifOrientation(tiff) {
  try {
    const le = tiff.toString('latin1', 0, 2) === 'II';
    const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
    const u32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
    const ifd = u32(4);
    for (let n = 0, count = u16(ifd); n < count; n++) {
      const at = ifd + 2 + n * 12;
      if (u16(at) === 0x0112) { const v = u16(at + 8); return v >= 1 && v <= 8 ? v : 1; }
    }
  } catch (_) { /* a damaged block says nothing */ }
  return 1;
}

function orientationBlock(value) {
  const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

// --- PNG -----------------------------------------------------------------------

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT']);

function png(b) {
  const out = [PNG_SIG];
  let i = 8, data = false;
  if (b.toString('latin1', 12, 16) !== 'IHDR') throw broken();
  for (;;) {
    const len = b.readUInt32BE(i);
    const end = i + 12 + len;
    if (end > b.length) throw broken();
    const type = b.toString('latin1', i + 4, i + 8);
    if (PNG_KEEP.has(type)) out.push(b.subarray(i, end));
    if (type === 'IDAT') data = true;
    i = end;
    if (type === 'IEND') break;
  }
  if (!data) throw broken();
  return { bytes: Buffer.concat(out), type: 'image/png', ext: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

// --- WebP ----------------------------------------------------------------------

const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ANIM', 'ANMF', 'ALPH', 'ICCP']);

function webp(b) {
  const out = [];
  const stop = Math.min(b.length, 8 + b.readUInt32LE(4));
  let i = 12, width = 0, height = 0, picture = false;
  while (i + 8 <= stop) {
    const type = b.toString('latin1', i, i + 4);
    const len = b.readUInt32LE(i + 4);
    const end = i + 8 + len;
    if (end > b.length) throw broken();
    const body = b.subarray(i + 8, end);
    if (WEBP_KEEP.has(type)) {
      const chunk = Buffer.concat([b.subarray(i, end), Buffer.alloc(len & 1)]);
      if (type === 'VP8X') {
        chunk[8] &= ~0x0c; // no EXIF, no XMP
        width = 1 + body.readUIntLE(4, 3);
        height = 1 + body.readUIntLE(7, 3);
      } else if (type === 'VP8 ') {
        picture = true;
        if (!width) { width = body.readUInt16LE(6) & 0x3fff; height = body.readUInt16LE(8) & 0x3fff; }
      } else if (type === 'VP8L') {
        picture = true;
        if (!width) { const v = body.readUInt32LE(1); width = (v & 0x3fff) + 1; height = ((v >>> 14) & 0x3fff) + 1; }
      } else if (type === 'ANMF') picture = true;
      out.push(chunk);
    }
    i = end + (len & 1);
  }
  if (!picture) throw broken();
  const body = Buffer.concat(out);
  const head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');
  head.writeUInt32LE(body.length + 4, 4);
  return { bytes: Buffer.concat([head, body]), type: 'image/webp', ext: 'webp', width, height };
}

// --- GIF -----------------------------------------------------------------------

function gif(b) {
  const table = (flags) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  const blocks = (at) => { // past a run of sub-blocks
    while (b.readUInt8(at)) at += b[at] + 1;
    return at + 1;
  };
  let i = 13 + table(b[10]), pictures = 0;
  const out = [b.subarray(0, i)];
  for (;;) {
    const kind = b.readUInt8(i);
    if (kind === 0x3b) break;
    const start = i;
    if (kind === 0x2c) {
      i = blocks(i + 10 + table(b.readUInt8(i + 9)) + 1);
      pictures++;
      out.push(b.subarray(start, i));
    } else if (kind === 0x21) {
      const label = b.readUInt8(i + 1);
      const app = label === 0xff ? b.toString('latin1', i + 3, i + 14) : '';
      i = blocks(i + 2);
      if (label === 0xf9 || app === 'NETSCAPE2.0' || app === 'ANIMEXTS1.0') out.push(b.subarray(start, i));
    } else throw broken();
  }
  if (!pictures) throw broken();
  return { bytes: Buffer.concat([...out, Buffer.from([0x3b])]), type: 'image/gif', ext: 'gif', width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
}
