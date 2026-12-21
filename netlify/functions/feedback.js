// Public feedback and "Ask HAND" handler. kind 'ask' (the Ask HAND bubble's
// "Ask us" tab) carries the asker's email: it is stored on the pin, never put
// in Telegram, and set as Reply-To on the ops email so a person at HAND
// answers by replying. kind 'feedback' (default) is anonymous unless named.
//
// Receives anonymous-by-default feedback from
// /deck AND from any presentation page running /assets/feedback-widget.js
// (mosquitos, airstream, governance, …) and pins it into the same kanban
// the operator inspector uses, so public notes and operator notes
// converge in one triage view.
//
// The optional `source` field labels provenance (e.g. "mosquitos",
// "airstream studio"). It defaults to "deck" so the original /deck client
// keeps working unchanged.
//
// Three side effects, all best-effort:
//   1. Insert a row into command.feedback_pins (Supabase) so it shows
//      up in /pins and /inspector
//   2. POST a one-line summary into the Telegram "🎯 Inspector" topic
//      so a human is paged within seconds
//   3. Send a transactional email to EMAIL_TO_OPS (hand@ when unset) via Resend (best-effort;
//      no-op until the Resend sending domain is verified — see _email.js)
//
// Abuse rails (2026-10-23), so a flood cannot spend the shared Resend quota.
// Counted durably in command.rate_hits via _ratelimit.js:
//   - per IP: FEEDBACK_IP_BURST per 10 min, FEEDBACK_IP_DAILY per day → 429
//   - everyone: FEEDBACK_HOURLY_CAP notes per hour → 429 (IP rotation)
//   - the same text twice within an hour → 200 "synced", no side effects
//   - email: only the first FEEDBACK_EMAIL_DAILY_CAP notes a day send one;
//     after that it's pin + Telegram only (and _email.js has a site-wide cap)
// If the counter can't be reached the note is still accepted (fail open);
// the email cap in _email.js fails closed, so the Resend quota stays safe.
//
// Any one failing alone does NOT fail the request — the client also
// keeps the note in localStorage, and we want public feedback to feel
// frictionless. We only 5xx when ALL THREE paths fail.
//
// Env vars (Netlify dashboard → Site settings → Environment):
//   SUPABASE_URL                  — e.g. https://xxx.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY     — service role key (server-only)
//   TELEGRAM_BOT_TOKEN            — HAND bot token
//   FORUM_GROUP_ID                — negative chat ID of the forum group
//   INSPECTOR_TOPIC_ID            — message_thread_id of "🎯 Inspector"
//   COMMAND_BASE_URL              — defaults to https://command.handprotocol.org
//   RESEND_API_KEY / EMAIL_FROM / EMAIL_TO_OPS  — transactional email (see _email.js)
//   FEEDBACK_IP_BURST / FEEDBACK_IP_DAILY / FEEDBACK_HOURLY_CAP /
//   FEEDBACK_EMAIL_DAILY_CAP  — optional overrides for the rails above

const { sendEmail, handMail, mailTo } = require('./_email.js');

// What yuhm sends through this door as news, with the news in `title`
// (yuhm/netlify/functions/food-alert.mjs, subscribe-updates.mjs, src/lib/feedback.ts).
const NOTICE_SOURCES = new Set(['yuhm Alert', 'yuhm Email Updates', 'yuhm Account Signup']);
const { take, hashKey } = require('./_ratelimit.js');

