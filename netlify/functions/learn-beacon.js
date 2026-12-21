// HAND Academy time beacon: how long people spend on each part of a lesson,
// so HAND can make the lessons better. Kohsi (kohsi.net) is HAND's one store
// for these numbers; this function keeps nothing itself.
//
// The page (web/academy/learn.js) posts here with navigator.sendBeacon when it
// is hidden or left, and with fetch when a learner changes their choice:
//
//   { events: [{ kind, page, section?, ms?, at, lang? }], token?, share?, optIn? }
//
//   kind     view | section_time | goal_done | stuck
//   token    the learner's session token (learn-api.js). The page sends it
//            only when the learner ticked "Share how long I spend on each
//            part"; everyone else is an anonymous count (no cookie, no id).
//   share    true: the learner's standing choice on this device is yes.
//   optIn    true or false: the learner just changed their choice.
//
// With a good token and share or optIn true, the learner's email goes along.
// optIn false also carries the email once, so Kohsi knows whose choice it is.
//
// Forwarded as POST {KOHSI_HAND_URL}/v1/hand/events, Bearer HAND_SIGNUP_KEY:
//   { requestId, surface: 'hand-site', events, email?, optIn?, visitor? }
// visitor is an opaque daily hash of the network and browser, keyed by
// HAND_SIGNUP_KEY and today's UTC date: the same all day on every function
// instance, different tomorrow, never stored here. Kohsi re-hashes it under
// its own daily salt for visitor counts and landing alerts.
// A 200 or 204 from Kohsi means stored.
//
// A browser on the crawler list (_bots.js) is not a visitor: its events are
// dropped and no visitor value is sent. A change of choice from it still goes
// to Kohsi (email and optIn only), because the list matches by name and a real
// phone or in-app browser can carry one of its words.
//
// Env vars:
//   KOHSI_HAND_URL, HAND_SIGNUP_KEY   both needed; either unset: every post is
//                                     dropped with a 204 and one log line
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, LEARN_SESSION_SECRET
//                                     to read the learner's email (learn-api.js)

const crypto = require('crypto');
const {
  json, clientIp, networkOf, crossSiteRefusal, verifySession, sessionCurrent, getLearner, env,
} = require('./_learn-shared.js');
const { isBot } = require('./_bots.js');

const MAX_BODY_BYTES = 8 * 1024;
const MAX_EVENTS = 50;
const KINDS = new Set(['view', 'section_time', 'goal_done', 'stuck']);
// The pages moved from /learn/ to /academy/ in December 2026. Both are taken (a tab left open
// still says /learn/), and Kohsi gets the first address, so a page's counts run on over the move.
const PAGE_RE = /^\/(?:academy|learn)\/[a-z0-9/-]{0,150}$/;
const storedPage = (page) => page.replace(/^\/academy\//, '/learn/');
const SECTION_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/;
// A section counts from one second; one batch never claims more than an hour.
const MS_MIN = 1000;
const MS_MAX = 60 * 60 * 1000;
// An event's time: within the last two days, and not ahead of the clock.
const AT_PAST_MS = 2 * 24 * 3600 * 1000;
const AT_FUTURE_MS = 5 * 60 * 1000;
const KOHSI_TIMEOUT_MS = 5000;
// Per network, per running copy of the function: kept in memory only.
const RATE = { windowMs: 10 * 60 * 1000, max: 120 };

const hits = new Map();
let warnedUnconfigured = false;

const noContent = () => ({ statusCode: 204, headers: { 'Cache-Control': 'no-store' }, body: '' });

function rateLimited(net, now = Date.now()) {
  const row = hits.get(net);
  if (!row || now - row.start > RATE.windowMs) {
    hits.set(net, { start: now, n: 1 });
    if (hits.size > 5000) hits.clear();
    return false;
  }
  row.n += 1;
  return row.n > RATE.max;
}

// One event as Kohsi takes it, or null when it does not fit.
function cleanEvent(e, now = Date.now()) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  if (!KINDS.has(e.kind)) return null;
  if (typeof e.page !== 'string' || !PAGE_RE.test(e.page) || e.page.includes('//')) return null;
  if (typeof e.at !== 'string' || e.at.length > 40) return null;
  const at = Date.parse(e.at);
  if (Number.isNaN(at) || at < now - AT_PAST_MS || at > now + AT_FUTURE_MS) return null;
  const out = { kind: e.kind, page: storedPage(e.page), at: new Date(at).toISOString() };
  if (e.kind === 'section_time') {
    if (typeof e.section !== 'string' || !SECTION_RE.test(e.section)) return null;
    if (!Number.isInteger(e.ms) || e.ms < MS_MIN || e.ms > MS_MAX) return null;
    out.section = e.section;
    out.ms = e.ms;
  } else if (e.section !== undefined) {
    if (typeof e.section !== 'string' || !SECTION_RE.test(e.section)) return null;
    out.section = e.section;
  }
  if (e.lang !== undefined) {
    if (typeof e.lang !== 'string' || !LANG_RE.test(e.lang)) return null;
    out.lang = e.lang;
  }
  return out;
}

