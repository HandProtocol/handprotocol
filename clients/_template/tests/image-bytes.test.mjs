// Uploads through the door: what a file is comes from its bytes, and nothing
// that says where a photo was taken survives. The pictures are built here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanImage } from '../netlify/functions/lib/image-bytes.mjs';

const GPS = 'GPSLatitude 30.2672';
const seg = (m, body) => { const b = Buffer.from(body, 'latin1'); const h = Buffer.from([0xff, m, 0, 0]); h.writeUInt16BE(b.length + 2, 2); return Buffer.concat([h, b]); };
const tiff = (orientation) => { const t = Buffer.alloc(26); t.write('II*\0', 0, 'latin1'); t.writeUInt32LE(8, 4); t.writeUInt16LE(1, 8); t.writeUInt16LE(0x112, 10); t.writeUInt16LE(3, 12); t.writeUInt32LE(1, 14); t.writeUInt16LE(orientation, 18); return t.toString('latin1'); };
const jpg = ({ orientation = 1, extra = [], tail = '' } = {}) => Buffer.concat([
  Buffer.from([0xff, 0xd8]), seg(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\0\0'), seg(0xe1, `Exif\0\0${tiff(orientation)}${GPS}`), seg(0xe1, `http://ns.adobe.com/xap/1.0/\0${GPS}`),
  seg(0xe2, 'ICC_PROFILE\0\x01\x01colour'), seg(0xe2, `MPF\0${GPS}`), seg(0xed, `Photoshop 3.0\0${GPS}`), seg(0xfe, GPS), ...extra,
  seg(0xdb, '\0'.repeat(65)), seg(0xc2, '\x08\x00\x40\x00\x80\x01\x01\x11\0'), seg(0xda, '\x01\x01\0\0\x3f\0'), Buffer.from([1, 2, 0xff, 0, 3, 0xff, 0xd0, 4]), seg(0xda, '\x01\x01\0\0\x3f\0'), Buffer.from([5, 6]),
  Buffer.from([0xff, 0xd9]), Buffer.from(tail, 'latin1'),
]);
const chunk = (type, body) => { const b = Buffer.from(body, 'latin1'); const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, Buffer.from(type, 'latin1'), b, Buffer.alloc(4)]); };
const png = (tail = '') => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', '\0\0\0\x80\0\0\0\x40\x08\x02\0\0\0'), chunk('iCCP', 'colour'), chunk('eXIf', GPS), chunk('tEXt', GPS), chunk('iTXt', GPS), chunk('IDAT', 'data'), chunk('IEND', ''), Buffer.from(tail, 'latin1')]);
const riff = (type, body) => { const b = Buffer.from(body, 'latin1'); const l = Buffer.alloc(4); l.writeUInt32LE(b.length); return Buffer.concat([Buffer.from(type, 'latin1'), l, b, Buffer.alloc(b.length & 1)]); };
const webp = () => { const body = Buffer.concat([Buffer.from('WEBP'), riff('VP8X', '\x2c\0\0\0\x7f\0\0\x3f\0\0'), riff('ICCP', 'colour'), riff('VP8 ', '\0\0\0\x9d\x01\x2a\x80\0\x40\0x'), riff('EXIF', GPS), riff('XMP ', GPS)]); const l = Buffer.alloc(4); l.writeUInt32LE(body.length); return Buffer.concat([Buffer.from('RIFF'), l, body, Buffer.from(GPS)]); };
const gif = () => Buffer.from(`GIF89a\x80\0\x40\0\x80\0\0\0\0\0\xff\xff\xff\x21\xff\x0bNETSCAPE2.0\x03\x01\0\0\0\x21\xfe${String.fromCharCode(GPS.length)}${GPS}\0\x21\xff\x0bXMP DataXMP${String.fromCharCode(GPS.length)}${GPS}\0\x21\xf9\x04\0\0\0\0\0\x2c\0\0\0\0\x80\0\x40\0\0\x02\x02\x44\x01\0\x3b${GPS}`, 'latin1');

test('location and everything else about the taking is gone, colour stays, the picture is untouched', () => {
  for (const [name, bytes, type] of [['jpg', jpg({ tail: `ftypmp42 ${GPS}` }), 'image/jpeg'], ['png', png(GPS), 'image/png'], ['webp', webp(), 'image/webp'], ['gif', gif(), 'image/gif']]) {
    assert.ok(bytes.includes('GPS'), name);
    const out = cleanImage(bytes);
    assert.equal(out.type, type);
    assert.deepEqual([out.width, out.height], [128, 64], name);
    assert.equal(out.bytes.includes('GPS'), false, name);
    if (name !== 'gif') assert.ok(out.bytes.includes('colour'), `${name} keeps its colour profile`);
    assert.deepEqual(cleanImage(out.bytes).bytes, out.bytes, `${name}: cleaning twice changes nothing`);
  }
  assert.ok(cleanImage(jpg()).bytes.includes(Buffer.from([1, 2, 0xff, 0, 3, 0xff, 0xd0, 4])));
  assert.ok(cleanImage(gif()).bytes.includes('NETSCAPE2.0'));
  assert.equal(cleanImage(webp()).bytes[20] & 0x0c, 0, 'the header no longer announces EXIF or XMP');
});

test('a photo taken sideways stays the right way up', () => {
  const out = cleanImage(jpg({ orientation: 6 }));
  assert.deepEqual([out.width, out.height], [64, 128]);
  assert.deepEqual(out.bytes.subarray(2, 12), Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0]));
  assert.deepEqual(cleanImage(out.bytes).bytes, out.bytes);
});

test('anything that is not one of the four, or is cut off, is refused', () => {
  const big = png(); big.writeUInt32BE(13000, 16);
  for (const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), Buffer.from('<!doctype html><p>hello there, I am a photo'), Buffer.from('\0\0\0\x1cftypavif\0\0\0\0avifmif1miafMA1B', 'latin1'), Buffer.alloc(0), Buffer.alloc(64), jpg().subarray(0, 60), png().subarray(0, 70), webp().subarray(0, 40), gif().subarray(0, 30), big]) {
    assert.throws(() => cleanImage(bytes), (e) => e.status === 415 && e.extra.code === 'bad_image', bytes.toString('latin1', 0, 20));
  }
});
