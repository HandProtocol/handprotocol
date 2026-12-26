// node scripts/simple-codes.mjs CODES_FILE PRACTICE_JSON     a practice preview (publish-mhh.sh, PRACTICE=1)
// node scripts/simple-codes.mjs CODES_FILE --live OUT_FILE   the live site: OUT_FILE gets the value of LAND3D_SIMPLE, hashes only.
//                                                            There a number has at least 6 figures: 3 can be found by trying in a day or two
// The two short numbers of the vault door. CODES_FILE stays on
// this computer, mode 600, two lines: "admin NUMBER" lets an owner in, "guest NUMBER" anybody else. PRACTICE_JSON gets the
// salted hashes alone. No number is ever printed.
import fs from 'node:fs';
import { hashCode } from '../netlify/functions/lib/land3d-door.mjs';

const [file, second, third] = process.argv.slice(2), live = second === '--live', out = live ? third : second;
if (!out) { console.error('usage: simple-codes.mjs CODES_FILE PRACTICE_JSON | CODES_FILE --live OUT_FILE'); process.exit(1); }
const stop = (why) => { console.error(`3dland: ${file} ${why}; stop`); process.exit(1); };
if (!fs.existsSync(file)) stop('is not there. It needs two lines, "admin NUMBER" and "guest NUMBER"');
fs.chmodSync(file, 0o600);
const codes = {};
for (const [i, line] of fs.readFileSync(file, 'utf8').split('\n').entries()) {
  if (!line.trim()) continue;
  const [, as, code] = line.trim().match(/^(admin|guest)\s+(\d{3,10})$/) || [];
  if (!as) stop(`line ${i + 1} is not "admin" or "guest" and a number of 3 to 10 figures`);
  if (codes[as]) stop(`names ${as} twice`);
  if (live && code.length < 6) stop(`has a number of ${code.length} figures for ${as}; the live site needs 6 or more`);
  codes[as] = code;
}
for (const as of ['admin', 'guest']) if (!codes[as]) stop(`has no line for ${as}`);
if (codes.admin === codes.guest) stop('gives both the same number');
const simple = { admin: await hashCode(codes.admin), guest: await hashCode(codes.guest), at: new Date().toISOString() };
if (live) fs.writeFileSync(out, `${simple.admin}|${simple.guest}|${simple.at}`, { mode: 0o600 });
else fs.writeFileSync(out, JSON.stringify({ ...JSON.parse(fs.readFileSync(out, 'utf8')), simple }));
console.log(`3dland: the vault door has its two numbers, from ${file}`);
