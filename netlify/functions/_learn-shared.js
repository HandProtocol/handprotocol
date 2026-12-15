// Learn with HAND: what learn-api.js and learn-mcp.js share. The registry and
// the courses it names, Supabase REST, saved state, and the actions both
// endpoints run (a coding agent completing a module goes through the same
// actionProgress as the site). Underscore prefix: Netlify does not deploy it
// as an endpoint; esbuild bundles it into each function that requires it.
//
// Moved here unchanged from learn-api.js (Phase 6a); see that file's header
// for the request shape, the env vars and the legacy (old tab) rules.

const crypto = require('crypto');
const { notify, escapeHtml } = require('./_telegram.js');
const { sendEmail, dailyCap: siteEmailCap } = require('./_email.js');
const { take, hashKey } = require('./_ratelimit.js');
// Shared pure rules (status, checkpoint merge); the browser loads the same file.
const core = require('../../learn/lib/core.js');

// Course and lesson list come from the registry (learn/courses.json, also
// the source of the /learn/<key>/ pages); esbuild inlines the JSON.
const registry = require('../../learn/courses.json');
// Lesson content (quiz answers included) as learn/build.mjs writes it; only
// finalQuizPassed reads it here.
const lessonsData = require('./_learn-lessons.json');

// A retired course (status retired) has been replaced by the course whose
// legacy.course names it: retired key -> replacing course key.
const RETIRED = new Map(
  registry.courses
    .filter((c) => c.status === 'retired')
    .map((c) => [c.key, (registry.courses.find((n) => n.legacy && n.legacy.course === c.key) || {}).key])
);

// key -> { key, slug, title, short, lessons: { <module key>: title }, final, doors: { <door key>: label },
//          legacy: the registry legacy block or null, sources: { <module>: old lessons folded into it } }
const COURSES = new Map(
  registry.courses.filter((c) => c.status !== 'retired').map((c) => [
    c.key,
    {
      key: c.key,
      slug: c.slug,
      title: c.title,
      short: c.short,
      lessons: Object.fromEntries(c.modules.map((m) => [m.key, m.title])),
      final: c.final,
      doors: Object.fromEntries((c.doors || []).map((d) => [d.key, d.label])),
      baseline: c.baseline === true,
      legacy: c.legacy || null,
      sources: core.legacySourceCounts(c.legacy),
      summary: c.summary,
      // The course whose graduation (or a clearance) opens this one's
      // certification track (migration 069); null for most courses.
      requires: typeof c.requires === 'string' && c.requires ? c.requires : null,
    },
  ])
);
// Whether any course has a requirement: only then are clearances read.
const GATED = [...COURSES.values()].some((c) => c.requires);
const LEGACY_COURSE = COURSES.get(registry.legacyDefaultCourse);

// Same rule as learn/lib/registry.mjs courseHomeUrl (a test keeps them equal):
// /learn/ is the default course's home until two or more courses are live.
function courseHomeUrl(course) {
  const live = registry.courses.filter((c) => c.status === 'live').length;
  return live < 2 && course.key === registry.defaultCourse ? '/learn/' : `/learn/${course.slug}/`;
}

// The course a request is about. A missing course is an old tab (the legacy
// default); anything else must be a registry key. Returns null when unknown.
// A retired course key means the course that replaced it.
function resolveCourse(body) {
  if (body.course === undefined || body.course === null) return LEGACY_COURSE;
  if (typeof body.course !== 'string') return null;
  return COURSES.get(RETIRED.get(body.course) || body.course) || null;
}

// A tab still running the client from before a switch: it sends no course,
// or names the retired course, and speaks in the old course's lesson keys.
// Returns the old course key when the request is one, else null.
function legacyTabOf(body, course) {
  const L = course.legacy;
  if (!L || !RETIRED.has(L.course)) return null;
  const old = body.course === undefined || body.course === null || body.course === L.course;
  return old ? L.course : null;
}

// The request as the replacing course reads it: the old lesson key (and a
// pin's section, when it moved) becomes the module it folds into. A complete
// counts only when that module has this one old lesson; otherwise it is
// held: saved as in progress (or left stuck or skipped), marked with the old key. Old quiz answers are not
// carried (the questions changed). Returns { body, oldLesson, held }; held
// is true when a complete was saved as in progress.
function translateLegacy(body, course) {
  const L = course.legacy;
  const lesson = typeof body.lesson === 'string' ? body.lesson : '';
  if (!Object.prototype.hasOwnProperty.call(L.lessons, lesson)) return { body, oldLesson: null, held: false };
  const out = { ...body };
  const anchors = L.anchors || {};
  const anchor = typeof body.anchor === 'string' ? body.anchor : '';
  out.lesson = (body.action === 'pin' || body.action === 'unpin') && Object.prototype.hasOwnProperty.call(anchors, anchor)
    ? anchors[anchor]
    : L.lessons[lesson];
  let held = false;
  if (body.action === 'progress') {
    delete out.checkpoint;
    // Held: no status is sent, so a new row starts in progress and a stuck
    // or skipped module keeps its flag.
    if (body.status === 'complete' && course.sources[out.lesson] !== 1) {
      delete out.status;
      held = true;
    }
  }
  return { body: out, oldLesson: lesson, held };
}

// Coach payload and a summary for the coach view's course switcher.
function courseSummaries() {
  return registry.courses.filter((c) => c.status !== 'retired').map((c) => ({
    key: c.key,
    title: c.title,
    short: c.short,
    status: c.status,
    final: c.final,
    home: courseHomeUrl(c),
    doors: c.doors || null,
    ...(typeof c.requires === 'string' && c.requires ? { requires: c.requires } : {}),
    modules: c.modules.map((m, i) => ({ key: m.key, title: m.title, num: core.moduleNumber(i), label: core.moduleLabel(i) })),
  }));
}

