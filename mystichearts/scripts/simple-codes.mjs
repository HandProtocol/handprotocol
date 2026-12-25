// node scripts/simple-codes.mjs CODES_FILE PRACTICE_JSON
// For a practice preview only (publish-mhh.sh, PRACTICE=1): the two short numbers of its vault door. CODES_FILE stays on
// this computer, mode 600, two lines: "admin NUMBER" lets an owner in, "guest NUMBER" anybody else. PRACTICE_JSON gets the
// salted hashes alone. No number is ever printed.
import fs from 'node:fs';
import { hashCode } from '../netlify/functions/lib/land3d-door.mjs';

const [file, out] = process.argv.slice(2);
const stop = (why) => { console.error(`3dland: ${file} ${why}; stop`); process.exit(1); };
if (!fs.existsSync(file)) stop('is not there. It needs two lines, "admin NUMBER" and "guest NUMBER"');
fs.chmodSync(file, 0o600);
const codes = {};
for (const [i, line] of fs.readFileSync(file, 'utf8').split('\n').entries()) {
  if (!line.trim()) continue;
  const [, as, code] = line.trim().match(/^(admin|guest)\s+(\d{3,10})$/) || [];
  if (!as) stop(`line ${i + 1} is not "admin" or "guest" and a number of 3 to 10 figures`);
  if (codes[as]) stop(`names ${as} twice`);
  codes[as] = code;
}
for (const as of ['admin', 'guest']) if (!codes[as]) stop(`has no line for ${as}`);
if (codes.admin === codes.guest) stop('gives both the same number');
const set = JSON.parse(fs.readFileSync(out, 'utf8'));
set.simple = { admin: await hashCode(codes.admin), guest: await hashCode(codes.guest), at: new Date().toISOString() };
fs.writeFileSync(out, JSON.stringify(set));
console.log(`3dland: the vault door has its two numbers, from ${file}`);
