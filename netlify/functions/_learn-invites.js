// Learn with HAND invites (migration 069). One invite is one email address and
// one single-use link. Invites come from HAND only: an admin on the coach
// page, or (later) a HAND team member through Kohsi. There are no
// learner-to-friend invites and no referrals (koH, 2026-12-06).
//
//   createInvite(...)            the one way an invite is made, renewed and
//                                mailed (the coach page and the Kohsi door)
//   actionInviteInfo             public: what /learn/join/ shows for a token
//   actionInviteBlock            public: "do not email me again" (/learn/join/stop/)
//   actionSignupWithInvite       signup, with an invite token or without
//   actionCoachInvite, actionCoachInvites, actionCoachInviteRevoke,
//   actionCoachInviteResend      the coach page's Invite panel
//   actionKohsiInvite            the Kohsi door: a HAND team member, after a tap
//
// The link's token is mailed once and never stored: the row keeps its
// SHA-256 hex. Every email goes through sendLearnEmail (Learn's own daily
// budget), and invites take at most LEARN_INVITE_DAILY_CAP (default 15) of
// it, so welcome and stuck mail is never starved. An address gets at most
// one invite email in 30 days, whoever asks, and an address that said
// "do not email me again" is never mailed (the answer says only "not sent").
//
// Env vars:
//   LEARN_INVITE_DAILY_CAP   optional; invite emails a day (default 15), never
//                            more than Learn's own daily email budget
//   LEARN_POSTAL_ADDRESS     optional; one extra footer line when set (koH,
//                            2026-12-06: a free course, so HAND's web address
//                            is enough and an invite never waits on this)
//   LEARN_KOHSI_KEY          optional; the shared key Kohsi sends in the
//                            x-learn-kohsi-key header. Unset: kohsi_invite
//                            answers 503 and nothing is sent

const crypto = require('crypto');
const shared = require('./_learn-shared.js');
const { escapeHtml } = require('./_email.js');

const {
  json, env, sb, limit, take, hashKey, clip, cleanName, greetingName, sendLearnEmail, learnEmailCap,
  coachAuth, signCoachToken, missing069, needs069, logEvent, COURSES, courseHomeUrl,
  SIGNUP_EMAIL_RE, EMAIL_MAX, UUID_RE, SITE, coarseNetworkOf, actionSignup,
} = shared;

const MINUTE = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const INVITE_DAYS = 14;
const ONE_EMAIL_PER_DAYS = 30;
const BATCH_MAX = 20;
const INVITE_DEFAULT_CAP = 15;
const INVITEE_NAME_MAX = 60;
const INVITE_TOKEN_RE = /^hi_[A-Za-z0-9_-]{43}$/;
const INVITE_LIMITS = {
  // invite_info and invite_block, per network (like sign-up), fail closed.
  inviteNet: ['learn:invite:net', 60 * MINUTE, 60],
};
const INVITE_FIELDS = 'id,email,course_key,clears,invited_by,inviter_label,invitee_name,created_at,sent_at,expires_at,joined_at,joined_learner_id,revoked_at';

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const newToken = () => `hi_${crypto.randomBytes(32).toString('base64url')}`;

// The address used for matching: lower case, a +tag removed, and for Gmail
// the dots removed (googlemail.com is gmail.com). Mail still goes to the
// address as given.
function normEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  let local = e.slice(0, at).split('+')[0];
  let domain = e.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

// Invite emails a day: LEARN_INVITE_DAILY_CAP (default 15), never more than
// Learn's own daily email budget.
function inviteCap() {
  const n = Number.parseInt(env('LEARN_INVITE_DAILY_CAP'), 10);
  const asked = Number.isFinite(n) && n >= 0 ? n : INVITE_DEFAULT_CAP;
  return Math.min(asked, learnEmailCap());
}

// Who the email says invited them: a first name only, or HAND.
function inviterName(row) {
  const name = row.inviter_label ? greetingName(row.inviter_label) : '';
  return name && name !== 'there' && name !== 'HAND' ? name : 'HAND';
}

