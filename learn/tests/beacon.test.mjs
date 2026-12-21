// netlify/functions/learn-beacon.js: the time beacon validates what it is
// sent, attaches a learner's email only when they opted in, forwards to
// Kohsi with the key and a requestId, and drops quietly when unconfigured.
// Kohsi is a stub; nothing leaves the machine.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';

const BEACON_FILE = path.join(REPO, 'netlify/functions/learn-beacon.js');
const KOHSI = 'https://kohsi.test';
const KEY = 'fake-hand-signup-key';
const CONFIGURED = { KOHSI_HAND_URL: KOHSI, HAND_SIGNUP_KEY: KEY };

// The fake backend (learner rows) with Kohsi stubbed on top of it.
function withBeacon(t, { env = CONFIGURED, kohsiStatus = 204 } = {}) {
  const h = setup({ env });
  const backendFetch = globalThis.fetch;
  const kohsi = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith(KOHSI)) {
      kohsi.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
      return new Response(null, { status: kohsiStatus });
    }
    return backendFetch(url, init);
  };
  const beacon = loadCjs(BEACON_FILE);
  beacon._internal.resetForTests();
  async function send(body, { headers = {}, raw } = {}) {
    const res = await beacon.handler({
      httpMethod: 'POST',
      headers: { 'x-nf-client-connection-ip': '203.0.113.9', 'content-type': 'application/json', ...headers },
      body: raw !== undefined ? raw : JSON.stringify(body),
    });
    return { status: res.statusCode, body: res.body };
  }
  t.after(() => h.restore());
  return { ...h, beacon, kohsi, send };
}

const now = () => new Date().toISOString();
const view = (page = '/academy/marketing-pro/seo/') => ({ kind: 'view', page, at: now(), lang: 'en' });
const time = (section, ms) => ({ kind: 'section_time', page: '/academy/marketing-pro/seo/', section, ms, at: now() });
const learnerEmail = () => `beacon-${Math.random().toString(36).slice(2, 8)}@handprotocol.org`;

