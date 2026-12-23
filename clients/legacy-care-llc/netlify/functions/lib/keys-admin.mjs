// /admin/ → Keys (owner only): replace the keys the site runs on with a paste
// and a button. Never returns a key: only a hint ("re_…WXYZ") and dates.
//
//   GET  /api/admin/keys               → { ok, keys: [...], database | null }
//   POST /api/admin/keys/<id>          { key }          → check it, seal it (lib/site-keys.mjs)
//   GET  /api/admin/keys/database      → the database key's status (polled after a switch)
//   POST /api/admin/keys/database      { key, token }   → lib/db-key.mjs
// No config.keys: 404. `database` needs config.keys.database (see normalizeKeys).
//
// Checks before a Resend key is saved:
//   sending key   a real test email to the owner, sent WITH the new key
//                 (proves the key, its domain and the sender address)
//   full key      GET /domains answers 200 (a sending-only key gets 401 restricted_api_key)
//   webhook       format only: whsec_ + base64 of at least 16 bytes
// (Resend error codes: resend.com/docs/api-reference/errors, checked 2026-11-09.)

import { config, siteName } from './config.mjs';
import { json, readJson } from './http.mjs';
import { escapeHtml as e } from './html.mjs';
import { emailShell } from './email.mjs';
import { renderMail } from './mail-layout.mjs';
import { secretsAvailable } from './secrets.mjs';
import { activeSiteKeys, keyHint, loadSiteKeys, siteKey, siteKeyDef, siteKeySource, storeSiteKey } from './site-keys.mjs';
import { dbKeyStatus, replaceDbKey } from './db-key.mjs';

const RESEND = 'https://api.resend.com';

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

// Pure: the pasted text → { ok, key } or a plain-words reason.
export function classifySiteKey(type, raw) {
  const key = String(raw || '').replace(/\s+/g, '');
  if (!key) return { ok: false, error: 'Paste the new key first.' };
  if (type === 'webhook-secret') {
    if (/^re_/.test(key)) return { ok: false, error: 'That is an API key. This box wants the webhook’s signing secret: it starts with whsec_.' };
    const m = /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(key);
    if (!m || Buffer.from(m[1], 'base64').length < 16) return { ok: false, error: 'That does not look like a signing secret. It starts with whsec_. Copy it again, the whole thing.' };
    return { ok: true, key };
  }
  if (/^whsec_/.test(key)) return { ok: false, error: 'That is a webhook signing secret. This box wants an API key: it starts with re_.' };
  if (!/^re_[A-Za-z0-9_-]{16,200}$/.test(key)) return { ok: false, error: 'That does not look like a Resend key. It starts with re_. Copy it again, the whole thing.' };
  return { ok: true, key };
}