// A plain address only: letters, digits and . _ % + ' - before the @, a
// domain after it. A sign-up's address is where HAND sends mail, so a
// display-name form ("a<victim@example.com>") or quotes never pass. Checked
// after lowercasing. Linear: no nested repeats.
const SIGNUP_EMAIL_RE = /^[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;
// Sign-in only looks an account up (never sends to it), so it keeps the
// looser check every account was made under before SIGNUP_EMAIL_RE.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Longest values read at all, refused before any other work. Sign-up: an
// address of at most 160 characters (what an account has always stored), a
// passcode of at most 128, a name of at most 200 before it is cleaned to 80.
// Sign-in: an address of at most 254 (cut to 160, as accounts were made), a
// passcode of at most 1024, so an account made before the passcode cap (there
// was none) can still sign in; that cost is linear (scrypt only).
const EMAIL_MAX = 160;
const EMAIL_MAX_SIGNIN = 254;
const NAME_MAX_RAW = 200;
const PASSCODE_MAX = 128;
const PASSCODE_MAX_SIGNIN = 1024;
const ANCHOR_RE = /^[a-z0-9][a-z0-9-]{0,120}$/i;
const ANSWER_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/i;
const BASELINE_MAX_ANSWERS = 20;
// Same cap as the course_enrollments.baseline check (migration 064), measured
// the way Postgres measures it (core.jsonbBytes).
const BASELINE_MAX_BYTES = 8192;

// Durable limits via command.rate_take (_ratelimit.js). A cohort in one room
// shares an IP, so the per-IP numbers leave plenty of room for a class.
const MINUTE = 60;
// How long a coach sign-out is remembered: rate_take keeps rows two days.
const COACH_TOKEN_WINDOW_SECONDS = 2 * 24 * 60 * MINUTE;
const LIMITS = {
  // A classroom behind one router signs up within minutes; mistakes on the
  // form (a 400) never take from it, only real tries do.
  signupIp: ['learn:signup:ip', 60 * MINUTE, 60],
  // Sign-in, all fail closed. loginIp counts every try from a network (a
  // right passcode too): the one ceiling a correct sign-in can meet. The
  // other two count WRONG passcodes only (looked at with command.rate_count
  // before the passcode check, taken after a wrong one), so a stranger can
  // never use up a learner's sign-ins: per email from one network (IPv6 by
  // its /48), 8 in 15 minutes, which only someone on that network can fill;
  // per email from everywhere, 40 an hour, past which the email is under
  // attack and each network may make only LOGIN_STRICT_PER_NET wrong tries an
  // hour. See actionLogin for the guessing numbers.
  // With migration 066: WRONG passcodes from one network (an IPv6 /56) over
  // every email, the password-spraying bound. Past it, only an email that
  // signed in or up from this network in the last day may still try
  // (loginKnownNet), so a classmate's junk cannot keep the room out. Without
  // 066: every try from the network, as before.
  loginIp: ['learn:login:ip', 10 * MINUTE, 60],
  loginKnownNet: ['learn:login:known-net', 24 * 60 * MINUTE, 1],
  // Right passcodes for one email: bounds the scrypt work a script signing
  // into its own account can cause, now that right ones skip loginIp.
  loginOkEmail: ['learn:login:ok-email', 10 * MINUTE, 20],
  loginWrongNet: ['learn:login:wrong-net', 15 * MINUTE, 8],
  loginWrongEmail: ['learn:login:wrong', 60 * MINUTE, 40],
  // Before migration 066 (no rate_count): the old rules, every try counted.
  loginEmailNet: ['learn:login:email-net', 15 * MINUTE, 8],
  loginEmail: ['learn:login:email', 60 * MINUTE, 40],
  coachIp: ['learn:coach:ip', 10 * MINUTE, 30],
  // The help switch: flips from one network (fail closed, like the coach
  // sign-in), and the public read of it, per network (fail open: a page
  // that cannot ask shows the paused wording anyway).
  coachHelp: ['learn:coach:help', 10 * MINUTE, 20],
  helpRead: ['learn:help:ip', 10 * MINUTE, 600],
  // Wrong coach passwords for the whole site. Not a lockout (one network
  // could fill it and keep the real coach out): past 100 in an hour, one
  // Telegram alert an hour (coachAlert, inside the site alert budget).
  coachWrongAll: ['learn:coach:wrong-all', 60 * MINUTE, 100],
  coachAlert: ['learn:coach:alert', 60 * MINUTE, 1],
  // The "Gone quiet" digest line: one a day for the whole site.
  quietDigest: ['learn:quiet:digest', 24 * 60 * MINUTE, 1],
  // A coach sign-out, keyed on the sign-in time every token from that
  // password sign-in carries: those tokens stop working on any device.
  coachSignedOut: ['learn:coach:signed-out', COACH_TOKEN_WINDOW_SECONDS, 1],
  agentLink: ['learn:agent:link', 60 * MINUTE, 10],
  // The coding-agent endpoint (learn-mcp.js), per token and per IP.
  mcpToken: ['learn:mcp:token', 10 * MINUTE, 300],
  // Per network (an IPv6 /64) only a generous ceiling over VALID calls (a
  // classroom of 20 agents shares one): each token has its own budget, and
  // tokens cannot be guessed. The token is checked first (one indexed read).
  mcpIp: ['learn:mcp:ip', 10 * MINUTE, 3000],
  // Calls with a missing, unknown, revoked or expired token, per network
  // (IPv6 /56): past it they get a 429 that tells a looping client to back
  // off. They never take from mcpIp, so they cannot crowd out classmates.
  mcpBadIp: ['learn:mcp:bad-ip', 10 * MINUTE, 200],
  // Telegram alerts a learner can cause. A stuck alert: one per learner per
  // module an hour and five per learner an hour; later ones are saved (the
  // row and the event) but not sent. An enroll or door ping: one per learner
  // per course an hour.
  stuckModule: ['learn:alert:stuck', 60 * MINUTE, 1],
  stuckLearner: ['learn:alert:stuck-learner', 60 * MINUTE, 5],
  enrollPing: ['learn:alert:enroll', 60 * MINUTE, 1],
  // The site-wide budget over every Telegram message Learn sends (sign-up,
  // stuck, module complete, graduation, door, coach tries): learners cost
  // nothing to make, so per-learner limits alone do not bound a flood. A
  // workshop of 30 signing up in a few minutes and finishing two or three
  // modules an hour fits; a script does not. Past it the alert is held (the
  // event row says so) and one summary goes out an hour (alertSummary).
  alertMinute: ['learn:alert:all-minute', MINUTE, 15],
  alertHour: ['learn:alert:all', 60 * MINUTE, 150],
  // Only stuck alerts may use this once the shared budget is spent, so a
  // flood of activity pings never silences a learner asking for help.
  alertStuckReserve: ['learn:alert:stuck-reserve', 60 * MINUTE, 30],
  // Each learner may draw on that reserve once an hour, and only an account
  // at least STUCK_RESERVE_MIN_AGE_MIN old (see stuckReserveKey), so a batch
  // of throwaway accounts cannot spend it before a real learner needs it.
  alertStuckReserveLearner: ['learn:alert:stuck-reserve-learner', 60 * MINUTE, 1],
  alertSummary: ['learn:alert:held-summary', 60 * MINUTE, 1],
  // Every write a signed-in learner makes (views, saves, stuck, pins, doors,
  // baseline, check-offs), site and agent together. A real learner makes a
  // few dozen an hour, a sign-in sync a few dozen more; a script meets it in
  // seconds. Fail open: a limiter outage must not lose a learner's work.
  learnerWrites: ['learn:writes', 60 * MINUTE, 400],
};

// Rows a learner may keep where a cap is natural (pins; agent tokens are
// AGENT_TOKENS_MAX_LIVE below).
const PINS_MAX = 200;

// One write against the learner's budget: null to go on, or the 429.
function writeBudget(learner) {
  return limit(LIMITS.learnerWrites, `learner:${learner.id}`, true);
}

// Whether an alert may go out under a limit. failOpen: send it when the
// counter cannot be read (a cry for help matters more than a quiet group).
async function alertAllowed([bucket, windowSeconds, max], key, failOpen) {
  const r = await take(bucket, hashKey(key), windowSeconds, max);
  if (!r.ok) return failOpen;
  if (!r.allowed) console.warn('learn-api alert held back', bucket);
  return r.allowed;
}

// When the counter store cannot be read, a stuck alert still goes out (a
// person asking for help should reach a person), but at most this many an
// hour from one running instance, so an outage is not an open door.
const STUCK_FALLBACK_PER_HOUR = 10;
const stuckFallback = [];
function stuckFallbackAllows(now = Date.now()) {
  while (stuckFallback.length && stuckFallback[0] <= now - 3600 * 1000) stuckFallback.shift();
  if (stuckFallback.length >= STUCK_FALLBACK_PER_HOUR) return false;
  stuckFallback.push(now);
  return true;
}

// The rule for the stuck reserve: once the shared alert budget for the hour
// is spent, a stuck alert still goes to Telegram from the reserve only for an
// account at least this many minutes old, once per account an hour; any other
// is saved for the coach page. A real learner is stuck on a lesson they have
// been at for a while; an account made to flood is new.
const STUCK_RESERVE_MIN_AGE_MIN = 10;

// The reserve key for a learner who may draw on it, else null (a brand-new
// account). A row whose created_at cannot be read counts as established.
function stuckReserveKey(learner, now = Date.now()) {
  const made = Date.parse(learner && learner.created_at);
  if (Number.isFinite(made) && made > now - STUCK_RESERVE_MIN_AGE_MIN * 60 * 1000) return null;
  return `learner:${learner.id}`;
}

// Whether one Learn Telegram message may go out under the site-wide budget.
// kind 'stuck' may fall back on its own reserve (opts.reserveKey: null for a
// brand-new account, which may not), and fails open (bounded per instance)
// when the store is down; every other kind fails closed.
async function alertSlot(kind, opts = {}) {
  const stuck = kind === 'stuck';
  const minute = await take(LIMITS.alertMinute[0], 'site', LIMITS.alertMinute[1], LIMITS.alertMinute[2]);
  const hour = minute.ok && minute.allowed
    ? await take(LIMITS.alertHour[0], 'site', LIMITS.alertHour[1], LIMITS.alertHour[2])
    : null;
  if (hour && hour.ok && hour.allowed) return true;
  if (!stuck) return false;
  const storeDown = !minute.ok || (hour && !hour.ok);
  if (!storeDown) {
    // The store answered: the shared budget is spent. Only an established
    // learner, once an hour, may use the reserve.
    if (!opts.reserveKey) return false;
    const mine = await take(LIMITS.alertStuckReserveLearner[0], hashKey(opts.reserveKey),
      LIMITS.alertStuckReserveLearner[1], LIMITS.alertStuckReserveLearner[2]);
    if (mine.ok && !mine.allowed) return false;
    if (mine.ok) {
      const reserve = await take(LIMITS.alertStuckReserve[0], 'site', LIMITS.alertStuckReserve[1], LIMITS.alertStuckReserve[2]);
      if (reserve.ok) return reserve.allowed;
    }
  }
  console.warn('learn-api alert budget unreadable; stuck alert sent under the per-instance fallback');
  return stuckFallbackAllows();
}

// An event detail with the held mark added when the alert did not go out.
function withHeld(detail, sent) {
  if (sent) return detail;
  return { ...(detail || {}), alert: 'held' };
}

// Sends the message when its slot was granted; otherwise, at most once an
// hour for the whole site, one summary of how many alerts are held.
async function deliverAlert(sent, topic, message) {
  if (sent) return notify(topic, message);
  console.warn('learn-api alert held (site budget)');
  const [bucket, windowSeconds, max] = LIMITS.alertSummary;
  const r = await take(bucket, 'site', windowSeconds, max);
  if (!r.ok || !r.allowed) return null;
  let held = 0;
  try {
    const since = new Date(Date.now() - windowSeconds * 1000).toISOString();
    const rows = await sb(`/course_events?created_at=gte.${since}&detail->>alert=eq.held&select=kind&limit=1000`);
    held = (rows || []).length;
  } catch (err) {
    console.warn('learn-api held count failed:', err.message);
  }
  return notify('alerts', {
    title: '⏸ Learn with HAND alerts held',
    lines: [
      `Learn has sent its ${LIMITS.alertHour[2]} alerts for this hour. ` +
        `${held >= 1000 ? '1000+' : Math.max(held, 1)} more held this hour so far; the rest of the hour's are held without another message.`,
      'Every one is saved. Stuck learners show on the coach view: https://handprotocol.org/learn/coach/',
    ],
  });
}

// While an email has had LIMITS.loginWrongEmail wrong passcodes in the hour,
// a network may try it only if it sent fewer than this many of them.
const LOGIN_STRICT_PER_NET = 3;

// command.rate_count (migration 066): hits (bucket, key) holds in the window,
// without recording one. Wraps the RPC here rather than in _ratelimit.js,
// which other functions share. { ok, n } | { ok: false, missing } (066 not
// applied: the function is not in the schema cache) | { ok: false }.
async function rateCount(bucket, key, windowSeconds) {
  const url = env('SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return { ok: false };
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/rate_count`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        'Content-Profile': 'command',
        Accept: 'application/json',
      },
      body: JSON.stringify({ p_bucket: bucket, p_key: hashKey(key), p_window_seconds: windowSeconds }),
    });
    if (res.status === 404) return { ok: false, missing: true };
    if (!res.ok) {
      console.warn('learn-api rate_count failed', res.status);
      return { ok: false };
    }
    const n = Number(await res.json());
    return Number.isFinite(n) ? { ok: true, n } : { ok: false };
  } catch (err) {
    console.warn('learn-api rate_count threw', err && err.message);
    return { ok: false };
  }
}

// The wider network a wrong-passcode count keys on: an IPv4 address as is,
// an IPv6 /64 (networkOf) widened to its /48, the block one site or one
// tunnel-broker customer holds, so a stranger cannot step through /64s.
function wideNetworkOf(net) {
  const m = /^([0-9a-f]+):([0-9a-f]+):([0-9a-f]+):[0-9a-f]+::\/64$/.exec(String(net));
  return m ? `${m[1]}:${m[2]}:${m[3]}::/48` : String(net);
}

// The coarse network a per-network budget keys on: an IPv4 address as is, an
// IPv6 /64 (networkOf) widened to its /56. A /56 is what most ISPs hand one
// home or small office (and a tunnel broker's free /48 holds only 256 of
// them, not 65,536 /64s), while a /48 often spans a whole campus or a
// carrier's customers, strangers who should not share one budget. Used for
// sign-ups, sign-in tries across many emails, coach password tries and
// failed agent-token calls. A /64 stays the key where a finer one is the
// point: the agent endpoint's ceiling for valid tokens.
function coarseNetworkOf(net) {
  const m = /^([0-9a-f]+):([0-9a-f]+):([0-9a-f]+):([0-9a-f]+)::\/64$/.exec(String(net));
  if (!m) return String(net);
  return `${m[1]}:${m[2]}:${m[3]}:${(parseInt(m[4], 16) & 0xff00).toString(16)}::/56`;
}

// ---------------------------------------------------------------- helpers --

function json(statusCode, body, extraHeaders) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...(extraHeaders || {}),
    },
    body: JSON.stringify(body),
  };
}

// Header names as Netlify gives them are lower case already; a test or a
// local server may not, so every reader goes through this.
function lowerHeaders(event) {
  const out = {};
  for (const [k, v] of Object.entries((event && event.headers) || {})) out[k.toLowerCase()] = v;
  return out;
}

function clientIp(event) {
  const headers = lowerHeaders(event);
  // Netlify sets x-nf-client-connection-ip itself; callers can't spoof it.
  return String(headers['x-nf-client-connection-ip'] || headers['client-ip'] || 'unknown')
    .split(',')[0]
    .trim();
}

// The network an address belongs to, as a limit key: an IPv4 address as is,
// an IPv6 address by its /64 (one host usually holds a whole /64, so the
// full address would give it 2^64 fresh keys). Returns a string.
function networkOf(ip) {
  const s = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (!s.includes(':')) return s || 'unknown';
  // An IPv4-mapped IPv6 address is that IPv4 address.
  const mapped = /^[0:]*:ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (mapped) return mapped[1];
  const [head, tail] = s.includes('::') ? s.split('::') : [s, null];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === null ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':')}::/64`;
}

// The sites allowed to post to Learn from a browser: ours, and this deploy's
// own URLs (deploy previews, the local stack).
const SITE = 'https://handprotocol.org';
function allowedOrigins() {
  const list = [SITE, 'https://www.handprotocol.org'];
  for (const name of ['URL', 'DEPLOY_URL', 'DEPLOY_PRIME_URL']) if (env(name)) list.push(env(name).replace(/\/$/, ''));
  return list;
}

// Whether a browser Origin may call us: one of allowedOrigins(), or the very
// host the request was sent to (the page and the function share a host on
// every deploy, so a deploy preview and a local server work whether or not
// the platform hands the function its own URL). A hostile page's Origin is
// its own host, never ours, and its visitors' browsers set Host to ours, so
// this lets no other site in. 'null' (a sandboxed frame, a file) never passes.
function originAllowed(event, origin) {
  const o = String(origin).replace(/\/$/, '');
  if (o === 'null') return false;
  if (allowedOrigins().includes(o)) return true;
  const host = String(lowerHeaders(event).host || '').trim().toLowerCase();
  let u;
  try { u = new URL(o); } catch (_) { return false; }
  return !!host && (u.protocol === 'https:' || u.protocol === 'http:') && u.host.toLowerCase() === host;
}

// A sign-up, sign-in or coach post must be a JSON post from our own pages
// or from a client that sends no Origin (curl, an agent, a test). That stops
// a hostile page from making its visitors' browsers post for it (a plain
// form or text/plain post needs no CORS check, so the browser would send
// it). Returns null, or the response to send.
function crossSiteRefusal(event) {
  const headers = lowerHeaders(event);
  const type = String(headers['content-type'] || '').toLowerCase();
  if (!/^application\/json\s*(;|$)/.test(type)) return json(415, { error: 'Send JSON (Content-Type: application/json).' });
  const origin = headers.origin;
  if (origin !== undefined && origin !== '' && !originAllowed(event, origin)) {
    return json(403, { error: 'Origin not allowed.' });
  }
  return null;
}

// One hit against a limit. Returns null to proceed, or the response to send.
// failOpen: when the counter can't be reached, proceed (true) or refuse (false).
async function limit([bucket, windowSeconds, max], key, failOpen) {
  const r = await take(bucket, hashKey(key), windowSeconds, max);
  if (!r.ok) {
    if (failOpen) return null; // deliberate: a limiter outage must not lock learners out
    console.warn('learn-api limiter unreachable, refusing', bucket, r.reason);
    return json(503, { error: 'Please try again in a minute.' });
  }
  if (!r.allowed) {
    console.warn('learn-api rate limited', bucket);
    return json(
      429,
      { error: 'Too many tries. Wait a few minutes and try again.' },
      { 'Retry-After': String(windowSeconds) }
    );
  }
  return null;
}

function clip(value, max) {
  const v = (value == null ? '' : String(value)).trim();
  return v.length > max ? v.slice(0, max) : v;
}

// A name as stored: control characters (line breaks included) become
// spaces, so the name can never break a header line or a log line.
function cleanName(value) {
  return clip(String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' '), 80);
}

// The name as an email greeting may show it: the first word only, letters
// and a few marks, at most 24 characters. Anyone can sign up with any
// address, so a sign-up must not be able to put a sentence of its own
// choosing into a message HAND sends to a stranger. 'there' when nothing is left.
function greetingName(value) {
  const first = String(value == null ? '' : value).trim().split(/\s+/)[0] || '';
  const safe = first.replace(/[^\p{L}\p{M}'’-]/gu, '').slice(0, 24);
  return safe || 'there';
}

// Learn's own daily email budget, taken before the site-wide one in
// _email.js (EMAIL_DAILY_CAP, default 50), and every Learn email counts
// against both. Learn may use at most LEARN_EMAIL_SHARE of the site cap
// (30 of 50), whatever LEARN_EMAIL_DAILY_CAP says, so the rest of
// handprotocol.org always keeps the other part. Fail closed: no counter, no
// email (the sign-up itself still succeeds and says no email is coming).
const LEARN_EMAIL_DEFAULT_CAP = 30;
const LEARN_EMAIL_SHARE = 0.6;
let warnedEmailCap = false;
function learnEmailCap() {
  const n = Number.parseInt(env('LEARN_EMAIL_DAILY_CAP'), 10);
  const asked = Number.isFinite(n) && n >= 0 ? n : LEARN_EMAIL_DEFAULT_CAP;
  const most = Math.floor(siteEmailCap() * LEARN_EMAIL_SHARE);
  if (asked > most && !warnedEmailCap) {
    warnedEmailCap = true;
    console.warn(`learn-api: Learn's email budget is held at ${most} a day (${LEARN_EMAIL_SHARE * 100}% of the site's ` +
      `EMAIL_DAILY_CAP), below LEARN_EMAIL_DAILY_CAP=${asked}, so other HAND forms keep their share.`);
  }
  return Math.min(asked, most);
}

async function sendLearnEmail(message) {
  // Unconfigured email sends nothing; do not spend the budget on it.
  if (!env('RESEND_API_KEY') || !env('EMAIL_FROM')) return { ok: false, reason: 'email-unconfigured' };
  const budget = await take('email:learn', 'site', 24 * 3600, learnEmailCap());
  if (!budget.ok || !budget.allowed) {
    console.warn(`learn-api email skipped: ${budget.ok ? 'Learn daily email cap reached' : 'Learn email budget unreadable'}`);
    return { ok: false, reason: budget.ok ? 'learn-email-cap' : 'learn-email-budget-unknown' };
  }
  const clean = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ');
  // The tag names the sender in _email.js's logs and in its cap alert, which
  // would otherwise say "untagged" for every Learn email.
  return sendEmail({ tag: 'learn', ...message, subject: clean(message.subject) });
}

function env(name) {
  return process.env[name] || '';
}

// Sessions are signed with LEARN_SESSION_SECRET. Without it the key is
// derived from the service role key (so a deploy without the variable keeps
// working), which ties sessions to that key: rotating it signs everyone out,
// and anyone holding it can make sessions. Set the variable; this says so once.
let warnedSecret = false;
function sessionSecret() {
  const own = env('LEARN_SESSION_SECRET');
  if (own) return own;
  if (!warnedSecret) {
    warnedSecret = true;
    console.warn('learn-api: LEARN_SESSION_SECRET is not set; session tokens are signed with a key derived from ' +
      'SUPABASE_SERVICE_ROLE_KEY. Set LEARN_SESSION_SECRET (32+ random bytes) in the site environment.');
  }
  return `${env('SUPABASE_SERVICE_ROLE_KEY')}::hand-learn`;
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

// A session lasts 30 days from its last use: every `me` (each page load)
// hands back a fresh token, so only a learner away for a month signs in again.
const SESSION_DAYS = 30;

// payload: <learner id>.<expiry, unix seconds>.<session version>
function signToken(learnerId, version) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 24 * 3600;
  const payload = `${learnerId}.${exp}.${Number(version) || 0}`;
  const sig = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  return `${b64url(payload)}.${sig}`;
}

// A session token for this learner row (its current session version).
function sessionFor(learner) {
  return signToken(learner.id, learner.session_version);
}

// { learnerId, version } from a good token, else null. A token made before
// session versions (payload <id>.<exp>) is version 0.
function verifySession(token) {
  const learnerId = verifyToken(token);
  // A learner id is a uuid; anything else would reach the database as a bad
  // filter (a 500), so it is a bad token here.
  if (!learnerId || !UUID_RE.test(learnerId)) return null;
  const payload = Buffer.from(token.slice(0, token.lastIndexOf('.')), 'base64url').toString('utf8');
  const parts = payload.split('.');
  if (parts.length > 3 || (parts.length === 3 && !/^\d{1,9}$/.test(parts[2]))) return null;
  return { learnerId, version: parts.length === 3 ? Number(parts[2]) : 0 };
}

// Whether a verified session still holds for the learner row: a sign-out
// everywhere moved the version on. A database without the column (064 not
// applied yet) reads as version 0, like every old token.
function sessionCurrent(session, learner) {
  return (Number(learner.session_version) || 0) === session.version;
}

function verifyToken(token) {
  if (typeof token !== 'string' || token.length > 400) return null;
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  let payload;
  try {
    payload = Buffer.from(token.slice(0, dot), 'base64url').toString('utf8');
  } catch (_) {
    return null;
  }
  const expected = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
  const given = token.slice(dot + 1);
  if (
    expected.length !== given.length ||
    !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given))
  ) {
    return null;
  }
  const [learnerId, expStr] = payload.split('.');
  if (!learnerId || !/^\d+$/.test(expStr || '')) return null;
  if (Number(expStr) * 1000 < Date.now()) return null;
  return learnerId;
}

function hashPasscode(passcode) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(passcode, salt, 64);
  return `s2$${salt.toString('hex')}$${hash.toString('hex')}`;
}

// A sign-in for an email with no account still does the scrypt work, against
// this throwaway hash, so the answer takes as long as a wrong passcode does.
let dummyHash = null;
function dummyPasscodeHash() {
  if (!dummyHash) dummyHash = hashPasscode(crypto.randomBytes(12).toString('hex'));
  return dummyHash;
}

