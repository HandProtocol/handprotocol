// "Stay close / get in touch" form on the homepage (#stay-close, #contact).
//
// A plain "Join the list" adds the contact to the Resend audience (single
// opt-in: the contact counts as subscribed immediately; Resend appends an
// unsubscribe link to audience sends), emails ops, and sends the person a
// receipt with one next step.
//
// An optional `message` turns it into a note that needs a reply. A note joins
// the list only if the person ticked "Also send me updates" (`subscribe:
// true`; the box starts unticked). The note lives only in the ops email, so
// that email is sent first and must succeed: if it fails the visitor gets a
// 502 and keeps their text, and no receipt goes out for a note nobody has.
// The receipt never quotes the note (see sendReceipt in _email.js).
//
// Env vars (Netlify dashboard → Site settings → Environment):
//   RESEND_API_KEY      — Resend API key with audience write access
//   RESEND_AUDIENCE_ID  — UUID of the audience to add contacts to
//   EMAIL_FROM / EMAIL_TO_OPS / EMAIL_DAILY_CAP — see _email.js

const { sendEmail, sendReceipt, isPlainEmail, safeFirstName, receiptHtml, receiptText, handMail, mailTo, maskEmails } = require('./_email.js');
const { take, hashKey } = require('./_ratelimit.js');

// Per-IP signups per 10 minutes. Fails open if the counter is unreachable.
const IP_LIMIT = 5;
const IP_WINDOW_SECONDS = 600;
const MESSAGE_MAX = 1000;

const SITE = 'https://handprotocol.org';

function clientIp(event) {
  const headers = (event && event.headers) || {};
  // Netlify sets x-nf-client-connection-ip itself; callers can't spoof it.
  return String(headers['x-nf-client-connection-ip'] || headers['client-ip'] || 'unknown').split(',')[0].trim();
}

const AUDIENCE_LABELS = {
  business: 'Entrepreneur or small-business owner',
  contributor: 'Contributor or supporter',
  builder: 'Builder, collaborator, or partner',
  curious: 'Curious / following along'
};

// One next step per audience, used in the receipt.
const NEXT_STEP = {
  business: {
    text: "Building something rooted in your community? Tell us about it. A real person at HAND reads every note and writes back within five business days.",
    label: "Tell us what you're building",
    href: `${SITE}/reciprocates/`
  },
  contributor: {
    text: "If you'd like to help now, here are the ways to give, from any amount on Giveth to the founding tiers.",
    label: 'Ways to give',
    href: `${SITE}/#tiers`
  },
  builder: {
    text: "Want to build alongside us? Reply to this email with what you have in mind, or come say hi where the HAND community talks.",
    label: 'Join the HAND Discord',
    href: 'https://discord.handprotocol.org'
  },
  curious: {
    text: 'A good place to start: our free course on building with AI. A welcome and nine modules, about 8 hours in all, at your own pace. Make a free account and an "I\'m stuck" button on every lesson sends a note to HAND.',
    label: 'Start the free course',
    href: `${SITE}/academy/`
  }
};

