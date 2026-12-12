// M4: the Kohsi door. A HAND team member asks Kohsi to invite someone; after
// a person taps once, Kohsi's server posts kohsi_invite with its key. Server
// to server only: a key in a header, no Origin, no CORS allowance. The answer
// is one plain sentence Kohsi says back; a block reads as plain "not sent".

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { A, B, gatedRegistry, withGatedApi } from './helpers/gated-registry.mjs';

const KEY = 'fake-kohsi-key-0123456789abcdef';
const addr = (tag = 'kohsi') => `${tag}-${crypto.randomUUID().slice(0, 8)}@handprotocol.org`;
const REG = gatedRegistry();
const titleOf = (key) => REG.courses.find((c) => c.key === key).title;
const rows = (h) => h.backend.tables.course_invites;

function door(h, body, { key = KEY, headers = {}, ip } = {}) {
  return h.call(
    { action: 'kohsi_invite', v: 2, inviter: 'Maria', ...body },
    { headers: { ...(key === null ? {} : { 'x-learn-kohsi-key': key }), ...headers }, ...(ip ? { ip } : {}) }
  );
}
const api = (t, env = {}) => withGatedApi(t, { env: { LEARN_KOHSI_KEY: KEY, ...env } });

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

describe('kohsi_invite: the key', () => {
  test('LEARN_KOHSI_KEY unset: 503 not configured, nothing made or sent', async (t) => {
    const h = api(t, { LEARN_KOHSI_KEY: undefined });
    const res = await door(h, { email: addr() });
    assert.equal(res.status, 503);
    assert.equal(res.json.code, 'kohsi_not_configured');
    assert.equal((rows(h) || []).length, 0);
    assert.equal(h.backend.emails.length, 0);
  });

  test('a wrong or missing key: 401, nothing made, and the wrong try is counted per network', async (t) => {
    const h = api(t);
    const wrong = await door(h, { email: addr() }, { key: 'nope' });
    assert.equal(wrong.status, 401);
    const none = await door(h, { email: addr() }, { key: null });
    assert.equal(none.status, 401);
    assert.equal((rows(h) || []).length, 0);
    assert.equal(h.backend.emails.length, 0);
    assert.equal(h.backend.rateCalls.filter((c) => c.bucket === 'learn:kohsi:wrong').length, 2);
  });

  test('past 5 wrong keys an hour from one network, even the right key waits; another network does not', async (t) => {
    const h = api(t);
    for (let i = 0; i < 5; i++) assert.equal((await door(h, { email: addr() }, { key: `wrong-${i}` })).status, 401);
    const locked = await door(h, { email: addr() });
    assert.equal(locked.status, 429);
    assert.ok(locked.headers['Retry-After']);
    assert.equal((await door(h, { email: addr() }, { ip: '198.51.100.9' })).status, 200);
  });

  test('the wrong-key counter unreachable: refused (fail closed)', async (t) => {
    const h = api(t);
    h.backend.rateCount = () => 'error';
    assert.equal((await door(h, { email: addr() })).status, 503);
    assert.equal((rows(h) || []).length, 0);
  });

  test('a right key never takes from the wrong-key counter', async (t) => {
    const h = api(t);
    assert.equal((await door(h, { email: addr() })).status, 200);
    assert.equal(h.backend.rateCalls.filter((c) => c.bucket === 'learn:kohsi:wrong').length, 0);
  });
});

describe('kohsi_invite: not from a browser', () => {
  test('any Origin header is refused, even our own site', async (t) => {
    const h = api(t);
    for (const origin of ['https://evil.example', 'https://handprotocol.org']) {
      const res = await door(h, { email: addr() }, { headers: { origin } });
      assert.equal(res.status, 403);
    }
    assert.equal((rows(h) || []).length, 0);
  });

  test('JSON only, and no CORS allowance in the answer', async (t) => {
    const h = api(t);
    const res = await door(h, { email: addr() }, { headers: { 'content-type': 'text/plain' } });
    assert.equal(res.status, 415);
    const ok = await door(h, { email: addr() });
    assert.ok(!Object.keys(ok.headers).some((k) => /^access-control-/i.test(k)));
  });
});