// The passcodes guessed first. Six characters is the floor, and these are
// refused at sign-up (WEAK_PASSCODE_RULE says why on the form): a common word
// or name with numbers or marks around it, a keyboard run or a counting run,
// one character repeated, or the learner's own name or email name. A few
// words together ("river-otter-42") pass.
const COMMON_WORDS = new Set((
  'password passcode passwort secret letmein welcome login admin master hello iloveyou loveyou love lovely ' +
  'football baseball soccer hockey basketball golf tennis sunshine princess dragon monkey shadow superman batman ' +
  'trustno trustnoone starwars freedom whatever charlie michael jordan hunter ranger killer pepper ginger cheese ' +
  'summer winter spring autumn flower purple orange banana apple chocolate computer internet google facebook ' +
  'angel angels baby babygirl jesus god blessed family friends forever lucky cookie butterfly mustang harley ' +
  'thomas robert daniel jessica ashley amanda matthew andrew joshua anthony william nicole jennifer michelle ' +
  'maria mary james john david chris tigger tiger buster maggie bailey ginger cooper rocky lakers yankees ' +
  'dallas texas london paris america canada hand handprotocol learn claude coffee summer2024 qwerty azerty ' +
  'abc abcd abcde abcdef asdf asdfgh zxcvbn qazwsx test testing guest user default changeme'
).split(' '));
const RUNS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', 'abcdefghijklmnopqrstuvwxyz', 'qazwsxedcrfvtgbyhnujmikolp', '1qaz2wsx3edc4rfv'];
function isRun(text) {
  if (text.length < 3) return true;
  return RUNS.some((r) => r.includes(text) || r.split('').reverse().join('').includes(text));
}
const WEAK_PASSCODES = new Set([
  '123456', '1234567', '12345678', '123456789', '1234567890', '123123', '654321', '121212', '112233',
  '123321', '696969', 'abcdef', 'abc123', 'qwerty', 'qwerty123', 'qwertyuiop', 'password', 'password1',
  'passcode', 'iloveyou', 'letmein', '1q2w3e', '1q2w3e4r', 'asdfgh', 'zxcvbn', 'monkey', 'dragon',
  '1q2w3e4r5t', 'q1w2e3r4', 'a1b2c3', 'a1b2c3d4', 'qwe123', 'asd123', 'zaq12wsx', 'aa123456', 'abcd1234',
]);
const WEAK_PASSCODE_RULE = 'That passcode is easy to guess. Avoid a common word or name with numbers added, ' +
  'keyboard or counting runs like qwerty or 1234, and your own name or email. A few words together work well, like river-otter-42.';
// Whether text is one piece of 1 to 3 characters said twice or more ("aaaa",
// "abab", "abcabc"). A loop, not a back-reference regex: linear on any input.
function repeatsShortPiece(text) {
  for (let k = 1; k <= 3; k++) {
    if (text.length < 2 * k || text.length % k) continue;
    let same = true;
    for (let i = k; i < text.length && same; i++) same = text[i] === text[i - k];
    if (same) return true;
  }
  return false;
}

// The text with everything but a-z cut off both ends ("password123!" and
// "1234abcd" give the word). Two index walks: linear on any input (the
// regex /^[^a-z]+|[^a-z]+$/ backtracked, quadratic on a long run of marks).
function lettersCore(text) {
  const letter = (c) => c >= 'a' && c <= 'z';
  let start = 0;
  let end = text.length;
  while (start < end && !letter(text[start])) start++;
  while (end > start && !letter(text[end - 1])) end--;
  return text.slice(start, end);
}

// Every check below is linear in the passcode's length; the sign-up refuses a
// passcode over PASSCODE_MAX before calling this anyway.
function weakPasscode(passcode, { email, name } = {}) {
  const p = String(passcode).toLowerCase();
  if (WEAK_PASSCODES.has(p) || repeatsShortPiece(p)) return true;
  // The word inside: digits and marks off both ends ("password123!", "1234abcd").
  const core = lettersCore(p);
  // Digits only: refused when a run or a repeat (above), else a fair PIN.
  if (!core) return isRun(p.replace(/[^0-9]/g, ''));
  if (core.length < 4) return true;
  if (COMMON_WORDS.has(core) || isRun(core) || isRun(p.replace(/[^a-z0-9]/g, ''))) return true;
  const own = [String(email || '').split('@')[0], ...String(name || '').split(/\s+/)]
    .map((w) => w.toLowerCase().replace(/[^a-z]/g, '')).filter((w) => w.length >= 3);
  if (own.some((w) => core === w || (core.includes(w) && core.length - w.length < 4))) return true;
  return false;
}

function verifyPasscode(passcode, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 's2') return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    const hash = crypto.scryptSync(passcode, salt, expected.length);
    return crypto.timingSafeEqual(hash, expected);
  } catch (_) {
    return false;
  }
}

function constantTimeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) {
    crypto.timingSafeEqual(ab, ab); // burn comparable time
    return false;
  }
  return crypto.timingSafeEqual(ab, bb);
}

// ----------------------------------------------------------- supabase REST --

function restBase() {
  return `${env('SUPABASE_URL').replace(/\/$/, '')}/rest/v1`;
}

// count: true asks only how many rows match (a HEAD with count=exact) and
// returns that number, read from the Content-Range header.
async function sb(path, { method = 'GET', body, prefer, count = false } = {}) {
  if (count) { method = 'HEAD'; prefer = 'count=exact'; }
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    'Accept-Profile': 'command',
    'Content-Profile': 'command',
  };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${restBase()}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    // The path and the detail can hold a learner's email (email=eq.<address>
    // on sign-up and sign-in, or a key in a conflict message): never logged.
    const redact = (t) => String(t).replace(/email=eq\.[^&\s]*/g, 'email=eq.<email>').replace(/[^\s"'@=(),]+(?:@|%40)[^\s"'@&,)]+/gi, '<email>');
    const err = new Error(`supabase ${method} ${redact(path)} → ${res.status}: ${redact(detail.slice(0, 300))}`);
    err.status = res.status;
    throw err;
  }
  if (count) {
    const n = Number(String(res.headers.get('content-range') || '').split('/')[1]);
    if (!Number.isInteger(n) || n < 0) throw new Error(`supabase count of ${path.split('?')[0]}: no total in Content-Range`);
    return n;
  }
  if (res.status === 204) return null;
  return res.json().catch(() => null);
}

// PostgREST answers at most its max-rows setting per read (1000 on Supabase
// unless changed) and cuts a longer list short without saying so. A read
// that can be longer goes through here: pages in the fixed order the path
// names, until an empty page (so any server cap works) or `max` rows.
const PAGE_ROWS = 1000;
async function sbAll(pathWithOrder, max) {
  const out = [];
  while (out.length < max) {
    const n = Math.min(PAGE_ROWS, max - out.length);
    const rows = (await sb(`${pathWithOrder}&limit=${n}&offset=${out.length}`)) || [];
    if (!rows.length) break;
    out.push(...rows);
  }
  return out;
}

function publicLearner(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    mode: row.mode,
    created_at: row.created_at,
    graduated_at: row.graduated_at,
  };
}

// What a learner has saved. ctx.v2 callers get every course (rows carry
// course_key) plus their enrollments; older callers get the one course they
// asked about, in exactly the shape the old client reads.
async function loadState(learnerId, ctx) {
  // An old tab after a switch: none of its lesson keys exist any more, so it
  // gets no rows (its client then shows nothing done rather than wrong keys)
  // and a field it does not read, naming where the learner's progress went.
  if (!ctx.v2 && ctx.legacyTab) return { progress: [], pins: [], course_moved: ctx.course.key };
  if (!ctx.v2) {
    const [progress, pins] = await Promise.all([
      sb(
        `/course_progress?learner_id=eq.${learnerId}&course_key=eq.${ctx.course.key}` +
          `&select=lesson_key,status,checkpoint,updated_at`
      ),
      sb(
        `/course_pins?learner_id=eq.${learnerId}&course_key=eq.${ctx.course.key}` +
          `&select=lesson_key,anchor,title,note,created_at,resolved_at&order=created_at.asc`
      ),
    ]);
    return { progress: progress || [], pins: pins || [] };
  }
  const [progress, pins, enrollments, achievements, stuckOpen, clearances, help] = await Promise.all([
    sb(
      `/course_progress?learner_id=eq.${learnerId}` +
        `&select=course_key,lesson_key,status,checkpoint,updated_at`
    ),
    sb(
      `/course_pins?learner_id=eq.${learnerId}` +
        `&select=course_key,lesson_key,anchor,title,note,created_at,resolved_at&order=created_at.asc`
    ),
    without067('enrollment intent, plan and review',
      () => sb(`/course_enrollments?learner_id=eq.${learnerId}&select=${ENROLL_FIELDS},${ENROLL_FIELDS_067}`),
      null
    ).then((rows) => rows || sb(`/course_enrollments?learner_id=eq.${learnerId}&select=${ENROLL_FIELDS}`)),
    loadAchievements(learnerId),
    without067('open stuck requests', () => sb(
      `/course_stuck?learner_id=eq.${learnerId}&resolved_at=is.null` +
        '&select=id,course_key,lesson_key,section,reason,created_at,first_response_at&order=created_at.desc&limit=20'
    ), []),
    // Only when a course has a requirement (migration 069): nothing else reads them.
    GATED ? loadClearances(learnerId) : null,
    readHelp(),
  ]);
  const byCourse = {};
  for (const e of enrollments || []) {
    byCourse[e.course_key] = {
      door: e.door,
      baseline: e.baseline,
      baseline_at: e.baseline_at,
      started_at: e.started_at,
      graduated_at: e.graduated_at,
      intent: e.intent === undefined ? null : e.intent,
      plan: e.plan === undefined ? null : e.plan,
      review: e.review ? core.normalizeReview(e.review) : null,
    };
  }
  const out = {
    progress: progress || [], pins: pins || [], enrollments: byCourse, achievements,
    stuck: stuckOpen || [], stuck_response: stuckResponseText(help),
    // The help switch, so a signed-in page needs no second call.
    help: publicHelp(help),
  };
  if (GATED) {
    // Each course's certification-track access, by the one rule the page and
    // the tests use, so the page needs no second call.
    const live = clearances || [];
    out.access = {};
    for (const c of COURSES.values()) out.access[c.key] = core.courseAccess({ course: c, enrollments: byCourse, clearances: live });
    out.clearances = live;
  }
  return out;
}

const ENROLL_FIELDS = 'course_key,door,baseline,baseline_at,started_at,graduated_at';
const ENROLL_FIELDS_067 = 'intent,plan,review';
// No reply time is promised: help runs only in the windows HAND's funds allow.
const STUCK_RESPONSE_DEFAULT = core.HELP_OPEN_TEXT;

// The one line every "I'm stuck" form shows about when a person answers,
// by the help switch. LEARN_STUCK_RESPONSE_TEXT replaces the open wording
// only; paused (or unknown) always says the note waits for help to reopen.
function stuckResponseText(help) {
  if (core.helpState(help) !== 'open') return core.helpPausedText(help);
  const v = clip(env('LEARN_STUCK_RESPONSE_TEXT'), 200);
  return v || STUCK_RESPONSE_DEFAULT;
}

// Things the learner did for real (migration 066), every course, oldest first.
async function loadAchievements(learnerId) {
  const rows = await sb(
    `/course_achievements?learner_id=eq.${learnerId}` +
      `&select=course_key,achievement_key,source,note,created_at&order=created_at.asc`
  );
  return rows || [];
}

async function loadProgressRow(learnerId, courseKey, lesson) {
  const rows = await sb(
    `/course_progress?learner_id=eq.${learnerId}&course_key=eq.${courseKey}` +
      `&lesson_key=eq.${encodeURIComponent(lesson)}&select=status,checkpoint`
  );
  return rows && rows[0] ? rows[0] : null;
}

async function loadEnrollment(learnerId, courseKey) {
  const rows = await sb(
    `/course_enrollments?learner_id=eq.${learnerId}&course_key=eq.${courseKey}` +
      `&select=door,baseline_at,started_at,graduated_at`
  );
  return rows && rows[0] ? rows[0] : null;
}

// Insert-or-update one enrollment. Only the fields given are written, so an
// existing door, baseline or start date is kept. ignore: leave an existing row alone.
function upsertEnrollment(learnerId, courseKey, fields, { ignore = false } = {}) {
  return sb('/course_enrollments?on_conflict=learner_id,course_key', {
    method: 'POST',
    prefer: `resolution=${ignore ? 'ignore' : 'merge'}-duplicates,return=minimal`,
    body: { learner_id: learnerId, course_key: courseKey, ...fields },
  });
}

// A registry door key for this course; undefined when none was asked for.
function parseDoor(value, course) {
  if (value === undefined || value === null || value === '') return { ok: true, door: undefined };
  if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(course.doors, value)) {
    return { ok: true, door: value };
  }
  return { ok: false };
}

// The code reached a table or check that migration 064 adds. Say so in the
// logs in words an operator can act on; the caller still gets a plain 500.
function missingMigration(err) {
  return missingMigrationOf(err) === '064';
}

// Which migration a failure points at: '064', '066', '067', '069' or null.
function missingMigrationOf(err) {
  const msg = String((err && err.message) || '');
  if (missing069(err)) return '069';
  if (missing067(err)) return '067';
  if (/course_agent_tokens|course_achievements/.test(msg) &&
      (err.status === 404 || /PGRST205|42P01|does not exist|schema cache/.test(msg))) {
    return '066';
  }
  return missing064(msg, err) ? '064' : null;
}

// Migration 067 (round 4): the new enrollment columns or the stuck and
// follow-up tables. Code that uses them catches this and goes on without.
function missing067(err) {
  const msg = String((err && err.message) || '');
  if (/course_stuck|course_followups/.test(msg) && (err.status === 404 || /PGRST205|42P01|does not exist|schema cache/.test(msg))) return true;
  return /course_enrollments/.test(msg) && /\b(intent|plan|review)\b/.test(msg) && /PGRST204|42703|does not exist|schema cache/.test(msg);
}

// Runs fn; when migration 067 is missing, warns once per call site and
// returns `fallback` instead of failing the request.
async function without067(what, fn, fallback) {
  try {
    return await fn();
  } catch (err) {
    if (!missing067(err)) throw err;
    console.warn(`learn-api: migration 067 is not applied; ${what} skipped. Apply command/supabase/migrations/067_course_round4.sql.`);
    return fallback;
  }
}

// Migration 069 (clearances and invites): its tables, or the new columns on
// course_learners and course_enrollments.
function missing069(err) {
  const msg = String((err && err.message) || '');
  if (/course_clearances|course_invites|course_invite_blocks|course_help/.test(msg) &&
      (err.status === 404 || /PGRST205|42P01|does not exist|schema cache/.test(msg))) return true;
  return /\b(email_verified_at|cert_id)\b/.test(msg) && /PGRST204|42703|does not exist|schema cache/.test(msg);
}

const NEEDS_069_LOG = 'Apply command/supabase/migrations/069_course_access_invites.sql.';

// Runs fn; when migration 069 is missing, warns and returns `fallback`.
async function without069(what, fn, fallback) {
  try {
    return await fn();
  } catch (err) {
    if (!missing069(err)) throw err;
    console.warn(`learn-api: migration 069 is not applied; ${what} skipped. ${NEEDS_069_LOG}`);
    return fallback;
  }
}

// The answer a new 069 action gives without the migration.
function needs069(err) {
  console.error(`learn-api: the database is missing migration 069 (clearances and invites). ${NEEDS_069_LOG}`, err && err.message);
  return json(503, { error: 'This needs a database update first (migration 069).', code: 'needs_069' });
}

// ------------------------------------------------------- the help switch --
// HAND offers human help only in the windows its funds allow. One row in
// command.course_help (migration 069) says open or paused; the coach flips
// it (actionCoachHelp). Read as unknown when there is no row, no table or an
// error: the pages then show the paused wording, and stuck alerts go out as
// before (only a coach's "paused" holds them).