function postalLine() {
  return clip(String(env('LEARN_POSTAL_ADDRESS')).replace(/[\u0000-\u001f\u007f]+/g, ' '), 200);
}

const joinUrl = (token) => `${SITE}/learn/join/?i=${token}`;
const stopUrl = (token) => `${SITE}/learn/join/stop/?i=${token}`;

// The one fixed footer: HAND, its web address, the do-not-email link, and
// the postal address only when LEARN_POSTAL_ADDRESS is set.
function footer(token) {
  const postal = postalLine();
  return {
    text: '\n\nHAND Protocol · handprotocol.org · a free course\n' +
      (postal ? `${postal}\n` : '') +
      `Do not want email from HAND again? ${stopUrl(token)}\n`,
    html: '<hr><p style="font-size:13px;color:#555">HAND Protocol · <a href="https://handprotocol.org">handprotocol.org</a> · a free course<br>' +
      (postal ? `${escapeHtml(postal)}<br>` : '') +
      `<a href="${stopUrl(token)}">Do not email me again</a></p>`,
  };
}

// The invite email. Nothing in it is text an inviter chose beyond two first
// names cut down to letters (greetingName).
function inviteEmail({ row, token, course, clearsTitles }) {
  const who = inviterName(row);
  const hi = greetingName(row.invitee_name);
  const also = clearsTitles.length ? ` It also opens "${clearsTitles.join('", "')}" for you.` : '';
  const f = footer(token);
  return {
    subject: who === 'HAND' ? `HAND invited you to a free course: ${course.title}` : `${who} invited you to a free HAND course`,
    text:
      `Hi ${hi},\n\n` +
      `${who} invited you to "${course.title}", a free course from HAND Protocol.${also}\n\n` +
      `${course.summary}\n\n` +
      `Join here. The link works for ${INVITE_DAYS} days, once, and only for this address:\n` +
      `${joinUrl(token)}\n` + f.text,
    html:
      `<p>Hi ${escapeHtml(hi)},</p>` +
      `<p>${escapeHtml(who)} invited you to <strong>${escapeHtml(course.title)}</strong>, a free course from HAND Protocol.${escapeHtml(also)}</p>` +
      `<p>${escapeHtml(course.summary)}</p>` +
      `<p><a href="${joinUrl(token)}">Join the course</a></p>` +
      `<p>The link works for ${INVITE_DAYS} days, once, and only for this address.</p>` + f.html,
  };
}

// The note to someone who already has an account: a clearance was given.
function accessEmail({ row, token, course, clearsTitles, name }) {
  const who = inviterName(row);
  const f = footer(token);
  const list = `"${clearsTitles.join('", "')}"`;
  return {
    subject: `You now have access: ${clearsTitles[0]}`,
    text:
      `Hi ${greetingName(name)},\n\n` +
      `${who} opened ${list} for you on Learn with HAND. Saved progress and the quiz are open now. The certificate is coming and is not ready yet.\n\n` +
      `Sign in with your usual email and passcode:\n${SITE}${courseHomeUrl(course)}\n` + f.text,
    html:
      `<p>Hi ${escapeHtml(greetingName(name))},</p>` +
      `<p>${escapeHtml(who)} opened ${escapeHtml(list)} for you on Learn with HAND. Saved progress and the quiz are open now. The certificate is coming and is not ready yet.</p>` +
      `<p><a href="${SITE}${courseHomeUrl(course)}">Go to the course</a></p>` + f.html,
  };
}

// The status a coach sees for a row.
function inviteStatus(row, now = Date.now()) {
  if (row.revoked_at) return 'revoked';
  if (row.joined_at) return 'joined';
  if (Date.parse(row.expires_at) <= now) return 'expired';
  return row.sent_at ? 'sent' : 'not_sent';
}

const isOpen = (row, now = Date.now()) => !!row && !row.joined_at && !row.revoked_at && Date.parse(row.expires_at) > now;

