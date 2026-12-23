// Magic-link email via Resend. Best effort: returns { ok:false } when the
// sender is not configured instead of throwing. Colors come from the theme.
//
// Env: RESEND_API_KEY (or, with config.keys, the sending key the owner pasted in
// /admin/, which wins: lib/site-keys.mjs), EMAIL_FROM (verified sender, e.g. "Studio <hello@…>"),
// EMAIL_REPLY_TO (optional: where a customer's reply lands, e.g. the
// owner's inbox when EMAIL_FROM is a no-reply address on the site's domain),
// EMAIL_DAILY_CAP (optional: most mails this site sends in a rolling 24 h,
// sign-in links not counted; default 30, see "Daily cap" below).

import { BOOKING, config, siteEnv, siteName } from './config.mjs';
import { dbConfigured, sb } from './db.mjs';
import { escapeHtml } from './html.mjs';
import { renderMail } from './mail-layout.mjs';
import { loadSiteKeys, siteKey } from './site-keys.mjs';
import { CONTENT_KEY } from '../../../site/schema.mjs';

// Await loadSiteKeys() first: a site may have only the key its owner pasted.
export function emailConfigured() {
  return Boolean(siteKey('resend_send') && process.env.EMAIL_FROM);
}

// The default Reply-To: EMAIL_REPLY_TO when it holds one plain address.
// A payload's own reply_to wins (the owner's notice replies to the customer).
const PLAIN_EMAIL_RE = /^[^\s@<>",]+@[^\s@<>",]+\.[A-Za-z]{2,24}$/;
const plainEmail = (v) => {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return s.length <= 254 && PLAIN_EMAIL_RE.test(s) && !/@example\.(com|org|net)$/.test(s) ? s : '';
};
// For logs: "ana@example.com" → "a***@example.com". Addresses never land
// in function logs whole.
export function maskEmails(text) {
  return String(text == null ? '' : text).replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '$1***@$2');
}
export function defaultReplyTo() {
  const v = String(process.env.EMAIL_REPLY_TO || '').trim();
  return PLAIN_EMAIL_RE.test(v) ? v : '';
}

// --- Reply-To for mail to a visitor or customer -------------------------------
//
// Every site sends from one shared sender (HAND's address under the site's
// name), so a customer who presses Reply must reach the OWNER, not HAND.
// First usable address wins:
//   1. EMAIL_REPLY_TO (env, set by hand per site)
//   2. config.email.replyTo (site.config.mjs)
//   3. the published contact email (content doc: contact.email, the address
//      the owner already shows on the site)
//   4. for a form, that form's own recipients (forms.<name>.notify)
//   5. the owner's notice list (<PREFIX>_BOOKING_NOTIFY → _FORM_NOTIFY →
//      booking.notify → _OWNER_EMAILS)
// '' when none is set: the mail goes without a Reply-To, as before.
const CONTACT_TTL_MS = 5 * 60 * 1000;
let contactCache = { at: 0, email: '' };
async function publishedContactEmail() {
  if (!dbConfigured()) return '';
  if (Date.now() - contactCache.at < CONTACT_TTL_MS) return contactCache.email;
  let email = '';
  try {
    const rows = await sb(`/{content}?key=eq.${CONTENT_KEY}&select=value`);
    const doc = rows && rows[0] && rows[0].value;
    email = plainEmail(doc && doc.contact && doc.contact.email);
  } catch (err) {
    console.warn('[email] contact email unreadable, Reply-To falls back:', err && err.message ? err.message.slice(0, 120) : err);
  }
  contactCache = { at: Date.now(), email };
  return email;
}
export function _resetReplyToCache() { contactCache = { at: 0, email: '' }; }

function noticeListFirst() {
  const sources = [siteEnv('BOOKING_NOTIFY'), siteEnv('FORM_NOTIFY'), (BOOKING && BOOKING.notify) || [], siteEnv('OWNER_EMAILS')];
  for (const src of sources) {
    const list = Array.isArray(src) ? src : String(src || '').split(',');
    for (const v of list) { const e = plainEmail(v); if (e) return e; }
  }
  return '';
}

