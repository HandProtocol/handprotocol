// Learn with HAND's open numbers (phase M8): the counts behind /learn/numbers/.
// Public, no sign-in, and never a name: how many accounts there are, and for
// each live course how many people started and finished it. Page views are
// not counted (koH, 2026-12-06: they prove nothing, and lessons stay open).
//
// One answer is kept for NUMBERS_MEMO_MS in a running instance, so a busy
// page costs the database a handful of counts every few minutes. A count
// that cannot be read (a table not there yet) comes back null and the page
// says "not available" for it alone.

const { json, sb, limit, registry } = require('./_learn-shared.js');

const MINUTE = 60;
// Per network, fail open: a page that cannot ask shows "not available".
const NUMBERS_READ = ['learn:numbers:ip', 10 * MINUTE, 120];
const NUMBERS_MEMO_MS = 5 * 60 * 1000;

let memo = null;

// Live courses only: a draft is not on the list yet.
const liveKeys = () => registry.courses.filter((c) => c.status === 'live').map((c) => c.key);

async function countOrNull(path) {
  try {
    return await sb(path, { count: true });
  } catch (err) {
    console.warn('learn-api numbers: a count could not be read:', err.message);
    return null;
  }
}

async function readNumbers(now = Date.now()) {
  if (memo && now - memo.at < NUMBERS_MEMO_MS) return memo.value;
  const courses = {};
  const [learners, ...perCourse] = await Promise.all([
    countOrNull('/course_learners?select=id'),
    ...liveKeys().map(async (key) => {
      const k = encodeURIComponent(key);
      const [started, finished] = await Promise.all([
        countOrNull(`/course_enrollments?course_key=eq.${k}&select=learner_id`),
        countOrNull(`/course_enrollments?course_key=eq.${k}&graduated_at=not.is.null&select=learner_id`),
      ]);
      return [key, { started, finished }];
    }),
  ]);
  for (const [key, n] of perCourse) courses[key] = n;
  const value = { as_of: new Date(now).toISOString(), learners, courses };
  memo = { at: now, value };
  return value;
}

async function actionNumbers(ip) {
  const limited = await limit(NUMBERS_READ, `ip:${ip}`, true);
  if (limited) return limited;
  return json(200, await readNumbers(), { 'Cache-Control': 'public, max-age=300' });
}

module.exports = { actionNumbers, readNumbers, NUMBERS_READ, NUMBERS_MEMO_MS };
