// Signed publishing (plan 2026-12-17, layer 5): the device that says yes signs
// the exact change, and the website checks it itself. Kohsi only carries it.
//
// THE SIGNED BYTES. UTF-8, six lines joined by "\n", no newline at the end:
//
//   kohsi-publish-v1
//   site:<slug>
//   action:<publish | restore | media.add | media.update | media.remove | media.restore>
//   change:<sha256 of the change, 64 lower-case hex characters>
//   base:<the version the change was made against, as the door gave it>
//   time:<when it was signed, milliseconds since 1970, digits only>
//
// `change` is sha256 over the canonical JSON (lib/version.mjs canonicalJson:
// keys sorted by code unit at every level, no spaces, UTF-8) of:
//   publish        the draft's `set`, exactly as POST draft answered it (= draft.hash)
//   restore        { "revision": "<id>", "version": "<that revision's version>" }, or for photos { "revision": "<id>" }
//   media.add      { "alt", "caption", "category", "replace", "sha256" } ("" when not given; sha256 of the image bytes as sent)
//   media.update   { "id", "set": { only the fields sent } }
//   media.remove   { "id" }
//   media.restore  { "media": "<id>" }
// `base` is the content version for publish and a words restore, the media version otherwise.
//
// What the device sends, in the request body:
//   signature: { key: "<key id>", time: <the same number>, sig: "<base64url>" }
//   ed25519    sig over the bytes
//   p256       ECDSA P-256 with SHA-256 over the bytes; DER, or the 64-byte r||s form
//   webauthn   a passkey: challenge = sha256(the bytes); then also
//              authenticator_data and client_data_json (base64url), and sig is
//              over authenticator_data || sha256(client_data_json)
//
// The public keys come from <PREFIX>_PUBLISH_KEYS, a JSON list. Nothing that
// reaches the site over the door can change it:
//   [{ "id": "phone-1", "type": "ed25519" | "p256", "spki": "<base64url DER>" },
//    { "id": "passkey-1", "type": "webauthn", "spki": "…", "rp_id": "kohsi.example", "origins": ["https://kohsi.example"] }]
//
// <PREFIX>_PUBLISH_LOCK=1: every change that comes through the door must be
// signed. A list of keys that cannot be read counts as no keys, so nothing
// passes. Without the lock a signature is optional, but a wrong one is refused.

import crypto from 'node:crypto';
import { config, siteEnv } from './config.mjs';
import { failure } from './publish.mjs';
import { canonicalJson, sha256Hex } from './version.mjs';

export const SIGN_CONTEXT = 'kohsi-publish-v1';
const PAST_MS = 10 * 60000;
const FUTURE_MS = 2 * 60000;
const TYPES = new Set(['ed25519', 'p256', 'webauthn']);

export function publishLocked() {
  const v = siteEnv('PUBLISH_LOCK').trim().toLowerCase();
  return Boolean(v) && !['0', 'false', 'off', 'no'].includes(v); // anything unclear locks
}

export function publishKeys() {
  const raw = siteEnv('PUBLISH_KEYS').trim();
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return (Array.isArray(list) ? list : []).filter((k) => k && /^[\w.-]{1,60}$/.test(String(k.id)) && TYPES.has(k.type) && typeof k.spki === 'string');
  } catch (_) {
    console.error(`[${config.slug}] ${config.envPrefix}_PUBLISH_KEYS is not valid JSON; no signature will be accepted`);
    return [];
  }
}

export const changeHash = (change) => sha256Hex(canonicalJson(change));

export function signedBytes({ action, change, base, time }) {
  return Buffer.from([SIGN_CONTEXT, `site:${config.slug}`, `action:${action}`, `change:${change}`, `base:${base}`, `time:${time}`].join('\n'), 'utf8');
}

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : '', 'base64url');

function ecdsa(data, key, sig) {
  if (sig.length === 64 && crypto.verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig)) return true;
  return crypto.verify('sha256', data, { key, dsaEncoding: 'der' }, sig);
}

function checkOne(entry, bytes, s) {
  const key = crypto.createPublicKey({ key: b64(entry.spki), format: 'der', type: 'spki' });
  const kind = key.asymmetricKeyType;
  const p256 = kind === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1';
  const sig = b64(s.sig);
  if (entry.type === 'ed25519') return kind === 'ed25519' && crypto.verify(null, bytes, key, sig);
  if (entry.type === 'p256') return p256 && ecdsa(bytes, key, sig);
  // A passkey signs what the browser and the authenticator saw, not our bytes.
  const auth = b64(s.authenticator_data);
  const client = b64(s.client_data_json);
  const seen = JSON.parse(client.toString('utf8'));
  if (seen.type !== 'webauthn.get' || seen.crossOrigin === true) return false;
  if (seen.challenge !== crypto.createHash('sha256').update(bytes).digest('base64url')) return false;
  if (!Array.isArray(entry.origins) || !entry.origins.includes(seen.origin)) return false;
  if (!entry.rp_id || auth.length < 37 || !auth.subarray(0, 32).equals(crypto.createHash('sha256').update(String(entry.rp_id)).digest())) return false;
  if ((auth[32] & 0x05) !== 0x05) return false; // the person was there, and was checked (face, finger, PIN)
  const data = Buffer.concat([auth, crypto.createHash('sha256').update(client).digest()]);
  return kind === 'ed25519' ? crypto.verify(null, data, key, sig) : p256 && ecdsa(data, key, sig);
}

// Checks the signature of one change. Returns { signed, replayId }; throws a
// 403 when it is missing while the lock is on, or does not hold. The caller
// stores replayId (the hash of the signed bytes, so a second valid signature
// over the same bytes is the same approval) and refuses one it has seen.
export function checkSignature({ signature, action, change, base }, now = Date.now()) {
  const no = (message, code) => failure(403, message, { code });
  if (signature === undefined || signature === null) {
    if (publishLocked()) throw no('This site only takes changes signed on the owner’s own device. Nothing was changed.', 'signature_required');
    return { signed: false, replayId: null };
  }
  const refused = () => no('The signature on this change does not hold. Nothing was changed.', 'bad_signature');
  if (typeof signature !== 'object' || typeof base !== 'string') throw refused();
  const time = String(signature.time);
  if (!/^\d{13}$/.test(time)) throw refused();
  if (Number(time) < now - PAST_MS || Number(time) > now + FUTURE_MS) throw no('That approval is too old. Approve the change again.', 'signature_expired');
  const entry = publishKeys().find((k) => k.id === signature.key);
  const bytes = signedBytes({ action, change, base, time });
  let ok = false;
  try { ok = Boolean(entry) && checkOne(entry, bytes, signature); } catch (_) { ok = false; }
  if (!ok) throw refused();
  return { signed: true, replayId: `sig:${sha256Hex(bytes)}`, key: entry.id };
}
