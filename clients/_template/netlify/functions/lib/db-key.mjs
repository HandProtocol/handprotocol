// /admin/ → Keys → "Replace database key": the owner swaps the Supabase
// secret key the site runs on without opening Netlify. The key must stay a
// Netlify env var (the site needs it to reach the database at all), so the
// owner pastes, for this one request, a Netlify personal access token. The
// token is used for five calls and dropped: never stored, never logged.
//
//   1. the new key really opens THIS project (a one-row read of the editors table)
//   2. the token can see THIS site (SITE_ID, given to functions by Netlify)
//   3. SUPABASE_SERVICE_ROLE_KEY is set on the site: read which contexts it has
//   4. (only on a site with no <PREFIX>_SESSION_SECRET, whose sealing root is
//      the database key itself) a fresh random session secret goes in too, and
//      every sealed value is copied into a 'rekey' row sealed under it, so the
//      new deploy can re-seal them (lib/secrets.mjs)
//   5. PATCH the key for each context, then start a build
// Any failure undoes the steps before it: the site keeps its current key.
//
// Live is detected without the token: the running function's key has the
// fingerprint the switch recorded. Then the screen offers "Delete the old key
// in Supabase", and the re-key row (if any) is finished and removed.
//
// Stored as secrets row 'dbkey': meta only (hints, dates, the pending
// fingerprint: a truncated SHA-256 of a long random key, useless to anyone).

import crypto from 'node:crypto';
import { config, siteEnv } from './config.mjs';
import { dbConfigured, sb, supabaseUrl } from './db.mjs';
import { open, readSecret, REKEY, seal, secretsAvailable, writeSecret } from './secrets.mjs';
import { netlify, NETLIFY_NEW_TOKEN_URL } from './netlify-api.mjs';

export const DB_ROW = 'dbkey';
export const ENV_KEY = 'SUPABASE_SERVICE_ROLE_KEY';
export const STUCK_MS = 15 * 60e3; // a build that is not live after this gets a "look in Netlify" button
export const OLD_KEY_DAYS = 7; // how long "Delete the old key" stays offered

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function jwtRole(key) {
  const parts = key.split('.');
  if (parts.length !== 3) return '';
  try { return String(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role || ''); } catch (_) { return ''; }
}

// What was pasted, or why it is the wrong thing. Pure.
export function classifyDbKey(raw) {
  const key = String(raw || '').replace(/\s+/g, '');
  if (!key) return { ok: false, error: 'Paste the new secret key first.' };
  if (/^sb_publishable_/.test(key)) return { ok: false, error: 'That is the publishable key. Copy a secret key instead: it starts with sb_secret_.' };
  if (/^sb_secret_[A-Za-z0-9_-]{16,200}$/.test(key)) return { ok: true, key, kind: 'secret' };
  const role = jwtRole(key);
  if (role === 'service_role') return { ok: true, key, kind: 'legacy' };
  if (role === 'anon') return { ok: false, error: 'That is the anon key, which anyone can see. Copy a secret key instead: it starts with sb_secret_.' };
  return { ok: false, error: 'That does not look like a Supabase secret key. It starts with sb_secret_. Copy it again, the whole thing.' };
}

export function classifyToken(raw) {
  const token = String(raw || '').replace(/\s+/g, '');
  if (!token) return { ok: false, error: 'Paste the Netlify token too.' };
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) return { ok: false, error: 'That does not look like a Netlify access token. Copy it again, the whole thing.' };
  return { ok: true, token };
}

export const fingerprint = (key) => crypto.createHash('sha256').update(String(key || '')).digest('hex').slice(0, 16);

// "sb_secret_AbCd…WXYZ": what Supabase's own key list shows, so the owner
// can tell which one to delete. Never enough to use.
export function dbHint(key) {
  const k = String(key || '');
  if (!k) return '';
  const m = /^sb_secret_/.exec(k);
  return m ? `sb_secret_${k.slice(10, 14)}…${k.slice(-4)}` : `…${k.slice(-4)}`;
}

