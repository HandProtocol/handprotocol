// /start/ sign-ups: the HAND Academy course, a free website build application,
// a seat at the free online event, and an offer of a skill (path 'offer', from the chat).
// Posted by web/start/app.js. Asking for a website opens no course account: that takes the
// person's own tick (wantsCourse).
//
// Save before success: the person sees success only after Kohsi (HAND's
// people system) answers ok. Then a receipt email and one team alert.
//
//   1. POST only, preview flag, JSON from our own pages, honeypot, bounded
//      fields, rate limits.
//   2. Course chosen: create (or sign in) the Learn account through
//      _learn-shared.js, so the passcode rules, the hashing and the limits on
//      sign-ups and passcode tries are the Learn page's own.
//   3. Save to Kohsi: POST {KOHSI_HAND_URL}/v1/hand/signup. Not ok or not
//      configured: a clear error with an email fallback, and a Telegram alert
//      that a sign-up failed to save (first name and kinds only).
//   4. Ok: receipt email to the person, alert to the People topic (first name,
//      kinds, business name; never email or phone). Sent once per requestId.
//
// Env vars:
//   START_SUBMIT_ENABLED   'true' to accept sign-ups. Anything else: 503
//                          "preview: not saved" and nothing happens.
//   KOHSI_HAND_URL         Kohsi base URL (default https://kohsi.net)
//   HAND_SIGNUP_KEY        bearer key for Kohsi's /v1/hand/signup door
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   Learn accounts + rate limits
//   RESEND_API_KEY, EMAIL_FROM                receipt email (via _email.js: one a day per mailbox,
//                                             inside the receipts' share of the site cap)
//   TELEGRAM_BOT_TOKEN, FORUM_GROUP_ID, ALERTS_TOPIC_ID, PEOPLE_TOPIC_ID

const learn = require('./_learn-shared.js');
const { notify, escapeHtml } = require('./_telegram.js');
const { sendReceipt, safeFirstName, handMail } = require('./_email.js');
const { take, hashKey } = require('./_ratelimit.js');
const EVENT = require('../../web/start/event.json');

// Which course a /start/ sign-up opens: the registry's default course.
const COURSE = learn.COURSES.get(learn.registry.defaultCourse);
const START_COURSE = COURSE.key;
const COURSE_URL = `${learn.SITE}${learn.courseHomeUrl(COURSE)}`;
const HAND_EMAIL = 'hand@handprotocol.org';
const KOHSI_DEFAULT_URL = 'https://kohsi.net';
const KOHSI_TIMEOUT_MS = 10000;

const PATHS = ['learn', 'business', 'event', 'offer'];
const HELPS_WITH = ['get_found', 'take_bookings', 'sell', 'show_work', 'not_sure'];
const OWNS_DOMAIN = ['yes', 'no', 'not_sure'];
const KIND_LABEL = { course: 'course', website_build: 'website build', event: 'event', offer: 'offer of a skill' };

const LIMITS = {
  name: 80,
  email: learn.EMAIL_MAX,
  businessName: 120,
  line: 160,
  city: 80,
  website: 200,
  phone: 40,
  question: 2000, // Kohsi's own limit: a need in the person's words, and the questions with it
  giveBack: 300,
  timezone: 64,
  howHeard: 200,
};

const RATE = {
  ip: { windowSeconds: 3600, limit: 12 },
  email: { windowSeconds: 3600, limit: 6 },
};
// The counter keeps its rows for two days (command.rate_take), so no longer than that.
const DONE_WINDOW_SECONDS = 2 * 24 * 3600;
const MAX_BODY_BYTES = 16 * 1024; // as learn-api.js

const REQUEST_ID_RE = /^[A-Za-z0-9-]{8,80}$/;
const PHONE_RE = /^[0-9+().\-\s]{7,40}$/;
const TIMEZONE_RE = /^[A-Za-z0-9_+\-/]{1,64}$/;

// ---------------------------------------------------------------- helpers --

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  };
}

const text = (value) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '');
// Their own words keep their line breaks.
const words = (value) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '');
const firstName = (name) => text(name).split(' ')[0] || 'someone';