const HELP_MEMO_MS = 60 * 1000;
let helpMemo = null;
let helpMissingLogged = false;
const helpUnknown = () => ({ state: 'unknown', back_on: null, note: null, changed_by: null, changed_at: null });

// The switch as stored, at most a minute old in one running instance.
async function readHelp(now = Date.now()) {
  if (helpMemo && now - helpMemo.at < HELP_MEMO_MS) return helpMemo.value;
  let value;
  try {
    const rows = await sb('/course_help?id=eq.true&select=state,back_on,note,changed_by,changed_at');
    const row = rows && rows[0];
    value = row && core.HELP_STATES.includes(row.state)
      ? { state: row.state, back_on: row.back_on || null, note: row.note || null, changed_by: row.changed_by || null, changed_at: row.changed_at || null }
      : helpUnknown();
  } catch (err) {
    if (!missing069(err)) {
      console.warn('learn-api help switch unreadable; read as unknown:', err.message);
      return helpUnknown();
    }
    if (!helpMissingLogged) {
      helpMissingLogged = true;
      console.warn(`learn-api: migration 069 is not applied; the help switch reads as unknown (pages say paused). ${NEEDS_069_LOG}`);
    }
    value = helpUnknown();
  }
  helpMemo = { at: now, value };
  return value;
}

// What a page may know: the state, the back-on date and the coach's note.
function publicHelp(h) {
  const help = h || helpUnknown();
  return { state: help.state, back_on: help.back_on || null, note: help.note || null };
}

// A coach's note: one line, at most 200 characters.
function cleanHelpNote(value) {
  if (value == null) return null;
  return clip(String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' '), core.HELP_NOTE_MAX) || null;
}

// The public read: no sign-in, per network, cacheable for a minute.
async function actionHelp(ip) {
  const limited = await limit(LIMITS.helpRead, `ip:${ip}`, true);
  if (limited) return limited;
  return json(200, publicHelp(await readHelp()), { 'Cache-Control': 'public, max-age=60' });
}

// How many learners asked for help while it was paused, since `since`
// (counts only: the digest names nobody).
async function askedWhilePaused(since, courseKey) {
  const rows = await sb(
    `/course_events?kind=eq.stuck&detail->>alert=eq.paused` +
      (courseKey ? `&course_key=eq.${courseKey}` : '') +
      (since ? `&created_at=gte.${encodeURIComponent(since)}` : '') +
      '&select=learner_id&order=created_at.desc&limit=1000'
  );
  return [...new Set((rows || []).map((r) => r.learner_id).filter(Boolean))];
}

// The coach's switch. { password } or { coach_token }, state ('open' or
// 'paused'), back_on (YYYY-MM-DD, paused only, optional), note (optional,
// 200 characters). Reopening sends ONE digest to the alerts topic, inside
// the site alert budget, when anyone asked while help was paused.
async function actionCoachHelp(body, ip) {
  const auth = await coachAuth(body, ip);
  if (auth.refused) return auth.refused;
  const limited = await limit(LIMITS.coachHelp, `ip:${coarseNetworkOf(ip)}`, false);
  if (limited) return limited;
  const state = String(body.state || '');
  if (!core.HELP_STATES.includes(state)) return json(400, { error: 'Say open or paused.' });
  let backOn = null;
  if (state === 'paused' && body.back_on != null && body.back_on !== '') {
    if (!core.helpBackOnText(body.back_on)) return json(400, { error: 'The back-on date should look like 2027-01-31.' });
    backOn = String(body.back_on);
  }
  const note = cleanHelpNote(body.note);
  const token = signCoachToken(auth.expected, auth.signedInAt);
  try {
    const prevRows = await sb('/course_help?id=eq.true&select=state,changed_at');
    const prev = (prevRows && prevRows[0]) || null;
    const now = new Date().toISOString();
    const row = { id: true, state, back_on: backOn, note, changed_by: 'coach', changed_at: now };
    await sb('/course_help?on_conflict=id', {
      method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: row,
    });
    helpMemo = { at: Date.now(), value: { state, back_on: backOn, note, changed_by: 'coach', changed_at: now } };
    let asked = 0;
    if (prev && prev.state === 'paused' && state === 'open') {
      asked = (await askedWhilePaused(prev.changed_at, null)).length;
      if (asked) {
        await deliverAlert(await alertSlot('digest'), 'alerts', {
          title: '🔔 Learn with HAND: help is open again',
          lines: [
            `${asked} learner${asked === 1 ? '' : 's'} asked while help was paused. ` +
              'They are first on the coach view: https://handprotocol.org/learn/coach/',
          ],
        });
      }
    }
    return json(200, {
      ok: true, help: publicHelp(helpMemo.value), changed_at: now, asked_while_paused: asked, coach_token: token,
    });
  } catch (err) {
    if (missing069(err)) return needs069(err);
    throw err;
  }
}

// ---------------------------------------------------------- course access --
// A course with `requires` opens its certification track (enroll, saved
// progress, baseline, graded quiz, graduation) once the learner graduated the
// required course or holds a live clearance. Reading never locks: the pages
// are static and open to everyone.

// The learner's live clearances, every course; [] without migration 069.
async function loadClearances(learnerId) {
  const rows = await without069('clearances', () => sb(
    `/course_clearances?learner_id=eq.${learnerId}&revoked_at=is.null` +
      '&select=course_key,source,created_at&order=created_at.asc'
  ), []);
  return rows || [];
}

// core.courseAccess for one learner and course. A course without `requires`
// reads nothing.
async function accessFor(learner, course) {
  if (!course.requires) return core.courseAccess({ course });
  const [rows, clearances] = await Promise.all([
    sb(`/course_enrollments?learner_id=eq.${learner.id}&course_key=eq.${course.requires}&select=course_key,graduated_at`),
    without069('clearances', () => sb(
      `/course_clearances?learner_id=eq.${learner.id}&course_key=eq.${course.key}&revoked_at=is.null&select=course_key,revoked_at`
    ), []),
  ]);
  return core.courseAccess({ course, enrollments: rows || [], clearances: clearances || [] });
}

function requiredTitle(course) {
  const req = COURSES.get(course.requires);
  return req ? req.title : course.requires;
}

// null when the learner may write to this course's certification track,
// else the 403 to send. Kind words: reading stays open.
async function lockedRefusal(learner, course) {
  if (!course.requires) return null;
  const access = await accessFor(learner, course);
  if (access.open) return null;
  return json(403, {
    error: `You can read every lesson of this course. Saved progress and the quiz open when you finish "${requiredTitle(course)}" or have an invite. The certificate is coming and is not ready yet.`,
    code: 'locked',
    requires: course.requires,
  });
}

function missing064(msg, err) {
  if (/session_version/.test(msg) && /PGRST204|42703|does not exist|schema cache/.test(msg)) return true;
  if (/course_enrollments/.test(msg) && (err.status === 404 || /PGRST205|42P01|does not exist|schema cache/.test(msg))) {
    return true;
  }
  return /23514/.test(msg) && /course_progress/.test(msg) && /status/.test(msg);
}

async function getLearner(learnerId) {
  const rows = await sb(`/course_learners?id=eq.${learnerId}&select=*`);
  return rows && rows[0] ? rows[0] : null;
}

function logEvent(learnerId, courseKey, lesson, kind, detail) {
  // Fire-and-forget: the activity stream must never break the main action.
  return sb('/course_events', {
    method: 'POST',
    prefer: 'return=minimal',
    body: {
      learner_id: learnerId,
      course_key: courseKey,
      lesson_key: lesson || null,
      kind,
      detail: detail || null,
    },
  }).catch((err) => console.warn('learn-api event failed:', err.message));
}

function touchLastSeen(learnerId) {
  return sb(`/course_learners?id=eq.${learnerId}`, {
    method: 'PATCH',
    prefer: 'return=minimal',
    body: { last_seen_at: new Date().toISOString() },
  }).catch((err) => console.warn('learn-api last_seen failed:', err.message));
}

// ---------------------------------------------------------------- actions --
// ctx = { course, v2 }: the resolved course and whether the caller reads the
// v2 response shape (see loadState).

// The sign-up form's rules, in one place for actionSignup and the /start/
// funnel (start-signup.js). Lengths first, before any other work on the
// values. { error, field } with words for the person, or { name, email, passcode }.
function signupFields(body) {
  const bad = (field, error) => ({ field, error });
  const passcode = String(body.passcode || '');
  if (passcode.length > PASSCODE_MAX) return bad('passcode', `Pick a passcode of at most ${PASSCODE_MAX} characters.`);
  if (String(body.email == null ? '' : body.email).trim().length > EMAIL_MAX) return bad('email', 'That email doesn’t look right.');
  if (String(body.name == null ? '' : body.name).length > NAME_MAX_RAW) return bad('name', 'Please use a shorter name.');
  const name = cleanName(body.name);
  const email = clip(body.email, EMAIL_MAX).toLowerCase();
  if (!name) return bad('name', 'Please tell us your name.');
  if (!SIGNUP_EMAIL_RE.test(email)) return bad('email', 'That email doesn’t look right.');
  if (passcode.length < 6) return bad('passcode', 'Pick a passcode of at least 6 characters.');
  if (weakPasscode(passcode, { email, name })) return bad('passcode', WEAK_PASSCODE_RULE);
  return { name, email, passcode };
}

// Makes the account and its enrollment. Returns the row, or 'taken' when the
// email has one. The caller has taken its LIMITS.signupIp slot first, so the
// lookup cannot be used to test addresses in bulk; mail, alerts and the
// 'signup' event are the caller's too. afterCreate: an invite's work (mark it
// joined, its clearances) before the course decides whether this learner may
// enroll (_learn-invites.js).
async function createLearner({ name, email, passcode, mode, course, door = null, ip, learnerFields, afterCreate }) {
  const existing = await sb(
    `/course_learners?email=eq.${encodeURIComponent(email)}&select=id`
  );
  if (existing && existing.length) return 'taken';

  let rows;
  try {
    rows = await sb('/course_learners', {
      method: 'POST',
      prefer: 'return=representation',
      body: { name, email, passcode_hash: hashPasscode(passcode), mode, ...(learnerFields || {}) },
    });
  } catch (err) {
    // Two sign-ups for one email at once (a double tap, two tabs) both pass
    // the check above; the unique index refuses the second with a 409.
    if (err.status === 409) return 'taken';
    throw err;
  }
  const learner = rows && rows[0];
  if (!learner) return null;
  if (afterCreate) await afterCreate(learner);
  // A course whose certification track is locked to them: the account is
  // made, reading stays open, and they enroll once they may.
  if (!(await lockedRefusal(learner, course))) {
    await upsertEnrollment(learner.id, course.key, door ? { door } : {});
  }
  await rememberNetwork(email, ip);
  return learner;
}

// The /start/ funnel (start-signup.js): make the account, or sign in when the
// email has one and the passcode is right. The same limits as the Learn page:
// a sign-up slot for the network, and a try on a taken email goes through
// checkPasscode, so this door cannot be used to guess passcodes. Sends no
// mail and no alerts. `fields` is what signupFields returned; `ip` is a
// network (networkOf). Returns { status, learner?, token?, response? }:
//   created | signed_in   with learner and token
//   exists                the email is taken, and the passcode was wrong or
//                         could not be tried now (never said which)
//   limited               response is the 429 or 503 to act on
async function openLearnerAccount({ fields, ip, course, mode = 'solo', source }) {
  const limited = await limit(LIMITS.signupIp, `ip:${coarseNetworkOf(ip)}`, false);
  if (limited) return { status: 'limited', response: limited };
  const { name, email, passcode } = fields;
  const detail = source ? { source } : null;
  const made = await createLearner({ name, email, passcode, mode, course, ip });
  if (!made) throw new Error('learner insert returned no row');
  if (made !== 'taken') {
    await logEvent(made.id, course.key, null, 'signup', { mode, ...detail });
    return { status: 'created', learner: made, token: sessionFor(made) };
  }
  const tried = await checkPasscode({ email, passcode, ip });
  if (!tried.learner) return { status: 'exists' };
  const learner = tried.learner;
  if (!(await lockedRefusal(learner, course))) {
    await upsertEnrollment(learner.id, course.key, {}, { ignore: true });
  }
  await touchLastSeen(learner.id);
  await logEvent(learner.id, course.key, null, 'login', detail);
  return { status: 'signed_in', learner, token: sessionFor(learner) };
}

async function actionSignup(body, ip, ctx) {
  // Honeypot: real form leaves "website" empty.
  if (clip(body.website, 10)) return json(200, { ok: true });

  const fields = signupFields(body);
  if (fields.error) return json(400, { error: fields.error });
  const { name, email, passcode } = fields;
  const course = ctx.course;
  const mode = body.mode === 'guided' ? 'guided' : 'solo';
  const door = parseDoor(body.door, course);
  if (!door.ok) return json(400, { error: 'Unknown door.' });

  // Only now, so a typo on the form costs the network nothing. Fail closed:
  // no counter, no sign-ups (each one can send email). The email lookup
  // below stays behind it, so it cannot be used to test addresses in bulk.
  const limited = await limit(LIMITS.signupIp, `ip:${coarseNetworkOf(ip)}`, false);
  if (limited) return limited;

  const learner = await createLearner({
    name, email, passcode, mode, course, door: door.door, ip, learnerFields: ctx.learnerFields, afterCreate: ctx.afterCreate,
  });
  if (learner === 'taken') return json(409, { error: 'That email already has an account. Sign in instead.' });
  if (!learner) return json(500, { error: 'Could not create your account. Try again.' });

  const alertSent = await alertSlot('signup');
  await logEvent(learner.id, course.key, null, 'signup', withHeld(door.door ? { mode, door: door.door } : { mode }, alertSent));
  await deliverAlert(alertSent, 'alerts', {
    title: '🎒 New course learner',
    lines: [
      `${escapeHtml(name)} · ${escapeHtml(email)}`,
      `Mode: ${mode === 'guided' ? 'guided (with a HAND human)' : 'solo self-serve'}`,
      `Course: ${escapeHtml(course.title)}`,
      ...(door.door ? [`Door: ${escapeHtml(course.doors[door.door])}`] : []),
    ],
  });
  // The team already has the Telegram alert, so the ops copy of this email
  // is off unless LEARN_SIGNUP_OPS_EMAIL is set: Learn's daily email budget
  // goes to learners. Both come out of that budget (sendLearnEmail).
  if (env('LEARN_SIGNUP_OPS_EMAIL')) await sendLearnEmail({
    to: process.env.EMAIL_TO_OPS || 'hand@handprotocol.org',
    replyTo: email,
    subject: `New Learn with HAND signup: ${name}`,
    text:
      `${name} <${email}> just joined Learn with HAND.\n\n` +
      `Mode: ${mode === 'guided' ? 'guided (with a HAND human)' : 'solo self-serve'}\n` +
      `Course: ${course.title}\n` +
      `Coach dashboard: https://handprotocol.org/learn/coach/\n`,
  });
  // Nobody has proved they own this address, so the email carries no text
  // the sign-up chose beyond a first name cut down to letters.
  const helpOpen = core.helpState(await readHelp()) === 'open';
  const welcome = await sendLearnEmail({
    to: email,
    // Replies reach a person: the only way back in after a lost passcode.
    replyTo: process.env.EMAIL_TO_OPS || 'hand@handprotocol.org',
    subject: `Welcome to Learn with HAND: your ${course.short} course`,
    text:
      `Hi ${greetingName(name)},\n\n` +
      `You're signed up for "${course.title}."\n\n` +
      `Your course home: https://handprotocol.org${courseHomeUrl(course)}\n` +
      `Sign in with this email and the passcode you chose. Your progress and\n` +
      `pinned review topics are saved automatically.\n\n` +
      `If you ever get stuck, press the "I'm stuck" button on any lesson.\n` +
      (helpOpen
        ? `A person at HAND will read your note and get back to you.\n\n`
        : `Help is paused right now: your note is saved, and a person at HAND\n` +
          `reads it when help reopens. Each lesson's own fixes are a good first try.\n\n`) +
      `Forgot your passcode? Reply to this email and a person at HAND will\n` +
      `help you back in.\n\n` +
      `Building something for your community? Tell us about it:\n` +
      `https://handprotocol.org/reciprocates/\n\n` +
      `HAND Protocol\n`,
  });

  const state = ctx.v2 ? await loadState(learner.id, ctx) : { progress: [], pins: [] };
  return json(200, {
    token: sessionFor(learner),
    learner: publicLearner(learner),
    // v2 only: 'sent', or 'none' when no welcome email is coming (Learn's
    // email budget for the day is spent, or email is not set up). The
    // learner is signed in either way; the page says so.
    ...(ctx.v2 ? { welcome_email: welcome && welcome.ok ? 'sent' : 'none' } : {}),
    ...state,
  });
}

