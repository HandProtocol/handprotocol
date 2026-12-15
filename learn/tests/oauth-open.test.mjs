// The sign-in door and its switch, migration 068, on the fake backend:
// before it the door says "not open yet" and learn-mcp answers exactly as it
// always did; with it a whole sign-in works, ends, and is cut off by "sign
// out everywhere". The same journeys run on a real database and browser in
// learn/dev/e2e/oauth.e2e.mjs.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { REPO, setup } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';

const REGISTRY = JSON.parse(fs.readFileSync(path.join(REPO, 'learn/courses.json'), 'utf8'));
const BASE = 'https://handprotocol.org';
const REDIRECT = 'http://127.0.0.1:4123/callback';
const PASS = 'river-otter-42';
const AS = '/.well-known/oauth-authorization-server';
const PRM = '/.well-known/oauth-protected-resource/api/learn-mcp';

const form = (o) => new URLSearchParams(o).toString();
const jsonOf = (r) => JSON.parse(r.body);

function start(t, { open = true } = {}) {
  const h = setup({ registry: REGISTRY, env: { LEARN_OAUTH_BASE: undefined } });
  t.after(() => h.restore());
  if (open) openDoor(h);
  const fn = loadCjs(path.join(REPO, 'netlify/functions/learn-oauth.js'));
  const mcp = loadCjs(path.join(REPO, 'netlify/functions/learn-mcp.js'));
  const send = (method, p, { body, query, headers = {} } = {}) => fn.handler({
    httpMethod: method, path: p, rawQuery: query || '',
    headers: { 'x-nf-client-connection-ip': '198.51.100.4', 'content-type': 'application/x-www-form-urlencoded', ...headers }, body,
  });
  const ask = (token, extra = {}) => mcp.handler({
    httpMethod: 'POST', path: '/api/learn-mcp',
    headers: { 'x-nf-client-connection-ip': '198.51.100.5', 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'learn_status', arguments: {} } }), ...extra,
  });
  return { h, send, ask };
}

const openDoor = (h) => Object.assign(h.backend.tables, { course_oauth_clients: [], course_oauth_codes: [] });

