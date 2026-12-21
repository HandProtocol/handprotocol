// M2 of the digital marketing track: invites from HAND (the coach page;
// Kohsi later). One invite is one address and one single-use link; the token
// is never stored; one invite email per address in 30 days; a daily
// sub-budget inside Learn's own; "do not email me again" is permanent and
// silent; no postal address is needed (koH, 2026-12-06); no learner invites
// and no referrals (koH, 2026-12-06).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';
import { A, B, COACH_PW, gatedRegistry, withGatedApi } from './helpers/gated-registry.mjs';

const PW = COACH_PW;
const fsRead = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const addr = (tag = 'invitee') => `${tag}-${crypto.randomUUID().slice(0, 8)}@handprotocol.org`;
const TOKEN_RE = /\?i=(hi_[A-Za-z0-9_-]{43})/;
const tokenOf = (mail) => TOKEN_RE.exec(mail.text)[1];
const lastMailTo = (h, to) => h.backend.emails.filter((m) => m.to === to).at(-1);

// rate_take that counts: each bucket and key allows `limit` hits.
function countingRate(h) {
  const n = new Map();
  h.backend.rate = (bucket, key, _w, lim) => {
    const k = `${bucket}|${key}`;
    const c = n.get(k) || 0;
    if (c >= lim) return false;
    n.set(k, c + 1);
    return true;
  };
}

function invite(h, emails, extra = {}) {
  return h.call({
    action: 'coach_invite', v: 2, course: B, password: PW,
    invites: emails.map((e) => (typeof e === 'string' ? { email: e } : e)), ...extra,
  });
}
const rows = (h) => h.backend.tables.course_invites;

function loadInvites() {
  const cache = new Map([[path.join(REPO, 'learn/courses.json'), { exports: gatedRegistry() }]]);
  return loadCjs(path.join(REPO, 'netlify/functions/_learn-invites.js'), cache);
}

describe('normEmail', () => {
  const { normEmail } = loadInvites();
  test('lower case, +tag removed; Gmail dots removed and googlemail is gmail', () => {
    assert.equal(normEmail(' Pat+Course@HandProtocol.org '), 'pat@handprotocol.org');
    assert.equal(normEmail('pat.smith@handprotocol.org'), 'pat.smith@handprotocol.org', 'dots kept off Gmail');
    assert.equal(normEmail('hand.test.fake+x@gmail.com'), 'handtestfake@gmail.com');
    assert.equal(normEmail('Hand.Test.Fake@googlemail.com'), 'handtestfake@gmail.com');
  });
});

describe('createInvite', () => {
  test('admin and Kohsi only: no learner invites', async () => {
    const { createInvite } = loadInvites();
    await assert.rejects(createInvite({ email: 'x@handprotocol.org', courseKey: A, invitedBy: 'learner' }), /admin or kohsi/);
  });
});