// Notes that this email signed in or up from this network (an IPv6 /56), so
// a later sign-in from it passes even while the network is over its
// wrong-try budget (actionLogin). Best effort: a miss only means the strict
// rule applies.
async function rememberNetwork(email, ip) {
  const [bucket, windowSeconds, max] = LIMITS.loginKnownNet;
  await take(bucket, hashKey(`email:${email}|net:${coarseNetworkOf(ip)}`), windowSeconds, max);
}

async function actionLogin(body, ip, ctx) {
  const fail = () => json(401, { error: 'Email or passcode didn’t match.' });
  // Lengths first, before any other work (see PASSCODE_MAX_SIGNIN).
  const passcode = String(body.passcode || '');
  const rawEmail = String(body.email == null ? '' : body.email).trim();
  if (passcode.length > PASSCODE_MAX_SIGNIN || rawEmail.length > EMAIL_MAX_SIGNIN) return fail();
  const email = clip(rawEmail, EMAIL_MAX).toLowerCase();

  if (!EMAIL_RE.test(email) || !passcode) return fail();
  const { refused, learner } = await checkPasscode({ email, passcode, ip });
  if (refused) return refused;
  if (!learner) return fail();

  await touchLastSeen(learner.id);
  await logEvent(learner.id, ctx.course.key, null, 'login', null);
  const state = await loadState(learner.id, ctx);
  return json(200, { token: sessionFor(learner), learner: publicLearner(learner), ...state });
}

// One passcode try, inside every sign-in limit. { learner } when it is right,
// { refused } with the 429 or 503 to send when it may not be tried now, {}
// when the email has no account or the passcode is wrong.
async function checkPasscode({ email, passcode, ip }) {
  // Every check below comes before the lookup and the scrypt work, so a
  // flood costs us little. Fail closed: with no counter, guessing would have
  // no bound at all.
  //
  // Wrong passcodes only (see LIMITS). Guessing one email, per hour: at most
  // 8 x 4 = 32 from one network until the email has 40 wrong in the hour,
  // then 3 an hour from each network, so 40 + 3 per extra network (an IPv4
  // address or an IPv6 /48). Spraying many emails: 60 wrong in 10 minutes
  // from one network (an IPv6 /56), after which only emails known on that
  // network may try. A right passcode is held back only by wrong tries on
  // its own email from its own network, or, for an email never used on this
  // network in the last day, by 60 wrong from the network.
  const net = coarseNetworkOf(ip);
  const netKey = `email:${email}|net:${wideNetworkOf(ip)}`;
  const emailKey = `email:${email}`;
  const knownKey = `email:${email}|net:${net}`;
  const tooMany = (seconds) => json(429, { error: 'Too many tries. Wait a few minutes and try again.' },
    { 'Retry-After': String(seconds) });
  const unreadable = () => json(503, { error: 'Please try again in a minute.' });
  const sprayed = await rateCount(LIMITS.loginIp[0], `ip:${net}`, LIMITS.loginIp[1]);
  let legacyRules = false;
  if (sprayed.ok) {
    if (sprayed.n >= LIMITS.loginIp[2]) {
      const known = await rateCount(LIMITS.loginKnownNet[0], knownKey, LIMITS.loginKnownNet[1]);
      if (!known.ok) return { refused: unreadable() };
      if (known.n < 1) return { refused: tooMany(LIMITS.loginIp[1]) };
    }
    const wrongNet = await rateCount(LIMITS.loginWrongNet[0], netKey, LIMITS.loginWrongNet[1]);
    if (!wrongNet.ok) return { refused: unreadable() };
    if (wrongNet.n >= LIMITS.loginWrongNet[2]) return { refused: tooMany(LIMITS.loginWrongNet[1]) };
    const wrongAll = await rateCount(LIMITS.loginWrongEmail[0], emailKey, LIMITS.loginWrongEmail[1]);
    if (!wrongAll.ok) return { refused: unreadable() };
    if (wrongAll.n >= LIMITS.loginWrongEmail[2]) {
      const netHour = await rateCount(LIMITS.loginWrongNet[0], netKey, LIMITS.loginWrongEmail[1]);
      if (!netHour.ok) return { refused: unreadable() };
      if (netHour.n >= LOGIN_STRICT_PER_NET) return { refused: tooMany(LIMITS.loginWrongNet[1]) };
    }
    const okEmail = await rateCount(LIMITS.loginOkEmail[0], emailKey, LIMITS.loginOkEmail[1]);
    if (!okEmail.ok) return { refused: unreadable() };
    if (okEmail.n >= LIMITS.loginOkEmail[2]) return { refused: tooMany(LIMITS.loginOkEmail[1]) };
  } else if (sprayed.missing) {
    // Migration 066 not applied yet: every try counts, as before.
    legacyRules = true;
    const limited =
      (await limit(LIMITS.loginIp, `ip:${net}`, false)) ||
      (await limit(LIMITS.loginEmailNet, `email:${email}|net:${ip}`, false)) ||
      (await limit(LIMITS.loginEmail, emailKey, false));
    if (limited) return { refused: limited };
  } else {
    console.warn('learn-api limiter unreachable, refusing sign-in');
    return { refused: unreadable() };
  }
  const rows = await sb(`/course_learners?email=eq.${encodeURIComponent(email)}&select=*`);
  const learner = rows && rows[0];
  // The same work and the same answer whether or not the email has an account.
  const ok = verifyPasscode(passcode, learner ? learner.passcode_hash : dummyPasscodeHash());
  if (!learner || !ok) {
    if (!legacyRules) {
      // Recorded only now that it is known to be wrong. The limits are
      // generous here (rate_take records only under its limit); the checks
      // above are what refuse.
      await take(LIMITS.loginIp[0], hashKey(`ip:${net}`), LIMITS.loginIp[1], LIMITS.loginIp[2] * 4);
      await take(LIMITS.loginWrongNet[0], hashKey(netKey), LIMITS.loginWrongEmail[1], LIMITS.loginWrongNet[2] * 4);
      await take(LIMITS.loginWrongEmail[0], hashKey(emailKey), LIMITS.loginWrongEmail[1], LIMITS.loginWrongEmail[2]);
    }
    return {};
  }
  if (!legacyRules) {
    await take(LIMITS.loginOkEmail[0], hashKey(emailKey), LIMITS.loginOkEmail[1], LIMITS.loginOkEmail[2]);
    await rememberNetwork(email, ip);
  }
  return { learner };
}

// The page asks this on every load; the fresh token it carries keeps an
// active learner signed in.
async function actionMe(learner, ctx) {
  await touchLastSeen(learner.id);
  await quietDigest();
  const state = await loadState(learner.id, ctx);
  // v2 only: an old tab's answer keeps exactly its old keys.
  return json(200, ctx.v2
    ? { token: sessionFor(learner), learner: publicLearner(learner), ...state }
    : { learner: publicLearner(learner), ...state });
}

// Signing out. Plain: the page forgets its token; tokens are not kept on the
// server, so there is nothing to undo here beyond noting it. everywhere:
// true moves the learner's session version on, so every session token made
// before (on any device) stops working at once, and disconnects every coding
// agent too (agents_disconnected says how many, so the page can tell the
// learner to connect them again).
async function actionSignout(learner, body, ctx) {
  if (body.everywhere === true) {
    await sb(`/course_learners?id=eq.${learner.id}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { session_version: (Number(learner.session_version) || 0) + 1 },
    });
    let disconnected = 0;
    try {
      disconnected = await revokeAgentTokens(`learner_id=eq.${learner.id}`);
    } catch (err) {
      // Migration 066 not applied: no agent tokens exist to end.
      if (missingMigrationOf(err) !== '066') throw err;
    }
    // An app sign-in allowed in the last minute has a code but no connection
    // yet: that goes too (migration 068; without it there is none to end).
    await sb(`/course_oauth_codes?learner_id=eq.${learner.id}&used_at=is.null`, { method: 'DELETE', prefer: 'return=minimal' })
      .catch((err) => { if (err.status !== 404) console.warn('learn sign-in code end failed:', err.message); });
    await logEvent(learner.id, ctx.course.key, null, 'signout_all', disconnected ? { agents: disconnected } : null);
    return json(200, { ok: true, agents_disconnected: disconnected });
  }
  return json(200, { ok: true });
}

async function actionView(learner, body, ctx) {
  const overBudget = await writeBudget(learner);
  if (overBudget) return overBudget;
  const locked = await lockedRefusal(learner, ctx.course);
  if (locked) return locked;
  const course = ctx.course;
  const lesson = String(body.lesson || '');
  if (!course.lessons[lesson]) return json(400, { error: 'Unknown lesson.' });

  await touchLastSeen(learner.id);
  // Auto-start the lesson (and the course) on first view so the coach view
  // shows real position.
  await upsertEnrollment(learner.id, course.key, {}, { ignore: true });
  await sb('/course_progress?on_conflict=learner_id,course_key,lesson_key', {
    method: 'POST',
    prefer: 'resolution=ignore-duplicates,return=minimal',
    body: { learner_id: learner.id, course_key: course.key, lesson_key: lesson },
  });
  await logEvent(learner.id, course.key, lesson, 'lesson_view', null);
  return json(200, { ok: true });
}

// Finishing a course's final module: once per course, with an alert. The
// legacy course also keeps writing course_learners.graduated_at (the old
// client and the old coach view read it).
async function graduate(learner, course, lesson) {
  const legacy = course.key === LEGACY_COURSE.key;
  const enrollment = await loadEnrollment(learner.id, course.key);
  if (enrollment && enrollment.graduated_at) return;
  if (legacy && learner.graduated_at) {
    // Graduated before 064 was applied: carry the date over, no second alert.
    await upsertEnrollment(learner.id, course.key, { graduated_at: learner.graduated_at });
    return;
  }
  const now = new Date().toISOString();
  await upsertEnrollment(learner.id, course.key, { graduated_at: now, updated_at: now });
  if (legacy) {
    await sb(`/course_learners?id=eq.${learner.id}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { graduated_at: now },
    });
  }
  const alertSent = await alertSlot('graduated');
  await logEvent(learner.id, course.key, lesson, 'graduated', withHeld(null, alertSent));
  await deliverAlert(alertSent, 'alerts', {
    title: '🎓 Course graduate!',
    lines: [
      `${escapeHtml(learner.name)} · ${escapeHtml(learner.email)}`,
      `Finished: ${escapeHtml(course.title)}`,
    ],
  });
}

// Whether the final module's saved checkpoint shows its quiz passed, graded
// here against the lesson content, so a status flag alone never graduates.
// Every client that completes a module with a checkpoint sends its answers
// (quiz). A question for one door only may be left unanswered. Answers that
// name a question this content does not have come from a tab built before
// the quiz changed: those are taken as passed, as before, so an old tab still
// graduates (and actionProgress does not grade an old tab of a retired
// course at all). A course or module missing from the content is not graded.
function finalQuizPassed(course, lesson, checkpoint) {
  const c = lessonsData && lessonsData.courses && lessonsData.courses[course.key];
  const mod = c && Array.isArray(c.modules) ? c.modules.find((m) => m.key === lesson) : null;
  if (!mod) return true;
  const quiz = checkpoint && checkpoint.quiz;
  if (!quiz || typeof quiz !== 'object' || Array.isArray(quiz)) return false;
  const questions = (mod.checkpoint && Array.isArray(mod.checkpoint.quiz)) ? mod.checkpoint.quiz : [];
  const ids = new Set(questions.map((q) => q.id));
  if (Object.keys(quiz).some((k) => !ids.has(k))) return true;
  return questions.every((q) => {
    const given = Object.prototype.hasOwnProperty.call(quiz, q.id) ? quiz[q.id] : null;
    if (given == null || given === '') return !!q.door;
    // One rule with the page and the agent endpoint (typed answers, "I'm not sure").
    return core.gradeAnswer(q, given);
  });
}

async function actionProgress(learner, body, ctx) {
  const overBudget = await writeBudget(learner);
  if (overBudget) return overBudget;
  const locked = await lockedRefusal(learner, ctx.course);
  if (locked) return locked;
  const course = ctx.course;
  const lesson = String(body.lesson || '');
  if (!course.lessons[lesson]) return json(400, { error: 'Unknown lesson.' });
  // "stuck" has its own action so the human alert always goes out.
  if (body.status === 'stuck' || core.nextStatus(null, body.status) === null) {
    return json(400, { error: 'Unknown status.' });
  }

  const prev = await loadProgressRow(learner.id, course.key, lesson);
  const prevStatus = prev ? prev.status : null;
  const status = core.nextStatus(prevStatus, body.status);

  let checkpoint;
  if (body.checkpoint && typeof body.checkpoint === 'object') {
    const merged = core.mergeCheckpoint(prev ? prev.checkpoint : null, body.checkpoint);
    if (!merged.ok) return json(400, { error: 'Checkpoint data is too large.' });
    checkpoint = merged.checkpoint;
  }
  // An old tab's complete that did not count (see translateLegacy): say
  // which old lesson it was, so a coach can see it.
  if (ctx.held && status !== 'complete') {
    checkpoint = { ...(checkpoint || (prev && prev.checkpoint) || {}), legacy_tab: ctx.oldLesson };
  }

  const row = {
    learner_id: learner.id,
    course_key: course.key,
    lesson_key: lesson,
    status,
    updated_at: new Date().toISOString(),
  };
  if (checkpoint !== undefined) row.checkpoint = checkpoint;
  // A save can arrive without a view first (progress made signed out, synced
  // after signing in), so it enrolls too.
  await upsertEnrollment(learner.id, course.key, {}, { ignore: true });
  await sb('/course_progress?on_conflict=learner_id,course_key,lesson_key', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: row,
  });
  await touchLastSeen(learner.id);

  if (status === 'complete' && prevStatus !== 'complete') {
    const alertSent = await alertSlot('complete');
    await logEvent(learner.id, course.key, lesson, 'complete', withHeld(null, alertSent));
    await deliverAlert(alertSent, 'activity', {
      // notify() escapes the title; the lines are HTML and escaped here.
      title: `📗 Course progress · ${learner.name}`,
      lines: [`Completed: ${escapeHtml(course.lessons[lesson])}`, `Course: ${escapeHtml(course.title)}`],
    });
  } else {
    if (status === 'skipped' && prevStatus !== 'skipped') {
      await logEvent(learner.id, course.key, lesson, 'skipped', null);
    }
    if (prevStatus === 'stuck' && status !== 'stuck') {
      await logEvent(learner.id, course.key, lesson, 'unstuck', null);
    }
  }

  // Graduation needs the final module's quiz passed (finalQuizPassed), not
  // only the status. Checked on every complete of the final module, so a
  // learner whose first complete did not carry it graduates on a later one;
  // graduate() does nothing the second time.
  if (status === 'complete' && lesson === course.final) {
    const saved = checkpoint !== undefined ? checkpoint : (prev && prev.checkpoint);
    // An old tab of a retired course (ctx.legacyTab) sends answers to the
    // old module's questions: not graded here, as before.
    if (ctx.legacyTab || finalQuizPassed(course, lesson, saved)) await graduate(learner, course, lesson);
  }

  const state = await loadState(learner.id, ctx);
  return json(200, { ok: true, ...state });
}

