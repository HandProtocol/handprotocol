// Reciprocate intake handler. Receives the /reciprocates/ form submission,
// adds the contact to a dedicated Resend audience (separate from the mailing
// list so intake replies and newsletter sends stay distinct), and sends a
// notification email to hand@handprotocol.org so a human is paged immediately.
//
// Env vars (Netlify dashboard → Site settings → Environment):
//   RESEND_API_KEY                 — Resend API key (write + send)
//   RESEND_RECIPROCATE_AUDIENCE_ID — UUID of the Reciprocate intake audience.
//                                   If unset the audience step is skipped;
//                                   the notification email still goes out.
//   RESEND_NOTIFY_FROM             — From: address for the notification email.
//                                   Defaults to "HAND Intake <hand@handprotocol.org>".
//   RESEND_NOTIFY_TO               — Where the notification lands.
//                                   Defaults to "hand@handprotocol.org".
//   EMAIL_DAILY_CAP                — shared site-wide daily send cap (see _email.js);
//                                   this function sends through Resend directly
//                                   but still counts against it.

const { take, count, hashKey } = require('./_ratelimit.js');
const { dailyCap, headerSafe, DAY_SECONDS, takeAccountBudget, maskEmails, sendReceipt, isPlainEmail, safeFirstName, mailboxKey, receiptHtml, receiptText } = require('./_email.js');

// Per-IP intakes per hour. Fails open if the counter is unreachable.
const IP_LIMIT = 5;
const IP_WINDOW_SECONDS = 3600;
const MAX_VARIANT_FIELDS = 12;
// How long an earlier delivered intake marks the next one as a follow-up.
// Two days is all the table keeps: rate_take (migration 057) prunes every row
// older than that on each write, so a longer window here would be a promise
// the data cannot keep.
const INTAKE_MEMORY_SECONDS = 2 * 24 * 60 * 60;

function clientIp(event) {
  const headers = (event && event.headers) || {};
  // Netlify sets x-nf-client-connection-ip itself; callers can't spoof it.
  return String(headers['x-nf-client-connection-ip'] || headers['client-ip'] || 'unknown').split(',')[0].trim();
}

// Keep only short string answers: the object is echoed into the ops email.
function cleanVariantFields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  for (const [k, v] of Object.entries(input).slice(0, MAX_VARIANT_FIELDS)) {
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') continue;
    out[String(k).slice(0, 60)] = String(v).trim().slice(0, 500);
  }
  return out;
}

const VARIANT_LABELS = {
  business: 'Impact entrepreneur / social venture',
  local_business: 'Community-rooted small business',
  grassroots: 'Grassroots organization'
};

const SIGNAL_LABELS = {
  website: 'Website',
  brand: 'Brand identity',
  llc: 'LLC formation',
  content: 'Content & social systems',
  automation: 'Automation that runs in the background',
  long_arc: 'Long-term accompaniment',
  not_sure: 'Not sure yet'
};

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
}