export function projectRef() {
  if (config.supabase && config.supabase.projectRef) return config.supabase.projectRef;
  try { return new URL(supabaseUrl()).hostname.split('.')[0]; } catch (_) { return ''; }
}
export function supabaseKeysUrl(ref = projectRef()) {
  return ref ? `https://supabase.com/dashboard/project/${ref}/settings/api-keys` : 'https://supabase.com/dashboard/projects';
}
export function netlifySiteId() {
  return process.env.SITE_ID || '';
}
export function netlifyDeploysUrl() {
  const name = process.env.SITE_NAME || (config.netlify && config.netlify.siteName) || '';
  return name ? `https://app.netlify.com/sites/${name}/deploys` : 'https://app.netlify.com';
}

// 1. One row from the editors table with the NEW key.
export async function verifyDbKey(key) {
  let res;
  try {
    res = await fetch(`${supabaseUrl()}/rest/v1/${config.tables.editors}?select=id&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Accept-Profile': config.supabase.schema },
    });
  } catch (_) {
    throw bad('Supabase did not answer. Nothing was changed. Try again in a minute.', 409);
  }
  if (res.ok) return true;
  if (res.status === 401 || res.status === 403) throw bad('Supabase does not accept that key for this website’s database. Make sure you copied a secret key from this project, the whole thing.');
  throw bad(`Supabase answered ${res.status}. Nothing was changed. Try again in a minute.`, 409);
}

async function readMeta() {
  if (!secretsAvailable()) return {};
  const s = await readSecret(DB_ROW).catch(() => null);
  return (s && s.meta) || {};
}

// Every readable sealed value, sealed again under `root`, in one 'rekey' row.
async function writeRekeyBundle(root) {
  const rows = (await sb('/{secrets}?select=name,value')) || [];
  const out = {};
  rows.forEach((r) => {
    if (!r || r.name === REKEY) return;
    const v = open(r.value);
    if (v !== null) out[r.name] = v;
  });
  await sb('/{secrets}', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { name: REKEY, value: seal({ rows: out }, root), meta: { created_at: new Date().toISOString() }, updated_at: new Date().toISOString() } });
}
async function dropRekey() {
  await sb(`/{secrets}?name=eq.${REKEY}`, { method: 'DELETE', prefer: 'return=minimal' });
}

// The new deploy: re-seal what the bundle carries (readSecret does it), drop it.
async function finishRekey() {
  const rows = await sb(`/{secrets}?name=eq.${REKEY}&select=value`).catch(() => null);
  if (!rows || !rows[0]) return;
  const bundle = open(rows[0].value);
  if (!bundle || !bundle.rows) return; // not ours to open (still the old deploy)
  for (const name of Object.keys(bundle.rows)) await readSecret(name).catch(() => null);
  await dropRekey().catch(() => {});
}

export async function dbKeyStatus({ now = Date.now(), finish = true } = {}) {
  let meta = await readMeta();
  const current = process.env[ENV_KEY] || '';
  const p = meta.pending || null;
  let live = false, justLive = false;
  if (p && p.fingerprint === fingerprint(current)) {
    live = true;
    if (finish && secretsAvailable()) {
      await finishRekey().catch(() => {});
      const { pending, ...rest } = meta;
      meta = { ...rest, live_at: new Date(now).toISOString() };
      await writeSecret(DB_ROW, {}, meta).catch(() => {});
      justLive = true;
    }
  }
  const liveAt = meta.live_at ? Date.parse(meta.live_at) : 0;
  const pending = Boolean(p) && !live;
  return {
    canReplace: Boolean(dbConfigured() && secretsAvailable() && netlifySiteId()),
    why: !netlifySiteId() ? 'This copy of the site is not running on Netlify, so the key cannot be replaced from here.' : '',
    hint: dbHint(current),
    replaced_at: meta.replaced_at || null,
    replaced_by: meta.replaced_by || '',
    pending,
    stuck: pending && now - Date.parse(p.started_at) > STUCK_MS,
    started_at: pending ? p.started_at : null,
    signs_out: pending ? Boolean(p.signs_out) : false,
    live: justLive || Boolean(liveAt && now - liveAt < OLD_KEY_DAYS * 864e5),
    old_hint: meta.old_hint || '',
    keysUrl: supabaseKeysUrl(),
    tokenUrl: NETLIFY_NEW_TOKEN_URL,
    deploysUrl: netlifyDeploysUrl(),
  };
}

// Steps 1-5. Returns the new status. Throws a plain-words error (status < 500)
// naming the step that failed; by then everything before it is undone.
export async function replaceDbKey({ key: rawKey, token: rawToken, editor, now = Date.now() }) {
  const k = classifyDbKey(rawKey);
  if (!k.ok) throw bad(k.error);
  const t = classifyToken(rawToken);
  if (!t.ok) throw bad(t.error);
  if (!dbConfigured() || !secretsAvailable()) throw bad('This site cannot replace its database key from here yet. Ask HAND.', 409);
  const siteId = netlifySiteId();
  if (!siteId) throw bad('This copy of the site is not running on Netlify, so the key cannot be replaced from here.', 409);
  const oldKey = process.env[ENV_KEY] || '';
  if (k.key === oldKey) throw bad('That is the key the site already uses. Make a new secret key in Supabase, then paste that one.');
  const before = await dbKeyStatus({ now, finish: false });
  if (before.pending && !before.stuck) throw bad('A new key is already on its way: the site is restarting. Give it a minute.', 409);

  await verifyDbKey(k.key);

  const token = t.token;
  const site = await netlify.site(token, siteId);
  if (!site.ok) {
    if (site.status === 401 || site.status === 403) throw bad('Netlify does not accept that token. Make a new one and paste it. Nothing was changed.');
    if (site.status === 404) throw bad('That token cannot see this website. Make it while signed in to the Netlify account that holds the site. Nothing was changed.');
    throw bad('Netlify did not answer. Nothing was changed. Try again in a minute.', 409);
  }
  const account = (site.data && (site.data.account_id || site.data.account_slug)) || '';
  if (!account) throw bad('Netlify did not say which team holds this website. Nothing was changed. Ask HAND.', 409);
  const cur = await netlify.getEnv(token, account, siteId, ENV_KEY);
  if (!cur.ok) {
    if (cur.status === 404) throw bad('The database key is not set on this website in Netlify (it may be set for the whole team). Nothing was changed. Ask HAND.', 409);
    throw bad('Netlify would not show the website’s settings. Nothing was changed. Try again in a minute.', 409);
  }
  const contexts = ((cur.data && cur.data.values) || []).map((v) => ({ context: v.context, context_parameter: v.context_parameter || undefined })).filter((v) => v.context);
  if (!contexts.length) contexts.push({ context: 'all' });

  const newRoot = siteEnv('SESSION_SECRET') ? '' : crypto.randomBytes(32).toString('base64url');
  const undo = [];
  const fail = async (step) => {
    let clean = true;
    for (const fn of undo.reverse()) { const r = await fn().catch(() => ({ ok: false })); if (r && r.ok === false) clean = false; }
    return clean
      ? bad(`Netlify could not ${step}. Nothing was changed: the site still uses its current key.`, 409)
      : bad(`Netlify could not ${step}, and could not put everything back. The site may restart with the new key. Ask HAND to check the database key in Netlify.`, 409, { partial: true });
  };
  if (newRoot) {
    try { await writeRekeyBundle(newRoot); } catch (_) { throw bad('The site could not prepare its stored keys for the switch. Nothing was changed. Try again in a minute.', 409); }
    undo.push(() => dropRekey().then(() => ({ ok: true })));
    const made = await netlify.createEnv(token, account, siteId, `${config.envPrefix}_SESSION_SECRET`, newRoot);
    if (!made.ok) throw await fail('save a new sign-in secret');
    undo.push(() => netlify.deleteEnv(token, account, siteId, `${config.envPrefix}_SESSION_SECRET`));
  }
  for (const c of contexts) {
    const r = await netlify.setEnvValue(token, account, siteId, ENV_KEY, { ...c, value: k.key });
    if (!r.ok) throw await fail('save the new key');
    undo.push(() => netlify.setEnvValue(token, account, siteId, ENV_KEY, { ...c, value: oldKey }));
  }
  const build = await netlify.build(token, siteId);
  if (!build.ok) throw await fail('start the restart');
  // The token goes out of scope here; nothing above kept it.

  const iso = new Date(now).toISOString();
  const meta = await readMeta();
  const { live_at, ...rest } = meta;
  await writeSecret(DB_ROW, {}, {
    ...rest,
    hint: dbHint(k.key),
    old_hint: dbHint(oldKey),
    replaced_at: iso,
    replaced_by: editor ? editor.email : '',
    pending: { fingerprint: fingerprint(k.key), started_at: iso, signs_out: Boolean(newRoot) },
  }, editor).catch((err) => console.warn('[db-key] switched, but could not record it:', err && err.message));
  return dbKeyStatus({ now, finish: false });
}