async function rowByToken(token) {
  if (typeof token !== 'string' || !INVITE_TOKEN_RE.test(token)) return null;
  const rows = await sb(`/course_invites?token_hash=eq.${sha256(token)}&select=${INVITE_FIELDS},email_norm`);
  return rows && rows[0] ? rows[0] : null;
}

// Why an email to this address may not go out now, or null. Checked before
// any budget is spent and before a mailed link is replaced.
async function holdReason(norm, now) {
  if (!env('RESEND_API_KEY') || !env('EMAIL_FROM')) return 'email_unconfigured';
  const blocked = await sb(`/course_invite_blocks?address_hash=eq.${sha256(norm)}&select=address_hash`);
  if (blocked && blocked.length) return 'blocked';
  const since = new Date(now - ONE_EMAIL_PER_DAYS * DAY_MS).toISOString();
  const recent = await sb(`/course_invites?email_norm=eq.${encodeURIComponent(norm)}&sent_at=gte.${encodeURIComponent(since)}&select=id&limit=1`);
  if (recent && recent.length) return 'recent';
  return null;
}

// One slot of the invite sub-budget (fail closed), then sendLearnEmail.
// Returns null when sent, else the reason it was not.
async function sendInviteMail(to, message) {
  const slot = await take('email:learn-invite', 'site', 24 * 3600, inviteCap());
  if (!slot.ok || !slot.allowed) return 'daily_cap';
  const res = await sendLearnEmail({ to, ...message });
  if (res && res.ok) return null;
  const reason = res && res.reason;
  if (reason === 'learn-email-cap' || reason === 'email-daily-cap') return 'daily_cap';
  if (reason === 'email-unconfigured') return 'email_unconfigured';
  return 'send_failed';
}

// Grants each course in clears as a live clearance (source 'invite'); one
// already live is kept.
async function grantClears(learnerId, clears, givenBy) {
  for (const key of clears) {
    const live = await sb(`/course_clearances?learner_id=eq.${learnerId}&course_key=eq.${key}&revoked_at=is.null&select=id`);
    if (live && live.length) continue;
    try {
      await sb('/course_clearances', {
        method: 'POST', prefer: 'return=minimal',
        body: { learner_id: learnerId, course_key: key, source: 'invite', given_by: clip(givenBy, 80) || null },
      });
      await logEvent(learnerId, key, null, 'clearance', { source: 'invite' });
    } catch (err) {
      if (err.status !== 409) throw err;
    }
  }
}

// Inserts a row, or on a race with another open row for the address,
// patches that one instead.
async function insertOrPatchOpen(norm, fields) {
  try {
    const rows = await sb('/course_invites', { method: 'POST', prefer: 'return=representation', body: fields });
    return rows && rows[0];
  } catch (err) {
    if (err.status !== 409) throw err;
    const { email_norm: _n, ...patch } = fields;
    const rows = await sb(`/course_invites?email_norm=eq.${encodeURIComponent(norm)}&joined_at=is.null&revoked_at=is.null`, {
      method: 'PATCH', prefer: 'return=representation', body: patch,
    });
    return rows && rows[0];
  }
}

