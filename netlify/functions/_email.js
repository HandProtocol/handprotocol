// Shared transactional email sender for Netlify Functions (Node runtime, process.env).
//
// Telegram-first system: email is best-effort and completely no-op when
// unconfigured, so nothing breaks before the Resend sending domain is verified.
//
// Sends via Resend (same account as the mailing-list signup flow):
//   RESEND_API_KEY   — Resend API key (same account as the mailing list)
//   EMAIL_FROM       — verified sender, e.g. "HAND Protocol <team@handprotocol.org>"
//   EMAIL_TO_OPS     — default ops recipient for system notifications
//                      (feedback, applications); used when `to` is omitted
//   EMAIL_DAILY_CAP  — max emails this site sends per rolling 24h (default 50).
//                      Resend's free plan stops at 100/day for the WHOLE account
//                      (yuhm auth mail and client sites share it), so a flood on
//                      one public form must not be able to eat the quota.
//                      Counted in command.rate_hits (migration 057); if the
//                      counter can't be reached we skip the email (fail closed).
//   EMAIL_ACCOUNT_DAILY_CAP — ceiling for everything EXCEPT sign-in mail that goes
//                      out through HAND's Resend account in a rolling 24h
//                      (default 70; "off" skips it). This site, the inbound
//                      forwarder, Command Center and the client sites all take
//                      from the same counter (bucket email:hand-account), so the
//                      rest of the account's daily quota stays free for sign-in
//                      mail (Supabase Auth for yuhm and Command, the client
//                      sites' sign-in links), which never counts here. Set the
//                      same value on every site that uses the account.
//
// Best-effort: never throws. Underscore prefix keeps Netlify from deploying
// this helper as its own function endpoint.

const { take, count, hashKey } = require('./_ratelimit.js');

const DEFAULT_DAILY_CAP = 50;
const DAY_SECONDS = 24 * 60 * 60;

function dailyCap() {
  const n = Number.parseInt(process.env.EMAIL_DAILY_CAP || '', 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DAILY_CAP;
}

// The shared account ceiling (see EMAIL_ACCOUNT_DAILY_CAP above).
const DEFAULT_ACCOUNT_DAILY_CAP = 70;
function accountCap() {
  const raw = String(process.env.EMAIL_ACCOUNT_DAILY_CAP || '').trim().toLowerCase();
  if (raw === 'off') return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_ACCOUNT_DAILY_CAP;
}
// { ok, allowed } like take(); always allowed when the ceiling is off.
async function takeAccountBudget() {
  const cap = accountCap();
  if (cap === null) return { ok: true, allowed: true };
  return take('email:hand-account', 'all', DAY_SECONDS, cap);
}

// For logs: "ana@example.com" -> "a***@example.com". Accepts any value
// (objects are JSON-encoded first). Addresses never land in logs whole.
function maskEmails(value) {
  const s = typeof value === 'string' ? value : (() => { try { return JSON.stringify(value); } catch { return String(value); } })();
  return String(s == null ? '' : s).replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '$1***@$2');
}

