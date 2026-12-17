// HAND Academy course API — accounts, saved progress, review pins, and
// stuck-flag alerts for the course surface at /academy/.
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
//   LEARN_SESSION_SECRET                           — should be set; falls back to a
//                                                    derivation of the service key
//                                                    (with one warning in the log)
//   LEARN_COACH_PASSWORD                           — coach dashboard password; required
//                                                    for the coach view (no fallback)
//   TELEGRAM_BOT_TOKEN, FORUM_GROUP_ID,
//   ALERTS_TOPIC_ID, ACTIVITY_TOPIC_ID             — optional pings (best effort)
//   RESEND_API_KEY, EMAIL_FROM                     — optional welcome email
//   LEARN_EMAIL_DAILY_CAP                          — optional; Learn's own daily email
//                                                    budget (default 30), taken before
//                                                    the site-wide EMAIL_DAILY_CAP and
//                                                    never more than 60% of it
//   LEARN_INVITE_DAILY_CAP, LEARN_POSTAL_ADDRESS   — optional; invites (see _learn-invites.js)
//   LEARN_KOHSI_KEY                                — optional; the key Kohsi (HAND's assistant)
//                                                    sends in the x-learn-kohsi-key header for
//                                                    kohsi_invite. Unset: that action answers
//                                                    503 and nothing is sent. Server to server
//                                                    only; long and random; never in the repo
//   LEARN_SIGNUP_OPS_EMAIL                         — optional; any value turns on the ops
//                                                    copy of each sign-up email (default
//                                                    off: the Telegram alert says it)

//
// The work is in _learn-shared.js (shared with learn-mcp.js, the coding-agent
// endpoint); this file is the request handler.

const {
  json, env, clientIp, networkOf, crossSiteRefusal, resolveCourse, legacyTabOf, translateLegacy, verifySession, sessionCurrent, getLearner, missingMigrationOf,
  actionSignup, actionLogin, actionMe, actionSignout, actionView, actionProgress, actionStuck, actionPin, actionUnpin,
  actionEnroll, actionBaseline, actionCoach, actionCoachSignout, actionAgentLink, actionAgentTokens, actionAgentRevoke,
  actionFiguredOut, actionReview, actionCoachReachedOut, actionCoachClear, actionHelp, actionCoachHelp,
} = require('./_learn-shared.js');
// Invites (migration 069): the join and stop pages, signup with a token, and
// the coach's Invite panel.
const {
  actionSignupWithInvite, actionInviteInfo, actionInviteBlock,
  actionCoachInvite, actionCoachInvites, actionCoachInviteRevoke, actionCoachInviteResend,
  actionKohsiInvite,
} = require('./_learn-invites.js');
const { actionNumbers } = require('./_learn-numbers.js');
// Whether a learner's own app can sign in by itself yet (migration 068).
const { doorState } = require('./_learn-oauth.js');

// Actions that take no session token are the ones a hostile page could make
// its visitors post: JSON from our own pages only.
const CROSS_SITE_CHECKED = new Set([
  'signup', 'login', 'coach', 'coach_reached_out', 'coach_clear', 'coach_help',
  'invite_info', 'invite_block', 'coach_invite', 'coach_invites', 'coach_invite_revoke', 'coach_invite_resend',
]);

// The largest body the endpoint reads (learn-mcp.js has its own, 64 KB).
const MAX_BODY_BYTES = 16 * 1024;