function splitName(full) {
  const trimmed = (full || '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return { firstName: '', lastName: '' };
  const parts = trimmed.split(' ');
  const firstName = parts.shift();
  const lastName = parts.join(' ');
  return { firstName, lastName };
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildNotificationHtml(payload) {
  const variantLabel = VARIANT_LABELS[payload.variant] || payload.variant || 'unknown';
  const signalLabels = (payload.signals || [])
    .map((s) => SIGNAL_LABELS[s] || s)
    .join(', ') || '—';

  const variantRows = Object.entries(payload.variant_fields || {})
    .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6B7280;font-size:13px;vertical-align:top;">${escapeHtml(k)}</td><td style="padding:4px 0;color:#111827;font-size:14px;">${escapeHtml(v)}</td></tr>`)
    .join('');

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif; max-width: 640px; margin: 0 auto; padding: 24px; color: #111827;">
      <p style="font-family: 'JetBrains Mono', monospace; font-size:11px; letter-spacing:0.12em; text-transform:uppercase; color:#D97706; margin: 0 0 12px;">New Reciprocate intake</p>
      <h1 style="font-size: 22px; font-weight: 700; letter-spacing: -0.02em; margin: 0 0 20px;">${escapeHtml(payload.name)} &middot; ${escapeHtml(variantLabel)}</h1>

      <table cellpadding="0" cellspacing="0" style="width:100%; border-collapse: collapse; margin-bottom: 24px;">
        <tr><td style="padding:4px 12px 4px 0;color:#6B7280;font-size:13px;vertical-align:top;">Email</td><td style="padding:4px 0;font-size:14px;"><a href="mailto:${escapeHtml(payload.email)}" style="color:#D97706;">${escapeHtml(payload.email)}</a></td></tr>
        ${payload.location ? `<tr><td style="padding:4px 12px 4px 0;color:#6B7280;font-size:13px;vertical-align:top;">Location</td><td style="padding:4px 0;font-size:14px;">${escapeHtml(payload.location)}</td></tr>` : ''}
        ${payload.role ? `<tr><td style="padding:4px 12px 4px 0;color:#6B7280;font-size:13px;vertical-align:top;">Self-described</td><td style="padding:4px 0;font-size:14px;">${escapeHtml(payload.role)}</td></tr>` : ''}
        ${variantRows}
        <tr><td style="padding:4px 12px 4px 0;color:#6B7280;font-size:13px;vertical-align:top;">Signals</td><td style="padding:4px 0;font-size:14px;">${escapeHtml(signalLabels)}</td></tr>
      </table>

      <div style="background:#FBF8F1; border:1px solid #FEF3C7; border-radius:12px; padding: 16px 20px;">
        <p style="font-size: 13px; font-weight: 600; color:#6B7280; margin: 0 0 8px; letter-spacing: 0.02em; text-transform: uppercase;">Where they are, what would help</p>
        <p style="font-size: 15px; line-height: 1.65; color: #111827; margin: 0; white-space: pre-wrap;">${escapeHtml(payload.story)}</p>
      </div>

      <p style="font-size: 13px; color: #6B7280; margin-top: 24px;">
        Reply within 5 business days. Even if it's a not-yet, send a real reply.
      </p>
    </div>
  `;
}

async function sendNotification(apiKey, payload, { followUp = false } = {}) {
  const from = process.env.RESEND_NOTIFY_FROM || 'HAND Intake <hand@handprotocol.org>';
  const to = process.env.RESEND_NOTIFY_TO || 'hand@handprotocol.org';
  const variantLabel = VARIANT_LABELS[payload.variant] || payload.variant || 'Reciprocate';

  const budget = await take('email:day', 'site', DAY_SECONDS, dailyCap());
  const account = budget.ok && budget.allowed ? await takeAccountBudget() : budget;
  if (!budget.ok || !budget.allowed || !account.ok || !account.allowed) {
    // The handler then returns 502, so the person is told to email hand@
    // directly; nothing identifying needs to go to the log.
    console.warn('Notification email skipped (daily cap, account ceiling or counter down)', { budget: budget.reason || (budget.allowed ? 'ok' : 'cap'), account: account.reason || (account.allowed ? 'ok' : 'cap') });
    return false;
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from,
      to: [to],
      reply_to: payload.email,
      subject: headerSafe(`[Reciprocate intake${followUp ? ', follow-up' : ''}] ${payload.name} · ${variantLabel}`),
      html: buildNotificationHtml(payload)
    })
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    console.error('Notification email failed', { status: res.status, data: maskEmails(data) });
  }
  return res.ok;
}

async function addToAudience(apiKey, audienceId, payload) {
  const { firstName, lastName } = splitName(payload.name);
  const res = await fetch(`https://api.resend.com/audiences/${audienceId}/contacts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      email: payload.email,
      first_name: firstName,
      last_name: lastName,
      unsubscribed: false
    })
  });

  const data = await res.json().catch(() => ({}));

  if (res.ok) {
    return { status: 'added', id: data.id };
  }

  const errorName = (data && data.name) || '';
  const errorMessage = (data && data.message) || '';

  if (
    res.status === 409 ||
    errorName === 'invalid_parameter' ||
    /already exists|already on the list/i.test(errorMessage)
  ) {
    return { status: 'duplicate' };
  }

  console.error('Audience add failed', { status: res.status, data: maskEmails(data) });
  return { status: 'error' };
}

