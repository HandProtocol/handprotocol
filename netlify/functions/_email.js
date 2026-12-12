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
//
// Best-effort: never throws. Underscore prefix keeps Netlify from deploying
// this helper as its own function endpoint.

const { take, hashKey } = require('./_ratelimit.js');

const DEFAULT_DAILY_CAP = 50;
const DAY_SECONDS = 24 * 60 * 60;

function dailyCap() {
  const n = Number.parseInt(process.env.EMAIL_DAILY_CAP || '', 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DAILY_CAP;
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

async function sendEmail({ to, subject, html, text, replyTo } = {}) {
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
    console.warn(`[email] skipped, daily budget unreadable (${budget.reason}): ${String(subject || '').slice(0, 80)}`);
    return { ok: false, reason: 'email-budget-unknown' };
  }
  if (!budget.allowed) {
    console.warn(`[email] skipped, daily cap ${dailyCap()} reached: ${String(subject || '').slice(0, 80)}`);
    return { ok: false, reason: 'email-daily-cap' };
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
      console.warn(`[email] resend send failed ${res.status}: ${errBody.slice(0, 200)}`);
      return { ok: false, reason: `email-${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    console.warn(`[email] resend send threw: ${err && err.message}`);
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

// Receipt to the person who filled in a public form. Anyone can type anyone's
// address into a form, so: at most one receipt per address per bucket per 24h,
// and callers must not echo anything the visitor typed except safeFirstName().
// Counts against the site-wide daily cap like every other send.
async function sendReceipt(bucket, email, { subject, text, html } = {}) {
  const once = await take(`receipt:${bucket}`, hashKey(`to:${String(email).toLowerCase()}`), DAY_SECONDS, 1);
  if (!once.ok) return { ok: false, reason: 'receipt-budget-unknown' };
  if (!once.allowed) return { ok: false, reason: 'receipt-already-sent' };
  return sendEmail({ to: email, subject, text, html });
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
  safeFirstName,
  receiptHtml,
  receiptText,
  escapeHtml,
  headerSafe,
  dailyCap,
  DAY_SECONDS,
};
