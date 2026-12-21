// Tests for netlify/functions/start-signup.js. Run: node --test netlify/tests/
// fetch is mocked: Supabase (rate limits + Learn accounts), Kohsi, Resend, Telegram.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadCjs } from '../../learn/tests/helpers/load-cjs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const ENV = {
  START_SUBMIT_ENABLED: 'true',
  KOHSI_HAND_URL: 'https://kohsi.test',
  HAND_SIGNUP_KEY: 'test-signup-key',
  SUPABASE_URL: 'https://sb.test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  RESEND_API_KEY: 're_test',
  EMAIL_FROM: 'HAND <team@handprotocol.org>',
  TELEGRAM_BOT_TOKEN: 'tg-token',
  FORUM_GROUP_ID: '-100',
  ALERTS_TOPIC_ID: '1',
  PEOPLE_TOPIC_ID: '53718',
};

const modules = new Map();
const { handler, _internal } = loadCjs(path.join(ROOT, 'netlify/functions/start-signup.js'), modules);
const learnApi = loadCjs(path.join(ROOT, 'netlify/functions/learn-api.js'), modules);

let calls;
let world;
const realFetch = global.fetch;
const savedEnv = {};

function respond(status, body) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// A tiny in-memory world behind the mocked fetch.
function freshWorld() {
  return {
    learners: [],
    rate: new Map(),
    kohsi: { mode: 'ok', results: new Map() },
  };
}

async function mockFetch(url, init = {}) {
  const u = String(url);
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ url: u, method: init.method || 'GET', body, headers: init.headers || {} });

  if (u.endsWith('/rest/v1/rpc/rate_take')) {
    const key = `${body.p_bucket}|${body.p_key}`;
    const n = (world.rate.get(key) || 0) + 1;
    if (world.rateDown) return respond(500, {});
    if (n <= body.p_limit) world.rate.set(key, n);
    return respond(200, n <= body.p_limit);
  }
  if (u.endsWith('/rest/v1/rpc/rate_count')) {
    return respond(200, world.rate.get(`${body.p_bucket}|${body.p_key}`) || 0);
  }
  if (u.includes('/rest/v1/course_learners')) {
    if ((init.method || 'GET') === 'GET') {
      const email = decodeURIComponent(u.match(/email=eq\.([^&]+)/)[1]);
      return respond(200, world.learners.filter((l) => l.email === email));
    }
    if (init.method === 'POST') {
      const row = { id: `00000000-0000-4000-9000-${String(world.learners.length + 1).padStart(12, '0')}`, created_at: new Date().toISOString(), graduated_at: null, ...body };
      world.learners.push(row);
      return respond(201, [row]);
    }
    return new Response(null, { status: 204 });
  }
  if (u.includes('/rest/v1/course_events') || u.includes('/rest/v1/course_enrollments')) return new Response(null, { status: 201 });
  if (u.includes('/rest/v1/course_')) return respond(200, []);
  if (u.startsWith('https://kohsi.test/')) {
    if (world.kohsi.mode === 'down') throw new TypeError('fetch failed');
    if (world.kohsi.mode === '503') return respond(503, { ok: false });
    if (world.kohsi.mode === '401') return respond(401, { ok: false });
    if (world.kohsi.mode === '400') return respond(400, { ok: false, error: 'invalid', field: 'business.city' });
    const prior = world.kohsi.results.get(body.requestId);
    if (prior) return respond(200, prior);
    const result = {
      ok: true,
      personId: 'p-1',
      signups: body.kinds.map((kind, i) => ({ id: `s-${i}`, kind, ...(kind === 'website_build' ? { replyBy: '2026-12-18' } : {}) })),
    };
    world.kohsi.results.set(body.requestId, result);
    return respond(200, result);
  }
  if (u === 'https://api.resend.com/emails') return respond(200, { id: 'e-1' });
  if (u.startsWith('https://api.telegram.org/')) return respond(200, { ok: true });
  throw new Error(`unexpected fetch ${u}`);
}

const kohsiCalls = () => calls.filter((c) => c.url.startsWith('https://kohsi.test/'));
const emailCalls = () => calls.filter((c) => c.url === 'https://api.resend.com/emails');
const telegramCalls = () => calls.filter((c) => c.url.startsWith('https://api.telegram.org/'));