async function actionStuck(learner, body, ctx) {
  const overBudget = await writeBudget(learner);
  if (overBudget) return overBudget;
  const course = ctx.course;
  const lesson = String(body.lesson || '');
  if (!course.lessons[lesson]) return json(400, { error: 'Unknown lesson.' });
  // Round 4 form: what they were doing, what happened (both asked for),
  // what they tried ("nothing" for "Nothing yet"), a reason tag, and the
  // section in view and last answer the page attaches. An old tab sends a
  // note only; both are kept.
  const form = stuckForm(body);
  const note = clip(body.note, 2000) || form.text;

  // Merge the note into the saved checkpoint (answers stay) and leave a
  // complete module complete, so a later pass never re-sends "Completed".
  const prev = await loadProgressRow(learner.id, course.key, lesson);
  const row = {
    learner_id: learner.id,
    course_key: course.key,
    lesson_key: lesson,
    status: core.nextStatus(prev ? prev.status : null, 'stuck'),
    updated_at: new Date().toISOString(),
  };
  const merged = core.mergeCheckpoint(prev ? prev.checkpoint : null, {
    stuck_note: note || null,
    stuck_at: new Date().toISOString(),
  });
  if (merged.ok) {
    row.checkpoint = merged.checkpoint;
  } else {
    // The human alert matters more than storing the note twice: the note
    // still goes to the event log and the Telegram alert below.
    console.warn('learn-api stuck: checkpoint over cap, note not merged', merged.bytes);
  }
  await upsertEnrollment(learner.id, course.key, {}, { ignore: true });
  await sb('/course_progress?on_conflict=learner_id,course_key,lesson_key', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: row,
  });
  await touchLastSeen(learner.id);
  // The row and the event are always saved; the Telegram alert goes out only
  // under the limits (LIMITS.stuckModule, stuckLearner), so a script or a
  // looping agent cannot flood the group every HAND function shares.
  // Then the site-wide budget (alertSlot), whose stuck reserve keeps room
  // for a learner asking for help when activity pings have used the rest.
  // While help is paused (the coach's switch) no alert goes out at all: the
  // event says so (alert: 'paused'), and reopening sends one digest.
  const paused = (await readHelp()).state === 'paused';
  if (paused) console.warn('learn-api stuck alert held: help is paused');
  const perLearner = !paused &&
    (await alertAllowed(LIMITS.stuckModule, `learner:${learner.id}|${course.key}|${lesson}`, true)) &&
    (await alertAllowed(LIMITS.stuckLearner, `learner:${learner.id}`, true));
  const alerted = perLearner && (await alertSlot('stuck', { reserveKey: stuckReserveKey(learner) }));
  const detail = note ? { note } : {};
  if (form.reason) detail.reason = form.reason;
  if (paused) detail.alert = 'paused';
  else if (!alerted) detail.alert = 'held';
  await logEvent(learner.id, course.key, lesson, 'stuck', Object.keys(detail).length ? detail : null);
  const stuckRow = await without067('the stuck request row', () => sb('/course_stuck', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      learner_id: learner.id, course_key: course.key, lesson_key: lesson,
      section: form.section, reason: form.reason, doing: form.doing || null, happened: form.happened || null,
      tried: form.tried || null, last_answer: form.lastAnswer || null,
    },
  }), null);
  // Held by the learner's own limits: a person already has it, no summary.
  if (perLearner) await deliverAlert(alerted, 'alerts', {
    title: '🆘 Course learner is stuck',
    lines: [
      `${escapeHtml(learner.name)} · ${escapeHtml(learner.email)}`,
      `Course: ${escapeHtml(course.title)}`,
      `Lesson: ${escapeHtml(course.lessons[lesson])}`,
      ...(form.reason ? [`Reason: ${escapeHtml(STUCK_REASON_TEXT[form.reason])}`] : []),
      ...(form.section ? [`Section: ${escapeHtml(form.section)}`] : []),
      note ? `“${escapeHtml(note.slice(0, 400))}”` : '(no note left)',
      ...(form.tried ? [`Tried: ${escapeHtml(form.tried === core.STUCK_TRIED_NOTHING ? 'nothing yet' : form.tried.slice(0, 200))}`] : []),
      'They were told a person at HAND will get back to them. Reply with the next step to try.',
    ],
  });

  const state = await loadState(learner.id, ctx);
  // alerted (v2 shape only; old tabs get exactly the old keys): false when
  // an alert for this went out within the hour already.
  // held (v2, only when not alerted): 'recent' when a person was told about
  // this learner within the hour, 'busy' when Learn's site-wide alert budget
  // is spent (the note waits on the coach view), 'paused' when help is paused.
  return json(200, ctx.v2
    ? {
      ok: true, alerted, ...(alerted ? {} : { held: paused ? 'paused' : perLearner ? 'busy' : 'recent' }),
      ...(stuckRow && stuckRow[0] ? { stuck_id: stuckRow[0].id } : {}), ...state,
    }
    : { ok: true, ...state });
}

const STUCK_REASON_TEXT = { setup: 'Setup', account: 'Account', lesson: 'Lesson unclear', agent: 'Agent did something odd', other: 'Other' };

// The round 4 stuck form, cleaned: unknown reasons and unsafe anchors dropped.
function stuckForm(body) {
  const reason = core.STUCK_REASONS.includes(body.reason) ? body.reason : null;
  const section = typeof body.section === 'string' && ANCHOR_RE.test(body.section) ? body.section : null;
  const doing = clip(body.doing, 1000);
  const happened = clip(body.happened, 2000);
  const tried = body.tried === core.STUCK_TRIED_NOTHING ? core.STUCK_TRIED_NOTHING : clip(body.tried, 1000);
  const lastAnswer = clip(body.last_answer, 200);
  const parts = [];
  if (doing) parts.push(`Trying to: ${doing}`);
  if (happened) parts.push(`What happened: ${happened}`);
  return { reason, section, doing, happened, tried, lastAnswer, text: clip(parts.join('\n'), 2000) };
}

// "I figured it out": closes this learner's open stuck requests in the
// course (all of them: one answer is enough), logs it for the coach view,
// and moves a stuck module back to in progress. No alert goes out.
async function actionFiguredOut(learner, body, ctx) {
  const overBudget = await writeBudget(learner);
  if (overBudget) return overBudget;
  const course = ctx.course;
  const lesson = String(body.lesson || '');
  if (!course.lessons[lesson]) return json(400, { error: 'Unknown lesson.' });
  const now = new Date().toISOString();
  await without067('closing stuck requests', () => sb(
    `/course_stuck?learner_id=eq.${learner.id}&course_key=eq.${course.key}&resolved_at=is.null`,
    { method: 'PATCH', prefer: 'return=minimal', body: { resolved_at: now, resolved_by: 'learner' } }
  ), null);
  const prev = await loadProgressRow(learner.id, course.key, lesson);
  if (prev && prev.status === 'stuck') {
    await sb(`/course_progress?learner_id=eq.${learner.id}&course_key=eq.${course.key}&lesson_key=eq.${lesson}`, {
      method: 'PATCH', prefer: 'return=minimal', body: { status: 'in_progress', updated_at: now },
    });
  }
  await logEvent(learner.id, course.key, lesson, 'figured_out', null);
  await touchLastSeen(learner.id);
  const state = await loadState(learner.id, ctx);
  return json(200, { ok: true, ...state });
}

// Spaced review rounds (core.js normalizeReview shape), merged with what the
// account holds so two devices never undo each other. Without migration 067
// the round stays on the device: { ok, saved: false }.
async function actionReview(learner, body, ctx) {
  const overBudget = await writeBudget(learner);
  if (overBudget) return overBudget;
  const locked = await lockedRefusal(learner, ctx.course);
  if (locked) return locked;
  const course = ctx.course;
  const given = core.normalizeReview(body.review);
  if (core.jsonbBytes(given) > 8192) return json(400, { error: 'Review data is too large.' });
  const saved = await without067('review rounds', async () => {
    const rows = await sb(`/course_enrollments?learner_id=eq.${learner.id}&course_key=eq.${course.key}&select=review`);
    const merged = core.mergeReview(rows && rows[0] ? rows[0].review : null, given);
    if (core.jsonbBytes(merged) > 8192) return false;
    await upsertEnrollment(learner.id, course.key, { review: merged, updated_at: new Date().toISOString() });
    return true;
  }, false);
  if (saved && body.round && Number.isInteger(body.round.right) && Number.isInteger(body.round.total)) {
    await logEvent(learner.id, course.key, null, 'review', { right: Math.max(0, Math.min(50, body.round.right)), total: Math.max(0, Math.min(50, body.round.total)) });
  }
  const state = await loadState(learner.id, ctx);
  return json(200, { ok: true, saved, ...state });
}

async function actionPin(learner, body, ctx) {
  const overBudget = await writeBudget(learner);
  if (overBudget) return overBudget;
  const course = ctx.course;
  const lesson = String(body.lesson || '');
  if (!course.lessons[lesson]) return json(400, { error: 'Unknown lesson.' });
  const anchor = clip(body.anchor, 120);
  if (!ANCHOR_RE.test(anchor)) return json(400, { error: 'Bad section anchor.' });

  const pin = {
    learner_id: learner.id,
    course_key: course.key,
    lesson_key: lesson,
    anchor,
    title: clip(body.title, 200) || null,
    note: clip(body.note, 1000) || null,
    resolved_at: null,
  };
  // At most PINS_MAX rows a learner. A new pin past that takes over the
  // oldest unpinned row; with none unpinned it is refused.
  const mine = (await sb(
    `/course_pins?learner_id=eq.${learner.id}&select=id,course_key,lesson_key,anchor,resolved_at` +
      `&order=created_at.asc&limit=${PINS_MAX + 1}`
  )) || [];
  const exists = mine.some((p) => p.course_key === course.key && p.lesson_key === lesson && p.anchor === anchor);
  if (!exists && mine.length >= PINS_MAX) {
    // Taken only while it is still unpinned (resolved_at set), and the
    // database says whether it was: ten pins at once for one spare row get
    // one "saved", the rest try the next spare or hear the truth (409).
    let took = false;
    for (const spare of mine.filter((p) => p.resolved_at)) {
      const rows = await sb(`/course_pins?id=eq.${spare.id}&learner_id=eq.${learner.id}&resolved_at=not.is.null`, {
        method: 'PATCH',
        prefer: 'return=representation',
        body: { ...pin, created_at: new Date().toISOString() },
      });
      if (Array.isArray(rows) && rows.length) { took = true; break; }
    }
    if (!took) return json(409, { error: `You have ${PINS_MAX} pinned sections. Unpin a few on the review page first.` });
  } else {
    await sb('/course_pins?on_conflict=learner_id,course_key,lesson_key,anchor', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: pin,
    });
  }
  await logEvent(learner.id, course.key, lesson, 'pin', { anchor });
  const state = await loadState(learner.id, ctx);
  return json(200, { ok: true, ...state });
}

async function actionUnpin(learner, body, ctx) {
  const overBudget = await writeBudget(learner);
  if (overBudget) return overBudget;
  const course = ctx.course;
  const lesson = String(body.lesson || '');
  const anchor = clip(body.anchor, 120);
  if (!course.lessons[lesson] || !ANCHOR_RE.test(anchor)) {
    return json(400, { error: 'Bad pin reference.' });
  }
  await sb(
    `/course_pins?learner_id=eq.${learner.id}&course_key=eq.${course.key}` +
      `&lesson_key=eq.${encodeURIComponent(lesson)}&anchor=eq.${encodeURIComponent(anchor)}`,
    { method: 'PATCH', prefer: 'return=minimal', body: { resolved_at: new Date().toISOString() } }
  );
  await logEvent(learner.id, course.key, lesson, 'unpin', { anchor });
  const state = await loadState(learner.id, ctx);
  return json(200, { ok: true, ...state });
}

// Joins a course (or changes the door into it). No email: one account, and
// the daily email cap is shared with every other form on the site.
async function actionEnroll(learner, body, ctx) {
  const overBudget = await writeBudget(learner);
  if (overBudget) return overBudget;
  const locked = await lockedRefusal(learner, ctx.course);
  if (locked) return locked;
  const course = ctx.course;
  const door = parseDoor(body.door, course);
  if (!door.ok) return json(400, { error: 'Unknown door.' });

  // Round 4: what they plan (intent) and "When will you do this?" (plan, in
  // their words; "" clears it). Unknown intents are refused.
  if (body.intent != null && !core.INTENTS.includes(body.intent)) return json(400, { error: 'Unknown intent.' });
  const extra = {};
  if (body.intent != null) extra.intent = body.intent;
  if (body.plan != null) extra.plan = cleanName(clip(body.plan, core.PLAN_MAX)) || null;

  const prev = await loadEnrollment(learner.id, course.key);
  const fields = { updated_at: new Date().toISOString() };
  if (door.door) fields.door = door.door;
  if (Object.keys(extra).length) {
    await without067('enrollment intent and plan', () => upsertEnrollment(learner.id, course.key, { ...fields, ...extra }), 'missing')
      .then((r) => (r === 'missing' ? upsertEnrollment(learner.id, course.key, fields) : r));
  } else {
    await upsertEnrollment(learner.id, course.key, fields);
  }
  await touchLastSeen(learner.id);

  const doorChanged = !!(prev && door.door && door.door !== prev.door);
  if (!prev || doorChanged) {
    const doorText = door.door ? ` (${escapeHtml(course.doors[door.door])})` : '';
    // Flipping doors back and forth must not flood the group: one ping per
    // learner per course an hour (the event is still saved every time), and
    // then the site-wide budget.
    const perLearner = await alertAllowed(LIMITS.enrollPing, `learner:${learner.id}|${course.key}`, false);
    const alertSent = perLearner && (await alertSlot(prev ? 'door' : 'enroll'));
    const detail = door.door ? { door: door.door } : null;
    await logEvent(learner.id, course.key, null, prev ? 'door' : 'enroll', perLearner ? withHeld(detail, alertSent) : detail);
    if (perLearner) await deliverAlert(alertSent, 'activity', {
      title: `📘 Course ${prev ? 'door' : 'enrollment'} · ${learner.name}`,
      lines: [`${prev ? 'Door changed' : 'Joined'}: ${escapeHtml(course.title)}${doorText}`],
    });
  }

  const state = await loadState(learner.id, ctx);
  return json(200, { ok: true, ...state });
}

function isAnswerValue(v) {
  if (v === null || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'string') return v.length <= 500;
  return Array.isArray(v) && v.length <= 20 && v.every((x) => typeof x === 'string' && x.length <= 200);
}

