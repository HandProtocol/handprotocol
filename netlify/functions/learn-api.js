// HAND Learn course API — accounts, saved progress, review pins, and
// stuck-flag alerts for the course surface at /learn/.
//
// One POST endpoint, JSON body { action, course?, v?, ... }. Storage is
// Supabase (command.course_* tables, migrations 042 and 064) via the service
// role. Sessions are stateless HMAC tokens so no session table is needed.
//
// More than one course: every action is scoped by `course` (a key in
// learn/courses.json). A body without `course` comes from a tab left open on
// the client from before, and means registry.legacyDefaultCourse. A body
// without `v` also gets today's response shape (rows of that one course, no
// course_key, no enrollments); the current client sends v: 2.
//
// A retired course (replaced by another, see learn/lib/switch.mjs): a body
// naming it, or naming no course, is about the course that replaced it, and
// its old lesson keys are translated (translateLegacy).
//
// Env vars (Netlify dashboard → Site settings → Environment):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY        — required, storage
//   LEARN_SESSION_SECRET                           — optional; falls back to a
//                                                    derivation of the service key
//   LEARN_COACH_PASSWORD                           — coach dashboard password; required
//                                                    for the coach view (no fallback)
//   TELEGRAM_BOT_TOKEN, FORUM_GROUP_ID,
//   ALERTS_TOPIC_ID, ACTIVITY_TOPIC_ID             — optional pings (best effort)
//   RESEND_API_KEY, EMAIL_FROM                     — optional welcome email

//
// The work is in _learn-shared.js (shared with learn-mcp.js, the coding-agent
// endpoint); this file is the request handler.

const {
  json, env, clientIp, resolveCourse, legacyTabOf, translateLegacy, verifyToken, getLearner, missingMigration,
  actionSignup, actionLogin, actionMe, actionView, actionProgress, actionStuck, actionPin, actionUnpin,
  actionEnroll, actionBaseline, actionCoach,
} = require('./_learn-shared.js');

// ---------------------------------------------------------------- handler --

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST only.' });
  if (!env('SUPABASE_URL') || !env('SUPABASE_SERVICE_ROLE_KEY')) {
    return json(503, { error: 'Course backend is not configured yet.' });
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch (_) {
    return json(400, { error: 'Bad JSON.' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'Bad JSON.' });
  const action = String(body.action || '');
  const ip = clientIp(event);
  const course = resolveCourse(body);
  if (!course) return json(400, { error: 'Unknown course.' });
  const ctx = { course, v2: Number(body.v) >= 2, legacyTab: legacyTabOf(body, course), oldLesson: null, held: false };
  if (ctx.legacyTab) ({ body, oldLesson: ctx.oldLesson, held: ctx.held } = translateLegacy(body, course));

  try {
    if (action === 'signup') return await actionSignup(body, ip, ctx);
    if (action === 'login') return await actionLogin(body, ip, ctx);
    if (action === 'coach') return await actionCoach(body, ip, ctx);

    // Everything else needs a valid session token.
    const learnerId = verifyToken(body.token);
    if (!learnerId) return json(401, { error: 'Please sign in again.' });
    const learner = await getLearner(learnerId);
    if (!learner) return json(401, { error: 'Please sign in again.' });

    if (action === 'me') return await actionMe(learner, ctx);
    if (action === 'view') return await actionView(learner, body, ctx);
    if (action === 'progress') return await actionProgress(learner, body, ctx);
    if (action === 'stuck') return await actionStuck(learner, body, ctx);
    if (action === 'pin') return await actionPin(learner, body, ctx);
    if (action === 'unpin') return await actionUnpin(learner, body, ctx);
    if (action === 'enroll') return await actionEnroll(learner, body, ctx);
    if (action === 'baseline') return await actionBaseline(learner, body, ctx);

    return json(400, { error: 'Unknown action.' });
  } catch (err) {
    if (missingMigration(err)) {
      console.error(
        'learn-api: the database is missing migration 064 (command.course_enrollments or the ' +
          'skipped status). Apply command/supabase/migrations/064_course_multi.sql before this code.',
        err.message
      );
    } else {
      console.error('learn-api error:', err);
    }
    return json(500, { error: 'Something went wrong on our side. Try again in a minute.' });
  }
};