const MAX_TEXT = 2000;
const MAX_NAME = 80;
const MAX_TAGS = 12;
const MAX_SOURCE = 48;
const MAX_EMAIL = 200;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function envInt(name, fallback) {
  const n = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const LIMITS = {
  ipBurst: envInt('FEEDBACK_IP_BURST', 5),          // per IP per 10 min
  ipDaily: envInt('FEEDBACK_IP_DAILY', 20),         // per IP per day
  hourly: envInt('FEEDBACK_HOURLY_CAP', 30),        // all callers per hour
  emailDaily: envInt('FEEDBACK_EMAIL_DAILY_CAP', 10), // feedback emails per day
  askEmailDaily: envInt('ASK_EMAIL_DAILY_CAP', 25),   // Ask HAND emails per day (each needs a reply)
};

function clientIp(event) {
  const headers = event.headers || {};
  // Netlify sets x-nf-client-connection-ip itself; callers can't spoof it.
  return String(headers['x-nf-client-connection-ip'] || headers['client-ip'] || 'unknown')
    .split(',')[0]
    .trim();
}

// Returns null when the note may proceed, or the 429 response to send.
// Fail open: if the counter is unreachable the note goes through.
async function checkLimits(ipKey) {
  const checks = [
    ['feedback:ip10m', ipKey, 10 * MINUTE, LIMITS.ipBurst],
    ['feedback:ipday', ipKey, DAY, LIMITS.ipDaily],
    ['feedback:all', 'all', HOUR, LIMITS.hourly],
  ];
  for (const [bucket, key, windowSeconds, limit] of checks) {
    const r = await take(bucket, key, windowSeconds, limit);
    if (r.ok && !r.allowed) {
      console.warn('[feedback] rate limited', bucket);
      return json(429, {
        status: 'limited',
        error: 'Lots of notes right now. Yours is saved on this device and will send in a few minutes.',
      }, { 'Retry-After': String(10 * MINUTE) });
    }
  }
  return null;
}

function json(statusCode, body, extraHeaders) {
  return {
    statusCode,
    headers: {
      ...extraHeaders,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
    body: JSON.stringify(body),
  };
}

function escapeHtml(input) {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function truncate(input, max) {
  const s = String(input || '');
  return s.length <= max ? s : s.slice(0, Math.max(0, max - 1)) + '…';
}

async function insertPin(payload) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return { ok: false, reason: 'supabase-unconfigured' };
  }

  const source = payload.source || 'deck';
  const row = {
    page_url: payload.path,
    page_title: payload.title || null,
    // synthetic selector — public feedback is page-level, not element-level
    selector_primary: `${source}:${payload.kind === 'ask' ? 'ask' : 'page'}`,
    selector_fallback: ['body'],
    element_tag: 'body',
    comment: payload.text,
    priority: 'normal',
    status: 'open',
    author_name: payload.name || `anonymous (${source})`,
    author_email: payload.kind === 'ask' ? payload.email : null,
    element_context: {
      source,
      kind: payload.kind,
      tags: payload.tags || [],
      scroll_pct: typeof payload.scroll === 'number' ? payload.scroll : null,
      viewport: { w: payload.vw || null, h: payload.vh || null },
      ua: truncate(payload.ua || '', 200),
      client_ts: payload.ts || Date.now(),
    },
    viewport_width: payload.vw || null,
  };

  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/feedback_pins`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Content-Profile': 'command',
        Accept: 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify(row),
    });
    if (!res.ok) {
      const body = await res.text();
      console.warn('[feedback] supabase insert failed', res.status, body.slice(0, 300));
      return { ok: false, reason: `supabase-${res.status}` };
    }
    const data = await res.json().catch(() => []);
    const pin = Array.isArray(data) ? data[0] : data;
    return { ok: true, pin };
  } catch (err) {
    console.warn('[feedback] supabase fetch threw', err && err.message);
    return { ok: false, reason: 'supabase-network' };
  }
}

// mailed: whether the ops email for this note went. An ask is answered from
// that email, so when it did not go the line sends staff to the pin instead.
async function notifyTelegram(payload, pin, mailed) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.FORUM_GROUP_ID;
  const threadId = process.env.INSPECTOR_TOPIC_ID;
  if (!token || !chatId || !threadId) {
    return { ok: false, reason: 'telegram-unconfigured' };
  }

  const base = (process.env.COMMAND_BASE_URL || 'https://command.handprotocol.org').replace(/\/$/, '');
  const summary = truncate(payload.text.replace(/\s+/g, ' ').trim(), 280);
  const author = payload.name || 'anon';
  const tagBadge = (payload.tags && payload.tags.length) ? ` · ${payload.tags.join(' ')}` : '';
  const link = pin && pin.id ? `${base}/pins?pin=${pin.id}` : `${base}/pins`;
  const sourceLabel = payload.kind === 'ask'
    ? `💬 Ask HAND${payload.source ? ` · ${payload.source}` : ''}`
    : payload.source ? `${payload.source} note` : 'Deck note';
  const replyLine = payload.kind !== 'ask'
    ? null
    : mailed
      ? 'Waiting for a reply: answer from the ops email (Reply-To is set).'
      : 'Waiting for a reply: no email went for this one. Open it in kanban for their address.';

  const lines = [
    `<b>${payload.kind === 'ask' ? '' : '🪶 '}${escapeHtml(sourceLabel)}</b> · <code>${escapeHtml(payload.path)}</code>`,
    `${escapeHtml(summary)}`,
    `<i>${escapeHtml(author)}${escapeHtml(tagBadge)}</i>`,
    ...(replyLine ? [`<b>${escapeHtml(replyLine)}</b>`] : []),
    `<a href="${escapeHtml(link)}">Open in kanban</a>`,
  ];

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_thread_id: Number(threadId),
        text: lines.join('\n'),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.warn('[feedback] telegram failed', res.status, body.slice(0, 200));
      return { ok: false, reason: `telegram-${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    console.warn('[feedback] telegram fetch threw', err && err.message);
    return { ok: false, reason: 'telegram-network' };
  }
}

async function notifyEmail(payload, pin) {
  const base = (process.env.COMMAND_BASE_URL || 'https://command.handprotocol.org').replace(/\/$/, '');
  const summary = truncate(payload.text.replace(/\s+/g, ' ').trim(), 280);
  const author = payload.name || 'anon';
  const sourceLabel = payload.source || 'deck';
  const tagLine = (payload.tags && payload.tags.length) ? payload.tags.join(' ') : '—';
  const link = pin && pin.id ? `${base}/pins?pin=${pin.id}` : `${base}/pins`;

  const ask = payload.kind === 'ask';
  // A notice ("FOOD IS HERE · Dove Springs") has its news as the subject, not the page it came from.
  const notice = !ask && NOTICE_SOURCES.has(payload.source) ? payload.title : '';
  const subject = truncate(ask ? `💬 Ask HAND · ${summary}` : notice || `🪶 Feedback · ${sourceLabel} · ${payload.path}`, 160);

  const fullText = ask || notice ? payload.text : summary;
  const open = { label: 'Open the note', url: link };
  const { html } = handMail({
    subject,
    preheader: summary.slice(0, 120),
    status: ask ? 'Wants a reply' : notice ? payload.source : 'Feedback',
    over: ask ? 'Someone asked HAND' : notice ? '' : 'A note on',
    hero: ask ? (payload.name || 'A question') : notice || payload.path,
    quote: { text: fullText, who: ask || !notice ? author : '' },
    ...(ask ? { button: { label: 'Reply to them', url: mailTo(payload.email) }, second: open } : { button: open }),
    facts: [
      ...(ask ? [['Email', payload.email, mailTo(payload.email)]] : []),
      ...(notice ? [] : [['Source', sourceLabel], ['Tags', (payload.tags || []).join(' ')], ['Page', payload.path]]),
    ],
    why: ask ? 'Reply to this email to answer them.' : 'You get this because you read the notes people leave on HAND pages.',
  });

  const text = [
    ...(ask ? ['Someone asked HAND a question. Reply to this email to answer them.', ''] : []),
    fullText,
    '',
    ...(notice ? [] : [`Author: ${author}`]),
    `Source: ${sourceLabel}`,
    `Tags:   ${tagLine}`,
    `Path:   ${payload.path}`,
    '',
    `Open the note: ${link}`,
  ].join('\n');

  // Same fallback as subscribe.js: an unset EMAIL_TO_OPS must not drop the
  // note's mail. The daily feedback limit is sendEmail's `share`, so a day the
  // site cap is full doesn't spend it.
  const sent = await sendEmail({
    to: process.env.EMAIL_TO_OPS || 'hand@handprotocol.org',
    subject,
    html,
    text,
    tag: ask ? 'ask' : 'feedback',
    // An ask has its own, larger daily budget (each one needs a reply); the
    // cap lives in sendEmail's `share`, so a day the cap is full does not
    // spend a slot on a send that will not go.
    share: ask
      ? { bucket: 'email:ask', key: 'all', windowSeconds: DAY, limit: LIMITS.askEmailDaily }
      : { bucket: 'email:feedback', key: 'all', windowSeconds: DAY, limit: LIMITS.emailDaily },
    ...(ask ? { replyTo: payload.email } : {}),
  });
  return sent.ok || sent.reason !== 'email-share-cap'
    ? sent
    : { ok: false, reason: ask ? 'email-ask-cap' : 'email-feedback-cap' };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch (_) {
    return json(400, { error: 'Invalid JSON' });
  }

  // honeypot
  if (body.website && String(body.website).trim().length > 0) {
    return json(200, { status: 'received' });
  }

  const text = String(body.text || '').trim();
  const path = String(body.path || '').trim();
  const kind = body.kind === 'ask' ? 'ask' : 'feedback';
  const email = kind === 'ask' ? String(body.email || '').trim().slice(0, MAX_EMAIL) : '';
  if (kind === 'ask' && !EMAIL_RE.test(email)) {
    return json(422, { field: 'email', error: 'Add your email so we can write back.' });
  }
  if (!text || text.length < 2) {
    return json(422, { field: 'text', error: 'Add a note before sending.' });
  }
  if (text.length > MAX_TEXT) {
    return json(422, { field: 'text', error: `Keep it under ${MAX_TEXT} characters.` });
  }
  if (!path || !path.startsWith('/')) {
    return json(422, { field: 'path', error: 'Missing page path.' });
  }

  // source labels provenance ("mosquitos", "airstream studio", …). Strip
  // control chars / markup so it is safe to interpolate into selectors and
  // the Telegram HTML message; empty → server defaults to "deck".
  const source = truncate(
    String(body.source || '').replace(/[<>\n\r]/g, '').trim(),
    MAX_SOURCE,
  );

  const normalized = {
    kind,
    email: email || null,
    text: truncate(text, MAX_TEXT),
    path,
    title: truncate(String(body.title || '').trim(), 160),
    name: truncate(String(body.name || '').trim(), MAX_NAME),
    source: source || null,
    tags: Array.isArray(body.tags) ? body.tags.slice(0, MAX_TAGS).map((t) => truncate(String(t), 32)) : [],
    scroll: typeof body.scroll === 'number' ? body.scroll : null,
    vw: Number.isFinite(body.vw) ? body.vw : null,
    vh: Number.isFinite(body.vh) ? body.vh : null,
    ua: String(body.ua || '').slice(0, 240),
    ts: Number.isFinite(body.ts) ? body.ts : Date.now(),
  };

  const limited = await checkLimits(hashKey(`ip:${clientIp(event)}`));
  if (limited) return limited;

  // Same text again within the hour (a double-tap, a retry, or a replay):
  // say "synced" so the client clears its queue, but do nothing.
  const fresh = await take('feedback:dup', hashKey(`text:${normalized.text}`), HOUR, 1);
  if (fresh.ok && !fresh.allowed) {
    return json(200, { status: 'synced', duplicate: true });
  }

  // Insert first so the Telegram message and email can link to the pin row.
  const pinResult = await insertPin(normalized);
  // Third best-effort sink, capped per day inside notifyEmail (via sendEmail's
  // `share`: email:feedback at FEEDBACK_EMAIL_DAILY_CAP, or email:ask at
  // ASK_EMAIL_DAILY_CAP for an ask). Past the cap the note still lands as a
  // pin + Telegram, it just doesn't spend a Resend email, and one alert a day
  // names the cap.
  const emailResult = await notifyEmail(normalized, pinResult.pin);
  // Telegram goes after the email so an ask's line can say where to answer from.
  const tgResult = await notifyTelegram(normalized, pinResult.pin, emailResult.ok);

  if (!pinResult.ok && !tgResult.ok && !emailResult.ok) {
    return json(502, {
      status: 'failed',
      pin: pinResult.reason,
      telegram: tgResult.reason,
      email: emailResult.reason,
      error: 'Could not sync. Your note is saved locally; retry will run automatically.',
    });
  }

  return json(200, {
    status: 'synced',
    pin: pinResult.ok ? { id: pinResult.pin && pinResult.pin.id } : { error: pinResult.reason },
    telegram: tgResult.ok ? 'pinned' : tgResult.reason,
    email: emailResult.ok ? 'sent' : emailResult.reason,
  });
};
