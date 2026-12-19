// Forwards mail sent to chosen @handprotocol.org addresses to a real inbox.
//
// handprotocol.org's main MX is Kohsi Mail (mail.kohsi.net, since 2026-12-07; hand@ is a mailbox there). Resend inbound is
// the backup MX, and Kohsi Mail relays the Gmail-bound addresses (arva@, mhhc@, hand-copy@) here by name, because Gmail
// spam-files mail it forwards itself (Kohsi repo, deploy/mail/README.md, "handprotocol.org (hand@)"). For each received email
// Resend calls this function (webhook event `email.received`, signed with Svix). The function
// forwards the mail only when one of its recipients is listed in RESEND_FORWARD_ROUTES. Every
// other address is left alone: its mail stays in Resend's received list, as before.
//
// The forward carries the original as forwarded_message.eml, and its Reply-To is the original's own
// Reply-To, else its sender, so pressing Reply in the inbox answers the person who wrote. Our form
// mail comes from hand@ with the applicant in Reply-To: until 2026-12-18 the sender was used, and
// replies to applicants went to hand@ instead.
//
// hand@ mail (since 2026-12-19): the sender and the Reply-To are a relay address (_reply-relay.js); the sender too,
// because some mail programs, and a second reply in one Gmail thread, answer the sender. The reply comes back here and goes
// on to the person from hand@handprotocol.org, without the quoted forward. A reply that cannot be passed on is
// answered with a mail that says so, and so is a reply that stopped at hand@ itself: none is lost in silence.
//
// Env vars (Netlify → handprotocol → Environment):
//   RESEND_FORWARD_ROUTES  "arva@handprotocol.org=someone@example.com; other@handprotocol.org=a@x.com,b@y.com"
//   RESEND_FULL_ACCESS_API_KEY  reads the received email (falls back to RESEND_API_KEY)
//   RESEND_API_KEY         sends the forward
//   RESEND_WEBHOOK_SECRET  the webhook's signing secret (whsec_...)
//   RESEND_FORWARD_FROM    sender of the forward, default "HAND Protocol <reachout@handprotocol.org>"
//   EMAIL_FORWARD_DAILY_CAP  most forwards in a rolling 24h (default 25). Each forward also takes one
//                          slot of the shared account ceiling (EMAIL_ACCOUNT_DAILY_CAP, _email.js), so a
//                          spam run at a routed address cannot use up the quota sign-in mail needs. Over
//                          the cap the mail is NOT lost: it stays in Resend's received list. When the
//                          counter cannot be read the forward still goes (it only reaches our own inboxes).

const crypto = require('crypto');
const { take } = require('./_ratelimit.js');
const { takeAccountBudget, DAY_SECONDS } = require('./_email.js');
const { notify } = require('./_telegram.js');
const { RELAY_SOURCES, relayAddress, readRelay, ownWords, relaySubject } = require('./_reply-relay.js');

const DEFAULT_FORWARD_DAILY_CAP = 25;
function forwardCap() {
  const n = Number.parseInt(process.env.EMAIL_FORWARD_DAILY_CAP || '', 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_FORWARD_DAILY_CAP;
}

// 'send' | 'capped'. Fails open: an unreadable counter never drops inbound mail.
async function forwardBudget() {
  const own = await take('email:forward', 'all', DAY_SECONDS, forwardCap());
  if (own.ok && !own.allowed) return 'capped';
  const account = await takeAccountBudget();
  if (account.ok && !account.allowed) return 'capped';
  if (!own.ok || !account.ok) console.warn('[resend-inbound-forward] budget unreadable, forwarding anyway', { own: own.reason, account: account.reason });
  return 'send';
}

// Domains whose mail reaches this function (an MX → Resend inbound, receiving on in HAND's Resend). An address on one of
// them is never a forward target (it would come straight back here). kohsi.net left on 2026-11-06 (its MX is
// mail.kohsi.net), so a kohsi.net address is now a valid target: hand@ forwards a copy to the Kohsi Mail mailbox that way.
const SOURCE_DOMAINS = ['handprotocol.org'];
const isOurs = (address) => SOURCE_DOMAINS.some((d) => address.endsWith('@' + d));
const HAND_FROM = 'HAND Protocol <hand@handprotocol.org>';
const DEFAULT_FORWARD_FROM = 'HAND Protocol <reachout@handprotocol.org>';
const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;
const MAX_RAW_BYTES = 30 * 1024 * 1024;
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

function getHeader(headers, name) {
  const expected = name.toLowerCase();
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === expected) return value;
  }
  return '';
}

function timingSafeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyResendSignature({ body, headers, secret, now = Date.now() }) {
  if (!secret) return { ok: false, reason: 'missing-webhook-secret' };
  const id = getHeader(headers, 'svix-id');
  const timestamp = getHeader(headers, 'svix-timestamp');
  const signatureHeader = getHeader(headers, 'svix-signature');
  if (!id || !timestamp || !signatureHeader) return { ok: false, reason: 'missing-signature-headers' };
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return { ok: false, reason: 'invalid-signature-timestamp' };
  if (Math.abs(now / 1e3 - seconds) > SIGNATURE_TOLERANCE_SECONDS) return { ok: false, reason: 'stale-signature' };
  const key = secret.startsWith('whsec_') ? Buffer.from(secret.slice('whsec_'.length), 'base64') : Buffer.from(secret, 'utf8');
  const expected = crypto.createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  const signatures = signatureHeader.split(' ').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/^v\d+,/, ''));
  return signatures.some((s) => timingSafeEqual(s, expected)) ? { ok: true } : { ok: false, reason: 'invalid-signature' };
}

function normalizeAddress(address) {
  const value = String(address || '').trim().toLowerCase();
  const match = value.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  return match ? match[1] : value;
}

// "a@handprotocol.org=x@y.com,z@w.com; b@handprotocol.org=q@r.com" → Map(a → [x, z], b → [q]).
// Entries that are not an address on one of SOURCE_DOMAINS with at least one valid destination are dropped.
function parseRoutes(text) {
  const routes = new Map();
  for (const entry of String(text || '').split(/[;\n]/)) {
    const [left, right] = entry.split('=');
    if (!left || !right) continue;
    const source = normalizeAddress(left);
    if (!isOurs(source)) continue;
    const targets = right.split(',').map(normalizeAddress).filter((a) => EMAIL_RE.test(a) && !isOurs(a));
    if (targets.length) routes.set(source, [...new Set([...(routes.get(source) || []), ...targets])]);
  }
  return routes;
}

// The routed sources among the email's recipients, and the inboxes they forward to. Resend's `to` holds the envelope
// recipients (checked 2026-12-07: a copy Kohsi Mail relayed for hand-copy@ had to=[hand-copy@] while its To header said
// hand@), so it decides when present. `received_for` is NOT the envelope: Resend reads it from every Received header's
// "for <...>", so it also names hand@ on a relayed copy, and using it would send hand@'s copies twice.
// Kohsi Mail relays one copy per Gmail-bound address (arva@, mhhc@, hand-copy@) here. Without `to`, received_for and cc.
function routeFor(data, routes) {
  const list = (v) => (Array.isArray(v) ? v : []);
  const envelope = list(data?.to);
  const recipients = (envelope.length ? envelope : [...list(data?.received_for), ...list(data?.cc)]).map(normalizeAddress);
  const sources = [...new Set(recipients.filter((a) => routes.has(a)))];
  const targets = [...new Set(sources.flatMap((s) => routes.get(s)))];
  return { sources, targets };
}

// A forward must never loop: mail from a forward target or from our own forwarder is not sent on.
function isLoop(from, targets, forwardFrom) {
  const sender = normalizeAddress(from);
  return !sender || targets.includes(sender) || sender === normalizeAddress(forwardFrom);
}

// The addresses in the original's Reply-To header (folded lines joined), without our own ones and
// the forward's targets; an address inside a quoted name does not count.
function replyAddresses(raw, targets = []) {
  const head = raw.subarray(0, 256 * 1024).toString('latin1').split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, ' ');
  const value = head.match(/^reply-to:(.*)$/im)?.[1] || '';
  const found = (value.replace(/"[^"]*"/g, ' ').match(/[^\s<>,;]+@[^\s<>,;]+/g) || []).map(normalizeAddress);
  return [...new Set(found)].filter((a) => EMAIL_RE.test(a) && !isOurs(a) && !targets.includes(a)).slice(0, 5);
}