// Receipt to the person who sent the intake. Repeats the promises the
// /reciprocates/ page already makes; never quotes what they typed.
function intakeReceipt(name, { followUp = false } = {}) {
  const blocks = [
    { text: `Hi ${safeFirstName(name)},` },
    { text: followUp
      ? "Thanks for the update on your work. We've added it to what you sent before. This note is automatic; the reply won't be."
      : "Thanks for telling us about your work. This note is automatic; the reply won't be. A real person at HAND reads every one." },
    { text: "What happens next: we read it and write back within five business days. If there's something to build on, we set up a 30-minute call within about two weeks. It's a conversation, not a sales meeting. If we're not a fit right now, you'll still get a reply that says so and points you somewhere useful." },
    { text: "While you wait, our free course on building with AI is open to everyone.", label: 'Start the free course', href: 'https://handprotocol.org/learn/' },
    { text: 'Want to add something? Just reply to this email.' },
    { text: 'HAND Protocol · Austin, Texas · handprotocol.org' },
    { small: true, text: "You got this because this address was entered on handprotocol.org/reciprocates. If that wasn't you, reply and we'll delete it." }
  ];
  return { subject: 'Your note about your work is in · HAND Protocol', text: receiptText(blocks), html: receiptHtml(blocks) };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch (err) {
    return json(400, { error: 'Invalid JSON' });
  }

  // Honeypot — return a fake success so bots don't retry.
  if (payload.website && String(payload.website).trim().length > 0) {
    return json(200, { status: 'received' });
  }

  const limit = await take('intake:ip', hashKey(`ip:${clientIp(event)}`), IP_WINDOW_SECONDS, IP_LIMIT);
  if (limit.ok && !limit.allowed) {
    return json(429, { error: 'Too many notes from here. Please email hand@handprotocol.org directly.' });
  }

  const variant = String(payload.variant || 'business').trim();
  const name = String(payload.name || '').trim().replace(/\s+/g, ' ');
  const email = String(payload.email || '').trim().toLowerCase();
  const story = String(payload.story || '').trim();

  if (!name || name.length > 120) {
    return json(422, { field: 'name', message: 'What should we call you?' });
  }
  if (!email || !isPlainEmail(email)) {
    return json(422, { field: 'email', message: 'Please enter an email we can reach you at.' });
  }
  if (!story || story.length < 20) {
    return json(422, { field: 'story', message: 'Tell us a bit more so we can write a real reply.' });
  }
  if (story.length > 1500) {
    return json(422, { field: 'story', message: 'A bit shorter, please. Under 1500 characters.' });
  }
  if (!Object.prototype.hasOwnProperty.call(VARIANT_LABELS, variant)) {
    return json(422, { field: 'variant', message: 'Unknown path. Please refresh and try again.' });
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('Missing RESEND_API_KEY env var');
    return json(500, { error: 'Server is missing config. Please email hand@handprotocol.org directly.' });
  }

  const normalized = {
    variant,
    name,
    email,
    location: String(payload.location || '').trim().slice(0, 120),
    role: String(payload.role || '').trim().slice(0, 120),
    story,
    signals: Array.isArray(payload.signals) ? payload.signals.filter((s) => SIGNAL_LABELS[s]) : [],
    variant_fields: cleanVariantFields(payload.variant_fields)
  };

  // Did this mailbox already get an intake through to a person? Recorded
  // only after a delivered notification (below), so a retry after a failed
  // send is not mistaken for a follow-up. Unknown counts as "no".
  const seenKey = hashKey(`to:${mailboxKey(normalized.email)}`);
  const seen = await count('intake:delivered', seenKey, INTAKE_MEMORY_SECONDS);
  const followUp = seen.ok && seen.n >= 1;

  // The story lives only in this email. If it didn't reach a human, the
  // intake is lost: say so (the page shows the "email hand@" fallback) and
  // send no receipt promising a reply. Nothing else is recorded either.
  const notified = await sendNotification(apiKey, normalized, { followUp }).catch((err) => {
    console.error('Notification email threw', err && err.message);
    return false;
  });
  if (!notified) {
    return json(502, { error: 'Could not record your intake. Please email hand@handprotocol.org.' });
  }
  await take('intake:delivered', seenKey, INTAKE_MEMORY_SECONDS, 1000);

  // Audience add after delivery, best-effort; skipped when the audience env
  // var isn't set yet.
  const audienceId = process.env.RESEND_RECIPROCATE_AUDIENCE_ID;
  if (audienceId) {
    await addToAudience(apiKey, audienceId, normalized).catch((err) => {
      console.error('Audience add threw', err && err.message);
      return { status: 'error' };
    });
  }

  const receipt = await sendReceipt('intake', normalized.email, intakeReceipt(normalized.name, { followUp }));
  if (!receipt.ok) console.warn('[intake] receipt not sent:', receipt.reason);

  return json(200, { status: followUp ? 'already_received' : 'received', receipt: receipt.ok });
};
