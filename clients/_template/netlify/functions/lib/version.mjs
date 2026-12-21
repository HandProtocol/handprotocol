// Versions and hashes of documents. A jsonb column does not keep key order, so
// everything is hashed over one canonical spelling of the JSON.

import crypto from 'node:crypto';
import { config, siteEnv } from './config.mjs';

// Object keys sorted by code unit at every level, no spaces, undefined
// dropped (as JSON.stringify does). Equal documents always give equal text.
export function canonicalJson(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

// The version of a stored document: 32 hex characters, the same for the same
// document whatever wrote it, null when nothing is stored yet. Keyed with the
// site's secret on purpose: the document holds fields only the owner may see,
// and a plain hash would let a reader test guesses at them. Callers treat it
// as an opaque string.
export function contentVersion(stored) {
  const key = siteEnv('SESSION_SECRET') || `${process.env.SUPABASE_SERVICE_ROLE_KEY || ''}::${config.slug}`;
  return crypto.createHmac('sha256', key).update(`content-version:v1:${canonicalJson(stored ?? null)}`).digest('hex').slice(0, 32);
}

// The version of the photo list: what a visitor sees (file, words, order).
export function mediaVersion(rows) {
  const facts = (rows || []).filter((r) => !r.removed_at).map((r) => [r.id, r.sort, r.path, r.alt || '', r.caption || '', r.category || '', Boolean(r.featured)]);
  return sha256Hex(`media-version:v1:${canonicalJson(facts)}`).slice(0, 32);
}
