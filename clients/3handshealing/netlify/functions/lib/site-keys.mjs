// Keys the owner can replace from /admin/ without touching Netlify: today the
// Resend keys (the sending key; on a site that receives replies, also the
// full-access key that reads them and the webhook's signing secret). Stripe
// already works this way (lib/payments.mjs). The database key cannot live in
// the database it unlocks, so it stays a Netlify env var (lib/db-key.mjs).
//
// One secrets row, name 'sitekeys' (lib/secrets.mjs):
//   value  sealed { resend_send?, resend_inbound?, resend_webhook? }
//   meta   plain  { <id>: { hint, replaced_at, replaced_by } } (never a key)
//
// Reading order, per key: the sealed value the owner pasted, then the env var
// HAND set (so a site nobody touched keeps working exactly as before).
// siteKey() is synchronous for the code that builds a mail; every path that
// sends awaits loadSiteKeys() first (lib/email.mjs sendEmail does it itself).
//
// Without config.keys nothing here reads the database: every key is its env var.

import { config } from './config.mjs';
import { readSecret, secretsAvailable, writeSecret } from './secrets.mjs';

export const ROW = 'sitekeys';
const TTL_MS = 60e3; // one function instance re-reads at most once a minute

const receivesMail = () => Boolean(config.questions && config.questions.inboundDomain);

// id → the env var it falls back to, and what the owner sees.
export const SITE_KEYS = [
  {
    id: 'resend_send', env: 'RESEND_API_KEY', type: 'resend-send',
    label: 'Email sending key', service: 'Resend',
    what: 'Sends booking emails and sign-in links.',
    make: 'https://resend.com/api-keys', makeLabel: 'Open Resend keys',
    makeHow: 'In Resend, tap Create API key, name it after this website, pick Sending access and your domain, then copy it (it starts with re_).',
    deleteOld: 'https://resend.com/api-keys',
    when: () => true,
  },
  {
    id: 'resend_inbound', env: 'RESEND_INBOUND_KEY', type: 'resend-full',
    label: 'Email reply key', service: 'Resend',
    what: 'Reads the replies customers send by email. It needs Full access.',
    make: 'https://resend.com/api-keys', makeLabel: 'Open Resend keys',
    makeHow: 'In Resend, tap Create API key, name it after this website, pick Full access, then copy it (it starts with re_).',
    deleteOld: 'https://resend.com/api-keys',
    when: receivesMail,
  },
  {
    id: 'resend_webhook', env: 'RESEND_WEBHOOK_SECRET', type: 'webhook-secret',
    label: 'Reply notice secret', service: 'Resend',
    what: 'Proves a "you have a reply" notice really came from Resend.',
    make: 'https://resend.com/webhooks', makeLabel: 'Open Resend webhooks',
    makeHow: 'In Resend, open Webhooks, tap the one pointing at this website, and copy its signing secret (it starts with whsec_).',
    deleteOld: '',
    when: receivesMail,
  },
];

export function siteKeyDef(id) {
  return SITE_KEYS.find((k) => k.id === id && k.when()) || null;
}
export function activeSiteKeys() {
  return SITE_KEYS.filter((k) => k.when());
}

let cache = null; // { at, values: { id: key }, meta: { id: {...} } }

export async function loadSiteKeys({ force = false, now = Date.now() } = {}) {
  if (!force && cache && now - cache.at < TTL_MS) return cache;
  if (!config.keys || !secretsAvailable()) return (cache = { at: now, values: {}, meta: {} });
  try {
    const s = await readSecret(ROW);
    cache = { at: now, values: (s && s.value) || {}, meta: (s && s.meta) || {} };
  } catch (err) {
    // A database hiccup must not stop a booking email: fall back to what was
    // loaded before (or the env vars) and try again on the next call.
    console.warn('[site-keys] could not load the stored keys:', err && err.message);
    cache = { at: now - TTL_MS + 5e3, values: cache ? cache.values : {}, meta: cache ? cache.meta : {} };
  }
  return cache;
}

// The key to use right now: the owner's stored one, else the env var.
export function siteKey(id) {
  const def = SITE_KEYS.find((k) => k.id === id);
  if (!def) throw new Error(`site-keys: unknown key ${id}`);
  return (cache && typeof cache.values[id] === 'string' && cache.values[id]) || process.env[def.env] || '';
}

// 'site' (pasted in /admin/) | 'server' (env var set by HAND) | ''
export function siteKeySource(id) {
  const def = SITE_KEYS.find((k) => k.id === id);
  if (cache && cache.values[id]) return 'site';
  return def && process.env[def.env] ? 'server' : '';
}

// Tests: put stored keys in place (or clear them) without a database.
export function setStoredSiteKeys(values, meta = {}) {
  cache = values ? { at: Date.now(), values: { ...values }, meta: { ...meta } } : null;
}

// "re_…WXYZ": enough to tell two keys apart, never enough to use one.
export function keyHint(key) {
  const k = String(key || '');
  if (!k) return '';
  const m = /^([a-z]+_(?:[a-z]+_)?)/.exec(k);
  return `${m && m[1].length <= 12 ? m[1] : ''}…${k.slice(-4)}`;
}

// Stores one key (already checked by the caller), keeping the others.
export async function storeSiteKey(id, key, editor) {
  const s = await readSecret(ROW);
  // A row sealed under an old secret cannot be opened: start it again (the
  // other keys fall back to their env vars until pasted again).
  const values = { ...((s && s.value) || {}), [id]: key };
  const meta = { ...((s && s.meta) || {}), [id]: { hint: keyHint(key), replaced_at: new Date().toISOString(), replaced_by: editor ? editor.email : '' } };
  await writeSecret(ROW, values, meta, editor);
  cache = { at: Date.now(), values, meta };
  return meta[id];
}