// `also`: addresses to try after the contact email, before the site-wide
// notice list (forms pass that form's own notify list).
export async function ownerReplyTo({ also = [] } = {}) {
  return plainEmail(process.env.EMAIL_REPLY_TO)
    || plainEmail(config.email && config.email.replyTo)
    || (await publishedContactEmail())
    || (Array.isArray(also) ? also : []).map(plainEmail).find(Boolean)
    || noticeListFirst();
}

// --- Daily cap ------------------------------------------------------------------
//
// Client sites share HAND's Resend account (and its daily quota) with HAND's
// own sign-in mail, so a flood on one site's public form must not eat it.
// Counted in command.rate_hits through command.rate_take (migration 057,
// already applied in the shared project), bucket 'site-mail', key = slug.
//   kind 'signin'   sign-in links: never counted, never blocked (auth.mjs
//                   already limits links per editor per hour).
//   kind 'owner'    notices to the owner: counted; held back once the cap is
//                   reached; sent anyway when the counter cannot be read
//                   (they only reach the owner's own inbox).
//   kind 'customer' mail to a typed-in address the public can trigger (form
//                   confirmations, the "request received" booking mail):
//                   counted; held back at the cap AND when the counter cannot
//                   be read (fails closed).
//   kind 'booking'  mail to a customer who already booked, sent because the
//                   owner acted or the customer used their own manage link
//                   (confirmed, proposed, declined, cancelled, reminder):
//                   counted when there is room, NEVER held back. The public
//                   cannot trigger it, and a held-back reminder is marked as
//                   done and lost, so a spam run elsewhere on the shared
//                   account must not cost a real customer their booking mail.
// Every counted mail also takes a slot of the shared HAND-account ceiling
// (bucket email:hand-account, key all, EMAIL_ACCOUNT_DAILY_CAP, default 70,
// "off" for a site that sends through its own Resend account): HAND's site,
// its inbound forwarder and Command Center take from it too, so the rest of
// the account's daily quota stays free for sign-in mail.
// With no database configured at all (local dev, tests) there is no counter
// and nothing is held back; every live site has one.
const DEFAULT_DAILY_CAP = 30;
const DAY_SECONDS = 24 * 60 * 60;
export function dailyCap() {
  const n = Number.parseInt(process.env.EMAIL_DAILY_CAP || '', 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DAILY_CAP;
}

const DEFAULT_ACCOUNT_DAILY_CAP = 70;
export function accountCap() {
  const raw = String(process.env.EMAIL_ACCOUNT_DAILY_CAP || '').trim().toLowerCase();
  if (raw === 'off') return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_ACCOUNT_DAILY_CAP;
}

// true / false, or throws when the counter cannot be read.
async function rateTake(bucket, key, limit) {
  const r = await sb('/rpc/rate_take', { method: 'POST', body: { p_bucket: bucket, p_key: key, p_window_seconds: DAY_SECONDS, p_limit: limit } });
  return r === true;
}

// { ok:true } to send, or { ok:false, reason } to hold back. Never throws.
export async function takeMailBudget(kind = 'customer') {
  if (kind === 'signin' || !dbConfigured()) return { ok: true };
  const account = accountCap();
  const steps = [['site-mail', config.slug, dailyCap(), 'email-daily-cap'], ...(account === null ? [] : [['email:hand-account', 'all', account, 'email-account-cap']])];
  for (const [bucket, key, limit, reason] of steps) {
    let allowed;
    try {
      allowed = await rateTake(bucket, key, limit);
    } catch (err) {
      const msg = err && err.message ? err.message.slice(0, 160) : String(err);
      if (kind === 'owner' || kind === 'booking') {
        console.warn(`[email] ${bucket} counter unreadable, ${kind} mail sent anyway: ${msg}`);
        return { ok: true };
      }
      console.warn(`[email] ${bucket} counter unreadable, ${kind} mail held back: ${msg}`);
      return { ok: false, reason: 'email-budget-unknown' };
    }
    if (!allowed) {
      if (kind === 'booking') {
        console.warn(`[email] ${bucket} cap ${limit} reached, booking mail sent anyway`);
        continue;
      }
      console.warn(`[email] ${bucket} cap ${limit} reached, ${kind} mail held back`);
      return { ok: false, reason };
    }
  }
  return { ok: true };
}

// The PostgREST filter that finds an editor by address, for sign-in and for
// adding an editor. ilike keeps a mixed-case row matching, but PostgREST reads
// * and % (and _) in its value as wildcards, so "*@*.io" would match the first
// editor. Escape _ (common in real emails) and refuse the rest: null means
// "no such editor".
export function emailFilter(email) {
  if (/[*%\\]/.test(email)) return null;
  return `ilike.${encodeURIComponent(email.replace(/_/g, '\\_'))}`;
}

// One Resend call. Never throws: { ok, id } or { ok:false, reason }.
// Customer-typed names land in subjects: one line, no control characters.
export function oneLine(value, max = 200) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// payload: { to: [], subject, html, text, reply_to?, attachments?: [{ filename, content (base64) }] }
// opts.kind: 'signin' | 'owner' | 'booking' | 'customer' (default: the strictest).
export async function sendEmail(payload, { kind = 'customer' } = {}) {
  await loadSiteKeys();
  if (!emailConfigured()) return { ok: false, reason: 'email-unconfigured' };
  const budget = await takeMailBudget(kind);
  if (!budget.ok) return budget;
  return deliver(payload);
}

// The Resend call itself, no budget. Never throws.
async function deliver(payload) {
  const replyTo = defaultReplyTo();
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${siteKey('resend_send')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, ...(replyTo ? { reply_to: replyTo } : {}), ...payload, subject: oneLine(payload.subject) }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.warn(`[email] resend ${res.status}: ${maskEmails(body.slice(0, 200))}`);
      return { ok: false, reason: `email-${res.status}` };
    }
    const data = await res.json().catch(() => ({}));
    return { ok: true, id: data.id };
  } catch (err) {
    console.warn('[email] resend threw:', err && err.message);
    return { ok: false, reason: 'email-network' };
  }
}