// The one way an invite is made, renewed and mailed.
//   email        the address (any case)
//   courseKey    the course the join link lands on
//   clears       course keys (each with requires) cleared on joining
//   invitedBy    'admin' (the coach page) or 'kohsi' (a HAND team member)
//   inviterLabel the inviter's first name, or null for HAND
//   inviteeName  the invitee's first name, optional
// Returns { email, status: 'sent' | 'not_sent' | 'already_learner' | 'invalid',
//           reason?, renewed? }. reason (not_sent): 'daily_cap', 'recent',
//   'email_unconfigured', 'send_failed' or 'blocked'; callers never show
//   'blocked' (publicReason). Throws when migration 069 is missing.
async function createInvite({ email, courseKey, clears = [], invitedBy, inviterLabel = null, inviteeName = null, now = Date.now() }) {
  if (invitedBy !== 'admin' && invitedBy !== 'kohsi') throw new Error(`createInvite: invitedBy must be admin or kohsi, not ${invitedBy}`);
  const addr = String(email == null ? '' : email).trim().toLowerCase();
  if (!addr || addr.length > EMAIL_MAX || !SIGNUP_EMAIL_RE.test(addr)) return { email: clip(addr, EMAIL_MAX), status: 'invalid' };
  const course = COURSES.get(courseKey);
  if (!course) return { email: addr, status: 'invalid' };
  const clearList = [...new Set(Array.isArray(clears) ? clears : [])];
  if (clearList.some((k) => !COURSES.get(k) || !COURSES.get(k).requires)) return { email: addr, status: 'invalid' };
  const norm = normEmail(addr);
  const name = inviteeName ? cleanName(clip(inviteeName, INVITEE_NAME_MAX)) || null : null;
  const label = inviterLabel ? cleanName(clip(inviterLabel, 80)) || null : null;
  const clearsTitles = clearList.map((k) => COURSES.get(k).title);

  const open = ((await sb(`/course_invites?email_norm=eq.${encodeURIComponent(norm)}&joined_at=is.null&revoked_at=is.null&select=${INVITE_FIELDS}`)) || [])[0] || null;

  // Someone who already has an account gets no join link: the clearances at
  // once, and a short "you now have access" note when there are any.
  const learners = await sb(`/course_learners?email=eq.${encodeURIComponent(addr)}&select=id,name`);
  if (learners && learners.length) {
    const learner = learners[0];
    if (!clearList.length) return { email: addr, status: 'already_learner' };
    await grantClears(learner.id, clearList, label || 'HAND');
    // A joined row keeps the record and carries the do-not-email link.
    const token = newToken();
    const fields = {
      token_hash: sha256(token), email: addr, email_norm: norm, course_key: course.key, clears: clearList,
      invited_by: invitedBy, inviter_label: label, invitee_name: name,
      joined_at: new Date(now).toISOString(), joined_learner_id: learner.id,
    };
    const row = open
      ? ((await sb(`/course_invites?id=eq.${open.id}`, { method: 'PATCH', prefer: 'return=representation', body: fields })) || [])[0]
      : ((await sb('/course_invites', { method: 'POST', prefer: 'return=representation', body: fields })) || [])[0];
    const held = await holdReason(norm, now).then((r) => (r === 'recent' ? null : r));
    const why = held || await sendInviteMail(addr, accessEmail({ row: fields, token, course: COURSES.get(clearList[0]) || course, clearsTitles, name: learner.name }));
    if (!why && row) await sb(`/course_invites?id=eq.${row.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { sent_at: new Date().toISOString() } });
    return { email: addr, status: 'already_learner', mailed: !why };
  }

  const fields = {
    email: addr, course_key: course.key, clears: clearList, invited_by: invitedBy,
    inviter_label: label, invitee_name: name,
  };
  const hold = await holdReason(norm, now);
  if (hold) {
    // Kept, not sent. An open row keeps its token: a link already mailed
    // must keep working.
    if (open) await sb(`/course_invites?id=eq.${open.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { course_key: course.key, clears: clearList, ...(name ? { invitee_name: name } : {}) } });
    else await insertOrPatchOpen(norm, { ...fields, email_norm: norm, token_hash: sha256(newToken()) });
    return { email: addr, status: 'not_sent', reason: hold, renewed: !!open };
  }

  // Renew: a new token and a new expiry, so only the newest link works.
  const token = newToken();
  const renew = {
    ...fields, token_hash: sha256(token),
    expires_at: new Date(now + INVITE_DAYS * DAY_MS).toISOString(),
  };
  if (open) {
    // The first inviter stays on the row.
    delete renew.inviter_label;
    delete renew.invited_by;
    if (!name) delete renew.invitee_name;
  }
  const row = open
    ? ((await sb(`/course_invites?id=eq.${open.id}`, { method: 'PATCH', prefer: 'return=representation', body: renew })) || [])[0]
    : await insertOrPatchOpen(norm, { ...renew, email_norm: norm });
  const why = await sendInviteMail(addr, inviteEmail({ row: { ...fields, ...(row || {}) }, token, course, clearsTitles }));
  if (why) return { email: addr, status: 'not_sent', reason: why, renewed: !!open };
  await sb(`/course_invites?id=eq.${row.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { sent_at: new Date().toISOString() } });
  return { email: addr, status: 'sent', renewed: !!open };
}

// What a coach is told about a row that was not sent: a block reads as
// plain "not sent".
function publicReason(reason) {
  return reason === 'blocked' ? null : reason || null;
}

// ----------------------------------------------------------- public actions --

async function actionInviteInfo(body, ip) {
  const limited = await limit(INVITE_LIMITS.inviteNet, `ip:${coarseNetworkOf(ip)}`, false);
  if (limited) return limited;
  let row;
  try {
    row = await rowByToken(body.invite);
  } catch (err) {
    if (missing069(err)) return needs069(err);
    throw err;
  }
  if (!isOpen(row)) return json(200, { ok: true, open: false });
  const course = COURSES.get(row.course_key);
  if (!course) return json(200, { ok: true, open: false });
  return json(200, {
    ok: true,
    open: true,
    email: row.email,
    inviter: inviterName(row),
    name: row.invitee_name ? greetingName(row.invitee_name) : null,
    course: { key: course.key, title: course.title, home: courseHomeUrl(course) },
    clears: (row.clears || []).filter((k) => COURSES.get(k)).map((k) => ({ key: k, title: COURSES.get(k).title })),
    expires_at: row.expires_at,
  });
}

const BLOCK_SENTENCE = 'Done. HAND will not send invites to this address again.';

async function actionInviteBlock(body, ip) {
  const limited = await limit(INVITE_LIMITS.inviteNet, `ip:${coarseNetworkOf(ip)}`, false);
  if (limited) return limited;
  try {
    const row = await rowByToken(body.invite);
    if (row) {
      await sb('/course_invite_blocks?on_conflict=address_hash', {
        method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal',
        body: { address_hash: sha256(row.email_norm || normEmail(row.email)) },
      });
      await sb(`/course_invites?id=eq.${row.id}&joined_at=is.null&revoked_at=is.null`, {
        method: 'PATCH', prefer: 'return=minimal', body: { revoked_at: new Date().toISOString() },
      });
    }
  } catch (err) {
    if (missing069(err)) return needs069(err);
    throw err;
  }
  // The same answer whether or not the token was real.
  return json(200, { ok: true, message: BLOCK_SENTENCE });
}

const INVITE_NOT_USED = 'That invite link has expired, was already used, or was taken back. You can still make a free account here.';

// Adds fields to a JSON response body.
function withFields(res, fields) {
  const body = JSON.parse(res.body);
  return { ...res, body: JSON.stringify({ ...body, ...fields }) };
}

// signup, with an invite token or without. A good invite: the address must
// be the invited one, the account is marked email-verified, the invite is
// marked joined and its clearances are given. Any other token: one kind
// sentence, and a normal sign-up.
async function actionSignupWithInvite(body, ip, ctx) {
  if (body.invite === undefined || body.invite === null || body.invite === '') return actionSignup(body, ip, ctx);
  let row = null;
  try {
    row = await rowByToken(body.invite);
  } catch (err) {
    if (!missing069(err)) throw err;
    console.warn('learn-api: migration 069 is not applied; the invite on a sign-up was not used. Apply command/supabase/migrations/069_course_access_invites.sql.');
  }
  if (!isOpen(row) || !COURSES.get(row.course_key)) {
    const res = await actionSignup(body, ip, ctx);
    return res.statusCode === 200 ? withFields(res, { invite: 'not_used', invite_notice: INVITE_NOT_USED }) : res;
  }
  const given = String(body.email == null ? '' : body.email).trim().toLowerCase();
  if (given !== row.email) {
    return json(400, {
      error: `This invite is for ${row.email}. Sign up with that address, or open the course page to sign up without the invite.`,
      code: 'invite_email',
    });
  }
  const now = new Date().toISOString();
  let joined = false;
  const inviteCtx = {
    ...ctx,
    course: COURSES.get(row.course_key),
    learnerFields: { email_verified_at: now },
    afterCreate: async (learner) => {
      const claimed = await sb(`/course_invites?id=eq.${row.id}&joined_at=is.null&revoked_at=is.null`, {
        method: 'PATCH', prefer: 'return=representation', body: { joined_at: now, joined_learner_id: learner.id },
      });
      if (!Array.isArray(claimed) || !claimed.length) return;
      joined = true;
      await grantClears(learner.id, (row.clears || []).filter((k) => COURSES.get(k)), row.inviter_label || 'HAND');
      await logEvent(learner.id, row.course_key, null, 'invite_joined', { invited_by: row.invited_by });
    },
  };
  const res = await actionSignup(body, ip, inviteCtx);
  if (res.statusCode !== 200) return res;
  return withFields(res, joined ? { invite: 'joined' } : { invite: 'not_used', invite_notice: INVITE_NOT_USED });
}

// ------------------------------------------------------------ coach actions --

function coachToken(auth) { return signCoachToken(auth.expected, auth.signedInAt); }

// { invites: [{ email, name? }] (at most 20), course (where the link lands),
//   clears: [course keys with requires] (optional; the tick starts unticked) }
async function actionCoachInvite(body, ip, ctx) {
  const auth = await coachAuth(body, ip);
  if (auth.refused) return auth.refused;
  const list = Array.isArray(body.invites) ? body.invites : null;
  if (!list || !list.length) return json(400, { error: 'Add at least one email address.' });
  if (list.length > BATCH_MAX) return json(400, { error: `At most ${BATCH_MAX} addresses at a time.` });
  const clears = body.clears == null ? [] : body.clears;
  if (!Array.isArray(clears) || clears.length > 10 ||
      clears.some((k) => typeof k !== 'string' || !COURSES.get(k) || !COURSES.get(k).requires)) {
    return json(400, { error: 'Clearance can only be given for a course that needs another course first.' });
  }
  const results = [];
  const seen = new Set();
  try {
    for (const item of list) {
      const email = item && typeof item === 'object' ? item.email : item;
      const name = item && typeof item === 'object' ? item.name : null;
      const key = normEmail(email);
      if (seen.has(key)) { results.push({ email: clip(String(email || '').toLowerCase(), EMAIL_MAX), status: 'duplicate' }); continue; }
      seen.add(key);
      const r = await createInvite({ email, courseKey: ctx.course.key, clears, invitedBy: 'admin', inviterLabel: null, inviteeName: name });
      results.push({ email: r.email, status: r.status, reason: publicReason(r.reason), ...(r.mailed !== undefined ? { mailed: r.mailed } : {}) });
    }
  } catch (err) {
    if (missing069(err)) return needs069(err);
    throw err;
  }
  const count = (s) => results.filter((r) => r.status === s).length;
  return json(200, {
    ok: true, results,
    sent: count('sent'), not_sent: count('not_sent'), already_learner: count('already_learner'), invalid: count('invalid'),
    coach_token: coachToken(auth),
  });
}

async function actionCoachInvites(body, ip) {
  const auth = await coachAuth(body, ip);
  if (auth.refused) return auth.refused;
  let rows;
  try {
    rows = await sb(`/course_invites?select=${INVITE_FIELDS}&order=created_at.desc,id.asc&limit=200`);
  } catch (err) {
    if (missing069(err)) return needs069(err);
    throw err;
  }
  const now = Date.now();
  return json(200, {
    ok: true,
    invites: (rows || []).map((r) => ({ ...r, status: inviteStatus(r, now) })),
    daily_cap: inviteCap(),
    coach_token: coachToken(auth),
  });
}

async function actionCoachInviteRevoke(body, ip) {
  const auth = await coachAuth(body, ip);
  if (auth.refused) return auth.refused;
  const id = String(body.id || '');
  if (!UUID_RE.test(id)) return json(400, { error: 'Unknown invite.' });
  let rows;
  try {
    rows = await sb(`/course_invites?id=eq.${id}&joined_at=is.null&revoked_at=is.null`, {
      method: 'PATCH', prefer: 'return=representation', body: { revoked_at: new Date().toISOString() },
    });
  } catch (err) {
    if (missing069(err)) return needs069(err);
    throw err;
  }
  if (!Array.isArray(rows) || !rows.length) return json(409, { error: 'That invite was already used or taken back.' });
  return json(200, { ok: true, coach_token: coachToken(auth) });
}

// "Send again": renews the link and mails it, inside the same limits.
async function actionCoachInviteResend(body, ip) {
  const auth = await coachAuth(body, ip);
  if (auth.refused) return auth.refused;
  const id = String(body.id || '');
  if (!UUID_RE.test(id)) return json(400, { error: 'Unknown invite.' });
  try {
    const rows = await sb(`/course_invites?id=eq.${id}&select=${INVITE_FIELDS}`);
    const row = rows && rows[0];
    if (!row) return json(404, { error: 'Unknown invite.' });
    if (row.revoked_at) return json(409, { error: 'That invite was taken back. Invite the address again instead.' });
    if (row.joined_at) return json(409, { error: 'They already joined.' });
    const r = await createInvite({
      email: row.email, courseKey: row.course_key, clears: row.clears || [], invitedBy: row.invited_by,
      inviterLabel: row.inviter_label, inviteeName: row.invitee_name,
    });
    return json(200, { ok: true, result: { email: r.email, status: r.status, reason: publicReason(r.reason) }, coach_token: coachToken(auth) });
  } catch (err) {
    if (missing069(err)) return needs069(err);
    throw err;
  }
}

// --------------------------------------------------------------- Kohsi door --
// kohsi_invite: a HAND team member asks Kohsi (HAND's assistant) to invite
// someone; Kohsi's server posts here after a person taps once. Server to
// server only: the key in the x-learn-kohsi-key header (LEARN_KOHSI_KEY), no
// Origin header (a browser always sends one on a cross-site post), and no
// CORS allowance. Kohsi stores nothing: the invite row here is the record.
// The answer's message is a plain sentence Kohsi says back in the team chat.
// It may say "already a learner" (the caller is HAND's own team); it never
// says that an address asked not to be emailed.

const KOHSI_INVITER_MAX = 40;
const KOHSI_LIMITS = {
  // WRONG keys from one network: looked at before the check, taken after a
  // wrong one, fail closed. Only someone on that network can fill it.
  kohsiWrongNet: ['learn:kohsi:wrong', 60 * MINUTE, 5],
  // Invites through Kohsi, for the whole site, on top of the invite email
  // budget. Fail closed.
  kohsiSend: ['learn:kohsi:send', 60 * MINUTE, 30],
};
const KOHSI_CLEAR_REFUSED = 'Clearance can only be given for a course that needs another course first.';

// The team member's first name, letters and a few marks only, or null.
function kohsiInviter(value) {
  if (typeof value !== 'string') return null;
  const first = value.trim().split(/\s+/)[0] || '';
  const safe = first.replace(/[^\p{L}\p{M}'’-]/gu, '').slice(0, KOHSI_INVITER_MAX);
  return safe || null;
}

// The sentence Kohsi says. reason has been through publicReason, so a block
// reads like any other "not sent".
function kohsiMessage(r, course, clearCourse) {
  const to = r.email;
  if (r.status === 'invalid') return 'That does not look like an email address HAND can send to. Check it and try again.';
  if (r.status === 'sent') return `Sent. ${to} has an invite to "${course.title}". The link works for ${INVITE_DAYS} days.`;
  if (r.status === 'already_learner') {
    if (!clearCourse) return `No invite sent. ${to} already has a Learn with HAND account, so they can sign in and open "${course.title}".`;
    return r.mailed
      ? `${to} already has a Learn with HAND account. "${clearCourse.title}" is open for them now, and they got a short note saying so.`
      : `${to} already has a Learn with HAND account. "${clearCourse.title}" is open for them now.`;
  }
  const reason = publicReason(r.reason);
  if (reason === 'recent') return `Not sent. ${to} had a HAND invite in the last ${ONE_EMAIL_PER_DAYS} days, so HAND waits before sending another.`;
  if (reason === 'daily_cap') return 'Not sent yet. HAND has sent all the invites it can today. Try again tomorrow.';
  if (reason === 'email_unconfigured') return 'Not sent. Email from Learn with HAND is not set up yet.';
  if (reason === 'send_failed') return 'Not sent. The email did not go through. Try again in a while.';
  return `Not sent. Learn with HAND did not send an invite to ${to}.`;
}

// { email, name?, course?, clear?, inviter }, header x-learn-kohsi-key.
async function actionKohsiInvite(event, body, ip, ctx) {
  const headers = shared.lowerHeaders(event);
  const origin = headers.origin;
  if (origin !== undefined && origin !== '') return json(403, { error: 'Not for browsers.' });
  if (!/^application\/json\s*(;|$)/.test(String(headers['content-type'] || '').toLowerCase())) {
    return json(415, { error: 'Send JSON (Content-Type: application/json).' });
  }
  const expected = env('LEARN_KOHSI_KEY');
  if (!expected) return json(503, { error: 'Kohsi invites are not configured.', code: 'kohsi_not_configured' });

  const [bucket, windowSeconds, max] = KOHSI_LIMITS.kohsiWrongNet;
  const netKey = `ip:${coarseNetworkOf(ip)}`;
  const wrong = await shared.rateCount(bucket, netKey, windowSeconds);
  if (!wrong.ok) {
    console.warn('learn-api kohsi_invite: rate_count unreachable, refusing');
    return json(503, { error: 'Please try again in a minute.' });
  }
  if (wrong.n >= max) {
    return json(429, { error: 'Too many tries. Wait a while and try again.' }, { 'Retry-After': String(windowSeconds) });
  }
  if (!shared.constantTimeEqual(String(headers['x-learn-kohsi-key'] || ''), expected)) {
    await take(bucket, hashKey(netKey), windowSeconds, max);
    return json(401, { error: 'Wrong key.' });
  }

  const course = body.course === undefined || body.course === null ? COURSES.get(shared.registry.defaultCourse) : ctx.course;
  if (!course) return json(400, { error: 'Unknown course.' });
  let clearCourse = null;
  if (body.clear !== undefined && body.clear !== null && body.clear !== '') {
    clearCourse = typeof body.clear === 'string' ? COURSES.get(body.clear) : null;
    if (!clearCourse || !clearCourse.requires) return json(400, { error: KOHSI_CLEAR_REFUSED });
  }
  if (typeof body.email !== 'string' || !body.email.trim()) return json(400, { error: 'Add an email address.' });

  const limited = await limit(KOHSI_LIMITS.kohsiSend, 'kohsi', false);
  if (limited) return limited;

  let r;
  try {
    r = await createInvite({
      email: body.email, courseKey: course.key, clears: clearCourse ? [clearCourse.key] : [],
      invitedBy: 'kohsi', inviterLabel: kohsiInviter(body.inviter),
      inviteeName: typeof body.name === 'string' ? body.name : null,
    });
  } catch (err) {
    if (missing069(err)) return needs069(err);
    throw err;
  }
  return json(200, { ok: true, status: r.status, message: kohsiMessage(r, course, clearCourse) });
}

module.exports = {
  INVITE_DAYS, ONE_EMAIL_PER_DAYS, BATCH_MAX, INVITE_DEFAULT_CAP, INVITE_TOKEN_RE, INVITE_LIMITS, BLOCK_SENTENCE, INVITE_NOT_USED,
  normEmail, sha256, inviteCap, inviteStatus, inviteEmail, accessEmail, createInvite, publicReason,
  actionInviteInfo, actionInviteBlock, actionSignupWithInvite,
  actionCoachInvite, actionCoachInvites, actionCoachInviteRevoke, actionCoachInviteResend,
  KOHSI_LIMITS, kohsiInviter, kohsiMessage, actionKohsiInvite,
};