// ---------------------------------------------------------------- handler --

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST only.' });
  if (!env('SUPABASE_URL') || !env('SUPABASE_SERVICE_ROLE_KEY')) {
    return json(503, { error: 'Course backend is not configured yet.' });
  }

  // Checked on the raw body before any parsing: the largest real request (a
  // checkpoint or baseline at its 8 KB cap, plus the token) is well under it.
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : String(event.body || '');
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return json(413, { error: 'That request is too large. Try again with less text.' });
  }

  let body;
  try {
    body = JSON.parse(raw || '{}');
  } catch (_) {
    return json(400, { error: 'Bad JSON.' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'Bad JSON.' });
  const action = String(body.action || '');
  // No action at all is a malformed request, not a lapsed session: say so
  // before the session check would answer "Please sign in again."
  if (!action) return json(400, { error: 'Unknown action.' });
  // Limits key on the network, not the address: an IPv6 host holds a /64.
  const ip = networkOf(clientIp(event));
  const course = resolveCourse(body);
  if (!course) return json(400, { error: 'Unknown course.' });
  const ctx = { course, v2: Number(body.v) >= 2, legacyTab: legacyTabOf(body, course), oldLesson: null, held: false };
  if (ctx.legacyTab) ({ body, oldLesson: ctx.oldLesson, held: ctx.held } = translateLegacy(body, course));

  if (CROSS_SITE_CHECKED.has(action)) {
    const refused = crossSiteRefusal(event);
    if (refused) return refused;
  }

  try {
    if (action === 'signup') return await actionSignupWithInvite(body, ip, ctx);
    if (action === 'login') return await actionLogin(body, ip, ctx);
    if (action === 'coach') return await actionCoach(body, ip, ctx);
    if (action === 'coach_signout') return await actionCoachSignout(body);
    if (action === 'coach_reached_out') return await actionCoachReachedOut(body, ip, ctx);
    if (action === 'coach_clear') return await actionCoachClear(body, ip);
    // The help switch: the coach flips it; anyone may read it, signed in or not.
    if (action === 'coach_help') return await actionCoachHelp(body, ip);
    if (action === 'help') return await actionHelp(ip);
    // The open numbers (/academy/numbers/): counts only, no names, no sign-in.
    if (action === 'numbers') return await actionNumbers(ip);
    if (action === 'invite_info') return await actionInviteInfo(body, ip);
    if (action === 'invite_block') return await actionInviteBlock(body, ip);
    if (action === 'coach_invite') return await actionCoachInvite(body, ip, ctx);
    if (action === 'coach_invites') return await actionCoachInvites(body, ip);
    if (action === 'coach_invite_revoke') return await actionCoachInviteRevoke(body, ip);
    if (action === 'coach_invite_resend') return await actionCoachInviteResend(body, ip);
    // Kohsi's server, with its key: refuses any post that carries an Origin.
    if (action === 'kohsi_invite') return await actionKohsiInvite(event, body, ip, ctx);

    // Everything else needs a valid session token.
    // A token from before session versions reads as version 0; one made
    // before a sign-out everywhere no longer matches: both end in a plain 401
    // (the page then shows itself signed out), never a 500.
    const session = verifySession(body.token);
    if (!session) return json(401, { error: 'Please sign in again.' });
    const learner = await getLearner(session.learnerId);
    if (!learner || !sessionCurrent(session, learner)) return json(401, { error: 'Please sign in again.' });

    if (action === 'me') return await actionMe(learner, ctx);
    if (action === 'signout') return await actionSignout(learner, body, ctx);
    if (action === 'view') return await actionView(learner, body, ctx);
    if (action === 'progress') return await actionProgress(learner, body, ctx);
    if (action === 'stuck') return await actionStuck(learner, body, ctx);
    if (action === 'pin') return await actionPin(learner, body, ctx);
    if (action === 'unpin') return await actionUnpin(learner, body, ctx);
    if (action === 'enroll') return await actionEnroll(learner, body, ctx);
    if (action === 'baseline') return await actionBaseline(learner, body, ctx);
    // Round 4: "I figured it out" and spaced review rounds.
    if (action === 'figured_out') return await actionFiguredOut(learner, body, ctx);
    if (action === 'review') return await actionReview(learner, body, ctx);
    // A coding agent's connection (learn-mcp.js reads the token).
    if (action === 'agent_link') return await actionAgentLink(learner, body, ctx);
    if (action === 'agent_tokens') return await actionAgentTokens(learner, { signinOpen: (await doorState()) === 'open' });
    if (action === 'agent_revoke') return await actionAgentRevoke(learner, body, ctx);

    return json(400, { error: 'Unknown action.' });
  } catch (err) {
    const missing = missingMigrationOf(err);
    if (missing === '069') {
      console.error('learn-api: the database is missing migration 069 (clearances and invites). Apply command/supabase/migrations/069_course_access_invites.sql.', err.message);
    } else if (missing === '067') {
      console.error('learn-api: the database is missing migration 067. Apply command/supabase/migrations/067_course_round4.sql.', err.message);
    } else if (missing === '066') {
      console.error(
        'learn-api: the database is missing migration 066 (command.course_agent_tokens or ' +
          'command.course_achievements). Apply command/supabase/migrations/066_course_agent.sql before this code.',
        err.message
      );
    } else if (missing === '064') {
      console.error(
        'learn-api: the database is missing migration 064 (command.course_enrollments, ' +
          'command.course_learners.session_version or the ' +
          'skipped status). Apply command/supabase/migrations/064_course_multi.sql before this code.',
        err.message
      );
    } else {
      console.error('learn-api error:', err);
    }
    return json(500, { error: 'Something went wrong on our side. Try again in a minute.' });
  }
};
