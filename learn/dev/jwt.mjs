// Prints an HS256 JWT for a PostgREST role, signed with $SECRET. Local test
// stack only (learn/dev/stack.sh); the secret is made fresh on every `up`.
//   SECRET=... node learn/dev/jwt.mjs service_role
import crypto from 'node:crypto';

const secret = process.env.SECRET;
const role = process.argv[2] || 'service_role';
if (!secret) {
  console.error('SECRET is not set');
  process.exit(2);
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: 'HS256', typ: 'JWT' });
const body = b64({ role, iss: 'learn-e2e-local', iat: now, exp: now + 7 * 24 * 3600 });
const sig = crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
console.log(`${head}.${body}.${sig}`);