async function resend(key, method, path, body) {
  try {
    const res = await fetch(`${RESEND}${path}`, { method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) console.warn(`[keys] resend ${method} ${path} → ${res.status} ${data && data.name ? data.name : ''}`);
    return { ok: res.ok, status: res.status, name: (data && data.name) || '', message: (data && data.message) || '' };
  } catch (_) {
    return { ok: false, status: 0, name: 'unreachable', message: '' };
  }
}

function fromDomain() {
  const m = /@([^>\s]+)>?\s*$/.exec(String(process.env.EMAIL_FROM || ''));
  return m ? m[1].toLowerCase() : '';
}

// The test email, in the site's mail look when it has one.
function keyWorksMail() {
  const name = siteName();
  const subject = `Your new email key works (${name})`;
  const body = `This email was sent with the new key you just pasted. From now on, ${name} sends its emails with it.`;
  const last = 'One last step: if you made the old key, delete it in Resend.';
  if (config.mailLook) {
    return { subject, ...renderMail({ look: config.mailLook.look, name, subject, status: 'Keys', hero: 'Your new key works', preheader: 'The new key is in place.', paras: [body, last], why: `You get this because you replaced a key in the editor of ${name}.` }) };
  }
  return {
    subject,
    html: emailShell(`<p style="margin:0 0 12px">${e(body)}</p><p style="margin:0">${e(last)}</p>`, { preheader: 'The new key is in place.' }),
    text: `${body}\n\n${last}\n`,
  };
}

// Throws a plain-words error when the key would not do its job.
export async function verifySiteKey(def, key, editor) {
  if (def.type === 'webhook-secret') return { note: '' };
  if (def.type === 'resend-full') {
    const r = await resend(key, 'GET', '/domains');
    if (r.ok) return { note: '' };
    if (r.name === 'restricted_api_key' && r.status === 401) throw bad('That is a sending-only key. The reply key needs Full access: in Resend, make a key with Full access and paste that one.');
    if (r.status === 400 || r.status === 401 || r.status === 403) throw bad('Resend does not accept that key. Copy it again from Resend, the whole thing.');
    throw bad('Resend did not answer. Nothing was changed. Try again in a minute.', 409);
  }
  // the sending key: one real email, to the owner, with the new key. It goes out on
  // that key, so it takes nothing from the daily cap (lib/email.mjs).
  if (!process.env.EMAIL_FROM) throw bad('This site has no sender address set, so it cannot try the key. Ask HAND.', 409);
  const r = await resend(key, 'POST', '/emails', { from: process.env.EMAIL_FROM, to: [editor.email], ...keyWorksMail() });
  if (r.ok) return { note: `We sent a test email to ${editor.email} with the new key.` };
  if (r.status === 403 && /domain/i.test(r.message)) throw bad(`That key cannot send from ${fromDomain() || 'this website’s address'}. In Resend, make the key for that domain (or for all domains) and paste it again.`);
  if (r.status === 429) throw bad('Resend is busy right now. Nothing was changed. Try again in a minute.', 409);
  if (r.status === 400 || r.status === 401 || r.status === 403) throw bad('Resend does not accept that key. Copy it again from Resend, the whole thing.');
  throw bad('Resend did not answer. Nothing was changed. Try again in a minute.', 409);
}

export async function siteKeysStatus() {
  const c = await loadSiteKeys({ force: true });
  return activeSiteKeys().map((def) => {
    const source = siteKeySource(def.id);
    const m = (c.meta && c.meta[def.id]) || {};
    return {
      id: def.id, label: def.label, service: def.service, what: def.what,
      make: def.make, makeLabel: def.makeLabel, makeHow: def.makeHow, deleteOld: def.deleteOld,
      source,
      hint: source === 'site' ? m.hint || keyHint(siteKey(def.id)) : keyHint(siteKey(def.id)),
      replaced_at: source === 'site' ? m.replaced_at || null : null,
      replaced_by: source === 'site' ? m.replaced_by || '' : '',
    };
  });
}

export async function replaceSiteKey(id, raw, editor) {
  const def = siteKeyDef(id);
  if (!def) throw bad('Unknown key', 404);
  if (!secretsAvailable()) throw bad('Keys cannot be stored on this site yet. Ask HAND to finish its setup.', 409);
  const k = classifySiteKey(def.type, raw);
  if (!k.ok) throw bad(k.error);
  await loadSiteKeys({ force: true });
  if (k.key === siteKey(id)) throw bad('That is the key the site already uses. Make a new one in Resend, then paste that one.');
  const v = await verifySiteKey(def, k.key, editor);
  await storeSiteKey(id, k.key, editor);
  return v.note;
}

export async function adminKeys(req, editor, parts) {
  if (!config.keys) return json(404, { ok: false, error: 'Unknown endpoint' });
  if (editor.role !== 'owner') return json(403, { ok: false, error: 'Only an owner can see or replace keys.' });
  const [sub] = parts;
  const m = req.method;
  const database = async () => (config.keys.database ? dbKeyStatus() : null);
  if (sub === 'database' && !config.keys.database) return json(404, { ok: false, error: 'Unknown endpoint' });
  if (!sub && m === 'GET') return json(200, { ok: true, keys: await siteKeysStatus(), database: await database() });
  if (sub === 'database' && m === 'GET') return json(200, { ok: true, database: await dbKeyStatus() });
  if (sub === 'database' && m === 'POST') {
    const body = await readJson(req, 8192);
    const status = await replaceDbKey({ key: body.key, token: body.token, editor });
    return json(200, { ok: true, database: status, message: 'Updated. The site restarts in about a minute.' });
  }
  if (sub && m === 'POST') {
    const body = await readJson(req, 8192);
    const note = await replaceSiteKey(sub, body.key, editor);
    return json(200, { ok: true, keys: await siteKeysStatus(), message: note ? `Saved. ${note}` : 'Saved.' });
  }
  return json(404, { ok: false, error: 'Unknown endpoint' });
}