describe('learn-beacon: validation', () => {
  test('keeps good events and drops the ones that do not fit', async (t) => {
    const h = withBeacon(t);
    const res = await h.send({
      events: [
        view(),
        time('seo-basics', 4200),
        time('seo-basics', 200),                 // under a second
        time('Bad Id!', 3000),                    // not a section id
        { kind: 'section_time', page: '/academy/x/', ms: 3000, at: now() }, // no section
        { kind: 'scroll', page: '/academy/x/', at: now() },                 // unknown kind
        { kind: 'view', page: 'https://evil.example/learn/', at: now() }, // not a Learn path
        { kind: 'view', page: '/academy/x/', at: '2001-01-01T00:00:00Z' },  // too old
        { kind: 'goal_done', page: '/academy/marketing-pro/seo/', at: now() },
        { kind: 'stuck', page: '/academy/marketing-pro/seo/', at: now(), lang: 'es' },
      ],
    });
    assert.equal(res.status, 204);
    assert.equal(h.kohsi.length, 1);
    const sent = h.kohsi[0].body;
    assert.deepEqual(sent.events.map((e) => e.kind), ['view', 'section_time', 'goal_done', 'stuck']);
    // Kohsi keeps a page under its first address, from before the move to /academy/ (December 2026).
    assert.deepEqual([...new Set(sent.events.map((e) => e.page))], ['/learn/marketing-pro/seo/']);
    assert.deepEqual(sent.events[1], { kind: 'section_time', page: '/learn/marketing-pro/seo/', section: 'seo-basics', ms: 4200, at: sent.events[1].at });
    assert.equal(sent.events[3].lang, 'es');
  });

  test('a tab left open from before the move still counts, under the same page', async (t) => {
    const h = withBeacon(t);
    assert.equal((await h.send({ events: [view('/learn/marketing-pro/seo/'), view()] })).status, 204);
    assert.deepEqual(h.kohsi[0].body.events.map((e) => e.page), ['/learn/marketing-pro/seo/', '/learn/marketing-pro/seo/']);
  });

  test('refuses a body that is too large, not JSON, too many events or the wrong types', async (t) => {
    const h = withBeacon(t);
    assert.equal((await h.send(null, { raw: 'x'.repeat(h.beacon._internal.MAX_BODY_BYTES + 1) })).status, 413);
    assert.equal((await h.send(null, { raw: '{not json' })).status, 400);
    assert.equal((await h.send({ events: Array.from({ length: 51 }, () => view()) })).status, 400);
    assert.equal((await h.send({ events: 'view' })).status, 400);
    assert.equal((await h.send({ events: [], optIn: 'yes' })).status, 400);
    assert.equal(h.kohsi.length, 0);
  });

  test('takes JSON from our own pages only', async (t) => {
    const h = withBeacon(t);
    assert.equal((await h.send({ events: [view()] }, { headers: { 'content-type': 'text/plain' } })).status, 415);
    assert.equal((await h.send({ events: [view()] }, { headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal(h.kohsi.length, 0);
  });

  test('only POST', async (t) => {
    const h = withBeacon(t);
    const res = await h.beacon.handler({ httpMethod: 'GET', headers: {}, body: '' });
    assert.equal(res.statusCode, 405);
  });

  test('crawlers, link previews and headless browsers are skipped, with the site visit beacon\'s own list', async (t) => {
    const h = withBeacon(t);
    const agents = [
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'facebookexternalhit/1.1',
      'Mozilla/5.0 (compatible; UptimeRobot/2.0)',
    ];
    for (const ua of agents) {
      assert.equal((await h.send({ events: [view()] }, { headers: { 'user-agent': ua } })).status, 204, ua);
    }
    assert.equal(h.kohsi.length, 0);
    // A person's browser still counts.
    const person = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    assert.equal((await h.send({ events: [view()] }, { headers: { 'user-agent': person } })).status, 204);
    assert.equal(h.kohsi.length, 1);
    // One list: the site's visit beacons and this one read the same pattern.
    const bots = loadCjs(path.join(REPO, 'netlify/functions/_bots.js'));
    for (const ua of agents) assert.ok(bots.isBot({ 'user-agent': ua }), ua);
    assert.equal(bots.isBot({ 'user-agent': person }), false);
    for (const f of ['visit.js', 'biz-visit.js', 'learn-beacon.js']) {
      const src = fs.readFileSync(path.join(REPO, 'netlify/functions', f), 'utf8');
      assert.match(src, /require\('\.\/_bots\.js'\)/, f);
      assert.doesNotMatch(src, /facebookexternalhit/, `${f} keeps no list of its own`);
    }
  });

  test('a beacon with nothing left to send reaches nobody', async (t) => {
    const h = withBeacon(t);
    assert.equal((await h.send({ events: [{ kind: 'nope', page: '/academy/', at: now() }] })).status, 204);
    assert.equal(h.kohsi.length, 0);
  });
});

describe('learn-beacon: forwarding to Kohsi', () => {
  test('posts to /v1/hand/events with the bearer key, a requestId and the surface', async (t) => {
    const h = withBeacon(t);
    await h.send({ events: [view()] });
    await h.send({ events: [view()] });
    const [a, b] = h.kohsi;
    assert.equal(a.url, `${KOHSI}/v1/hand/events`);
    assert.equal(a.headers.Authorization, `Bearer ${KEY}`);
    assert.equal(a.body.surface, 'hand-site');
    assert.match(a.body.requestId, /^[0-9a-f-]{36}$/);
    assert.notEqual(a.body.requestId, b.body.requestId);
  });

  test('a Kohsi error is a 502 (the page can say the choice was not saved)', async (t) => {
    const h = withBeacon(t, { kohsiStatus: 500 });
    const res = await h.send({ events: [view()] });
    assert.equal(res.status, 502);
    assert.ok(h.logs.some(([, line]) => /Kohsi answered 500/.test(line)));
  });

  test('carries an opaque daily visitor value that fits Kohsi\'s pattern and holds no IP', async (t) => {
    const h = withBeacon(t);
    await h.send({ events: [view()] });
    await h.send({ events: [view()] });
    await h.send({ events: [view()] }, { headers: { 'x-nf-client-connection-ip': '198.51.100.7' } });
    const [a, b, c] = h.kohsi.map((k) => k.body.visitor);
    assert.match(a, /^[A-Za-z0-9_-]{8,64}$/);
    assert.equal(a, b, 'same network and browser, same day: same value');
    assert.notEqual(a, c, 'another network: another value');
    assert.ok(!JSON.stringify(h.kohsi[0].body).includes('203.0.113.9'));
    const { visitorFor } = h.beacon._internal;
    const today = visitorFor('203.0.113.9', '', KEY, new Date('2026-12-11T12:00:00Z'));
    const tomorrow = visitorFor('203.0.113.9', '', KEY, new Date('2026-12-12T12:00:00Z'));
    assert.notEqual(today, tomorrow, 'the value changes every UTC day');
  });

  test('a 200 from Kohsi counts as stored', async (t) => {
    const h = withBeacon(t, { kohsiStatus: 200 });
    assert.equal((await h.send({ events: [view()] })).status, 204);
  });
});

describe('learn-beacon: email only with the opt-in', () => {
  test('anonymous: no token, no email, no lasting id (only the daily one-way visitor value)', async (t) => {
    const h = withBeacon(t);
    await h.send({ events: [view()] });
    const sent = h.kohsi[0].body;
    assert.deepEqual(Object.keys(sent).sort(), ['events', 'requestId', 'surface', 'visitor']);
  });

  test('a signed-in learner who did not opt in: no email, even with a token', async (t) => {
    const h = withBeacon(t);
    const { token } = await h.signup({ email: learnerEmail() });
    await h.send({ events: [view()], token });
    await h.send({ events: [view()], token, share: false });
    assert.equal(h.kohsi.length, 2);
    for (const k of h.kohsi) assert.equal(k.body.email, undefined);
  });

  test('a learner who opted in: their email goes with the events', async (t) => {
    const h = withBeacon(t);
    const email = learnerEmail();
    const { token } = await h.signup({ email });
    await h.send({ events: [time('seo-basics', 5000)], token, share: true });
    assert.equal(h.kohsi[0].body.email, email);
    assert.equal(h.kohsi[0].body.optIn, undefined, 'optIn is sent only when the choice changes');
  });

  test('a change of choice sends optIn with the email, with or without events', async (t) => {
    const h = withBeacon(t);
    const email = learnerEmail();
    const { token } = await h.signup({ email });
    assert.equal((await h.send({ events: [], token, optIn: true })).status, 204);
    assert.equal((await h.send({ events: [], token, optIn: false })).status, 204);
    assert.deepEqual(h.kohsi.map((k) => [k.body.email, k.body.optIn, k.body.events.length]), [[email, true, 0], [email, false, 0]]);
  });

  // The crawler list matches by name, and real browsers can carry one of its
  // words: a Cubot phone ("bot"), Pinterest's in-app browser. Their page views
  // stay out of the numbers, but turning sharing off must still reach Kohsi.
  const NAMED_LIKE_A_CRAWLER = [
    'Mozilla/5.0 (Linux; Android 13; CUBOT KINGKONG 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [Pinterest/iOS]',
  ];

  test('a change of choice gets through whatever the browser calls itself, so anyone can turn sharing off', async (t) => {
    const h = withBeacon(t);
    const email = learnerEmail();
    const { token } = await h.signup({ email });
    for (const ua of NAMED_LIKE_A_CRAWLER) {
      const res = await h.send({ events: [view()], token, share: true, optIn: false }, { headers: { 'user-agent': ua } });
      assert.equal(res.status, 204, ua);
    }
    // The choice arrived with the learner's email. The page view did not, and no visit is counted.
    assert.deepEqual(
      h.kohsi.map((k) => [k.body.email, k.body.optIn, k.body.events.length, k.body.visitor]),
      [[email, false, 0, undefined], [email, false, 0, undefined]],
    );
    // Without a change of choice the same browsers are still left out, opted in or not.
    assert.equal((await h.send({ events: [view()], token, share: true }, { headers: { 'user-agent': NAMED_LIKE_A_CRAWLER[0] } })).status, 204);
    // A choice that cannot name its learner has nothing to store.
    assert.equal((await h.send({ events: [view()], optIn: false }, { headers: { 'user-agent': NAMED_LIKE_A_CRAWLER[0] } })).status, 204);
    // "optIn" as a word in a page path is not a change of choice.
    assert.equal((await h.send({ events: [view('/academy/"optIn"/')] }, { headers: { 'user-agent': NAMED_LIKE_A_CRAWLER[0] } })).status, 204);
    assert.equal(h.kohsi.length, 2);
  });

  test('from such a browser too, a choice Kohsi did not store is a 502, so the page can say it was not saved', async (t) => {
    const h = withBeacon(t, { kohsiStatus: 500 });
    const { token } = await h.signup({ email: learnerEmail() });
    const res = await h.send({ events: [], token, optIn: false }, { headers: { 'user-agent': NAMED_LIKE_A_CRAWLER[0] } });
    assert.equal(res.status, 502);
    assert.equal(h.kohsi.length, 1);
  });

  test('a bad or forged token: anonymous, never someone else\'s email', async (t) => {
    const h = withBeacon(t);
    const { token } = await h.signup({ email: learnerEmail() });
    const forged = `${token.slice(0, -4)}AAAA`;
    await h.send({ events: [view()], token: forged, share: true });
    await h.send({ events: [view()], token: 'nonsense', share: true });
    assert.equal(h.kohsi.length, 2);
    for (const k of h.kohsi) assert.equal(k.body.email, undefined);
    // A choice that cannot name its learner stores nothing.
    await h.send({ events: [], token: 'nonsense', optIn: true });
    assert.equal(h.kohsi.length, 2);
  });

  test('a session ended by "sign out on every device": anonymous', async (t) => {
    const h = withBeacon(t);
    const { token, learner } = await h.signup({ email: learnerEmail() });
    h.backend.tables.course_learners.find((r) => r.id === learner.id).session_version = 5;
    await h.send({ events: [view()], token, share: true });
    assert.equal(h.kohsi[0].body.email, undefined);
  });
});

describe('learn-beacon: unconfigured', () => {
  for (const [name, env] of [
    ['KOHSI_HAND_URL unset', { KOHSI_HAND_URL: undefined, HAND_SIGNUP_KEY: KEY }],
    ['HAND_SIGNUP_KEY unset', { KOHSI_HAND_URL: KOHSI, HAND_SIGNUP_KEY: undefined }],
  ]) {
    test(`${name}: every beacon is dropped with a 204, logged once`, async (t) => {
      const h = withBeacon(t, { env });
      const { token } = await h.signup({ email: learnerEmail() });
      assert.equal((await h.send({ events: [view()] })).status, 204);
      assert.equal((await h.send({ events: [view()], token, share: true })).status, 204);
      assert.equal((await h.send({ events: [], token, optIn: true })).status, 204);
      assert.equal(h.kohsi.length, 0);
      assert.equal(h.logs.filter(([, line]) => /learn-beacon: KOHSI_HAND_URL or HAND_SIGNUP_KEY is not set/.test(line)).length, 1);
    });
  }
});

describe('learn-beacon: limits', () => {
  test('a network sending too many beacons is told to stop', async (t) => {
    const h = withBeacon(t);
    const { max } = h.beacon._internal.RATE;
    for (let i = 0; i < max; i += 1) await h.send({ events: [] });
    assert.equal((await h.send({ events: [] })).status, 429);
  });
});