describe('kohsi_invite: statuses and the sentence Kohsi says', () => {
  test('sent: the default course, invited_by kohsi, the inviter first name only', async (t) => {
    const h = api(t);
    const to = addr();
    const res = await door(h, { email: to, name: 'Tom Jones', inviter: '  Maria <b>Lopez</b> ' });
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'sent');
    assert.equal(res.json.message, `Sent. ${to} has an invite to "${titleOf(REG.defaultCourse)}". The link works for 14 days.`);
    const row = rows(h)[0];
    assert.equal(row.invited_by, 'kohsi');
    assert.equal(row.course_key, REG.defaultCourse);
    assert.equal(row.inviter_label, 'Maria');
    const mail = h.backend.emails.find((m) => m.to === to);
    assert.match(mail.text, /^Hi Tom,/);
    assert.match(mail.text, /Maria/);
    assert.doesNotMatch(mail.text, /Lopez|<b>/);
    assert.doesNotMatch(JSON.stringify(res.json), /hi_[A-Za-z0-9_-]{43}/, 'Kohsi never sees the token');
  });

  test('an inviter longer than 40 letters is cut; no inviter reads as HAND', async (t) => {
    const h = api(t);
    await door(h, { email: addr(), inviter: 'M'.repeat(60) });
    assert.equal(rows(h)[0].inviter_label, 'M'.repeat(40));
    const to = addr();
    await door(h, { email: to, inviter: '<>' });
    assert.equal(rows(h).find((r) => r.email === to).inviter_label, null);
  });

  test('a named course, and a clear for a course that has requires', async (t) => {
    const h = api(t);
    const to = addr();
    const res = await door(h, { email: to, course: A, clear: B });
    assert.equal(res.json.status, 'sent');
    assert.deepEqual(rows(h)[0].clears, [B]);
    assert.equal(rows(h)[0].course_key, A);
  });

  test('clear refused for a course without requires, and for an unknown one; nothing made', async (t) => {
    const h = api(t);
    for (const clear of [A, 'no-such-course', 7]) {
      const res = await door(h, { email: addr(), clear });
      assert.equal(res.status, 400);
      assert.match(res.json.error, /needs another course first/);
    }
    assert.equal((rows(h) || []).length, 0);
  });

  test('an unknown course is refused', async (t) => {
    const h = api(t);
    assert.equal((await door(h, { email: addr(), course: 'no-such-course' })).status, 400);
  });

  test('invalid: a plain sentence, nothing sent', async (t) => {
    const h = api(t);
    const res = await door(h, { email: 'not-an-address' });
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'invalid');
    assert.match(res.json.message, /does not look like an email address/);
    assert.equal(h.backend.emails.length, 0);
    assert.equal((await door(h, {})).status, 400, 'no email at all');
  });

  test('already_learner: may be said, with or without a clearance', async (t) => {
    const h = api(t);
    const to = addr();
    await h.signup({ email: to, v: 2 });
    const plain = await door(h, { email: to, course: A });
    assert.equal(plain.json.status, 'already_learner');
    assert.match(plain.json.message, /already has a Learn with HAND account, so they can sign in/);
    const cleared = await door(h, { email: to, course: A, clear: B });
    assert.equal(cleared.json.status, 'already_learner');
    assert.match(cleared.json.message, new RegExp(`"${titleOf(B)}" is open for them now`));
  });

  test('not_sent recent: says HAND waits', async (t) => {
    const h = api(t);
    const to = addr();
    await door(h, { email: to });
    const again = await door(h, { email: to });
    assert.equal(again.json.status, 'not_sent');
    assert.match(again.json.message, /^Not sent\. .* had a HAND invite in the last 30 days/);
  });

  test('not_sent daily cap and email not set up', async (t) => {
    const h = api(t, { LEARN_INVITE_DAILY_CAP: '0' });
    countingRate(h);
    const capped = await door(h, { email: addr() });
    assert.equal(capped.json.status, 'not_sent');
    assert.match(capped.json.message, /Try again tomorrow/);
    const h2 = api(t, { RESEND_API_KEY: undefined });
    const off = await door(h2, { email: addr() });
    assert.equal(off.json.status, 'not_sent');
    assert.equal(off.json.message, 'Not sent. Email from Learn with HAND is not set up yet.');
  });

  test('a blocked address reads as plain "not sent", never a block', async (t) => {
    const h = api(t);
    const to = addr();
    await door(h, { email: to });
    const token = /\?i=(hi_[A-Za-z0-9_-]{43})/.exec(h.backend.emails.find((m) => m.to === to).text)[1];
    await h.call({ action: 'invite_block', invite: token });
    const res = await door(h, { email: to });
    assert.equal(res.json.status, 'not_sent');
    assert.equal(res.json.message, `Not sent. Learn with HAND did not send an invite to ${to}.`);
    assert.doesNotMatch(res.json.message, /block|asked|stop|do not email/i);
  });

  test('every sentence is plain: no dashes, no forbidden words', async (t) => {
    const h = api(t, { LEARN_INVITE_DAILY_CAP: '1' });
    countingRate(h);
    const seen = [];
    const a = addr();
    seen.push((await door(h, { email: a })).json.message);
    seen.push((await door(h, { email: a })).json.message);
    seen.push((await door(h, { email: addr() })).json.message);
    seen.push((await door(h, { email: 'x' })).json.message);
    for (const m of seen) assert.doesNotMatch(m, /—|--|\b(refer|referral|reward|earn|bonus)/i);
  });
});

describe('kohsi_invite: its own rate limit', () => {
  test('30 an hour for the whole site, fail closed, on top of the invite budget', async (t) => {
    const h = api(t, { LEARN_INVITE_DAILY_CAP: '0' });
    countingRate(h);
    for (let i = 0; i < 30; i++) assert.equal((await door(h, { email: addr() })).status, 200);
    const over = await door(h, { email: addr() });
    assert.equal(over.status, 429);
    const h2 = api(t);
    h2.backend.rate = (bucket) => (bucket === 'learn:kohsi:send' ? 'error' : true);
    assert.equal((await door(h2, { email: addr() })).status, 503);
  });
});