function mailtoFallback() {
  const subject = encodeURIComponent('Signing up with HAND');
  return `mailto:${HAND_EMAIL}?subject=${subject}`;
}

function notSaved() {
  return json(502, {
    ok: false,
    error: 'not_saved',
    message: `We couldn't save your sign-up just now, so nothing went through. Try again in a few minutes, or email ${HAND_EMAIL} and a person will sign you up.`,
    mailto: mailtoFallback(),
  });
}

function slowDown() {
  return json(429, { ok: false, error: 'slow_down', message: 'Lots of tries right now. Wait a few minutes and send again. Your answers are still on this page.' });
}

function invalid(field, message) {
  return json(400, { ok: false, error: 'invalid', field, message });
}

// A date-only "2026-12-18" is a calendar day; anything else is an instant shown in Austin time.
function formatDay(value) {
  if (!value) return '';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(dateOnly ? `${value}T12:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', timeZone: dateOnly ? 'UTC' : 'America/Chicago',
  });
}

function eventIsSet() {
  return Boolean(EVENT && EVENT.key && EVENT.title && EVENT.startsAt);
}

function eventWhen() {
  if (!eventIsSet()) return '';
  const date = new Date(EVENT.startsAt);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: 'America/Chicago', timeZoneName: 'short',
  });
}

// ------------------------------------------------------------- validation --

// Returns { error } (a 400 response) or { form } (clean values).
function validate(body) {
  const path = body.path;
  if (!PATHS.includes(path)) return { error: invalid('path', 'Pick what you are signing up for.') };

  const name = text(body.name);
  if (!name) return { error: invalid('name', 'Please tell us your name.') };
  if (name.length > LIMITS.name) return { error: invalid('name', `Keep your name under ${LIMITS.name} characters.`) };

  const email = text(body.email).toLowerCase();
  if (email.length > LIMITS.email || !learn.SIGNUP_EMAIL_RE.test(email)) {
    return { error: invalid('email', 'That email doesn’t look right. It should read like name@example.com.') };
  }

  const requestId = typeof body.requestId === 'string' ? body.requestId : '';
  if (!REQUEST_ID_RE.test(requestId)) return { error: invalid('requestId', 'Reload the page and try again.') };

  const course = path === 'learn' || body.wantsCourse === true;
  const account = course ? learn.signupFields({ name, email, passcode: body.passcode }) : null;
  if (account && account.error) return { error: invalid(account.field, account.error) };

  const asBusiness = path === 'business' || (path === 'learn' && body.asBusiness === true);
  const websiteBuild = path === 'business' || (asBusiness && body.wantsWebsite === true);
  const eventSeat = path === 'event' || body.wantsEvent === true;
  const offer = path === 'offer' || body.wantsOffer === true;

  const kinds = [];
  if (course) kinds.push('course');
  if (websiteBuild) kinds.push('website_build');
  if (eventSeat) kinds.push('event');
  if (offer) kinds.push('offer');

  let business = null;
  if (asBusiness) {
    const b = body.business && typeof body.business === 'object' ? body.business : {};
    business = {};
    const bname = text(b.name);
    if (!bname) return { error: invalid('business.name', 'Add your business name.') };
    if (bname.length > LIMITS.businessName) return { error: invalid('business.name', `Keep the business name under ${LIMITS.businessName} characters.`) };
    business.name = bname;

    const city = text(b.city);
    if (!city) return { error: invalid('business.city', 'Add the city your business is in.') };
    if (city.length > LIMITS.city) return { error: invalid('business.city', `Keep the city under ${LIMITS.city} characters.`) };
    business.city = city;

    const website = text(b.website);
    if (website.length > LIMITS.website) return { error: invalid('business.website', `Keep the website under ${LIMITS.website} characters.`) };
    if (website) business.website = website;

    if (websiteBuild) {
      const line = text(b.line);
      if (!line) return { error: invalid('business.line', 'Say what your business does in one line.') };
      if (line.length > LIMITS.line) return { error: invalid('business.line', `Keep it under ${LIMITS.line} characters.`) };
      business.line = line;

      const helpsWith = Array.isArray(b.helpsWith) ? [...new Set(b.helpsWith.filter((v) => HELPS_WITH.includes(v)))] : [];
      if (!helpsWith.length) return { error: invalid('business.helpsWith', 'Choose at least one. “Not sure” counts.') };
      business.helpsWith = helpsWith;

      if (!OWNS_DOMAIN.includes(b.ownsDomain)) return { error: invalid('business.ownsDomain', 'Choose yes, no or not sure.') };
      business.ownsDomain = b.ownsDomain;

      if (typeof b.hasPhotos !== 'boolean') return { error: invalid('business.hasPhotos', 'Choose yes or no.') };
      business.hasPhotos = b.hasPhotos;

      const phone = text(b.phone);
      if (phone && !PHONE_RE.test(phone)) return { error: invalid('business.phone', 'That phone number doesn’t look right. Leave it empty if you like.') };
      if (phone) business.phone = phone;
    }
  }

  // What they need, what they offer, or what they ask: kept for every kind.
  const question = words(body.question);
  if (question.length > LIMITS.question) return { error: invalid('question', `Keep this under ${LIMITS.question} characters.`) };
  if (offer && !question) return { error: invalid('question', 'Tell us what you would like to offer.') };

  const giveBack = words(body.giveBack);
  if (giveBack.length > LIMITS.giveBack) return { error: invalid('giveBack', `Keep this under ${LIMITS.giveBack} characters.`) };

  const timezone = typeof body.timezone === 'string' ? body.timezone.trim() : '';
  if (timezone && !TIMEZONE_RE.test(timezone)) return { error: invalid('timezone', 'Pick a time zone like America/Chicago.') };

  const howHeard = text(body.howHeard);
  if (howHeard.length > LIMITS.howHeard) return { error: invalid('howHeard', `Keep this under ${LIMITS.howHeard} characters.`) };

  return {
    form: {
      path,
      name,
      email,
      account,
      requestId,
      kinds,
      business,
      question,
      giveBack,
      timezone,
      howHeard,
      updatesOptIn: body.updatesOptIn === true,
    },
  };
}

// The body Kohsi's door expects (contract: POST /v1/hand/signup).
function kohsiBody(form, now = new Date()) {
  const out = {
    email: form.email,
    name: form.name,
    kinds: form.kinds,
    updatesOptIn: form.updatesOptIn,
    source: 'start',
    requestId: form.requestId,
  };
  if (form.updatesOptIn) out.consentAt = now.toISOString();
  if (form.kinds.includes('event') && EVENT && EVENT.key) out.eventKey = EVENT.key;
  if (form.business) out.business = form.business;
  if (form.question) out.question = form.question;
  if (form.giveBack) out.giveBack = form.giveBack;
  if (form.timezone) out.timezone = form.timezone;
  if (form.howHeard) out.howHeard = form.howHeard;
  return out;
}

// --------------------------------------------------------------- outcomes --

async function alertNotSaved(form, reason) {
  await notify('alerts', {
    title: '⚠️ A /start sign-up did not save',
    lines: [
      `First name: ${escapeHtml(firstName(form.name))}`,
      `Kinds: ${escapeHtml(form.kinds.map((k) => KIND_LABEL[k]).join(', '))}`,
      `Reason: ${escapeHtml(reason)}`,
      `They were shown the email fallback (${HAND_EMAIL}).`,
    ],
  });
}

function peopleAlertLines(form, learnStatus) {
  const lines = [
    `First name: ${escapeHtml(firstName(form.name))}`,
    `Kinds: ${escapeHtml(form.kinds.map((k) => KIND_LABEL[k]).join(', '))}`,
  ];
  if (form.business) lines.push(`Business: ${escapeHtml(form.business.name)}`);
  if (learnStatus === 'exists') lines.push('HAND Academy: already had an account');
  if (form.updatesOptIn) lines.push('Wants occasional updates');
  return lines;
}

// One entry per thing they signed up for, for both parts of the receipt.
function receiptItems(form, { learnStatus, signups }) {
  const items = [];
  if (form.kinds.includes('course')) {
    items.push({
      label: `HAND Academy: "${COURSE.title}"`,
      text: learnStatus === 'exists'
        ? `You already have a HAND Academy account. Sign in at ${COURSE_URL}`
        : `Your account is ready. Sign in at ${COURSE_URL} with this email and the passcode you chose.`,
    });
  }
  if (form.kinds.includes('website_build')) {
    const replyBy = formatDay((signups.find((s) => s.kind === 'website_build') || {}).replyBy);
    items.push({
      label: 'Free website build: your application',
      text: replyBy ? `A person at HAND reads it and writes back by ${replyBy}.` : 'A person at HAND reads it and writes back.',
    });
  }
  if (form.kinds.includes('event')) {
    const when = eventWhen();
    items.push({
      label: 'Free online event: your seat is saved',
      text: when
        ? `${EVENT.title}, ${when}${EVENT.platform ? ` on ${EVENT.platform}` : ''}. The link comes by email before it starts.`
        : "Date coming soon: we'll email you the time and link.",
    });
  }
  if (form.kinds.includes('offer')) {
    items.push({ label: 'What you offered', text: "A person at HAND reads it. You'll hear back by email." });
  }
  return items;
}

const RECEIPT_SUBJECT = 'Your HAND sign-up';
const RECEIPT_LEAD = 'Here is what you signed up for with HAND, and what happens next. Everything HAND offers is free.';
const UPDATES_LINE = 'You asked for occasional updates from HAND. Write to us any time to stop them.';
const QUESTIONS_LINE = `Questions? Write to ${HAND_EMAIL}. A person reads it.`;

// Nobody has proved they own this address, so the only thing in it the
// visitor typed is a first name cut down to letters (_email.js).
function receiptText(form, saved) {
  const parts = [`Hi ${safeFirstName(form.name)},`, '', RECEIPT_LEAD, ''];
  for (const item of receiptItems(form, saved)) parts.push(item.label, item.text, '');
  if (form.updatesOptIn) parts.push(UPDATES_LINE, '');
  parts.push(QUESTIONS_LINE, '', 'HAND Protocol', '');
  return parts.join('\n');
}

// The same words in HAND's mail look.
function receiptHtml(form, saved) {
  const course = form.kinds.includes('course');
  const one = form.kinds.length === 1 ? form.kinds[0] : '';
  return handMail({
    subject: RECEIPT_SUBJECT,
    preheader: RECEIPT_LEAD,
    status: 'Signed up',
    over: `Hi ${safeFirstName(form.name)},`,
    hero: one === 'event' ? 'Your seat is saved' : one === 'website_build' ? 'We have your application' : one === 'offer' ? 'We have your offer' : "You're in",
    paras: [RECEIPT_LEAD],
    items: receiptItems(form, saved),
    button: course ? { label: 'Open the course', url: COURSE_URL } : null,
    note: [form.updatesOptIn ? UPDATES_LINE : '', QUESTIONS_LINE],
    why: 'HAND Protocol · Austin, Texas · handprotocol.org\nYou got this because this address was entered on handprotocol.org/start.',
  }).html;
}

// ---------------------------------------------------------------- handler --

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { ok: false, error: 'method', message: 'POST only.' });

  if (process.env.START_SUBMIT_ENABLED !== 'true') {
    return json(503, { ok: false, error: 'preview', message: 'preview: not saved' });
  }

  // The Learn page's rule: JSON, from our own pages (or a client with no Origin).
  const crossSite = learn.crossSiteRefusal(event);
  if (crossSite) {
    return json(crossSite.statusCode, { ok: false, error: 'refused', message: JSON.parse(crossSite.body).error });
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : String(event.body || '');
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return json(413, { ok: false, error: 'too_large', message: 'That is too much text. Shorten your answers and send again.' });
  }

  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch (_) {
    return json(400, { ok: false, error: 'bad_json', message: 'Bad JSON.' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json(400, { ok: false, error: 'bad_json', message: 'Bad JSON.' });
  }

  // Honeypot: the real form leaves "website" empty. Bots get a quiet fake ok.
  if (typeof body.website === 'string' && body.website.trim()) {
    return json(200, { ok: true, kinds: [], signups: [] });
  }

  const { error, form } = validate(body);
  if (error) return error;

  // Fail open when the counter is unreachable: a lost sign-up costs more than a
  // burst. (Opening a Learn account below still fails closed, like its own page.)
  const net = learn.networkOf(learn.clientIp(event));
  for (const [bucket, key, rule] of [
    ['start:ip', hashKey(`ip:${learn.coarseNetworkOf(net)}`), RATE.ip],
    ['start:email', hashKey(`email:${form.email}`), RATE.email],
  ]) {
    const r = await take(bucket, key, rule.windowSeconds, rule.limit);
    if (r.ok && !r.allowed) {
      return slowDown();
    }
  }

  const signupKey = process.env.HAND_SIGNUP_KEY;
  const kohsiUrl = (process.env.KOHSI_HAND_URL || KOHSI_DEFAULT_URL).replace(/\/$/, '');
  if (!signupKey) {
    await alertNotSaved(form, 'HAND_SIGNUP_KEY is not set');
    return notSaved();
  }

  // b. The Learn account (course chosen).
  let learnResult = null;
  if (form.kinds.includes('course')) {
    try {
      learnResult = await learn.openLearnerAccount({ fields: form.account, ip: net, course: COURSE, source: 'start' });
    } catch (err) {
      console.error('[start-signup] learn account failed:', err && err.message);
      await alertNotSaved(form, 'HAND Academy account could not be opened');
      return notSaved();
    }
    if (learnResult.status === 'limited') {
      if (learnResult.response.statusCode === 429) return slowDown();
      await alertNotSaved(form, 'The sign-up counter cannot be read');
      return notSaved();
    }
  }

  // c. Save to Kohsi. Only an ok here means success.
  let saved;
  try {
    const res = await fetch(`${kohsiUrl}/v1/hand/signup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(kohsiBody(form)),
      signal: AbortSignal.timeout(KOHSI_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => null);
    if (res.status === 400 && data && data.field) {
      return invalid(String(data.field), 'One answer needs another look. Check it and send again.');
    }
    if (res.status === 429) {
      return slowDown();
    }
    if (!res.ok || !data || data.ok !== true) {
      await alertNotSaved(form, `Kohsi answered ${res.status}`);
      return notSaved();
    }
    saved = data;
  } catch (err) {
    console.error('[start-signup] kohsi unreachable:', err && err.message);
    await alertNotSaved(form, 'Kohsi unreachable');
    return notSaved();
  }

  const signups = Array.isArray(saved.signups)
    ? saved.signups.map((s) => ({ kind: s.kind, replyBy: s.replyBy || null }))
    : [];
  const learnStatus = learnResult ? learnResult.status : null;

  // d. Receipt and team alert, once per requestId (a resend of the same form fill is quiet).
  const done = await take('start:done', hashKey(`req:${form.requestId}`), DONE_WINDOW_SECONDS, 1);
  const firstTime = !done.ok || done.allowed;
  let receiptSent = null;
  if (firstTime) {
    const receipt = await sendReceipt('start', form.email, {
      subject: RECEIPT_SUBJECT,
      text: receiptText(form, { learnStatus, signups }),
      html: receiptHtml(form, { learnStatus, signups }),
    });
    receiptSent = Boolean(receipt && receipt.ok);
    await notify('people', { title: '🌱 New sign-up from /start', lines: peopleAlertLines(form, learnStatus) });
  }

  return json(200, {
    ok: true,
    kinds: form.kinds,
    signups,
    receiptSent,
    learn: learnResult
      ? {
          status: learnStatus,
          course: START_COURSE,
          ...(learnResult.token ? { token: learnResult.token, learner: learn.publicLearner(learnResult.learner) } : {}),
        }
      : null,
  });
};

// For tests.
exports._internal = { validate, kohsiBody, receiptText, receiptHtml, peopleAlertLines, START_COURSE };