describe('coach_invite: the email and the token', () => {
  test('the token is mailed, never stored; the footer carries handprotocol.org and the stop link; no postal line when unset', async (t) => {
    const h = withGatedApi(t, { env: { LEARN_POSTAL_ADDRESS: undefined } });
    const to = addr();
    const res = await invite(h, [{ email: to.toUpperCase(), name: 'Pat Smith <b>' }]);
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.results, [{ email: to, status: 'sent', reason: null }]);
    assert.equal(res.json.sent, 1);
    const mail = lastMailTo(h, to);
    const token = tokenOf(mail);
    const row = rows(h)[0];
    assert.equal(row.token_hash, sha(token));
    assert.ok(!JSON.stringify(h.backend.tables).includes(token), 'the token is nowhere in the database');
    assert.equal(row.email, to);
    assert.equal(row.invited_by, 'admin');
    assert.ok(row.sent_at);
    assert.ok(Date.parse(row.expires_at) - Date.now() > 13.9 * 86400000);
    assert.match(mail.subject, /^HAND invited you to a free course: /);
    assert.match(mail.text, /^Hi Pat,/);
    assert.match(mail.text, /HAND invited you to "Fixture course/);
    assert.match(mail.text, /https:\/\/handprotocol\.org\/academy\/join\/\?i=hi_/);
    assert.match(mail.text, /HAND Protocol · handprotocol\.org · a free course\n/);
    assert.match(mail.text, /https:\/\/handprotocol\.org\/academy\/join\/stop\/\?i=hi_/);
    assert.match(mail.html, /Do not email me again/);
    assert.match(mail.html, /handprotocol\.org/);
    assert.doesNotMatch(mail.text + mail.html, /<b>|Smith/, 'only a first name, cut to letters');
    // The links go first: a random token may hold "--" by chance.
    assert.doesNotMatch(mail.text.replace(/https:\S+/g, '') + mail.subject, /—|--|\b(refer|reward|earn|bonus)/i);
    assert.doesNotMatch(JSON.stringify(res.json), /hi_[A-Za-z0-9_-]{43}/, 'the coach never sees the token');
  });

  test('LEARN_POSTAL_ADDRESS, when set, is one extra footer line', async (t) => {
    const h = withGatedApi(t, { env: { LEARN_POSTAL_ADDRESS: 'PO Box 0, Austin, TX' } });
    const to = addr();
    await invite(h, [to]);
    const mail = lastMailTo(h, to);
    assert.match(mail.text, /a free course\nPO Box 0, Austin, TX\nDo not want email from HAND again\?/);
  });

  test('clear for B: the tick is optional, names B in the mail, and only a course with requires can be cleared', async (t) => {
    const h = withGatedApi(t);
    const to = addr();
    assert.equal((await invite(h, [to], { course: A, clears: [B] })).status, 200);
    assert.deepEqual(rows(h)[0].clears, [B]);
    assert.match(lastMailTo(h, to).text, /It also opens "Fixture course/);
    const bad = await invite(h, [addr()], { clears: [A] });
    assert.equal(bad.status, 400);
  });

  test('a batch of 20 is fine; 21 is refused; a bad address and a repeat are reported', async (t) => {
    const h = withGatedApi(t);
    const twenty = Array.from({ length: 20 }, () => addr());
    const ok = await invite(h, twenty);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.sent, 20);
    const over = await invite(h, [...twenty, addr()]);
    assert.equal(over.status, 400);
    assert.match(over.json.error, /At most 20 addresses/);
    const mixed = await invite(h, ['not an address', 'dup@handprotocol.org', 'DUP+x@handprotocol.org']);
    assert.deepEqual(mixed.json.results.map((r) => r.status), ['invalid', 'sent', 'duplicate']);
    assert.equal((await invite(h, [])).status, 400);
  });

  test('a wrong password, and a post from another site, are refused', async (t) => {
    const h = withGatedApi(t);
    assert.equal((await invite(h, [addr()], { password: 'wrong' })).status, 401);
    assert.equal((await h.call({ action: 'coach_invite', v: 2, course: B, password: PW, invites: [{ email: addr() }] }, { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal(rows(h).length, 0);
  });
});

describe('renew, never a duplicate; one email in 30 days', () => {
  test('inviting again within 30 days keeps one row and the mailed link, and says not sent', async (t) => {
    const h = withGatedApi(t);
    const to = addr();
    await invite(h, [to]);
    const first = tokenOf(lastMailTo(h, to));
    const again = await invite(h, [to.replace('@', '+again@')]);
    assert.deepEqual(again.json.results[0], { email: to.replace('@', '+again@'), status: 'not_sent', reason: 'recent' });
    assert.equal(rows(h).length, 1, '+tag matches the same address');
    assert.equal(rows(h)[0].token_hash, sha(first), 'the mailed link still works');
    assert.equal(h.backend.emails.filter((m) => m.to.startsWith(to.split('@')[0])).length, 1);
  });

  test('after 30 days, Send again renews: a new token, a new expiry, the old link closed, still one row', async (t) => {
    const h = withGatedApi(t);
    const to = addr();
    await invite(h, [to]);
    const old = tokenOf(lastMailTo(h, to));
    const row = rows(h)[0];
    row.sent_at = new Date(Date.now() - 31 * 86400000).toISOString();
    row.expires_at = new Date(Date.now() - 86400000).toISOString();
    const res = await h.call({ action: 'coach_invite_resend', v: 2, password: PW, id: row.id });
    assert.equal(res.status, 200);
    assert.equal(res.json.result.status, 'sent');
    const fresh = tokenOf(lastMailTo(h, to));
    assert.notEqual(fresh, old);
    assert.equal(rows(h).length, 1);
    assert.equal((await h.call({ action: 'invite_info', invite: old })).json.open, false);
    assert.equal((await h.call({ action: 'invite_info', invite: fresh })).json.open, true);
  });

  test('a row never sent (no email set up) is sent later with a fresh token', async (t) => {
    const h = withGatedApi(t, { env: { RESEND_API_KEY: undefined } });
    const to = addr();
    const res = await invite(h, [to]);
    assert.deepEqual(res.json.results[0], { email: to, status: 'not_sent', reason: 'email_unconfigured' });
    assert.equal(rows(h)[0].sent_at, null);
    process.env.RESEND_API_KEY = 're_fake_key';
    const again = await h.call({ action: 'coach_invite_resend', v: 2, password: PW, id: rows(h)[0].id });
    assert.equal(again.json.result.status, 'sent');
    assert.equal(rows(h).length, 1);
    assert.equal(rows(h)[0].token_hash, sha(tokenOf(lastMailTo(h, to))));
  });
});

describe('the daily invite budget', () => {
  test('past LEARN_INVITE_DAILY_CAP the rows are kept as not sent yet, and the answer says how many', async (t) => {
    const h = withGatedApi(t, { env: { LEARN_INVITE_DAILY_CAP: '2' } });
    countingRate(h);
    const res = await invite(h, [addr(), addr(), addr(), addr()]);
    assert.equal(res.json.sent, 2);
    assert.equal(res.json.not_sent, 2);
    assert.deepEqual(res.json.results.slice(2).map((r) => r.reason), ['daily_cap', 'daily_cap']);
    assert.equal(rows(h).length, 4);
    assert.equal(rows(h).filter((r) => !r.sent_at).length, 2);
    assert.equal(h.backend.emails.length, 2);
    const list = await h.call({ action: 'coach_invites', v: 2, password: PW });
    assert.equal(list.json.invites.filter((r) => r.status === 'not_sent').length, 2);
  });
  test('the invite budget is never more than Learn\'s own, and defaults to 15', async (t) => {
    const h = withGatedApi(t, { env: { LEARN_INVITE_DAILY_CAP: '999' } });
    await invite(h, [addr()]);
    const learnCap = h.backend.rateCalls.find((c) => c.bucket === 'email:learn').limit;
    assert.equal(h.backend.rateCalls.find((c) => c.bucket === 'email:learn-invite').limit, learnCap);
    const h2 = withGatedApi(t, { env: { LEARN_INVITE_DAILY_CAP: undefined } });
    await invite(h2, [addr()]);
    assert.equal(h2.backend.rateCalls.find((c) => c.bucket === 'email:learn-invite').limit, 15);
  });
});

describe('the join link: signup with an invite', () => {
  test('sets email_verified_at, marks the invite joined, gives its clearances, and B opens at once', async (t) => {
    const h = withGatedApi(t);
    const to = addr();
    await invite(h, [{ email: to, name: 'Pat' }], { course: B, clears: [B] });
    const token = tokenOf(lastMailTo(h, to));
    const info = await h.call({ action: 'invite_info', invite: token });
    assert.equal(info.json.open, true);
    assert.equal(info.json.email, to);
    assert.equal(info.json.inviter, 'HAND');
    assert.equal(info.json.course.key, B);
    const res = await h.call({ action: 'signup', v: 2, course: A, invite: token, name: 'Pat', email: to.toUpperCase(), passcode: 'fake-pass-1', mode: 'solo', website: '' });
    assert.equal(res.status, 200);
    assert.equal(res.json.invite, 'joined');
    const learner = h.backend.tables.course_learners.find((l) => l.email === to);
    assert.ok(learner.email_verified_at);
    assert.equal(rows(h)[0].joined_learner_id, learner.id);
    assert.ok(rows(h)[0].joined_at);
    assert.deepEqual(h.backend.tables.course_clearances.map((c) => [c.course_key, c.source]), [[B, 'invite']]);
    assert.ok(h.backend.tables.course_enrollments.some((e) => e.learner_id === learner.id && e.course_key === B), 'enrolled where the link lands');
    assert.equal(res.json.access[B].why, 'cleared');
    // Single use.
    assert.equal((await h.call({ action: 'invite_info', invite: token })).json.open, false);
  });

  test('a different address is refused and nothing is made', async (t) => {
    const h = withGatedApi(t);
    const to = addr();
    await invite(h, [to]);
    const token = tokenOf(lastMailTo(h, to));
    const res = await h.call({ action: 'signup', v: 2, course: B, invite: token, name: 'Sam', email: addr('other'), passcode: 'fake-pass-1', mode: 'solo', website: '' });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'invite_email');
    assert.equal(h.backend.tables.course_learners.length, 0);
    assert.equal(rows(h)[0].joined_at, null);
  });

  test('expired, taken back, used or unknown: one kind sentence, and a normal sign-up', async (t) => {
    const h = withGatedApi(t);
    const tos = [addr(), addr(), addr()];
    await invite(h, tos);
    const [expired, revoked, used] = tos.map((to) => tokenOf(lastMailTo(h, to)));
    rows(h).find((r) => r.email === tos[0]).expires_at = new Date(Date.now() - 1000).toISOString();
    const id = rows(h).find((r) => r.email === tos[1]).id;
    assert.equal((await h.call({ action: 'coach_invite_revoke', v: 2, password: PW, id })).status, 200);
    assert.equal((await h.call({ action: 'coach_invite_revoke', v: 2, password: PW, id })).status, 409);
    await h.call({ action: 'signup', v: 2, course: A, invite: used, name: 'Used', email: tos[2], passcode: 'fake-pass-1', mode: 'solo', website: '' });
    const unknown = `hi_${'A'.repeat(43)}`;
    for (const [token, to] of [[expired, tos[0]], [revoked, tos[1]], [used, addr()], [unknown, addr()], ['junk', addr()]]) {
      const res = await h.call({ action: 'signup', v: 2, course: A, invite: token, name: 'Kim', email: to, passcode: 'fake-pass-1', mode: 'solo', website: '' });
      assert.equal(res.status, 200, token);
      assert.equal(res.json.invite, 'not_used');
      assert.match(res.json.invite_notice, /expired, was already used, or was taken back/);
      const l = h.backend.tables.course_learners.find((x) => x.email === to);
      assert.equal(l.email_verified_at, undefined, 'not verified without a good invite');
    }
    assert.equal(h.backend.tables.course_clearances.length, 0);
  });

  test('without an invite, signup is exactly as before (no verified field written)', async (t) => {
    const h = withGatedApi(t);
    const res = await h.call({ action: 'signup', v: 2, course: A, name: 'Lee', email: addr(), passcode: 'fake-pass-1', mode: 'solo', website: '' });
    assert.equal(res.status, 200);
    assert.equal(res.json.invite, undefined);
    assert.ok(!('email_verified_at' in h.backend.tables.course_learners[0]));
  });
});

describe('an address that already has an account', () => {
  test('with a clearance: given at once, a short "you now have access" note, no join link', async (t) => {
    const h = withGatedApi(t);
    const to = addr();
    const { learner } = await h.signup({ email: to, v: 2 });
    const mailsBefore = h.backend.emails.length;
    const res = await invite(h, [to], { course: A, clears: [B] });
    assert.equal(res.json.results[0].status, 'already_learner');
    assert.equal(res.json.results[0].mailed, true);
    const clr = h.backend.tables.course_clearances.find((c) => c.learner_id === learner.id);
    assert.equal(clr.source, 'invite');
    const mail = h.backend.emails.at(-1);
    assert.equal(h.backend.emails.length, mailsBefore + 1);
    assert.match(mail.subject, /^You now have access: /);
    assert.doesNotMatch(mail.text, /\/academy\/join\/\?i=/, 'no join link');
    for (const words of [mail.text, mail.html]) {
      assert.match(words, /Saved progress and the quiz are open now\. The certificate is coming and is not ready yet\./);
      assert.doesNotMatch(words, /certificate (is|are) open/, 'nothing issues a certificate yet');
    }
    assert.match(mail.text, /\/academy\/join\/stop\/\?i=hi_/, 'the stop link is always there');
    assert.ok(rows(h)[0].joined_at);
  });
  test('without a clearance: nothing to send', async (t) => {
    const h = withGatedApi(t);
    const to = addr();
    await h.signup({ email: to, v: 2 });
    const before = h.backend.emails.length;
    const res = await invite(h, [to]);
    assert.equal(res.json.results[0].status, 'already_learner');
    assert.equal(h.backend.emails.length, before);
    assert.equal(rows(h).length, 0);
  });
});

describe('do not email me again', () => {
  test('permanent and silent: the same sentence for a real or a made-up link; later invites read only "not sent"', async (t) => {
    const h = withGatedApi(t);
    const to = addr();
    await invite(h, [to]);
    const token = tokenOf(lastMailTo(h, to));
    const real = await h.call({ action: 'invite_block', invite: token });
    const fake = await h.call({ action: 'invite_block', invite: `hi_${'B'.repeat(43)}` });
    const junk = await h.call({ action: 'invite_block', invite: 'nonsense' });
    assert.deepEqual(real.json, fake.json);
    assert.deepEqual(real.json, junk.json);
    assert.equal(h.backend.tables.course_invite_blocks.length, 1);
    assert.equal(h.backend.tables.course_invite_blocks[0].address_hash, sha(to));
    assert.ok(!JSON.stringify(h.backend.tables.course_invite_blocks).includes(to));
    assert.ok(rows(h)[0].revoked_at);
    // Long after, whoever asks, it is never mailed and the reason is not shown.
    rows(h)[0].sent_at = new Date(Date.now() - 400 * 86400000).toISOString();
    const before = h.backend.emails.length;
    const again = await invite(h, [to.replace('@', '+new@')]);
    assert.deepEqual(again.json.results[0], { email: to.replace('@', '+new@'), status: 'not_sent', reason: null });
    assert.equal(h.backend.emails.length, before);
  });
});

describe('the coach list', () => {
  test('statuses: not sent yet, sent, joined, expired, taken back; no token hash', async (t) => {
    const h = withGatedApi(t, { env: { LEARN_INVITE_DAILY_CAP: '4' } });
    countingRate(h);
    const tos = [addr(), addr(), addr(), addr(), addr()];
    await invite(h, tos);
    const byEmail = (e) => rows(h).find((r) => r.email === e);
    await h.call({ action: 'signup', v: 2, course: B, invite: tokenOf(lastMailTo(h, tos[1])), name: 'J', email: tos[1], passcode: 'fake-pass-1', mode: 'solo', website: '' });
    byEmail(tos[2]).expires_at = new Date(Date.now() - 1000).toISOString();
    await h.call({ action: 'coach_invite_revoke', v: 2, password: PW, id: byEmail(tos[3]).id });
    const list = await h.call({ action: 'coach_invites', v: 2, password: PW });
    const status = Object.fromEntries(list.json.invites.map((r) => [r.email, r.status]));
    assert.deepEqual(tos.map((e) => status[e]), ['sent', 'joined', 'expired', 'revoked', 'not_sent']);
    assert.doesNotMatch(JSON.stringify(list.json), /token_hash|email_norm/);
    assert.ok(list.json.coach_token);
    assert.equal((await h.call({ action: 'coach_invite_resend', v: 2, password: PW, id: byEmail(tos[3]).id })).status, 409);
    assert.equal((await h.call({ action: 'coach_invite_resend', v: 2, password: PW, id: byEmail(tos[1]).id })).status, 409);
  });
});

describe('public actions: limits and no address fishing', () => {
  test('invite_info for an unknown, junk, expired or used token is the same closed answer', async (t) => {
    const h = withGatedApi(t);
    const to = addr();
    await invite(h, [to]);
    const token = tokenOf(lastMailTo(h, to));
    rows(h)[0].expires_at = new Date(Date.now() - 1000).toISOString();
    const answers = await Promise.all([token, `hi_${'C'.repeat(43)}`, 'x', undefined].map((invite) => h.call({ action: 'invite_info', invite })));
    for (const a of answers) assert.deepEqual(a.json, { ok: true, open: false });
  });
  test('rate limited by network, and fail closed', async (t) => {
    const h = withGatedApi(t);
    h.backend.rate = (bucket) => bucket !== 'learn:invite:net';
    assert.equal((await h.call({ action: 'invite_info', invite: 'x' })).status, 429);
    assert.equal((await h.call({ action: 'invite_block', invite: 'x' })).status, 429);
    h.backend.rate = (bucket) => (bucket === 'learn:invite:net' ? 'error' : true);
    assert.equal((await h.call({ action: 'invite_info', invite: 'x' })).status, 503);
  });
  test('both refuse a post from another site', async (t) => {
    const h = withGatedApi(t);
    for (const action of ['invite_info', 'invite_block']) {
      assert.equal((await h.call({ action, invite: 'x' }, { headers: { origin: 'https://evil.example' } })).status, 403);
    }
  });
});

describe('without migration 069', () => {
  test('the invite actions answer 503 needs_069; a sign-up with a token still works, without it', async (t) => {
    const h = withGatedApi(t);
    for (const k of ['course_clearances', 'course_invites', 'course_invite_blocks']) delete h.backend.tables[k];
    h.backend.no069Columns = true;
    for (const body of [
      { action: 'coach_invite', password: PW, invites: [{ email: addr() }] },
      { action: 'coach_invites', password: PW },
      { action: 'coach_invite_revoke', password: PW, id: crypto.randomUUID() },
      { action: 'coach_invite_resend', password: PW, id: crypto.randomUUID() },
      { action: 'invite_info', invite: `hi_${'D'.repeat(43)}` },
      { action: 'invite_block', invite: `hi_${'D'.repeat(43)}` },
    ]) {
      const res = await h.call({ v: 2, ...body });
      assert.equal(res.status, 503, body.action);
      assert.equal(res.json.code, 'needs_069');
    }
    const res = await h.call({ action: 'signup', v: 2, course: A, invite: `hi_${'D'.repeat(43)}`, name: 'Ray', email: addr(), passcode: 'fake-pass-1', mode: 'solo', website: '' });
    assert.equal(res.status, 200);
    assert.equal(res.json.invite, 'not_used');
    assert.ok(h.logs.some(([, line]) => /069_course_access_invites\.sql/.test(line)));
  });
});

describe('the built invite pages', () => {
  test('/academy/join/ and /academy/join/stop/: the sign-up form with the address fixed, a confirm button, no inline script or style', async () => {
    const { buildOutputs } = await import('../build.mjs');
    const out = buildOutputs(REPO);
    const join = out.get('web/academy/join/index.html');
    const stop = out.get('web/academy/join/stop/index.html');
    assert.match(join, /data-page="join"/);
    assert.match(join, /<input id="join-email"[^>]*readonly/);
    for (const id of ['join-name', 'join-email', 'join-pass', 'join-mode']) assert.match(join, new RegExp(`<label for="${id}">`));
    assert.match(join, /<button class="btn btn--primary btn--block" type="submit">Join the course<\/button>/);
    assert.match(stop, /<button class="btn btn--primary" type="button" data-stop-confirm>Stop emails to my address<\/button>/);
    for (const page of [join, stop]) {
      // Only the shared head script every page has (allowed by its hash), no style attribute.
      const inline = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      assert.deepEqual(inline(page), inline(out.get('web/academy/coach/index.html')));
      assert.doesNotMatch(page, /\sstyle="/);
      assert.doesNotMatch(page.replace(/<script[\s\S]*?<\/script>/g, ''), /—|\s--\s|\b(refer|reward|earn|bonus)\b/i);
      assert.doesNotMatch(page, /type="checkbox"[^>]*checked/);
    }
    assert.ok(JSON.parse(fsRead('learn/courses.json')).reservedSlugs.includes('join'));
  });
});