// The start-of-course answers: { answers: { <key>: value }, known: [module keys],
// start: module key }. Stored on the enrollment; the UI comes in a later phase.
async function actionBaseline(learner, body, ctx) {
  const overBudget = await writeBudget(learner);
  if (overBudget) return overBudget;
  const locked = await lockedRefusal(learner, ctx.course);
  if (locked) return locked;
  const course = ctx.course;
  if (!course.baseline) return json(400, { error: 'This course has no baseline.' });

  const answers = body.answers;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    return json(400, { error: 'Baseline answers are missing.' });
  }
  const keys = Object.keys(answers);
  if (keys.length > BASELINE_MAX_ANSWERS) return json(400, { error: 'Too many baseline answers.' });
  if (!keys.every((k) => ANSWER_KEY_RE.test(k) && isAnswerValue(answers[k]))) {
    return json(400, { error: 'Bad baseline answer.' });
  }
  const known = body.known === undefined || body.known === null ? [] : body.known;
  if (
    !Array.isArray(known) ||
    !known.every((k) => typeof k === 'string' && course.lessons[k]) ||
    new Set(known).size !== known.length
  ) {
    return json(400, { error: 'Unknown module in known.' });
  }
  const start = body.start === undefined || body.start === null ? null : body.start;
  if (start !== null && !(typeof start === 'string' && course.lessons[start])) {
    return json(400, { error: 'Unknown start module.' });
  }
  const baseline = { answers, known, start };
  if (core.jsonbBytes(baseline) > BASELINE_MAX_BYTES) {
    return json(400, { error: 'Baseline data is too large.' });
  }

  const now = new Date().toISOString();
  await upsertEnrollment(learner.id, course.key, { baseline, baseline_at: now, updated_at: now });
  await touchLastSeen(learner.id);
  await logEvent(learner.id, course.key, null, 'baseline', { start, known: known.length });

  const state = await loadState(learner.id, ctx);
  return json(200, { ok: true, ...state });
}

// The coach page holds this short-lived signed token, not the password.
// Signed with the session key plus a hash of the coach password, so changing
// the password ends every coach token at once.
// Each answer renews the token for COACH_TOKEN_HOURS, but never past
// COACH_TOKEN_MAX_DAYS from the password sign-in it came from (carried in
// the payload), so a stolen token cannot live on by being used.
// Two days at most: that is as long as command.rate_hits keeps a row (rate_take
// deletes older ones), so a coach sign-out (coachSignedOut) outlives every
// token it ends.
const COACH_TOKEN_HOURS = 12;
const COACH_TOKEN_MAX_DAYS = 2;
function coachKey(password) {
  return `${sessionSecret()}::coach::${crypto.createHash('sha256').update(password).digest('hex')}`;
}
// payload: coach.<expiry>.<signed in at>, unix seconds.
function signCoachToken(password, signedInAt) {
  const now = Math.floor(Date.now() / 1000);
  const since = Number.isInteger(signedInAt) ? signedInAt : now;
  const exp = Math.min(now + COACH_TOKEN_HOURS * 3600, since + COACH_TOKEN_MAX_DAYS * 86400);
  const payload = `coach.${exp}.${since}`;
  return `${b64url(payload)}.${crypto.createHmac('sha256', coachKey(password)).update(payload).digest('base64url')}`;
}
// The sign-in time (unix seconds) of a good, unexpired token, else null. A
// token from before (coach.<expiry>) was signed in 12 hours before its expiry.
function verifyCoachToken(token, password) {
  if (typeof token !== 'string' || token.length > 200) return null;
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const payload = Buffer.from(token.slice(0, dot), 'base64url').toString('utf8');
  const expected = crypto.createHmac('sha256', coachKey(password)).update(payload).digest('base64url');
  if (!constantTimeEqual(expected, token.slice(dot + 1))) return null;
  const m = /^coach\.(\d{1,12})(?:\.(\d{1,12}))?$/.exec(payload);
  if (!m) return null;
  const now = Date.now() / 1000;
  const since = m[2] === undefined ? Number(m[1]) - COACH_TOKEN_HOURS * 3600 : Number(m[2]);
  if (Number(m[1]) <= now || since + COACH_TOKEN_MAX_DAYS * 86400 <= now) return null;
  return since;
}

// The coach password should be long: the coach view holds every learner's
// name, email and notes. A short one still works (the page must not break
// at deploy), with one warning per instance.
const COACH_PASSWORD_MIN = 20;
let warnedCoachPassword = false;
function warnShortCoachPassword(password) {
  if (warnedCoachPassword || password.length >= COACH_PASSWORD_MIN) return;
  warnedCoachPassword = true;
  console.warn(`learn-api: LEARN_COACH_PASSWORD is shorter than ${COACH_PASSWORD_MIN} characters. ` +
    'Set a longer one (a passphrase of four or more words) in the site environment.');
}

// A wrong coach password: counted for the whole site; past the count, one
// alert an hour so a person knows someone is guessing.
async function coachWrong() {
  const [bucket, windowSeconds, max] = LIMITS.coachWrongAll;
  const r = await take(bucket, 'site', windowSeconds, max);
  if (!r.ok || r.allowed) return;
  const once = await take(LIMITS.coachAlert[0], 'site', LIMITS.coachAlert[1], LIMITS.coachAlert[2]);
  if (!once.ok || !once.allowed) return;
  console.warn('learn-api coach: more than', max, 'wrong passwords this hour');
  await deliverAlert(await alertSlot('coach'), 'alerts', {
    title: '🔐 Learn with HAND coach password guessing',
    lines: [`More than ${max} wrong coach passwords in the last hour, from any network.`,
      'The coach view still opens with the right password. If this keeps up, set a longer LEARN_COACH_PASSWORD.'],
  });
}

// Whether the coach signed out of the sign-in this token came from. When the
// store cannot be read the token still works (it ends by itself within
// COACH_TOKEN_MAX_DAYS); the log says so.
async function coachSignedOut(signedInAt) {
  const [bucket, windowSeconds] = LIMITS.coachSignedOut;
  const r = await rateCount(bucket, `since:${signedInAt}`, windowSeconds);
  if (!r.ok) {
    if (!r.missing) console.warn('learn-api coach sign-out list unreadable; token accepted');
    return false;
  }
  return r.n > 0;
}

// The coach page's Sign out: every token from the same password sign-in
// stops working, on this device and any other. { coach_token }. Always a
// 200 (a token that is already bad has nothing to end); ended says whether
// the server recorded it.
async function actionCoachSignout(body) {
  const expected = env('LEARN_COACH_PASSWORD');
  const signedInAt = expected ? verifyCoachToken(body.coach_token, expected) : null;
  if (signedInAt === null) return json(200, { ok: true, ended: false });
  const [bucket, windowSeconds, max] = LIMITS.coachSignedOut;
  const r = await take(bucket, hashKey(`since:${signedInAt}`), windowSeconds, max);
  if (!r.ok) console.warn('learn-api coach sign-out not recorded', r.reason);
  return json(200, { ok: true, ended: r.ok });
}

// Learners per coach page. Each page names its learners in an in.(...) list,
// so this also keeps the request URLs short.
const COACH_PAGE = 100;
const COACH_EVENTS = 60;

// The parts of a saved checkpoint the coach page shows: how a module was
// passed (via), the stuck note, and the audit scorecard. Quiz answers and
// everything else stay in the database.
function coachCheckpoint(cp) {
  if (!cp || typeof cp !== 'object') return null;
  const out = {};
  for (const k of ['via', 'stuck_note', 'stuck_at', 'scorecard']) if (cp[k] !== undefined) out[k] = cp[k];
  return Object.keys(out).length ? out : null;
}

// The coach view of ONE course: its learners (a page of COACH_PAGE at a
// time, newest first; `more` says another page follows), their progress,
// open pins and things done for real in that course, and on the first page
// the latest events. { password } or { coach_token }, course, page.
// The coach's password or coach token checked: { expected, signedInAt } or
// { refused: <response> }.
async function coachAuth(body, ip) {
  const expected = env('LEARN_COACH_PASSWORD');
  if (!expected) {
    return { refused: json(503, {
      error: 'Coach dashboard is not configured yet.',
      code: 'coach_not_configured',
    }) };
  }
  warnShortCoachPassword(expected);
  let signedInAt = verifyCoachToken(body.coach_token, expected);
  if (signedInAt !== null && (await coachSignedOut(signedInAt))) {
    return { refused: json(401, { error: 'Please sign in again.' }) };
  }
  if (signedInAt === null) {
    // Fail closed: no counter, no password guessing. Per network; the
    // site-wide count of wrong ones raises an alert, never a lockout.
    const limited = await limit(LIMITS.coachIp, `ip:${coarseNetworkOf(ip)}`, false);
    if (limited) return { refused: limited };
    if (!constantTimeEqual(String(body.password || ''), expected)) {
      await coachWrong();
      return { refused: json(401, { error: body.coach_token ? 'Please sign in again.' : 'Wrong password.' }) };
    }
    signedInAt = undefined;
  }
  return { expected, signedInAt };
}

async function actionCoach(body, ip, ctx) {
  const auth = await coachAuth(body, ip);
  if (auth.refused) return auth.refused;
  const { expected, signedInAt } = auth;

  const course = ctx.course;
  const page = Number.isInteger(body.page) && body.page >= 0 && body.page < 1000 ? body.page : 0;
  const listPath = (extra) => `/course_enrollments?course_key=eq.${course.key}` +
    `&select=learner_id,course_key,door,baseline,baseline_at,started_at,graduated_at${extra}` +
    `&order=started_at.desc,learner_id.asc&limit=${COACH_PAGE + 1}&offset=${page * COACH_PAGE}`;
  const listed = (await without067('intent and plan on the coach view', () => sb(listPath(',intent,plan')), null)
    .then((rows) => rows || sb(listPath('')))) || [];
  const more = listed.length > COACH_PAGE;
  const enrollments = listed.slice(0, COACH_PAGE).map((e) => ({
    ...e,
    // The page shows how many modules they knew and where they started.
    baseline: e.baseline && typeof e.baseline === 'object'
      ? { known: Array.isArray(e.baseline.known) ? e.baseline.known : [], start: e.baseline.start || null }
      : null,
  }));
  const ids = enrollments.map((e) => e.learner_id).filter((id) => UUID_RE.test(String(id)));
  const inIds = `in.(${ids.join(',')})`;
  // An open coach tab from before (no course in its request) keeps today's
  // unfiltered event feed; a request naming a course gets that course's events.
  const eventFilter = body.course == null ? '' : `course_key=eq.${course.key}&`;
  const none = Promise.resolve([]);
  const [learners, progress, pins, events, achievements, stuck, followups, clearances, help, pausedAsks] = await Promise.all([
    ids.length ? sb(`/course_learners?id=${inIds}&select=id,name,email,mode,created_at,last_seen_at,graduated_at`) : none,
    ids.length ? sbAll(
      `/course_progress?course_key=eq.${course.key}&learner_id=${inIds}` +
        '&select=learner_id,course_key,lesson_key,status,checkpoint,updated_at&order=learner_id.asc,lesson_key.asc',
      COACH_PAGE * 100
    ) : none,
    ids.length ? sbAll(
      `/course_pins?course_key=eq.${course.key}&learner_id=${inIds}&resolved_at=is.null` +
        '&select=learner_id,course_key,lesson_key,anchor,title,note,created_at,resolved_at' +
        '&order=created_at.desc,learner_id.asc,lesson_key.asc,anchor.asc',
      2000
    ) : none,
    page === 0 ? sb(
      `/course_events?${eventFilter}select=learner_id,course_key,lesson_key,kind,detail,created_at` +
        `&order=created_at.desc&limit=${COACH_EVENTS}`
    ) : none,
    ids.length ? sbAll(
      `/course_achievements?course_key=eq.${course.key}&learner_id=${inIds}` +
        '&select=learner_id,course_key,achievement_key,source,note,created_at' +
        '&order=created_at.desc,learner_id.asc,achievement_key.asc',
      COACH_PAGE * 50
    ) : none,
    ids.length ? without067('stuck requests on the coach view', () => sbAll(
      `/course_stuck?course_key=eq.${course.key}&learner_id=${inIds}` +
        '&select=id,learner_id,lesson_key,section,reason,doing,happened,tried,last_answer,created_at,first_response_at,resolved_at,resolved_by' +
        '&order=created_at.desc,id.asc',
      COACH_PAGE * 20
    ), []) : none,
    ids.length ? without067('follow-up notes', () => sbAll(
      `/course_followups?course_key=eq.${course.key}&learner_id=${inIds}` +
        '&select=learner_id,kind,created_at&order=created_at.desc,learner_id.asc',
      COACH_PAGE * 20
    ), []) : none,
    // Live clearances of the learners on this page, every course (069).
    GATED && ids.length ? without069('clearances on the coach view', () => sbAll(
      `/course_clearances?learner_id=${inIds}&revoked_at=is.null` +
        '&select=id,learner_id,course_key,source,given_by,note,created_at&order=created_at.desc,id.asc',
      COACH_PAGE * 10
    ), []) : none,
    readHelp(),
    // Who asked while help was paused (the last 30 days): listed first.
    page === 0 ? askedWhilePaused(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(), course.key) : none,
  ]);
  const followRows = followups || [];
  const stuckRows = stuck || [];
  const insight = coachInsight({ enrollments, learners: learners || [], progress: progress || [], stuck: stuckRows, followups: followRows });
  // Once a coach has answered (or they figured it out), they drop off the list.
  const askedPaused = (pausedAsks || []).filter((id) => {
    const mine = stuckRows.filter((x) => x.learner_id === id);
    return !mine.length || mine.some((x) => !x.resolved_at && !x.first_response_at);
  });
  return json(200, {
    // Kept for a coach tab still running the old client (lesson key -> title).
    lessons: course.lessons,
    course: course.key,
    courses: courseSummaries(),
    learners: learners || [],
    enrollments,
    progress: (progress || []).map((p) => ({ ...p, checkpoint: coachCheckpoint(p.checkpoint) })),
    pins: pins || [],
    events: events || [],
    achievements: achievements || [],
    stuck: stuckRows,
    followups: followRows,
    ...(GATED ? { clearances: clearances || [] } : {}),
    quiet: insight.quiet,
    measure: insight.measure,
    stuck_response: stuckResponseText(help),
    help: { ...publicHelp(help), changed_by: help.changed_by, changed_at: help.changed_at },
    asked_while_paused: askedPaused,
    page,
    more,
    coach_token: signCoachToken(expected, signedInAt),
  });
}

// "Gone quiet" and the round 4 measures, over one coach page of learners.
//   quiet    [{ learner_id, reason: 'stuck' | 'paused', last_seen_at, reached_out_at }]
//   measure  { intent: { finish, looking, one_part, finish_graduated },
//              stuck: { open, resolved, first_response_min, figured_out_min },
//              reasons: { <lesson>: { <reason>: n } } }
function coachInsight({ enrollments, learners, progress, stuck, followups }, now = Date.now()) {
  const lastFollow = {};
  for (const f of followups) if (!lastFollow[f.learner_id] || f.created_at > lastFollow[f.learner_id]) lastFollow[f.learner_id] = f.created_at;
  const quiet = [];
  for (const l of learners) {
    const mine = progress.filter((p) => p.learner_id === l.id);
    const enr = enrollments.find((e) => e.learner_id === l.id) || {};
    const openRow = stuck.find((x) => x.learner_id === l.id && !x.resolved_at);
    const stuckProgress = mine.find((p) => p.status === 'stuck');
    const stuckOpenAt = openRow ? openRow.created_at : stuckProgress ? stuckProgress.updated_at : null;
    const reason = core.quietReason({
      stuckOpenAt,
      lastActivity: l.last_seen_at,
      midModule: mine.some((p) => p.status === 'in_progress'),
      graduated: !!enr.graduated_at,
    }, now);
    if (reason) quiet.push({ learner_id: l.id, reason, last_seen_at: l.last_seen_at, reached_out_at: lastFollow[l.id] || null });
  }
  const intent = { finish: 0, looking: 0, one_part: 0, finish_graduated: 0 };
  for (const e of enrollments) {
    if (intent[e.intent] === undefined) continue;
    intent[e.intent]++;
    if (e.intent === 'finish' && e.graduated_at) intent.finish_graduated++;
  }
  const minutes = (a, b) => (Date.parse(b) - Date.parse(a)) / 60000;
  const reasons = {};
  for (const x of stuck) {
    const r = x.reason || 'untagged';
    reasons[x.lesson_key] = reasons[x.lesson_key] || {};
    reasons[x.lesson_key][r] = (reasons[x.lesson_key][r] || 0) + 1;
  }
  const measure = {
    intent,
    stuck: {
      open: stuck.filter((x) => !x.resolved_at).length,
      resolved: stuck.filter((x) => x.resolved_at).length,
      first_response_min: core.median(stuck.filter((x) => x.first_response_at).map((x) => minutes(x.created_at, x.first_response_at))),
      figured_out_min: core.median(stuck.filter((x) => x.resolved_by === 'learner').map((x) => minutes(x.created_at, x.resolved_at))),
    },
    reasons,
  };
  return { quiet, measure };
}