async function resendRequest(path, { method = 'GET', apiKey, body, once } = {}) {
  const res = await fetch(`https://api.resend.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${apiKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(once ? { 'Idempotency-Key': once } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status, message: data?.message || 'Resend request failed' };
  return { ok: true, data };
}

function forwardText({ from, subject, sources, replyTo, relayed }) {
  return [
    `Forwarded mail for ${sources.join(', ')}`,
    '',
    `From: ${from || 'unknown sender'}`,
    `Subject: ${subject}`,
    '',
    replyTo.length ? `Reply to this email to answer ${replyTo.join(', ')}.${relayed ? ' They get your words from hand@handprotocol.org, without this mail quoted.' : ''}` : 'There is no address to reply to on this one.',
    'The original is attached as forwarded_message.eml.',
  ].join('\n');
}

// Who a received mail should be answered to: { people, ours } (ours: it is one of our own notices).
async function peopleOf(email, targets) {
  const raw = await fetch(email.raw.download_url);
  if (!raw.ok) throw new Error(`raw download ${raw.status}`);
  const bytes = Buffer.from(await raw.arrayBuffer());
  const sender = normalizeAddress(email.from);
  const named = replyAddresses(bytes, targets);
  return { people: named.length ? named : [sender].filter((a) => EMAIL_RE.test(a) && !isOurs(a)), ours: isOurs(sender) };
}

const NOT_SENT = {
  empty: 'There were no words in it above the quoted mail.',
  below: 'Some of your words were under or between the quoted lines. Write them all above the quoted mail and send it again.',
  unclear: 'The quoted mail could not be told apart from your words. Delete the quoted part and send it again.',
  unproven: 'It could not be proven that it came from your inbox.',
  link: 'The address it was sent to is not one of ours, or is no longer valid.',
  gone: 'The mail it answers is no longer kept. Write to the person directly.',
  nobody: 'The mail it answers names nobody outside HAND.',
  stopped: 'It was addressed to hand@ itself, which happens when you reply to an older forward. Write to the person directly.',
};

// Tell the one who replied that nobody outside HAND got it.
async function sayNotSent({ to, subject, why, id, apiKey }) {
  const sent = await resendRequest('/emails', {
    method: 'POST', apiKey, once: `not-sent-${id}`,
    body: {
      from: process.env.RESEND_FORWARD_FROM || DEFAULT_FORWARD_FROM, to: [to], subject: 'Your reply was not delivered',
      text: `Your reply "${String(subject || '').replace(/[\r\n]+/g, ' ').slice(0, 200)}" did not reach anyone outside HAND.\n\n${NOT_SENT[why]}`,
    },
  });
  if (!sent.ok) throw new Error(`notice ${sent.status}`);
  return json(200, { status: 'not-sent', why });
}

// A reply from one of our inboxes to a relay address: on to the person, from hand@. Throws when a try later can work.
async function passOn({ data, relay, staff, readKey, sendKey }) {
  const from = normalizeAddress(data.from);
  if (!staff.includes(from)) {
    console.warn('[resend-inbound-forward] relay refused: not from our inbox');
    return json(200, { status: 'relay-refused' });
  }
  const refuse = (why) => sayNotSent({ to: from, subject: data.subject, why, id: data.email_id, apiKey: sendKey });
  const got = await resendRequest(`/emails/receiving/${encodeURIComponent(data.email_id)}`, { apiKey: readKey });
  if (!got.ok) throw new Error(`reply lookup ${got.status}`);
  if (got.data.authentication?.dmarc !== 'pass') return refuse('unproven');
  if (!relay.id) return refuse('link');
  const original = await resendRequest(`/emails/receiving/${relay.id}`, { apiKey: readKey });
  if (original.status === 404) return refuse('gone');
  if (!original.ok) throw new Error(`original lookup ${original.status}`);
  const { people, ours } = await peopleOf(original.data, staff);
  if (!people.length) return refuse('nobody');
  const words = ownWords(got.data.text);
  if (!words.ok) return refuse(words.why);

  let files = [];
  if (got.data.attachments?.length) {
    const list = await resendRequest(`/emails/receiving/${encodeURIComponent(data.email_id)}/attachments`, { apiKey: readKey });
    if (!list.ok) throw new Error(`attachments ${list.status}`);
    files = list.data.data.map((a, i) => ({ filename: a.filename || `file-${i + 1}`, path: a.download_url }));
  }
  await takeAccountBudget(); // counted, never held: a person at HAND wrote this
  const threadId = !ours && original.data.message_id;
  const sent = await resendRequest('/emails', {
    method: 'POST', apiKey: sendKey, once: `relay-${data.email_id}`,
    body: {
      from: HAND_FROM, to: people, reply_to: 'hand@handprotocol.org', subject: relaySubject(original.data.subject, ours), text: words.text,
      ...(threadId ? { headers: { 'In-Reply-To': threadId, References: threadId } } : {}),
      ...(files.length ? { attachments: files } : {}),
    },
  });
  if (!sent.ok) throw new Error(`send ${sent.status}`);
  return json(200, { status: 'relayed', id: sent.data?.id });
}

// A reply from our inbox that stopped at hand@, with nobody outside HAND on it.
async function stoppedAtHand({ data, staff, readKey }) {
  if (!staff.includes(normalizeAddress(data.from)) || !/^re:/i.test(String(data.subject || '').trim())) return false;
  const got = await resendRequest(`/emails/receiving/${encodeURIComponent(data.email_id)}`, { apiKey: readKey });
  if (!got.ok) throw new Error(`reply lookup ${got.status}`);
  const named = `${got.data.headers?.to || ''},${got.data.headers?.cc || ''}`.match(/[^\s<>,;"]+@[^\s<>,;"]+/g) || [];
  return got.data.authentication?.dmarc === 'pass' && named.length > 0 && named.every((a) => isOurs(normalizeAddress(a)));
}

// Something is down: Resend calls again for hours, and the first miss is said out loud.
async function tryLater(error, emailId) {
  console.error('[resend-inbound-forward] relay failed, will be tried again', String(error?.message || error).slice(0, 120));
  const first = await take('email:relay-late', String(emailId), DAY_SECONDS, 1);
  if (first.ok && first.allowed) {
    await notify('alerts', { title: '📭 A reply from HAND is waiting', lines: ['A reply to a forwarded hand@ mail could not be passed on yet. It is tried again by itself.'] }).catch(() => {});
  }
  return json(502, { error: 'Could not pass the reply on yet' });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  const signature = verifyResendSignature({ body: event.body || '', headers: event.headers, secret: process.env.RESEND_WEBHOOK_SECRET });
  if (!signature.ok) {
    console.warn('[resend-inbound-forward] rejected webhook', signature.reason);
    return json(400, { error: 'Invalid webhook' });
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch {
    return json(400, { error: 'Invalid JSON' });
  }
  if (payload.type !== 'email.received') return json(200, { status: 'ignored' });

  const data = payload.data || {};
  const routes = parseRoutes(process.env.RESEND_FORWARD_ROUTES);
  const readKey = process.env.RESEND_FULL_ACCESS_API_KEY || process.env.RESEND_API_KEY;
  const sendKey = process.env.RESEND_API_KEY || readKey;
  const staff = [...new Set(RELAY_SOURCES.flatMap((s) => routes.get(s) || []))];
  const envelope = (Array.isArray(data.to) ? data.to : []).map(normalizeAddress);
  const relay = readRelay(envelope, process.env.RESEND_WEBHOOK_SECRET);
  if (relay && readKey && data.email_id) {
    try { return await passOn({ data, relay, staff, readKey, sendKey }); } catch (error) { return tryLater(error, data.email_id); }
  }
  // A first look with every recipient the webhook names (envelope and headers): nothing routed means nothing to fetch.
  const anyRoute = routeFor({ to: [...(Array.isArray(data.received_for) ? data.received_for : []), ...(Array.isArray(data.to) ? data.to : []), ...(Array.isArray(data.cc) ? data.cc : [])] }, routes);
  if (!anyRoute.targets.length) return json(200, { status: 'not-routed' });

  const forwardFrom = process.env.RESEND_FORWARD_FROM || DEFAULT_FORWARD_FROM;
  if (isLoop(data.from, anyRoute.targets, forwardFrom)) {
    try {
      if (readKey && data.email_id && envelope.some((a) => RELAY_SOURCES.includes(a)) && await stoppedAtHand({ data, staff, readKey })) {
        return await sayNotSent({ to: normalizeAddress(data.from), subject: data.subject, why: 'stopped', id: data.email_id, apiKey: sendKey });
      }
    } catch (error) { return tryLater(error, data.email_id); }
    console.warn('[resend-inbound-forward] skipped a possible loop', { sources: anyRoute.sources });
    return json(200, { status: 'skipped-loop' });
  }

  if (!readKey) {
    console.error('[resend-inbound-forward] missing Resend API key');
    return json(500, { error: 'Email forwarding is not configured' });
  }
  if (!data.email_id) return json(400, { error: 'Missing email id' });

  const found = await resendRequest(`/emails/receiving/${encodeURIComponent(data.email_id)}`, { apiKey: readKey });
  if (!found.ok) {
    console.error('[resend-inbound-forward] received email lookup failed', { status: found.status, message: found.message });
    return json(502, { error: 'Could not retrieve received email' });
  }
  const email = found.data || {};
  // The final route: the envelope recipients of the received email (the webhook's when the email has none).
  const { sources, targets } = routeFor({ to: Array.isArray(email.to) && email.to.length ? email.to : data.to, received_for: email.received_for ?? data.received_for, cc: email.cc ?? data.cc }, routes);
  if (!targets.length) return json(200, { status: 'not-routed' });
  const downloadUrl = email.raw?.download_url;
  if (!downloadUrl) return json(502, { error: 'Raw email is unavailable' });

  const raw = await fetch(downloadUrl);
  if (!raw.ok) {
    console.error('[resend-inbound-forward] raw download failed', { status: raw.status });
    return json(502, { error: 'Could not download received email' });
  }
  const rawBytes = Buffer.from(await raw.arrayBuffer());
  if (rawBytes.length > MAX_RAW_BYTES) return json(200, { status: 'too-large' });

  if ((await forwardBudget()) === 'capped') {
    console.warn('[resend-inbound-forward] daily forward cap reached; the mail stays in Resend received', { sources });
    // Say so once a day, so someone knows to look in Resend's received list.
    const first = await take('email:forward-held-alert', 'all', DAY_SECONDS, 1);
    if (first.ok && first.allowed) {
      await notify('alerts', {
        title: '📭 Inbound mail held',
        lines: [
          `The forwarder hit its daily cap (${forwardCap()}). Later mail to routed addresses is not forwarded today.`,
          'Nothing is lost: it stays in Resend → Emails → Receiving.',
        ],
      }).catch(() => {});
    }
    return json(200, { status: 'capped' });
  }

  const subject = email.subject || data.subject || '(no subject)';
  const sender = normalizeAddress(data.from);
  const named = replyAddresses(rawBytes, targets);
  const replyTo = named.length ? named : [sender].filter((a) => EMAIL_RE.test(a));
  // hand@ mail with a person outside to answer: the reply goes through hand@.
  const person = replyTo.some((a) => !isOurs(a));
  const through = person && sources.some((s) => RELAY_SOURCES.includes(s)) ? relayAddress(data.email_id, process.env.RESEND_WEBHOOK_SECRET) : null;
  const relayName = through && `"${replyTo[0].split('@')[0].replace(/[^\w.+-]/g, '')} (through HAND)" <${through}>`;
  const replyHeader = through ? [relayName] : replyTo;
  const sent = await resendRequest('/emails', {
    method: 'POST',
    apiKey: sendKey,
    body: {
      from: relayName || forwardFrom,
      to: targets,
      ...(replyHeader.length ? { reply_to: replyHeader } : {}),
      subject: /^fwd:/i.test(subject) ? subject : `Fwd: ${subject}`,
      text: forwardText({ from: data.from, subject, sources, replyTo, relayed: Boolean(through) }),
      attachments: [{ filename: 'forwarded_message.eml', content: rawBytes.toString('base64'), content_type: 'message/rfc822' }],
    },
  });
  if (!sent.ok) {
    console.error('[resend-inbound-forward] forward send failed', { status: sent.status, message: sent.message });
    return json(502, { error: 'Could not forward email' });
  }
  return json(200, { status: 'forwarded', id: sent.data?.id });
};

exports._test = { parseRoutes, routeFor, replyAddresses, isLoop, verifyResendSignature, normalizeAddress, forwardBudget, forwardCap };