function escapeHtml(input) {
  return String(input == null ? '' : input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// One line, no control characters: user-typed names end up in subjects, and a
// CR/LF there is a header-injection attempt (or a send Resend rejects).
function headerSafe(input, max = 200) {
  return String(input == null ? '' : input)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// `tag` names the caller in logs (e.g. 'subscribe:ops'), so a skipped send is
// traceable without writing a visitor's name or subject line to the log.
async function sendEmail({ to, subject, html, text, replyTo, tag } = {}) {
  const label = tag ? String(tag).slice(0, 40) : 'untagged';
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;

  if (!apiKey || !from) {
    return { ok: false, reason: 'email-unconfigured' };
  }

  // `to` may be a string or array; default to EMAIL_TO_OPS when omitted.
  const recipient = to == null ? process.env.EMAIL_TO_OPS : to;
  if (!recipient || (Array.isArray(recipient) && recipient.length === 0)) {
    return { ok: false, reason: 'email-unconfigured' };
  }

  const budget = await take('email:day', 'site', DAY_SECONDS, dailyCap());
  if (!budget.ok) {
    console.warn(`[email] skipped, daily budget unreadable (${budget.reason}): ${label}`);
    return { ok: false, reason: 'email-budget-unknown' };
  }
  if (!budget.allowed) {
    console.warn(`[email] skipped, daily cap ${dailyCap()} reached: ${label}`);
    return { ok: false, reason: 'email-daily-cap' };
  }
  const account = await takeAccountBudget();
  if (!account.ok || !account.allowed) {
    console.warn(`[email] skipped, ${account.ok ? 'account ceiling reached' : `account budget unreadable (${account.reason})`}: ${label}`);
    return { ok: false, reason: account.ok ? 'email-account-cap' : 'email-budget-unknown' };
  }

  const body = {
    from,
    to: recipient,
    subject: headerSafe(subject),
  };
  if (html != null) body.html = String(html);
  if (text != null) body.text = String(text);
  if (replyTo != null) body.reply_to = replyTo;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const errBody = await res.text();
      console.warn(`[email] resend send failed ${res.status} (${label}): ${maskEmails(errBody.slice(0, 200))}`);
      return { ok: false, reason: `email-${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    console.warn(`[email] resend send threw (${label}): ${err && err.message}`);
    return { ok: false, reason: 'email-network' };
  }
}

// A first name that is safe to put in mail to an address someone typed into a
// public form: the first word only, letters / apostrophes / hyphens, short.
// No dots, slashes or colons survive, so it can't carry a link.
function safeFirstName(name) {
  const first = String(name == null ? '' : name).trim().split(/\s+/)[0] || '';
  const clean = first.normalize('NFC').replace(/[^\p{L}\p{M}'’-]/gu, '').slice(0, 24);
  return clean || 'there';
}

// A bare address and nothing else: no display name, angle brackets, quotes,
// commas or spaces. The public forms use it before an address reaches a To:
// header or a dedupe key, because "x<someone@example.com>" would pass a loose
// check, count as a new mailbox each time, and put the visitor's word in To:.
const PLAIN_EMAIL_RE = /^[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
function isPlainEmail(email) {
  const s = String(email == null ? '' : email);
  return s.length <= 254 && PLAIN_EMAIL_RE.test(s);
}

// The mailbox an address really lands in, for dedupe keys only (never for
// sending): lowercased, any +tag dropped, and for Gmail the dots too, since
// name+1@gmail.com and n.ame@gmail.com all reach name@gmail.com.
function mailboxKey(email) {
  const s = String(email == null ? '' : email).trim().toLowerCase();
  const at = s.lastIndexOf('@');
  if (at < 1) return s;
  let local = s.slice(0, at);
  let domain = s.slice(at + 1);
  local = local.split('+')[0] || local;
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '') || local;
  return `${local}@${domain}`;
}

// Receipts' share of the site's daily cap: EMAIL_RECEIPT_DAILY_CAP, default
// 40% of EMAIL_DAILY_CAP, never more than it. Fails closed.
function receiptCap() {
  const n = Number.parseInt(process.env.EMAIL_RECEIPT_DAILY_CAP || '', 10);
  const share = Math.floor(dailyCap() * 0.4);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, dailyCap()) : share;
}
async function receiptShare() {
  const r = await take('email:receipt', 'site', DAY_SECONDS, receiptCap());
  if (!r.ok || !r.allowed) {
    console.warn(`[email] receipt skipped: ${r.ok ? `receipt share (${receiptCap()}) of the daily cap spent` : 'receipt budget unreadable'}`);
    return false;
  }
  return true;
}

// Receipt to the person who filled in a public form. Anyone can type anyone's
// address into a form, so: at most one receipt per mailbox per bucket per 24h,
// and callers must not echo anything the visitor typed except safeFirstName().
// Counts against the site-wide daily cap like every other send, and first
// against its own share of it (receiptCap, 40%): a flood of throwaway
// signups can spend the receipts' share but never the slots the ops emails
// need, and those carry the only copy of a note or an intake.
//
// The once-a-day slot is looked at first (rate_count) and taken only after
// Resend accepts the send, so a capped or failed send doesn't block that
// person's receipt for a day. Between the look and the send, a short claim
// (rate_take is atomic per key) lets only one of a burst of submits for the
// same mailbox through; a failed send then holds that mailbox for two
// minutes, not a day. Before migration 066 (no rate_count) it falls back to
// taking the slot up front.
const RECEIPT_CLAIM_SECONDS = 120;
async function sendReceipt(bucket, email, { subject, text, html } = {}) {
  if (!isPlainEmail(email)) return { ok: false, reason: 'receipt-bad-address' };
  const b = `receipt:${bucket}`;
  const key = hashKey(`to:${mailboxKey(email)}`);
  const tag = `receipt:${bucket}`;
  const seen = await count(b, key, DAY_SECONDS);
  if (seen.ok) {
    if (seen.n >= 1) return { ok: false, reason: 'receipt-already-sent' };
    const claim = await take(`${b}:claim`, key, RECEIPT_CLAIM_SECONDS, 1);
    if (!claim.ok) return { ok: false, reason: 'receipt-budget-unknown' };
    if (!claim.allowed) return { ok: false, reason: 'receipt-already-sent' };
    if (!(await receiptShare())) return { ok: false, reason: 'receipt-cap' };
    const sent = await sendEmail({ to: email, subject, text, html, tag });
    if (sent.ok) await take(b, key, DAY_SECONDS, 1);
    return sent;
  }
  if (!seen.missing) return { ok: false, reason: 'receipt-budget-unknown' };
  const once = await take(b, key, DAY_SECONDS, 1);
  if (!once.ok) return { ok: false, reason: 'receipt-budget-unknown' };
  if (!once.allowed) return { ok: false, reason: 'receipt-already-sent' };
  if (!(await receiptShare())) return { ok: false, reason: 'receipt-cap' };
  return sendEmail({ to: email, subject, text, html, tag });
}

// Plain, light HTML for receipts: paragraphs and links only.
// `blocks` is a list of { text } or { text, href, label } items; every string
// here is ours (never user-typed), but it is still escaped.
function receiptHtml(blocks) {
  const p = 'margin:0 0 16px;font:16px/1.6 -apple-system,Segoe UI,Inter,Helvetica,Arial,sans-serif;color:#111827;';
  const small = 'margin:24px 0 0;font:13px/1.5 -apple-system,Segoe UI,Inter,Helvetica,Arial,sans-serif;color:#6B7280;';
  const body = blocks
    .map((b) => {
      if (b.href) {
        const lead = b.text ? `${escapeHtml(b.text)}<br>` : '';
        return `<p style="${p}">${lead}<a href="${escapeHtml(b.href)}" style="color:#B45309;font-weight:600;">${escapeHtml(b.label || b.href)} &rarr;</a></p>`;
      }
      return `<p style="${b.small ? small : p}">${escapeHtml(b.text)}</p>`;
    })
    .join('\n');
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#FBF8F1;"><div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #E5E7EB;border-radius:12px;padding:28px;">${body}</div></body></html>`;
}

// The same blocks as plain text.
function receiptText(blocks) {
  return blocks
    .map((b) => (b.href ? `${b.text ? b.text + '\n' : ''}${b.label ? b.label + ': ' : ''}${b.href}` : b.text))
    .join('\n\n') + '\n';
}

module.exports = {
  sendEmail,
  sendReceipt,
  isPlainEmail,
  mailboxKey,
  safeFirstName,
  receiptHtml,
  receiptText,
  escapeHtml,
  headerSafe,
  dailyCap,
  receiptCap,
  DAY_SECONDS,
  takeAccountBudget,
  accountCap,
  maskEmails,
};