// "I reached out": a coach notes that they wrote to a learner, so a second
// coach does not, and the learner's open stuck requests get their first
// response time. { password } or { coach_token }, course, learner_id.
async function actionCoachReachedOut(body, ip, ctx) {
  const auth = await coachAuth(body, ip);
  if (auth.refused) return auth.refused;
  const learnerId = String(body.learner_id || '');
  if (!UUID_RE.test(learnerId)) return json(400, { error: 'Unknown learner.' });
  const course = ctx.course;
  const now = new Date().toISOString();
  const saved = await without067('the follow-up note', async () => {
    await sb('/course_followups', { method: 'POST', prefer: 'return=minimal', body: { learner_id: learnerId, course_key: course.key } });
    await sb(`/course_stuck?learner_id=eq.${learnerId}&course_key=eq.${course.key}&first_response_at=is.null`, {
      method: 'PATCH', prefer: 'return=minimal', body: { first_response_at: now },
    });
    return true;
  }, false);
  if (saved) await logEvent(learnerId, course.key, null, 'reached_out', null);
  return json(saved ? 200 : 503, saved
    ? { ok: true, reached_out_at: now, coach_token: signCoachToken(auth.expected, auth.signedInAt) }
    : { error: 'Notes need a database update first (migration 067).', code: 'needs_067' });
}

// "Give clearance" and "Take back" on the coach view: a learner may enter a
// course's certification track without finishing the course it requires.
// { password } or { coach_token }, learner_id, clear_course (a course with
// requires), give (true to give, false to take back), note (optional).
const CLEARANCE_NOTE_MAX = 300;
async function actionCoachClear(body, ip) {
  const auth = await coachAuth(body, ip);
  if (auth.refused) return auth.refused;
  const learnerId = String(body.learner_id || '');
  if (!UUID_RE.test(learnerId)) return json(400, { error: 'Unknown learner.' });
  const target = COURSES.get(String(body.clear_course || ''));
  if (!target) return json(400, { error: 'Unknown course.' });
  if (!target.requires) return json(400, { error: 'That course is open to everyone already. Nothing to clear.' });
  if (typeof body.give !== 'boolean') return json(400, { error: 'Say whether to give or take back the clearance.' });
  const note = body.note == null ? null : cleanName(clip(body.note, CLEARANCE_NOTE_MAX)) || null;
  const token = signCoachToken(auth.expected, auth.signedInAt);
  try {
    const known = await sb(`/course_learners?id=eq.${learnerId}&select=id`);
    if (!known || !known.length) return json(404, { error: 'Unknown learner.' });
    const now = new Date().toISOString();
    if (body.give) {
      const live = await sb(`/course_clearances?learner_id=eq.${learnerId}&course_key=eq.${target.key}&revoked_at=is.null&select=id`);
      if (!live || !live.length) {
        try {
          await sb('/course_clearances', {
            method: 'POST', prefer: 'return=minimal',
            body: { learner_id: learnerId, course_key: target.key, source: 'admin', given_by: 'coach', note },
          });
        } catch (err) {
          // Two taps at once: the partial unique index keeps one live row.
          if (err.status !== 409) throw err;
        }
        await logEvent(learnerId, target.key, null, 'clearance', { source: 'admin' });
      }
      return json(200, { ok: true, cleared: true, coach_token: token });
    }
    const taken = await sb(`/course_clearances?learner_id=eq.${learnerId}&course_key=eq.${target.key}&revoked_at=is.null`, {
      method: 'PATCH', prefer: 'return=representation', body: { revoked_at: now },
    });
    if (Array.isArray(taken) && taken.length) await logEvent(learnerId, target.key, null, 'clearance_taken_back', null);
    return json(200, { ok: true, cleared: false, coach_token: token });
  } catch (err) {
    if (missing069(err)) return needs069(err);
    throw err;
  }
}

// Once a day at most, one Telegram line when anyone has gone quiet (counts
// only, no names), inside the shared alert budget. Called from actionMe;
// a running instance looks at most once an hour.
let quietDigestCheckedAt = 0;
async function quietDigest(now = Date.now()) {
  if (now - quietDigestCheckedAt < 60 * 60 * 1000) return null;
  quietDigestCheckedAt = now;
  try {
    const since = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();
    const recent = new Date(now - 60 * 24 * 60 * 60 * 1000).toISOString();
    const learners = (await sb(`/course_learners?last_seen_at=lt.${since}&last_seen_at=gte.${recent}&select=id,last_seen_at,graduated_at&limit=1000`)) || [];
    if (!learners.length) return null;
    const inIds = `in.(${learners.map((l) => l.id).filter((id) => UUID_RE.test(String(id))).join(',')})`;
    const [progress, stuck] = await Promise.all([
      sbAll(`/course_progress?learner_id=${inIds}&status=in.(in_progress,stuck)&select=learner_id,status,updated_at&order=learner_id.asc,lesson_key.asc`, 5000),
      without067('the quiet digest', () => sb(`/course_stuck?learner_id=${inIds}&resolved_at=is.null&select=learner_id,created_at,resolved_at&limit=1000`), []),
    ]);
    let quietStuck = 0;
    let paused = 0;
    for (const l of learners) {
      const mine = progress.filter((p) => p.learner_id === l.id);
      const openRow = (stuck || []).find((x) => x.learner_id === l.id);
      const stuckP = mine.find((p) => p.status === 'stuck');
      const r = core.quietReason({
        stuckOpenAt: openRow ? openRow.created_at : stuckP ? stuckP.updated_at : null,
        lastActivity: l.last_seen_at, midModule: mine.some((p) => p.status === 'in_progress'), graduated: !!l.graduated_at,
      }, now);
      if (r === 'stuck') quietStuck++;
      if (r === 'paused') paused++;
    }
    if (!quietStuck && !paused) return null;
    if (!(await alertAllowed(LIMITS.quietDigest, 'site', false))) return null;
    const sent = await alertSlot('digest');
    if (!sent) return null;
    return notify('alerts', {
      title: '🔕 Learn with HAND: gone quiet',
      lines: [`${quietStuck} stuck and quiet for 2+ days, ${paused} paused mid-module for 5+ days. See Gone quiet on the coach view: https://handprotocol.org/learn/coach/`],
    });
  } catch (err) {
    console.warn('learn-api quiet digest skipped:', err.message);
    return null;
  }
}

// ---------------------------------------------------------- agent tokens --
// A learner connects a coding agent (Claude Code, Codex, Gemini CLI) to the
// learn-mcp endpoint with a token made here. The token is shown once; only
// its SHA-256 hex is stored (command.course_agent_tokens, migration 066). It
// never goes to a log, an event, Telegram or email.

const AGENT_TOKEN_RE = /^hl_[A-Za-z0-9_-]{43}$/;
const AGENT_TOKENS_MAX_LIVE = 5;
const AGENT_LABEL_MAX = 60;
// last_used_at is written at most this often per token.
const AGENT_TOUCH_MS = 60 * 1000;
// A token unused this long stops working (last_used_at, or created_at for
// one never used); the agent is told to ask the learner for a new code.
const AGENT_TOKEN_IDLE_DAYS = 90;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function newAgentToken() {
  return `hl_${crypto.randomBytes(32).toString('base64url')}`;
}

function hashAgentToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function publicAgentToken(row) {
  return { id: row.id, label: row.label, created_at: row.created_at, last_used_at: row.last_used_at };
}

// The learner's tokens that still work, oldest first (a token idle past
// AGENT_TOKEN_IDLE_DAYS no longer works, so it is not listed or counted).
async function liveAgentTokens(learnerId) {
  const rows = await sb(
    `/course_agent_tokens?learner_id=eq.${learnerId}` +
      '&select=id,label,created_at,last_used_at,revoked_at&order=created_at.asc'
  );
  const idleBefore = Date.now() - AGENT_TOKEN_IDLE_DAYS * 86400 * 1000;
  const idle = (r) => Date.parse(r.last_used_at || r.created_at || '') < idleBefore;
  const open = (rows || []).filter((r) => !r.revoked_at);
  // An idle token is ended for good here, so the database's 5-token cap
  // (which counts tokens not revoked) agrees with this list.
  const ended = open.filter(idle).map((r) => r.id).filter((id) => UUID_RE.test(String(id)));
  if (ended.length) await revokeAgentTokens(`learner_id=eq.${learnerId}&id=in.(${ended.join(',')})`);
  return open.filter((r) => !idle(r));
}

// Sets revoked_at on the tokens a filter names; returns how many it ended.
async function revokeAgentTokens(filter) {
  const rows = await sb(`/course_agent_tokens?${filter}&revoked_at=is.null`, {
    method: 'PATCH',
    prefer: 'return=representation',
    body: { revoked_at: new Date().toISOString() },
  });
  return Array.isArray(rows) ? rows.length : 0;
}

// The learner behind a bearer token, or null (malformed, unknown or
// revoked). Returns { learner, tokenId }, or { expired: true } for a token
// left unused for AGENT_TOKEN_IDLE_DAYS.
async function checkAgentToken(token) {
  if (typeof token !== 'string' || !AGENT_TOKEN_RE.test(token)) return null;
  const hash = hashAgentToken(token);
  const rows = await sb(
    `/course_agent_tokens?token_hash=eq.${hash}&select=id,learner_id,token_hash,created_at,last_used_at,revoked_at`
  );
  const row = rows && rows[0];
  if (!row || !constantTimeEqual(row.token_hash, hash) || row.revoked_at) return null;
  const used = Date.parse(row.last_used_at || row.created_at || '');
  if (Number.isFinite(used) && used < Date.now() - AGENT_TOKEN_IDLE_DAYS * 86400 * 1000) {
    await revokeAgentTokens(`id=eq.${row.id}`).catch((err) => console.warn('learn agent token end failed:', err.message));
    return { expired: true };
  }
  const learner = await getLearner(row.learner_id);
  if (!learner) return null;
  const last = Date.parse(row.last_used_at || '');
  if (!(last > Date.now() - AGENT_TOUCH_MS)) {
    await sb(`/course_agent_tokens?id=eq.${row.id}`, {
      method: 'PATCH',
      prefer: 'return=minimal',
      body: { last_used_at: new Date().toISOString() },
    }).catch((err) => console.warn('learn agent token touch failed:', err.message));
  }
  return { learner, tokenId: row.id };
}

// Makes a token and returns it once. { label? }
async function actionAgentLink(learner, body, ctx) {
  const limited = await limit(LIMITS.agentLink, `learner:${learner.id}`, false);
  if (limited) return limited;
  const label = clip(body.label, AGENT_LABEL_MAX) || null;
  const live = await liveAgentTokens(learner.id);
  if (live.length >= AGENT_TOKENS_MAX_LIVE) {
    return json(409, { error: `You have ${AGENT_TOKENS_MAX_LIVE} agents connected. Disconnect one first.` });
  }
  const token = newAgentToken();
  let rows;
  try {
    rows = await sb('/course_agent_tokens', {
      method: 'POST',
      prefer: 'return=representation',
      body: { learner_id: learner.id, token_hash: hashAgentToken(token), label },
    });
  } catch (err) {
    // Two requests at once both passed the count above; the database's own
    // cap (migration 066 trigger course_agent_tokens_cap) refused this one.
    if (/course_agent_tokens_cap/.test(String(err.message))) {
      return json(409, { error: `You have ${AGENT_TOKENS_MAX_LIVE} agents connected. Disconnect one first.` });
    }
    throw err;
  }
  const row = rows && rows[0];
  if (!row) return json(500, { error: 'Could not make a code. Try again.' });
  await logEvent(learner.id, ctx.course.key, null, 'agent_link', label ? { label } : null);
  return json(200, { ok: true, token, created: publicAgentToken(row), tokens: [...live, row].map(publicAgentToken) });
}

// signinOpen: an app can sign in by itself (migration 068 is applied), so the
// course home shows the sign-in card. Not said at all until then.
async function actionAgentTokens(learner, { signinOpen = false } = {}) {
  const live = await liveAgentTokens(learner.id);
  return json(200, { ok: true, tokens: live.map(publicAgentToken), ...(signinOpen ? { signin: true } : {}) });
}

// Turns a token off for good. { id }
async function actionAgentRevoke(learner, body, ctx) {
  const id = String(body.id || '');
  if (!UUID_RE.test(id)) return json(400, { error: 'Unknown connection.' });
  const live = await liveAgentTokens(learner.id);
  if (!live.some((r) => r.id === id)) return json(404, { error: 'That connection is already gone.' });
  await sb(`/course_agent_tokens?id=eq.${id}&learner_id=eq.${learner.id}`, {
    method: 'PATCH',
    prefer: 'return=minimal',
    body: { revoked_at: new Date().toISOString() },
  });
  await logEvent(learner.id, ctx.course.key, null, 'agent_revoke', null);
  return json(200, { ok: true, tokens: live.filter((r) => r.id !== id).map(publicAgentToken) });
}

module.exports = {
  registry, RETIRED, COURSES, LEGACY_COURSE, courseHomeUrl, resolveCourse, legacyTabOf, translateLegacy,
  courseSummaries, LIMITS, PINS_MAX, STUCK_RESERVE_MIN_AGE_MIN, stuckReserveKey, writeBudget, json, clientIp, lowerHeaders, networkOf, wideNetworkOf, coarseNetworkOf, rateCount, allowedOrigins, originAllowed, crossSiteRefusal, limit, clip,
  cleanName, greetingName, weakPasscode, WEAK_PASSCODE_RULE, sendLearnEmail, env, signToken, verifyToken, verifySession, sessionCurrent, sessionFor, SESSION_DAYS, constantTimeEqual,
  sb, sbAll, publicLearner, loadState, loadProgressRow, loadEnrollment, upsertEnrollment, parseDoor, missingMigration,
  getLearner, logEvent, touchLastSeen, graduate, finalQuizPassed,
  signupFields, openLearnerAccount,
  actionSignup, actionLogin, actionMe, actionSignout, actionView, actionProgress, actionStuck, actionPin, actionUnpin,
  actionEnroll, actionBaseline, actionCoach, actionCoachSignout, COACH_TOKEN_MAX_DAYS,
  actionFiguredOut, actionReview, actionCoachReachedOut, coachInsight, quietDigest, stuckForm, stuckResponseText, STUCK_RESPONSE_DEFAULT, missing067,
  readHelp, publicHelp, actionHelp, actionCoachHelp,
  missingMigrationOf, loadAchievements, AGENT_TOKEN_RE, AGENT_TOKENS_MAX_LIVE, AGENT_TOKEN_IDLE_DAYS, hashAgentToken, checkAgentToken,
  actionAgentLink, actionAgentTokens, actionAgentRevoke,
  GATED, missing069, without069, needs069, loadClearances, accessFor, lockedRefusal, requiredTitle, actionCoachClear,
  coachAuth, signCoachToken, take, hashKey, learnEmailCap, SIGNUP_EMAIL_RE, EMAIL_MAX, UUID_RE, SITE,
};