// Registers an app, allows it on the page and returns the code and verifier.
async function allow({ send }, who, { name = 'Test App' } = {}) {
  const reg = await send('POST', '/oauth/learn/register', { body: JSON.stringify({ client_name: name, redirect_uris: ['http://127.0.0.1/callback'] }) });
  assert.equal(reg.statusCode, 201, reg.body);
  const clientId = jsonOf(reg).client_id;
  const verifier = crypto.randomBytes(32).toString('base64url');
  const request = {
    response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, state: 's1', resource: `${BASE}/api/learn-mcp`,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', scope: 'learn',
  };
  const page = await send('GET', '/oauth/learn/authorize', { query: form(request) });
  assert.equal(page.statusCode, 200, page.body);
  const res = await send('POST', '/oauth/learn/authorize', { headers: { origin: BASE }, body: form({ ...request, email: who.email, passcode: PASS, decision: 'allow' }) });
  return { clientId, verifier, res, code: res.headers.Location ? new URL(res.headers.Location).searchParams.get('code') : null };
}
const trade = ({ send }, a) => send('POST', '/oauth/learn/token', {
  body: form({ grant_type: 'authorization_code', code: a.code, code_verifier: a.verifier, client_id: a.clientId, redirect_uri: REDIRECT }),
});
async function learner(h) {
  const email = `door-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const s = await h.signup({ v: 2, email, passcode: PASS, name: 'Ada Test' });
  return { email, token: s.token, id: s.learner.id };
}

describe('before migration 068: not open yet', () => {
  test('the documents are 404, the page and the endpoints say so, and nothing else is asked of the database', async (t) => {
    const x = start(t, { open: false });
    for (const p of [AS, PRM, '/.well-known/oauth-protected-resource']) {
      const r = await x.send('GET', p);
      assert.equal(r.statusCode, 404, p);
      assert.match(jsonOf(r).error, /not open yet/);
      assert.equal(r.headers['Cache-Control'], 'no-store', 'a 404 must not outlive the opening');
    }
    for (const p of ['/oauth/learn/token', '/oauth/learn/register', '/oauth/learn/revoke']) {
      const r = await x.send('POST', p, { body: '{}' });
      assert.equal(r.statusCode, 503, p);
      assert.deepEqual(Object.keys(jsonOf(r)), ['error', 'error_description']);
      assert.equal(jsonOf(r).error, 'temporarily_unavailable');
    }
    for (const method of ['GET', 'POST']) {
      const r = await x.send(method, '/oauth/learn/authorize', { query: 'client_id=x', body: '' });
      assert.equal(r.statusCode, 503);
      assert.match(r.body, /<h1>Signing in from an app is not open yet<\/h1>/);
      assert.doesNotMatch(r.body, /<form|<input|<script/);
      assert.match(r.headers['Content-Security-Policy'], /^default-src 'none'/);
    }
    assert.deepEqual(x.h.backend.restCalls.map((c) => c.table), ['course_oauth_codes'], 'asked once, then remembered');
    assert.deepEqual(x.h.backend.rateCalls, []);
  });

  test('learn-mcp: the plain 401 it always gave, for no token, a bad code and an access token; a pasted code still works', async (t) => {
    const x = start(t, { open: false });
    const who = await learner(x.h);
    for (const token of [null, `hl_${'B'.repeat(43)}`, `hla_${'B'.repeat(43)}`]) {
      const r = await x.ask(token);
      assert.equal(r.statusCode, 401);
      assert.equal(r.headers['WWW-Authenticate'], 'Bearer realm="hand-learn"');
      assert.match(jsonOf(r).error, /Connect your coding agent/);
    }
    const list = await x.h.call({ action: 'agent_tokens', v: 2, token: who.token });
    assert.deepEqual(list.json, { ok: true, tokens: [] }, 'the course home is told nothing about signing in');
    const link = await x.h.call({ action: 'agent_link', v: 2, token: who.token });
    assert.equal((await x.ask(link.json.token)).statusCode, 200);
  });

  test('sign out everywhere works without it, and says nothing in the log', async (t) => {
    const x = start(t, { open: false });
    const who = await learner(x.h);
    const r = await x.h.call({ action: 'signout', v: 2, token: who.token, everywhere: true });
    assert.equal(r.status, 200);
    assert.ok(!x.h.logs.some(([, m]) => /sign-in code/.test(m)));
  });

  test('a database that cannot be read is "try again", never "open" or "not open"', async (t) => {
    const x = start(t, { open: false });
    x.h.backend.failRest = () => 500;
    const doc = await x.send('GET', AS);
    assert.equal(doc.statusCode, 503);
    assert.doesNotMatch(doc.body, /not open/);
    assert.equal((await x.send('GET', '/oauth/learn/authorize')).statusCode, 503);
    assert.equal((await x.ask(`hla_${'B'.repeat(43)}`)).statusCode, 503);
    const plain = await x.ask(null);
    assert.equal(plain.statusCode, 401);
    assert.equal(plain.headers['WWW-Authenticate'], 'Bearer realm="hand-learn"');
    x.h.backend.failRest = () => null;
    assert.equal((await x.send('GET', AS)).statusCode, 404, 'an outage is not remembered');
  });

  test('the door opens within a minute of the migration, and shuts within five of it going', async (t) => {
    const x = start(t, { open: false });
    const door = loadCjs(path.join(REPO, 'netlify/functions/_learn-oauth.js'));
    const now = Date.now();
    assert.equal(await door.doorState({ now }), 'closed');
    openDoor(x.h);
    assert.equal(await door.doorState({ now: now + 59_000 }), 'closed');
    assert.equal(await door.doorState({ now: now + 60_001 }), 'open');
    delete x.h.backend.tables.course_oauth_codes;
    assert.equal(await door.doorState({ now: now + 361_000 }), 'closed');
  });
});

describe('with migration 068: a whole sign-in', () => {
  test('documents, the 401 that points to them, register, allow, trade, use, refresh, disconnect on the course home', async (t) => {
    const x = start(t);
    const who = await learner(x.h);
    assert.equal(jsonOf(await x.send('GET', AS)).issuer, BASE);
    assert.equal(jsonOf(await x.send('GET', PRM)).resource, `${BASE}/api/learn-mcp`);
    const bare = await x.ask(null);
    assert.equal(bare.headers['WWW-Authenticate'], `Bearer realm="hand-learn", resource_metadata="${BASE}${PRM}", scope="learn"`);
    assert.match(jsonOf(bare).error, /Sign in to Learn with HAND from your app/);
    assert.match((await x.ask(`hla_${'B'.repeat(43)}`)).headers['WWW-Authenticate'], /error="invalid_token"$/);

    const a = await allow(x, who);
    assert.equal(a.res.statusCode, 303);
    const got = await trade(x, a);
    assert.equal(got.statusCode, 200, got.body);
    const { access_token: access, refresh_token: refresh } = jsonOf(got);
    assert.equal((await x.ask(access)).statusCode, 200);

    const next = await x.send('POST', '/oauth/learn/token', { body: form({ grant_type: 'refresh_token', refresh_token: refresh, client_id: a.clientId }) });
    assert.equal(next.statusCode, 200, next.body);
    const now = jsonOf(next);
    assert.equal((await x.ask(access)).statusCode, 401, 'the old access token stops');
    assert.equal((await x.ask(now.access_token)).statusCode, 200);

    const list = await x.h.call({ action: 'agent_tokens', v: 2, token: who.token });
    assert.equal(list.json.signin, true, 'the course home shows the sign-in card');
    assert.deepEqual(list.json.tokens.map((r) => r.label), ['Test App']);
    const off = await x.h.call({ action: 'agent_revoke', v: 2, token: who.token, id: list.json.tokens[0].id });
    assert.equal(off.status, 200);
    assert.equal((await x.ask(now.access_token)).statusCode, 401, 'disconnected at once');
    const dead = await x.send('POST', '/oauth/learn/token', { body: form({ grant_type: 'refresh_token', refresh_token: now.refresh_token, client_id: a.clientId }) });
    assert.equal(jsonOf(dead).error, 'invalid_grant');

    const kept = JSON.stringify(x.h.backend.tables) + JSON.stringify(x.h.logs);
    for (const secret of [a.code, access, refresh, now.access_token, now.refresh_token, PASS]) assert.ok(!kept.includes(secret), 'only hashes are stored, nothing is logged');
  });

  test('a code used twice ends the connection it made; a wrong passcode makes no code', async (t) => {
    const x = start(t);
    const who = await learner(x.h);
    const a = await allow(x, who);
    const access = jsonOf(await trade(x, a)).access_token;
    assert.equal(jsonOf(await trade(x, a)).error, 'invalid_grant');
    assert.equal((await x.ask(access)).statusCode, 401);
    const codes = x.h.backend.tables.course_oauth_codes.length;
    const bad = await allow({ send: (m, p, o = {}) => x.send(m, p, { ...o, body: o.body && o.body.replace(PASS, 'wrong-passcode-1') }) }, who);
    assert.equal(bad.res.statusCode, 401);
    assert.equal(bad.code, null);
    assert.equal(x.h.backend.tables.course_oauth_codes.length, codes);
  });

  test('sign out everywhere ends an app that signed in, and one on its way in', async (t) => {
    const x = start(t);
    const who = await learner(x.h);
    const inNow = jsonOf(await trade(x, await allow(x, who)));
    const onItsWay = await allow(x, who);
    assert.ok(onItsWay.code);
    const out = await x.h.call({ action: 'signout', v: 2, token: who.token, everywhere: true });
    assert.equal(out.json.agents_disconnected, 1);
    assert.equal((await x.ask(inNow.access_token)).statusCode, 401);
    assert.equal(jsonOf(await trade(x, onItsWay)).error, 'invalid_grant');
  });

  test('an app nobody signed in with is forgotten after 30 days; a used one stays', async (t) => {
    const x = start(t);
    const old = new Date(Date.now() - 31 * 86400 * 1000).toISOString();
    x.h.backend.tables.course_oauth_clients.push(
      { client_id: 'never', kind: 'dcr', created_at: old, last_used_at: null },
      { client_id: 'used', kind: 'dcr', created_at: old, last_used_at: old },
    );
    await x.send('POST', '/oauth/learn/register', { body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
    const ids = x.h.backend.tables.course_oauth_clients.map((r) => r.client_id);
    assert.ok(!ids.includes('never') && ids.includes('used') && ids.length === 2);
  });
});
