// node scripts/practice-codes.mjs CODES_FILE PRACTICE_JSON
// For a practice preview only (publish-mhh.sh, PRACTICE=1): every owner named in PRACTICE_JSON begins with a sign-in code
// that works. The codes stay in CODES_FILE on this computer, one "email code" a line, mode 600; a code that is there is
// kept, a missing one is made. PRACTICE_JSON gets the salted hash alone. No code and no email is ever printed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { LETTERS, bare, hashCode, soundCode } from '../netlify/functions/lib/land3d-door.mjs';

const [file, out] = process.argv.slice(2);
const stop = (why) => { console.error(`3dland: ${file} ${why}; stop`); process.exit(1); };
const make = () => { for (;;) { const code = Array.from({ length: 12 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(''); if (soundCode(code)) return code; } };

const set = JSON.parse(fs.readFileSync(out, 'utf8')), owners = [...new Set(set.owners.map((e) => e.toLowerCase()))];
let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const codes = new Map();
for (const [i, line] of text.split('\n').entries()) {
  if (!line.trim()) continue;
  const [, email, code] = line.trim().match(/^(\S+@\S+)\s+(.+)$/) || [];
  if (!email || !soundCode(bare(code))) stop(`has no sound code in line ${i + 1}`);
  if (codes.has(email.toLowerCase())) stop(`names one email twice, line ${i + 1}`);
  codes.set(email.toLowerCase(), bare(code));
}
let made = 0;
for (const email of owners) if (!codes.has(email)) {
  const code = make(); codes.set(email, code); made++;
  text += `${text && !text.endsWith('\n') ? '\n' : ''}${email} ${code.match(/.{4}/g).join('-')}\n`;
}
if (new Set(owners.map((e) => codes.get(e))).size < owners.length) stop('gives two owners the same code');
if (fs.existsSync(file)) fs.chmodSync(file, 0o600);
if (made) fs.writeFileSync(file, text, { mode: 0o600 });

const at = new Date().toISOString();
set.codes = await Promise.all(owners.map(async (email) => ({ email, hash: await hashCode(codes.get(email)), ver: crypto.randomUUID(), at })));
fs.writeFileSync(out, JSON.stringify(set));
console.log(`3dland: ${owners.length} owner(s) have a sign-in code from the start, ${made} made now. They are in ${file}`);