// { events, share, optIn, token } or { error } for a body that is not a beacon.
function parseBeacon(body, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Bad JSON.' };
  const raw = body.events === undefined ? [] : body.events;
  if (!Array.isArray(raw)) return { error: 'events must be a list.' };
  if (raw.length > MAX_EVENTS) return { error: `At most ${MAX_EVENTS} events.` };
  if (body.optIn !== undefined && typeof body.optIn !== 'boolean') return { error: 'optIn must be true or false.' };
  if (body.share !== undefined && typeof body.share !== 'boolean') return { error: 'share must be true or false.' };
  if (body.token !== undefined && typeof body.token !== 'string') return { error: 'Bad token.' };
  const events = raw.map((e) => cleanEvent(e, now)).filter(Boolean);
  return { events, share: body.share === true, optIn: body.optIn, token: body.token || '' };
}

// The learner's email when the beacon may carry it, else ''.
async function emailFor(beacon) {
  const wantsEmail = beacon.share || typeof beacon.optIn === 'boolean';
  if (!wantsEmail || !beacon.token) return '';
  if (!env('SUPABASE_URL') || !env('SUPABASE_SERVICE_ROLE_KEY')) return '';
  const session = verifySession(beacon.token);
  if (!session) return '';
  try {
    const learner = await getLearner(session.learnerId);
    if (!learner || !sessionCurrent(session, learner)) return '';
    return typeof learner.email === 'string' ? learner.email : '';
  } catch (err) {
    console.warn('learn-beacon: could not read the learner:', err && err.message);
    return '';
  }
}

// An opaque visitor value for today (see the header). No cookie, no storage.
function visitorFor(ip, userAgent, key, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const salt = crypto.createHmac('sha256', key).update(`learn-visitor:${day}`).digest();
  return crypto.createHmac('sha256', salt).update(`${ip}|${userAgent || ''}`).digest('base64url').slice(0, 32);
}

// The body Kohsi's door takes (POST /v1/hand/events).
function kohsiBody({ events, email, optIn, visitor }, requestId = crypto.randomUUID()) {
  const out = { requestId, surface: 'hand-site', events };
  if (visitor) out.visitor = visitor;
  if (email) out.email = email;
  if (email && typeof optIn === 'boolean') out.optIn = optIn;
  return out;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST only.' });

  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : String(event.body || '');
  // Crawlers, link previews and headless browsers are not visitors: the same
  // skip as the site's visit beacon (visit.js), from the same list. Nothing
  // they send is counted. The one thing that still goes on is a learner's
  // change of choice: the list matches by name, and a real phone or in-app
  // browser can carry one of its words, so nobody may be left unable to turn
  // sharing off.
  const bot = isBot(event.headers);
  if (bot && !raw.includes('"optIn"')) return noContent();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return json(413, { error: 'Too large.' });

  // JSON from our own pages only (a form on another site cannot send JSON).
  const refused = crossSiteRefusal(event);
  if (refused) return refused;

  let body;
  try { body = JSON.parse(raw || '{}'); } catch (_) { return json(400, { error: 'Bad JSON.' }); }
  const beacon = parseBeacon(body);
  if (beacon.error) return json(400, { error: beacon.error });
  if (bot) {
    if (typeof beacon.optIn !== 'boolean') return noContent();
    beacon.events = [];
  }

  if (rateLimited(networkOf(clientIp(event)))) return json(429, { error: 'Too many.' });

  const base = env('KOHSI_HAND_URL').replace(/\/+$/, '');
  const key = env('HAND_SIGNUP_KEY');
  if (!base || !key) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn('learn-beacon: KOHSI_HAND_URL or HAND_SIGNUP_KEY is not set; time beacons are dropped.');
    }
    return noContent();
  }

  const email = await emailFor(beacon);
  // A change of choice that cannot name its learner says nothing to store.
  const choice = email && typeof beacon.optIn === 'boolean';
  if (!beacon.events.length && !choice) return noContent();

  try {
    const res = await fetch(`${base}/v1/hand/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(kohsiBody({
        events: beacon.events, email, optIn: beacon.optIn,
        // No visitor value for a browser on the crawler list: it is not counted as a visit.
        visitor: bot ? '' : visitorFor(clientIp(event), (event.headers || {})['user-agent'], key),
      })),
      signal: AbortSignal.timeout(KOHSI_TIMEOUT_MS),
    });
    if (res.status === 200 || res.status === 204) return noContent();
    console.warn(`learn-beacon: Kohsi answered ${res.status}`);
  } catch (err) {
    console.warn('learn-beacon: Kohsi unreachable:', err && err.message);
  }
  return json(502, { error: 'Not saved just now. Try again later.' });
};

exports._internal = {
  cleanEvent, parseBeacon, kohsiBody, visitorFor, MAX_BODY_BYTES, MAX_EVENTS, RATE,
  resetForTests() { hits.clear(); warnedUnconfigured = false; },
};