// A business that already sent a note doesn't need "tell us about it" again.
const NOTE_STEP_BUSINESS = {
  text: "Want us to come to the conversation prepared? The longer form tells us about the business, what you've tried, and where you're stuck.",
  label: 'Tell us more about your work',
  href: `${SITE}/reciprocates/`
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

// 'added' | 'duplicate' | 'error'
async function addContact(apiKey, audienceId, email, name) {
  const { firstName, lastName } = splitName(name);
  try {
    const res = await fetch(`https://api.resend.com/audiences/${audienceId}/contacts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email, first_name: firstName, last_name: lastName, unsubscribed: false })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return 'added';

    // Resend returns 4xx with a name like "validation_error" or
    // "invalid_parameter" when the email is already in the audience.
    const errorName = (data && data.name) || '';
    const errorMessage = (data && data.message) || '';
    if (res.status === 409 || errorName === 'invalid_parameter' || /already exists|already on the list/i.test(errorMessage)) {
      return 'duplicate';
    }
    console.error('Resend error', { status: res.status, data: maskEmails(data) });
    return 'error';
  } catch (err) {
    console.error('Subscribe fetch failed', err);
    return 'error';
  }
}

function opsEmail({ name, email, audience, message, listResult }) {
  const listLine =
    listResult === 'added' ? 'Joined the mailing list.'
      : listResult === 'duplicate' ? 'Was already on the mailing list.'
        : listResult === 'skipped' ? 'Did not ask to join the mailing list.'
          : 'Asked to join but could NOT be added to the mailing list (Resend error). Add by hand.';
  const first = safeFirstName(name);
  const mail = (subject, m) => handMail({
    subject,
    button: { label: `Reply to ${first === 'there' ? 'them' : first}`, url: mailTo(email) },
    facts: [['Email', email, mailTo(email)], ['They are', AUDIENCE_LABELS[audience]], ['Mailing list', listLine]],
    why: 'You get this because you answer the "get in touch" form on handprotocol.org.',
    ...m
  }).html;
  if (message) {
    const subject = `Note from ${name} (wants a reply)`;
    return {
      subject,
      html: mail(subject, { status: 'Wants a reply', over: 'A note from', hero: name, preheader: message.replace(/\s+/g, ' ').slice(0, 120), quote: { text: message, who: `${first}, on the form` } }),
      text:
        `${name} <${email}> sent a note from the handprotocol.org "get in touch" form.\n` +
        `They are: ${AUDIENCE_LABELS[audience]}\n${listLine}\n\n` +
        `---\n${message}\n---\n\n` +
        `Reply to this email to answer them directly.\n`
    };
  }
  const subject = `New mailing-list signup: ${name}`;
  return {
    subject,
    html: mail(subject, { status: 'Joined the list', over: 'New on the mailing list', hero: name, preheader: AUDIENCE_LABELS[audience] }),
    text: `${name} <${email}> just joined the HAND mailing list.\n\nThey are: ${AUDIENCE_LABELS[audience]}\n`
  };
}

function receipt({ name, audience, hasMessage, isNew }) {
  const first = safeFirstName(name);
  const step = hasMessage && audience === 'business' ? NOTE_STEP_BUSINESS : NEXT_STEP[audience];
  const blocks = [{ text: `Hi ${first},` }];
  if (hasMessage) {
    blocks.push({ text: "We got your note. A real person at HAND reads every one, and we'll write back to this address." });
    if (isNew) {
      blocks.push({ text: "You asked for updates too, so you're on our list now. We write when there's something worth saying: a milestone, a new Reciprocate, a way to plug in. No fixed schedule." });
    }
  } else {
    blocks.push({ text: "Thanks for joining the HAND Protocol list. We write when there's something worth saying: a milestone, a new Reciprocate, a way to plug in. No fixed schedule." });
  }
  blocks.push({ text: step.text, label: step.label, href: step.href });
  blocks.push({ text: 'Reply to this email any time; it comes straight to us.' });
  blocks.push({ sign: true, text: 'HAND Protocol · Austin, Texas · handprotocol.org' });
  blocks.push({
    small: true,
    text: "You got this because this address was entered at handprotocol.org. If that wasn't you, reply and we'll take it off our list."
  });
  const subject = hasMessage ? 'We got your note · HAND Protocol' : "You're on the HAND Protocol list";
  const head = hasMessage
    ? { subject, status: 'Received', over: 'Thanks for writing', hero: 'We got your note', under: 'A person at HAND reads it and writes back' }
    : { subject, status: 'Joined', over: 'Thanks for joining', hero: "You're on the list", under: 'No fixed schedule' };
  return { subject, text: receiptText(blocks), html: receiptHtml(blocks, head) };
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

  // Honeypot — bots will fill this, real users won't see it.
  // Return a fake success so bots don't retry or learn the form failed.
  if (payload.website && String(payload.website).trim().length > 0) {
    // Same shape a real send gets, so the page doesn't say "on the list" for
    // a note (autofill can fill the hidden field). Nothing is sent.
    const hasNote = String(payload.message || '').trim().length > 0;
    console.log('Subscribe honeypot hit', { note: hasNote });
    return json(200, hasNote ? { status: 'received', note: true, receipt: false } : { status: 'subscribed' });
  }

  const limit = await take('subscribe:ip', hashKey(`ip:${clientIp(event)}`), IP_WINDOW_SECONDS, IP_LIMIT);
  if (limit.ok && !limit.allowed) {
    return json(429, { error: 'Too many signups from here. Try again in a few minutes.' });
  }

  const email = String(payload.email || '').trim().toLowerCase();
  const name = String(payload.name || '').trim().replace(/\s+/g, ' ');
  const audience = String(payload.audience || '').trim();
  const message = String(payload.message || '').replace(/\r\n?/g, '\n').trim();
  const wantsList = payload.subscribe === true;

  if (!email || !isPlainEmail(email)) {
    return json(422, { field: 'email', message: 'Please enter a valid email.' });
  }
  if (!name || name.length > 80) {
    return json(422, { field: 'name', message: 'Name is required (under 80 characters).' });
  }
  if (!Object.prototype.hasOwnProperty.call(AUDIENCE_LABELS, audience)) {
    return json(422, { field: 'audience', message: 'Pick the one that fits best.' });
  }
  if (message.length > MESSAGE_MAX) {
    return json(422, { field: 'message', message: `A bit shorter, please. Under ${MESSAGE_MAX} characters.` });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const audienceId = process.env.RESEND_AUDIENCE_ID;

  if (!apiKey || !audienceId) {
    console.error('Missing RESEND_API_KEY or RESEND_AUDIENCE_ID env var');
    return json(500, { error: 'Server is missing config. We have been notified.' });
  }

  const hasMessage = message.length > 0;
  // A note joins the list only when the person asked; a plain signup always does.
  const listResult = hasMessage && !wantsList ? 'skipped' : await addContact(apiKey, audienceId, email, name);

  // A plain signup that failed reached nobody: say so.
  if (listResult === 'error' && !hasMessage) {
    return json(502, { error: 'Subscribe service rejected the request.' });
  }

  const isNew = listResult === 'added';
  // Mail only when something happened: a new signup, or a note to answer.
  // A repeat signup with no note sends nothing.
  if (!isNew && !hasMessage) {
    return json(200, { status: 'already_subscribed', receipt: false });
  }

  // Ops first. The note exists nowhere else, so if this send fails the note
  // must not look delivered and no receipt may go out for it.
  const ops = opsEmail({ name, email, audience, message, listResult });
  const opsResult = await sendEmail({
    to: process.env.EMAIL_TO_OPS || 'hand@handprotocol.org',
    replyTo: email,
    subject: ops.subject,
    text: ops.text,
    html: ops.html,
    tag: hasMessage ? 'subscribe:note' : 'subscribe:ops'
  });
  if (!opsResult.ok) console.warn('[subscribe] ops email not sent:', opsResult.reason);
  if (hasMessage && !opsResult.ok) {
    return json(502, { error: 'We could not send your note.', note: true });
  }

  const receiptResult = await sendReceipt(hasMessage ? 'note' : 'list', email, receipt({ name, audience, hasMessage, isNew }));
  if (!receiptResult.ok) console.warn('[subscribe] receipt not sent:', receiptResult.reason);

  console.log('Subscribe', { audience, listResult, note: hasMessage, receipt: receiptResult.ok });
  const status = hasMessage ? (isNew ? 'subscribed' : 'received') : 'subscribed';
  return json(200, { status, note: hasMessage, list: listResult, receipt: receiptResult.ok });
};