let n = 0;
function form(overrides = {}) {
  n += 1;
  return {
    path: 'learn',
    name: 'Sam Rivera',
    email: 'start-test@handprotocol.org',
    passcode: 'maple-otter-ladder',
    asBusiness: false,
    requestId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    ...overrides,
  };
}

const BUSINESS = {
  name: 'Corner Tacos',
  city: 'Austin',
  website: '',
  line: 'Tacos from a truck on the east side.',
  helpsWith: ['get_found', 'take_bookings'],
  ownsDomain: 'not_sure',
  hasPhotos: true,
  phone: '+1 512 555 0100',
};

function post(body, headers = {}) {
  return handler({
    httpMethod: 'POST',
    headers: { 'content-type': 'application/json', 'x-nf-client-connection-ip': '203.0.113.7', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const parse = (res) => JSON.parse(res.body);

beforeEach(() => {
  calls = [];
  world = freshWorld();
  global.fetch = mockFetch;
  for (const [k, v] of Object.entries(ENV)) {
    savedEnv[k] = process.env[k];
    process.env[k] = v;
  }
});

afterEach(() => {
  global.fetch = realFetch;
  for (const k of Object.keys(ENV)) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

// ---------------------------------------------------------------- the gate --

test('preview flag off: 503 "preview: not saved" and nothing is called', async () => {
  delete process.env.START_SUBMIT_ENABLED;
  const res = await post(form());
  assert.equal(res.statusCode, 503);
  assert.equal(parse(res).message, 'preview: not saved');
  assert.equal(calls.length, 0);

  process.env.START_SUBMIT_ENABLED = 'yes';
  const res2 = await post(form());
  assert.equal(res2.statusCode, 503);
  assert.equal(calls.length, 0);
});

test('GET is refused', async () => {
  const res = await handler({ httpMethod: 'GET', headers: {} });
  assert.equal(res.statusCode, 405);
});

test('bad JSON is a 400', async () => {
  const res = await post('{nope');
  assert.equal(res.statusCode, 400);
});

// --------------------------------------------------------------- validation --

test('validation: missing or bad fields name the field and call nothing', async () => {
  const cases = [
    [{ path: 'nope' }, 'path'],
    [{ name: '' }, 'name'],
    [{ name: 'x'.repeat(81) }, 'name'],
    [{ email: 'not-an-email' }, 'email'],
    [{ passcode: '123' }, 'passcode'],
    [{ passcode: 'password1' }, 'passcode'],
    [{ passcode: 'm'.repeat(129) }, 'passcode'],
    [{ email: 'a<someone@example.com>' }, 'email'],
    [{ requestId: 'short' }, 'requestId'],
    [{ path: 'business', business: { ...BUSINESS, name: '' } }, 'business.name'],
    [{ path: 'business', business: { ...BUSINESS, city: '' } }, 'business.city'],
    [{ path: 'business', business: { ...BUSINESS, line: '' } }, 'business.line'],
    [{ path: 'business', business: { ...BUSINESS, helpsWith: ['world_domination'] } }, 'business.helpsWith'],
    [{ path: 'business', business: { ...BUSINESS, ownsDomain: 'maybe' } }, 'business.ownsDomain'],
    [{ path: 'business', business: { ...BUSINESS, hasPhotos: 'yes' } }, 'business.hasPhotos'],
    [{ path: 'business', business: { ...BUSINESS, phone: 'call me' } }, 'business.phone'],
    [{ path: 'event', question: 'q'.repeat(2001) }, 'question'],
    [{ path: 'event', timezone: 'Mars/Olympus Mons; drop' }, 'timezone'],
  ];
  for (const [overrides, field] of cases) {
    calls = [];
    const res = await post(form(overrides));
    assert.equal(res.statusCode, 400, `expected 400 for ${field}`);
    assert.equal(parse(res).field, field);
    assert.equal(calls.length, 0, `no calls for ${field}`);
  }
});

test('event path needs no passcode and opens no Learn account', async () => {
  const res = await post(form({ path: 'event', passcode: undefined, timezone: 'America/Chicago', question: 'Can I join late?' }));
  assert.equal(res.statusCode, 200);
  const out = parse(res);
  assert.deepEqual(out.kinds, ['event']);
  assert.equal(out.learn, null);
  assert.equal(world.learners.length, 0);
  const sent = kohsiCalls()[0].body;
  assert.equal(sent.timezone, 'America/Chicago');
  assert.equal(sent.question, 'Can I join late?');
  assert.equal(sent.passcode, undefined);
});

test('asking for a website opens no course account and needs no passcode; the need and the give-back are kept', async () => {
  const need = 'People cannot find us.\nWe sell on Sundays.';
  const res = await post(form({ path: 'business', passcode: undefined, business: BUSINESS, question: need, giveBack: 'Tacos for a meeting' }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(parse(res).kinds, ['website_build']);
  assert.equal(parse(res).learn, null);
  assert.equal(world.learners.length, 0);
  const sent = kohsiCalls()[0].body;
  assert.equal(sent.question, need);
  assert.equal(sent.giveBack, 'Tacos for a meeting');
  assert.doesNotMatch(emailCalls()[0].body.text, /Academy|Sundays|Tacos/);
  assert.doesNotMatch(telegramCalls()[0].body.text, /Sundays|for a meeting/);
});

test('the course box counts only as true, never as a truthy string', async () => {
  const res = await post(form({ path: 'business', business: BUSINESS, wantsCourse: 'true' }));
  assert.deepEqual(parse(res).kinds, ['website_build']);
  assert.equal(world.learners.length, 0);
});

test('an offer is a kind of its own: no account, no passcode, its words kept', async () => {
  const res = await post(form({ path: 'offer', passcode: undefined, question: 'Carpentry on weekends' }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(parse(res).kinds, ['offer']);
  assert.equal(world.learners.length, 0);
  assert.equal(kohsiCalls()[0].body.question, 'Carpentry on weekends');
  assert.match(emailCalls()[0].body.text, /You'll hear back by email/);
  assert.match(telegramCalls()[0].body.text, /offer of a skill/);
  assert.equal(telegramCalls()[0].body.message_thread_id, 53718);
  assert.equal(parse(await post(form({ path: 'offer', question: '' }))).field, 'question');
  assert.equal(parse(await post(form({ path: 'business', business: BUSINESS, giveBack: 'x'.repeat(301) }))).field, 'giveBack');
});

test('journey data: the website path asks no passcode unless the course box is ticked', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'web/start/journey.js'), 'utf8'), sandbox);
  const { nodes, edges } = sandbox.window.HAND_JOURNEY;
  const matches = (when, a) => [when].flat().every((one) => !one || a[one.field] === one.value);
  const route = (a) => {
    const ids = [];
    for (let id = 'intent'; id && ids.length < 60; id = edges.find((e) => e.from === id && matches(e.when, a))?.to) ids.push(id);
    return ids;
  };
  const asksPasscode = (ids) => ids.some((id) => (nodes.find((node) => node.id === id).fields || []).some((field) => field.key === 'passcode'));
  const plain = route({ intent: 'business' });
  assert.ok(plain.includes('biz_contact') && plain.includes('biz_more') && plain.includes('signup_review'));
  assert.equal(asksPasscode(plain), false);
  assert.equal(asksPasscode(route({ intent: 'business', wants_course: true })), true);
  assert.equal(asksPasscode(route({ intent: 'learn', learn_as: 'self' })), true);
});

// ---------------------------------------------------------------- honeypot --

test('honeypot filled: quiet fake ok, nothing saved or sent', async () => {
  const res = await post(form({ website: 'http://spam.example' }));
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).ok, true);
  assert.equal(calls.length, 0);
  assert.equal(world.learners.length, 0);
});

// ----------------------------------------------------------------- consent --

test('consent is false by default: no updates, no event, no website unless chosen', async () => {
  const res = await post(form({ asBusiness: true, business: { name: 'Corner Tacos', city: 'Austin' } }));
  assert.equal(res.statusCode, 200);
  const sent = kohsiCalls()[0].body;
  assert.equal(sent.updatesOptIn, false);
  assert.equal('consentAt' in sent, false);
  assert.deepEqual(sent.kinds, ['course']);
});

test('updates opt-in carries a consentAt timestamp; truthy strings do not count', async () => {
  await post(form({ updatesOptIn: 'true', wantsEvent: 'yes' }));
  let sent = kohsiCalls()[0].body;
  assert.equal(sent.updatesOptIn, false);
  assert.deepEqual(sent.kinds, ['course']);

  calls = [];
  await post(form({ updatesOptIn: true, wantsEvent: true }));
  sent = kohsiCalls()[0].body;
  assert.equal(sent.updatesOptIn, true);
  assert.ok(!Number.isNaN(Date.parse(sent.consentAt)));
  assert.deepEqual(sent.kinds, ['course', 'event']);
});

test('journey data: every consent or opt-in box starts unticked', () => {
  const src = fs.readFileSync(path.join(ROOT, 'web/start/journey.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(src, sandbox);
  const fields = sandbox.window.HAND_JOURNEY.nodes.flatMap((node) => node.fields || []);
  const checks = fields.filter((f) => f.input === 'check');
  assert.ok(checks.length >= 4, 'expected the new boxes to exist');
  for (const f of checks) {
    assert.ok(!f.default && !f.checked, `${f.key} must start unticked`);
  }
  for (const key of ['wants_course', 'wants_website', 'wants_event', 'updates_opt_in', 'privacy_ack']) {
    assert.ok(checks.some((f) => f.key === key), `missing box ${key}`);
  }
});

// ------------------------------------------------------------ happy paths --

test('business path with the course ticked: course + website build saved, receipt, People alert', async () => {
  const res = await post(form({ path: 'business', business: BUSINESS, wantsCourse: true, wantsEvent: true, howHeard: 'A friend' }));
  assert.equal(res.statusCode, 200);
  const out = parse(res);
  assert.equal(out.ok, true);
  assert.deepEqual(out.kinds, ['course', 'website_build', 'event']);
  assert.equal(out.learn.status, 'created');
  assert.equal(out.learn.course, _internal.START_COURSE);
  assert.ok(out.learn.token);
  assert.equal(out.learn.learner.passcode_hash, undefined);
  assert.equal(out.receiptSent, true);
  assert.equal(out.signups.find((s) => s.kind === 'website_build').replyBy, '2026-12-18');

  const k = kohsiCalls()[0];
  assert.equal(k.url, 'https://kohsi.test/v1/hand/signup');
  assert.equal(k.headers.Authorization, 'Bearer test-signup-key');
  assert.equal(k.body.source, 'start');
  assert.equal(k.body.business.ownsDomain, 'not_sure');
  assert.equal(k.body.howHeard, 'A friend');
  assert.equal(k.body.passcode, undefined, 'the passcode never goes to Kohsi');

  // The Learn account is opened before the save.
  const learnIdx = calls.findIndex((c) => c.url.includes('/course_learners') && c.method === 'POST');
  const kohsiIdx = calls.findIndex((c) => c.url.startsWith('https://kohsi.test/'));
  assert.ok(learnIdx >= 0 && learnIdx < kohsiIdx);
  assert.match(world.learners[0].passcode_hash, /^s2\$/);

  const mail = emailCalls();
  assert.equal(mail.length, 1);
  assert.equal(mail[0].body.to, 'start-test@handprotocol.org');
  assert.match(mail[0].body.text, /Friday, December 18/);
  assert.match(mail[0].body.text, /handprotocol\.org\/academy\//);
  assert.match(mail[0].body.text, /Date coming soon: we'll email you the time and link\./);

  const tg = telegramCalls();
  assert.equal(tg.length, 1);
  assert.equal(tg[0].body.message_thread_id, 53718);
  assert.match(tg[0].body.text, /Sam/);
  assert.match(tg[0].body.text, /Corner Tacos/);
});

test('Telegram never carries the email or the phone', async () => {
  await post(form({ path: 'business', business: BUSINESS }));
  // and the failure alert too
  world.kohsi.mode = 'down';
  await post(form({ path: 'business', business: BUSINESS, email: 'other-test@handprotocol.org' }));
  const texts = telegramCalls().map((c) => c.body.text);
  assert.equal(texts.length, 2);
  for (const t of texts) {
    assert.doesNotMatch(t, /start-test|other-test/, 'no person email');
    assert.doesNotMatch(t, /555/);
    assert.doesNotMatch(t, /Rivera/, 'first name only');
  }
});

test('existing Learn account with another passcode: no error, says so, carries on', async () => {
  world.learners.push({ id: 9, name: 'Sam', email: 'start-test@handprotocol.org', passcode_hash: 's2$00$00', mode: 'solo' });
  const res = await post(form({ wantsEvent: true }));
  assert.equal(res.statusCode, 200);
  const out = parse(res);
  assert.equal(out.learn.status, 'exists');
  assert.equal(out.learn.token, undefined);
  assert.deepEqual(out.kinds, ['course', 'event']);
  assert.equal(world.learners.length, 1);
  assert.match(emailCalls()[0].body.text, /You already have a HAND Academy account\. Sign in at https:\/\/handprotocol\.org\/academy\//);
});

// The Learn page's own limits hold at this door too: it must not be a way to guess passcodes.
test('a wrong passcode here counts as a wrong sign-in; past the limit even the right one is not tried', async () => {
  const made = parse(await post(form()));
  assert.equal(made.learn.status, 'created');
  for (let i = 0; i < 8; i += 1) {
    // Sign-in and /start share the count: four tries at each door.
    if (i % 2) {
      const res = await learnApi.handler({ httpMethod: 'POST', headers: { 'content-type': 'application/json', 'x-nf-client-connection-ip': '203.0.113.7' }, body: JSON.stringify({ action: 'login', email: 'start-test@handprotocol.org', passcode: `wrong-guess-${i}` }) });
      assert.equal(res.statusCode, 401);
    } else {
      assert.equal(parse(await post(form({ passcode: `wrong-guess-${i}-otter` }))).learn.status, 'exists');
    }
  }
  const reads = calls.length;
  const out = parse(await post(form()));
  assert.equal(out.learn.status, 'exists', 'the right passcode gets the same answer');
  assert.equal(out.learn.token, undefined);
  assert.ok(!calls.slice(reads).some((c) => c.url.includes('course_learners') && c.url.includes('select=*')), 'the passcode is not looked at');
});

test('the new account is enrolled in the live default course', async () => {
  await post(form());
  const enroll = calls.find((c) => c.url.includes('/course_enrollments') && c.method === 'POST');
  assert.equal(enroll.body.course_key, _internal.START_COURSE);
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'learn/courses.json'), 'utf8'));
  assert.equal(registry.courses.find((c) => c.key === _internal.START_COURSE).status, 'live');
});

test('the sign-up counter down: no account, not saved, the team hears', async () => {
  world.rateDown = true;
  const res = await post(form());
  assert.equal(res.statusCode, 502);
  assert.equal(world.learners.length, 0);
  assert.equal(kohsiCalls().length, 0);
  assert.equal(telegramCalls().length, 1);
});

test('posts from another site, or not JSON, are refused before anything is called', async () => {
  for (const [headers, status] of [[{ origin: 'https://evil.example' }, 403], [{ 'content-type': 'text/plain' }, 415]]) {
    const res = await post(form(), headers);
    assert.equal(res.statusCode, status);
    assert.equal(parse(res).ok, false);
  }
  assert.equal((await post(form({ question: 'q'.repeat(17000) }))).statusCode, 413);
  assert.equal(calls.length, 0);
  assert.equal((await post(form(), { origin: 'https://handprotocol.org' })).statusCode, 200);
});

test('the receipt carries nothing the visitor typed but a first name in letters', async () => {
  await post(form({ path: 'business', name: 'http://spam.example/x Now', business: { ...BUSINESS, name: 'Buy at spam.example' } }));
  assert.doesNotMatch(emailCalls()[0].body.text, /spam\.example/);
});

// ------------------------------------------------------- save before success --

for (const mode of ['down', '503', '401']) {
  test(`Kohsi ${mode}: never success, mailto fallback, failure alert, no receipt`, async () => {
    world.kohsi.mode = mode;
    const res = await post(form({ path: 'business', business: BUSINESS }));
    assert.notEqual(res.statusCode, 200);
    const out = parse(res);
    assert.equal(out.ok, false);
    assert.equal(out.error, 'not_saved');
    assert.match(out.mailto, /^mailto:hand@handprotocol\.org/);
    assert.equal(emailCalls().length, 0);
    const tg = telegramCalls();
    assert.equal(tg.length, 1);
    assert.equal(tg[0].body.message_thread_id, 1, 'failure goes to Alerts');
    assert.match(tg[0].body.text, /did not save/);
  });
}

test('HAND_SIGNUP_KEY unset: not saved, alert, no Learn account opened', async () => {
  delete process.env.HAND_SIGNUP_KEY;
  const res = await post(form());
  assert.equal(res.statusCode, 502);
  assert.equal(parse(res).error, 'not_saved');
  assert.equal(world.learners.length, 0);
  assert.equal(kohsiCalls().length, 0);
  assert.equal(telegramCalls().length, 1);
});

test('Kohsi 400 names the field and is not a success', async () => {
  world.kohsi.mode = '400';
  const res = await post(form({ path: 'business', business: BUSINESS }));
  assert.equal(res.statusCode, 400);
  assert.equal(parse(res).field, 'business.city');
  assert.equal(emailCalls().length, 0);
});

test('retry after Kohsi was down: same requestId succeeds, account signs in', async () => {
  const body = form({ path: 'business', business: BUSINESS, wantsCourse: true });
  world.kohsi.mode = 'down';
  assert.equal((await post(body)).statusCode, 502);
  world.kohsi.mode = 'ok';
  calls = [];
  const res = await post(body);
  assert.equal(res.statusCode, 200);
  assert.equal(parse(res).learn.status, 'signed_in');
  assert.equal(world.learners.length, 1);
  assert.equal(emailCalls().length, 1, 'the receipt goes out on the first real save');
});

// ------------------------------------------------------------- idempotency --

test('same requestId twice: same result, one receipt, one alert', async () => {
  const body = form({ path: 'business', business: BUSINESS, wantsCourse: true });
  const first = parse(await post(body));
  const second = parse(await post(body));
  assert.deepEqual(second.signups, first.signups);
  assert.deepEqual(second.kinds, first.kinds);
  assert.equal(second.learn.status, 'signed_in');
  assert.equal(world.learners.length, 1);
  assert.equal(kohsiCalls().length, 2);
  assert.equal(kohsiCalls()[1].body.requestId, body.requestId);
  assert.equal(emailCalls().length, 1);
  assert.equal(telegramCalls().length, 1);
  assert.equal(second.receiptSent, null);
});

// -------------------------------------------------------------- rate limits --

test('rate limit per email: the seventh try in an hour is told to slow down', async () => {
  let last;
  for (let i = 0; i < 7; i += 1) {
    last = await post(form({ path: 'event', passcode: undefined }), { 'x-nf-client-connection-ip': `198.51.100.${i}` });
  }
  assert.equal(last.statusCode, 429);
  assert.equal(parse(last).error, 'slow_down');
});

test('rate limit per IP', async () => {
  let last;
  for (let i = 0; i < 13; i += 1) {
    last = await post(form({ path: 'event', passcode: undefined, email: `ip-test-${i}@handprotocol.org` }));
  }
  assert.equal(last.statusCode, 429);
});

// --------------------------------------------------------------- learn-api --

test('learn-api signup still refuses a taken email with 409', async () => {
  world.learners.push({ id: 3, name: 'Sam', email: 'start-test@handprotocol.org', passcode_hash: 's2$00$00', mode: 'solo' });
  const res = await learnApi.handler({ httpMethod: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'signup', name: 'Sam', email: 'start-test@handprotocol.org', passcode: 'maple-otter-ladder' }) });
  assert.equal(res.statusCode, 409);
});

test('learn-api signup still creates an account and welcomes the learner', async () => {
  const res = await learnApi.handler({ httpMethod: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'signup', name: 'Sam', email: 'learn-test@handprotocol.org', passcode: 'maple-otter-ladder' }) });
  assert.equal(res.statusCode, 200);
  assert.ok(JSON.parse(res.body).token);
  assert.equal(world.learners.length, 1);
  assert.equal(emailCalls().length, 1, 'the welcome');
});

// ------------------------------------------------------------- entry pages --

test('/start/learn, /start/business and /start/event pages match /start/ (one page, three doors)', () => {
  const web = path.join(ROOT, 'web/start');
  const index = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  for (const door of ['learn', 'business', 'event']) {
    assert.equal(fs.readFileSync(path.join(web, door, 'index.html'), 'utf8'), index, `${door}/index.html drifted from index.html`);
  }
  assert.match(index, /saved only when the preview flag is on/);
});

test('the event has one config file, and it is unset for now', () => {
  const event = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/start/event.json'), 'utf8'));
  assert.deepEqual(Object.keys(event).sort(), ['key', 'platform', 'startsAt', 'title']);
});