// Worth another try: rate limited, the provider's own trouble, or no answer.
// A 4xx means the mail itself is wrong; sending it again cannot help.
const RETRY_DELAYS_MS = [400, 1200];
const retryable = (reason) => reason === 'email-network' || reason === 'email-429' || /^email-5\d\d$/.test(String(reason));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// sendEmail with two retries and growing waits. Never throws:
// { ok, id?, reason?, tries }. `sleep` is for tests. One budget hit per mail,
// not per try.
export async function sendEmailWithRetry(payload, { delays = RETRY_DELAYS_MS, sleep = wait, kind = 'customer' } = {}) {
  await loadSiteKeys();
  if (!emailConfigured()) return { ok: false, reason: 'email-unconfigured', tries: 0 };
  const budget = await takeMailBudget(kind);
  if (!budget.ok) return { ...budget, tries: 0 };
  let r = { ok: false, reason: 'email-unsent' };
  for (let i = 0; i <= delays.length; i++) {
    if (i) await sleep(delays[i - 1]);
    r = await deliver(payload);
    if (r.ok || !retryable(r.reason)) return { ...r, tries: i + 1 };
  }
  return { ...r, tries: delays.length + 1 };
}

// The themed card every site email sits in. `eyebrow` is the site name.
// `preheader`: the line an inbox shows next to the subject (hidden in the
// mail itself). `footer`: HTML under the card, outside it.
const PRE_PAD = '&#8203;&zwnj;&nbsp;'.repeat(60);
export function emailShell(inner, { theme = config.theme, eyebrow = siteName(), preheader = '', footer = '' } = {}) {
  const t = theme;
  const bg = t.bg, card = t['bg-2'] || t.bg, ink = t.ink, accent2 = t['accent-2'] || t.accent;
  const pre = preheader ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${bg};opacity:0;">${escapeHtml(preheader)}${PRE_PAD}</div>` : '';
  return `${pre}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${bg}" style="background:${bg};border-collapse:collapse;"><tr><td align="center" style="padding:28px 14px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:${ink};">
  <div style="max-width:560px;margin:0 auto;text-align:left;background:${card};border:1px solid ${accent2}40;border-radius:16px;padding:26px 22px;">
    <p style="margin:0 0 6px;font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:${accent2};font-weight:700;">${escapeHtml(eyebrow)}</p>
    ${inner}
  </div>
  ${footer ? `<div style="max-width:560px;margin:0 auto;text-align:center;padding:18px 12px 0;">${footer}</div>` : ''}
</td></tr></table>`;
}

// The sign-in email: the themed shell, one button, the link spelled out for
// a mail app that drops buttons, and a nudge toward a password next time.
export function loginEmailHtml({ link, name, hasPassword = false }) {
  if (config.mailLook) {
    return renderMail({
      look: config.mailLook.look, name, subject: `Your ${name} sign-in link`, status: 'Sign in', over: 'Edit your site', hero: 'Open your editor', under: 'This link works once, for 20 minutes',
      preheader: 'Your one-time link to open the editor. It expires in 20 minutes.',
      button: { label: 'Open my editor', url: link },
      note: [`Button not working? Paste this into your browser:\n${link}`, hasPassword ? 'You can also sign in with your password.' : 'Tired of opening email to sign in? Add a password under Menu, Your sign-in.'],
      why: `Didn’t ask for this? Ignore it: nothing changes.\n${name} · ${config.productionUrl.replace(/^https?:\/\//, '')}`,
    }).html;
  }
  const t = config.theme;
  const ink = t.ink, muted = t['ink-3'] || t['ink-2'] || t.ink, accent = t.accent, accent2 = t['accent-2'] || t.accent, onAccent = t['on-accent'] || '#ffffff';
  const host = config.productionUrl.replace(/^https?:\/\//, '');
  const inner = `
    <h1 style="margin:0 0 14px;font-size:22px;line-height:1.2;color:${ink};">Sign in to edit your site</h1>
    <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:${ink};">Tap the button to open your editor. The link works once and expires in 20 minutes.</p>
    <p style="margin:0 0 22px;"><a href="${escapeHtml(link)}" style="display:inline-block;background:${accent};color:${onAccent};text-decoration:none;font-weight:700;padding:14px 24px;border-radius:999px;">Open my editor</a></p>
    <p style="margin:0 0 14px;font-size:12px;line-height:1.6;color:${muted};">Button not working? Paste this into your browser:<br><span style="word-break:break-all;color:${accent2};">${escapeHtml(link)}</span></p>
    <p style="margin:0;font-size:12px;line-height:1.6;color:${muted};">${hasPassword ? 'You can also sign in with your password.' : 'Tired of opening email to sign in? Add a password under Menu → Your sign-in.'} Didn’t ask for this? Ignore it: nothing changes.</p>`;
  const footer = `<p style="margin:0;font-size:12px;line-height:1.6;color:${muted};">${escapeHtml(name)} · <a href="${escapeHtml(config.productionUrl)}" style="color:${accent2};">${escapeHtml(host)}</a></p>`;
  return emailShell(inner, { eyebrow: name, preheader: 'Your one-time link to open the editor. It expires in 20 minutes.', footer });
}

export async function sendLoginEmail({ to, link, siteName: nameOverride, hasPassword = false }) {
  await loadSiteKeys();
  if (!emailConfigured()) return { ok: false, reason: 'email-unconfigured' };
  const name = nameOverride || siteName();
  const subject = `Your ${name} sign-in link`;
  const text = `Sign in to edit ${name}:\n\n${link}\n\nThis link works once and expires in 20 minutes. If you didn't request it, ignore this email.`;
  return sendEmail({ to: Array.isArray(to) ? to : [to], subject, html: loginEmailHtml({ link, name, hasPassword }), text }, { kind: 'signin' });
}
