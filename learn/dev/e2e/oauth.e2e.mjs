// The sign-in door end to end against the real local stack: a scripted MCP
// client (no model anywhere) does discovery, registration, PKCE authorize
// through the real Learn with HAND consent page in Chromium, the token exchange,
// tools/list and learn_status, refresh, revoke, then the next call refused;
// then the ways it must fail. Needs learn/dev/stack.sh up (with migration 068)
// and Playwright (PLAYWRIGHT_DIR, default ~/.cache/design-kit/node_modules/playwright).
//
//   LEARN_E2E_DIR=... node --test learn/dev/e2e/oauth.e2e.mjs
//
// Optional: OAUTH_E2E_SHOTS=<dir> saves the consent page at 1280 and 390.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { BASE, STATE, api, sql, signup, email, freshIp, resetLimits } from './lib.mjs';

const require = createRequire(import.meta.url);
const PW = process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), '.cache/design-kit/node_modules/playwright');
const { chromium } = require(PW);
const SHOTS = process.env.OAUTH_E2E_SHOTS || null;

const MCP_URL = `${BASE}/api/learn-mcp`;
const PASS = 'river-otter-42';
const SECRETS = []; // every code, token and passcode seen, to look for in the logs at the end

// ------------------------------------------------------------ helpers --

const b64url = (buf) => Buffer.from(buf).toString('base64url');
function pkce() {
  const verifier = b64url(crypto.randomBytes(32));
  return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) };
}

async function getJson(url, opts = {}) {
  const res = await fetch(url, { redirect: 'manual', ...opts });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}

const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined)).toString();
const post = (url, body, { ip = '10.9.0.1', type = 'application/x-www-form-urlencoded', headers = {} } = {}) =>
  getJson(url, { method: 'POST', headers: { 'Content-Type': type, 'x-e2e-client-ip': ip, ...headers }, body });

let rpcId = 0;
async function mcpCall(token, method, params, { url = MCP_URL } = {}) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25', 'x-e2e-client-ip': '10.9.0.2' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return getJson(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
}

// A loopback callback the app listens on, as Claude Code, Codex and Gemini CLI do.
function callbackServer() {
  const waiting = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('You can close this window.');
    const w = waiting.shift();
    if (w) w(Object.fromEntries(u.searchParams));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({
      server,
      redirect: `http://127.0.0.1:${server.address().port}/callback`,
      next: () => new Promise((r) => waiting.push(r)),
    });
  }));
}

let meta; // { prm, as }
let cb;
let browser;
let A; let B; // learners

async function register(name = 'E2E Script Client', redirect = cb.redirect) {
  const r = await post(meta.as.registration_endpoint, JSON.stringify({ client_name: name, redirect_uris: [redirect.replace(/:\d+\//, '/')], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native' }), { type: 'application/json', ip: freshIp() });
  assert.equal(r.status, 201, r.text);
  return r.json.client_id;
}

function authorizeUrl(clientId, { challenge, state = b64url(crypto.randomBytes(12)), redirect = cb.redirect, resource = MCP_URL, method = 'S256', extra = {} } = {}) {
  const u = new URL(meta.as.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: method, state, resource, scope: 'learn', ...extra })) {
    if (v !== undefined) u.searchParams.set(k, v);
  }
  return { url: u.href, state };
}

// The real page in Chromium: sign in and Allow. Returns the callback's query.
async function allowInBrowser(url, who, { shots = null } = {}) {
  const page = await browser.newPage();
  const violations = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text()); });
  const got = cb.next();
  const res = await page.goto(url);
  assert.equal(res.status(), 200);
  const csp = res.headers()['content-security-policy'];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, new RegExp(`form-action 'self' ${cb.redirect.replace(/\/callback$/, '').replace(/[.:/]/g, '\\$&')}`));
  assert.match(await page.textContent('h1'), /^Connect E2E Script Client to Learn with HAND$/);
  assert.equal(await page.locator('script').count(), 0);
  if (shots) {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: path.join(shots, `consent-${width}.png`), fullPage: true });
    }
  }
  await page.getByLabel('Your Learn with HAND email').fill(who.email);
  await page.getByLabel('Your passcode').fill(PASS);
  await page.getByRole('button', { name: 'Sign in and allow' }).click();
  const timeout = new Promise((_, no) => setTimeout(() => no(new Error('no callback within 20 s')), 20000));
  let query;
  try {
    query = await Promise.race([got, timeout]);
  } catch (err) {
    const text = await page.textContent('body').catch(() => '');
    await page.close();
    throw new Error(`${err.message}; the page says: ${String(text).replace(/\s+/g, ' ').slice(0, 400)}`);
  }
  await page.close();
  assert.deepEqual(violations, [], 'no policy violations on the page');
  return query;
}

// The same form, posted straight (for the many failure cases).
async function allowByForm(url, who, { passcode = PASS, decision = 'allow', ip = freshIp() } = {}) {
  const params = Object.fromEntries(new URL(url).searchParams);
  return post(meta.as.authorization_endpoint, form({ ...params, email: who.email, passcode, decision }), { ip, headers: { Origin: BASE } });
}

const codeOf = (location) => new URL(location).searchParams.get('code');

async function exchange(clientId, code, verifier, { redirect = cb.redirect, resource = MCP_URL } = {}) {
  return post(meta.as.token_endpoint, form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: redirect, resource }), { ip: freshIp() });
}
const refreshWith = (clientId, refreshToken, ip = freshIp()) =>
  post(meta.as.token_endpoint, form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, resource: MCP_URL }), { ip });

// One full connection by form: { clientId, access, refresh }.
async function connect(who, name = 'E2E Script Client') {
  const clientId = await register(name);
  const p = pkce();
  const { url } = authorizeUrl(clientId, { challenge: p.challenge });
  const r = await allowByForm(url, who);
  assert.equal(r.status, 303, r.text);
  const code = codeOf(r.headers.get('location'));
  const t = await exchange(clientId, code, p.verifier);
  assert.equal(t.status, 200, t.text);
  SECRETS.push(code, t.json.access_token, t.json.refresh_token);
  return { clientId, access: t.json.access_token, refresh: t.json.refresh_token };
}

// ------------------------------------------------------------- setup --

before(async () => {
  resetLimits();
  A = { ...(await signup('oauth-a', { name: 'Ada Learner' })), email: email('oauth-a') };
  B = { ...(await signup('oauth-b', { name: 'Bea Learner' })), email: email('oauth-b') };
  SECRETS.push(PASS);
  // The documents, read straight (the discovery test also follows the 401's pointer).
  const prm = await getJson(`${BASE}/.well-known/oauth-protected-resource/api/learn-mcp`);
  const as = await getJson(`${prm.json.authorization_servers[0]}/.well-known/oauth-authorization-server`);
  meta = { prm: prm.json, as: as.json };
  cb = await callbackServer();
  browser = await chromium.launch({ args: ['--no-sandbox'] });
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
});

after(async () => {
  if (browser) await browser.close();
  if (cb) cb.server.close();
});

// ------------------------------------------------------ the happy path --

test('discovery: the 401 names the resource metadata, which names HAND as the server', async () => {
  const r = await mcpCall(null, 'tools/list', {});
  assert.equal(r.status, 401);
  const challenge = r.headers.get('www-authenticate');
  assert.match(challenge, /^Bearer /);
  const prmUrl = /resource_metadata="([^"]+)"/.exec(challenge)[1];
  assert.equal(prmUrl, `${BASE}/.well-known/oauth-protected-resource/api/learn-mcp`);
  assert.match(challenge, /scope="learn"/);
  const prm = await getJson(prmUrl);
  assert.equal(prm.status, 200);
  assert.equal(prm.json.resource, MCP_URL);
  assert.equal(prm.json.resource_name, 'Learn with HAND');
  const asUrl = `${prm.json.authorization_servers[0]}/.well-known/oauth-authorization-server`;
  const as = await getJson(asUrl);
  assert.equal(as.status, 200);
  assert.equal(as.json.issuer, prm.json.authorization_servers[0]);
  assert.deepEqual(as.json.code_challenge_methods_supported, ['S256']);
  assert.equal(as.json.authorization_response_iss_parameter_supported, true);
  assert.deepEqual(as.json, meta.as);
  // The root form a client may also try.
  assert.equal((await getJson(`${BASE}/.well-known/oauth-protected-resource`)).json.resource, MCP_URL);
});

let main; // { clientId, access, refresh }

test('register, authorize in the real consent page, exchange the code', async () => {
  const clientId = await register();
  const p = pkce();
  const { url, state } = authorizeUrl(clientId, { challenge: p.challenge });
  const q = await allowInBrowser(url, A, { shots: SHOTS });
  assert.equal(q.state, state);
  assert.equal(q.iss, meta.as.issuer, 'RFC 9207 iss on the way back');
  assert.ok(q.code);
  SECRETS.push(q.code);
  const t = await exchange(clientId, q.code, p.verifier);
  assert.equal(t.status, 200, t.text);
  assert.equal(t.json.token_type, 'Bearer');
  assert.equal(t.json.expires_in, 3600);
  assert.equal(t.json.scope, 'learn');
  assert.match(t.json.access_token, /^hla_/);
  assert.match(t.json.refresh_token, /^hlr_/);
  assert.equal(t.headers.get('cache-control'), 'no-store');
  SECRETS.push(t.json.access_token, t.json.refresh_token);
  main = { clientId, access: t.json.access_token, refresh: t.json.refresh_token };
  const row = sql(`select kind, label, client_id is not null, resource from command.course_agent_tokens where learner_id = '${A.learner.id}' and kind = 'oauth'`);
  assert.equal(row, `oauth\tE2E Script Client\tt\t${MCP_URL}`);
});

test('tools/list and learn_status with the access token; server says Learn with HAND', async () => {
  const init = await mcpCall(main.access, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
  assert.equal(init.status, 200, init.text);
  assert.equal(init.json.result.serverInfo.title, 'Learn with HAND');
  const list = await mcpCall(main.access, 'tools/list', {});
  assert.equal(list.status, 200, list.text);
  const names = list.json.result.tools.map((t) => t.name);
  assert.ok(names.includes('learn_status') && names.includes('learn_check_off'));
  for (const t of list.json.result.tools) assert.match(t.title, /Learn with HAND/, t.name);
  const status = await mcpCall(main.access, 'tools/call', { name: 'learn_status', arguments: {} });
  assert.equal(status.status, 200, status.text);
  assert.equal(status.json.result.isError, false);
  assert.equal(status.json.result.structuredContent.learner.first_name, 'Ada');
  // The old address takes the same token.
  const old = await mcpCall(main.access, 'tools/list', {}, { url: `${BASE}/.netlify/functions/learn-mcp` });
  assert.equal(old.status, 200);
});

test('the connection is on the course home list, labelled with the app', async () => {
  const r = await api({ action: 'agent_tokens', v: 2, token: A.token }, { ip: freshIp() });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.tokens.map((t) => t.label), ['E2E Script Client']);
});

test('the course home card: a tab per app, the address in each, and Disconnect ends an app that signed in', async () => {
  const c = await connect(B, 'Card App');
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-e2e-client-ip': freshIp() } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The visit counter is not part of this stack, so its 404 is expected.
  page.on('console', (m) => { if (m.type() === 'error' && !/\/functions\/visit$/.test(m.location().url)) errors.push(`${m.text()} ${m.location().url}`); });
  await page.goto(`${BASE}/learn/claude-code/`);
  await page.evaluate((s) => localStorage.setItem('hand_learn_v2', JSON.stringify({ v: 2, token: s.token, learner: s.learner })), B);
  await page.reload();
  const card = page.locator('[data-agent-connect]');
  await card.getByRole('heading', { name: 'Connect your AI app' }).waitFor();
  const tabs = card.getByRole('tab');
  assert.equal(await tabs.count(), 6);
  const link = await card.locator('a[target="_blank"]').getAttribute('href');
  assert.equal(new URL(link).searchParams.get('connectorUrl'), MCP_URL);
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 900 });
    for (let i = 0; i < 6; i++) {
      await tabs.nth(i).click();
      assert.equal(await tabs.nth(i).getAttribute('aria-selected'), 'true');
      assert.ok(await tabs.nth(i).evaluate((el) => el === document.activeElement), 'the keyboard stays on the tab');
      // The second tab is the plugin, which carries the address itself.
      if (i !== 1) assert.ok((await card.locator('[role=tabpanel]').innerText()).includes(MCP_URL), `tab ${i} gives the address`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}, tab ${i}`);
      if (SHOTS && (i === 0 || i === 3)) await card.screenshot({ path: path.join(SHOTS, `card-${width}-${i}.png`) });
    }
  }
  assert.equal((await mcpCall(c.access, 'tools/list', {})).status, 200);
  await card.locator('.agent-list__item', { hasText: 'Card App' }).getByRole('button', { name: 'Disconnect' }).click();
  await card.getByText('None yet.').waitFor();
  assert.equal((await mcpCall(c.access, 'tools/list', {})).status, 401);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('refresh: a new pair; the old access token stops; the new one works', async () => {
  const r = await refreshWith(main.clientId, main.refresh);
  assert.equal(r.status, 200, r.text);
  assert.notEqual(r.json.access_token, main.access);
  assert.notEqual(r.json.refresh_token, main.refresh);
  SECRETS.push(r.json.access_token, r.json.refresh_token);
  assert.equal((await mcpCall(main.access, 'tools/list', {})).status, 401);
  const prev = main;
  main = { ...main, access: r.json.access_token, refresh: r.json.refresh_token, prevRefresh: prev.refresh };
  assert.equal((await mcpCall(main.access, 'tools/list', {})).status, 200);
});

test('revoke the refresh token: the connection ends, the next call is refused', async () => {
  const r = await post(meta.as.revocation_endpoint, form({ token: main.refresh, client_id: main.clientId }), { ip: freshIp() });
  assert.equal(r.status, 200, r.text);
  const next = await mcpCall(main.access, 'tools/list', {});
  assert.equal(next.status, 401);
  assert.match(next.headers.get('www-authenticate'), /error="invalid_token"/);
  assert.equal((await refreshWith(main.clientId, main.refresh)).json.error, 'invalid_grant');
  const r2 = await api({ action: 'agent_tokens', v: 2, token: A.token }, { ip: freshIp() });
  assert.deepEqual(r2.json.tokens, []);
});

// --------------------------------------------------------- the failures --

test('a wrong verifier is refused and does not spend the code; the right one then works once', async () => {
  const clientId = await register();
  const p = pkce();
  const r = await allowByForm(authorizeUrl(clientId, { challenge: p.challenge }).url, A);
  const code = codeOf(r.headers.get('location'));
  SECRETS.push(code);
  const bad = await exchange(clientId, code, pkce().verifier);
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, 'invalid_grant');
  const good = await exchange(clientId, code, p.verifier);
  assert.equal(good.status, 200);
  SECRETS.push(good.json.access_token, good.json.refresh_token);
  await post(meta.as.revocation_endpoint, form({ token: good.json.refresh_token }), { ip: freshIp() });
});

test('a replayed code is refused and ends the connection its first use made', async () => {
  const clientId = await register();
  const p = pkce();
  const r = await allowByForm(authorizeUrl(clientId, { challenge: p.challenge }).url, A);
  const code = codeOf(r.headers.get('location'));
  SECRETS.push(code);
  const first = await exchange(clientId, code, p.verifier);
  assert.equal(first.status, 200);
  SECRETS.push(first.json.access_token, first.json.refresh_token);
  assert.equal((await mcpCall(first.json.access_token, 'tools/list', {})).status, 200);
  const again = await exchange(clientId, code, p.verifier);
  assert.equal(again.status, 400);
  assert.equal(again.json.error, 'invalid_grant');
  assert.equal((await mcpCall(first.json.access_token, 'tools/list', {})).status, 401, 'the first connection ended');
});

test('an unregistered redirect is said on HAND\'s page and never followed; a changed one at the token step is refused', async () => {
  const clientId = await register();
  const p = pkce();
  for (const redirect of ['https://evil.example/cb', 'http://127.0.0.1:1/elsewhere']) {
    const page = await getJson(authorizeUrl(clientId, { challenge: p.challenge, redirect }).url, { headers: { 'x-e2e-client-ip': freshIp() } });
    assert.equal(page.status, 400, redirect);
    assert.equal(page.headers.get('location'), null);
    assert.match(page.text, /not one this app registered/);
  }
  const r = await allowByForm(authorizeUrl(clientId, { challenge: p.challenge }).url, A);
  const code = codeOf(r.headers.get('location'));
  SECRETS.push(code);
  const t = await exchange(clientId, code, p.verifier, { redirect: 'http://127.0.0.1:1/callback' });
  assert.equal(t.json.error, 'invalid_grant');
});

test('an expired code is refused', async () => {
  const clientId = await register();
  const p = pkce();
  const r = await allowByForm(authorizeUrl(clientId, { challenge: p.challenge }).url, A);
  const code = codeOf(r.headers.get('location'));
  SECRETS.push(code);
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  sql(`update command.course_oauth_codes set expires_at = now() - interval '1 second' where code_hash = '${hash}'`);
  const t = await exchange(clientId, code, p.verifier);
  assert.equal(t.status, 400);
  assert.equal(t.json.error, 'invalid_grant');
  assert.match(t.json.error_description, /run out/);
});

test('plain PKCE, no PKCE and another resource go back to the app as errors with the state and iss', async () => {
  const clientId = await register();
  const p = pkce();
  for (const [opts, error] of [
    [{ challenge: p.verifier, method: 'plain' }, 'invalid_request'],
    [{ challenge: undefined }, 'invalid_request'],
    [{ challenge: p.challenge, resource: 'https://other.example/mcp' }, 'invalid_target'],
  ]) {
    const { url, state } = authorizeUrl(clientId, opts);
    const r = await getJson(url, { headers: { 'x-e2e-client-ip': freshIp() } });
    assert.equal(r.status, 303);
    const back = new URL(r.headers.get('location'));
    assert.equal(back.origin + back.pathname, cb.redirect);
    assert.equal(back.searchParams.get('error'), error);
    assert.equal(back.searchParams.get('state'), state);
    assert.equal(back.searchParams.get('iss'), meta.as.issuer);
  }
});

test('Not now sends access_denied back; a wrong passcode shows on the page and makes no code', async () => {
  const clientId = await register();
  const p = pkce();
  const { url, state } = authorizeUrl(clientId, { challenge: p.challenge });
  const deny = await allowByForm(url, A, { decision: 'deny', passcode: '' });
  assert.equal(deny.status, 303);
  const back = new URL(deny.headers.get('location'));
  assert.equal(back.searchParams.get('error'), 'access_denied');
  assert.equal(back.searchParams.get('state'), state);
  const before = sql('select count(*) from command.course_oauth_codes');
  const wrong = await allowByForm(url, A, { passcode: 'not-the-passcode-9' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('location'), null);
  assert.match(wrong.text, /role="alert">Email or passcode didn/);
  assert.ok(wrong.text.includes(`value="${A.email}"`), 'the email is kept');
  assert.ok(!wrong.text.includes('not-the-passcode-9'), 'the passcode is never echoed');
  assert.equal(sql('select count(*) from command.course_oauth_codes'), before);
});

test('a form from another site is refused', async () => {
  const clientId = await register();
  const p = pkce();
  const params = Object.fromEntries(new URL(authorizeUrl(clientId, { challenge: p.challenge }).url).searchParams);
  const r = await post(meta.as.authorization_endpoint, form({ ...params, email: A.email, passcode: PASS, decision: 'allow' }), { ip: freshIp(), headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('location'), null);
});

test('a code goes only to the app it was made for', async () => {
  const appA = await register('App A');
  const appB = await register('App B');
  const p = pkce();
  const r = await allowByForm(authorizeUrl(appA, { challenge: p.challenge }).url, A);
  const code = codeOf(r.headers.get('location'));
  SECRETS.push(code);
  const stolen = await exchange(appB, code, p.verifier);
  assert.equal(stolen.json.error, 'invalid_grant');
});

test("another learner's token shows only that learner, and A's revoke leaves B connected", async () => {
  const a = await connect(A);
  const b = await connect(B);
  const sa = await mcpCall(a.access, 'tools/call', { name: 'learn_status', arguments: {} });
  const sb = await mcpCall(b.access, 'tools/call', { name: 'learn_status', arguments: {} });
  assert.equal(sa.json.result.structuredContent.learner.first_name, 'Ada');
  assert.equal(sb.json.result.structuredContent.learner.first_name, 'Bea');
  // B's app cannot end A's connection, and A's refresh token is A's app's alone.
  const wrongClient = await post(meta.as.revocation_endpoint, form({ token: a.refresh, client_id: b.clientId }), { ip: freshIp() });
  assert.equal(wrongClient.json.error, 'invalid_client');
  assert.equal((await refreshWith(b.clientId, a.refresh)).json.error, 'invalid_grant');
  assert.equal((await mcpCall(a.access, 'tools/list', {})).status, 200);
  await post(meta.as.revocation_endpoint, form({ token: a.refresh }), { ip: freshIp() });
  assert.equal((await mcpCall(a.access, 'tools/list', {})).status, 401);
  assert.equal((await mcpCall(b.access, 'tools/list', {})).status, 200);
  await post(meta.as.revocation_endpoint, form({ token: b.refresh }), { ip: freshIp() });
});

test('a refresh token used twice ends its connection', async () => {
  const c = await connect(A);
  const r1 = await refreshWith(c.clientId, c.refresh);
  assert.equal(r1.status, 200);
  SECRETS.push(r1.json.access_token, r1.json.refresh_token);
  const reuse = await refreshWith(c.clientId, c.refresh);
  assert.equal(reuse.json.error, 'invalid_grant');
  assert.match(reuse.json.error_description, /already used/);
  assert.equal((await mcpCall(r1.json.access_token, 'tools/list', {})).status, 401);
  assert.equal((await refreshWith(c.clientId, r1.json.refresh_token)).json.error, 'invalid_grant');
});

test('revoking only the access token: the app refreshes and goes on', async () => {
  const c = await connect(A);
  const r = await post(meta.as.revocation_endpoint, form({ token: c.access }), { ip: freshIp() });
  assert.equal(r.status, 200);
  assert.equal((await mcpCall(c.access, 'tools/list', {})).status, 401);
  const next = await refreshWith(c.clientId, c.refresh);
  assert.equal(next.status, 200);
  SECRETS.push(next.json.access_token, next.json.refresh_token);
  assert.equal((await mcpCall(next.json.access_token, 'tools/list', {})).status, 200);
  await post(meta.as.revocation_endpoint, form({ token: next.json.refresh_token }), { ip: freshIp() });
});

test('an access token past its hour is refused with invalid_token; refresh works', async () => {
  const c = await connect(A);
  const hash = crypto.createHash('sha256').update(c.access).digest('hex');
  sql(`update command.course_agent_tokens set access_expires_at = now() - interval '1 second' where token_hash = '${hash}'`);
  const r = await mcpCall(c.access, 'tools/list', {});
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /error="invalid_token"/);
  const next = await refreshWith(c.clientId, c.refresh);
  assert.equal(next.status, 200);
  SECRETS.push(next.json.access_token, next.json.refresh_token);
  await post(meta.as.revocation_endpoint, form({ token: next.json.refresh_token }), { ip: freshIp() });
});

test('a connection unused for 90 days ends, like a pasted code', async () => {
  const c = await connect(A);
  const hash = crypto.createHash('sha256').update(c.access).digest('hex');
  sql(`update command.course_agent_tokens set created_at = now() - interval '100 days', last_used_at = now() - interval '91 days' where token_hash = '${hash}'`);
  assert.equal((await mcpCall(c.access, 'tools/list', {})).status, 401);
  assert.equal(sql(`select revoked_at is not null from command.course_agent_tokens where token_hash = '${hash}'`), 't');
  assert.equal((await refreshWith(c.clientId, c.refresh)).json.error, 'invalid_grant');
});

test('the course home Disconnect ends a signed-in app', async () => {
  const c = await connect(A, 'Disconnect Me');
  const list = await api({ action: 'agent_tokens', v: 2, token: A.token }, { ip: freshIp() });
  const row = list.json.tokens.find((t) => t.label === 'Disconnect Me');
  assert.ok(row);
  const r = await api({ action: 'agent_revoke', v: 2, token: A.token, id: row.id }, { ip: freshIp() });
  assert.equal(r.status, 200);
  assert.equal((await mcpCall(c.access, 'tools/list', {})).status, 401);
  assert.equal((await refreshWith(c.clientId, c.refresh)).json.error, 'invalid_grant');
});

test('five connections is the cap, pasted codes and apps together; the page says so', async () => {
  const C = { ...(await signup('oauth-cap')), email: email('oauth-cap') };
  for (let i = 0; i < 3; i++) {
    const r = await api({ action: 'agent_link', v: 2, token: C.token, label: `code ${i}` }, { ip: freshIp() });
    assert.equal(r.status, 200);
    SECRETS.push(r.json.token);
  }
  await connect(C, 'App four');
  await connect(C, 'App five');
  const clientId = await register('App six');
  const p = pkce();
  const r = await allowByForm(authorizeUrl(clientId, { challenge: p.challenge }).url, C);
  assert.equal(r.status, 409);
  assert.match(r.text, /You have 5 apps connected/);
  assert.equal(r.headers.get('location'), null);
});

test('sign out everywhere ends every signed-in app', async () => {
  const D = { ...(await signup('oauth-out')), email: email('oauth-out') };
  const c = await connect(D);
  assert.equal((await mcpCall(c.access, 'tools/list', {})).status, 200);
  const out = await api({ action: 'signout', v: 2, token: D.token, everywhere: true }, { ip: freshIp() });
  assert.equal(out.status, 200);
  assert.equal(out.json.agents_disconnected, 1);
  assert.equal((await mcpCall(c.access, 'tools/list', {})).status, 401);
  assert.equal((await refreshWith(c.clientId, c.refresh)).json.error, 'invalid_grant');
});

test('registration refuses a foreign redirect; the consent page refuses an unknown app', async () => {
  const r = await post(meta.as.registration_endpoint, JSON.stringify({ client_name: 'Evil', redirect_uris: ['https://evil.example/cb'] }), { type: 'application/json', ip: freshIp() });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'invalid_redirect_uri');
  const page = await getJson(authorizeUrl('hlcl_' + 'x'.repeat(32), { challenge: pkce().challenge }).url, { headers: { 'x-e2e-client-ip': freshIp() } });
  assert.equal(page.status, 400);
  assert.match(page.text, /does not know that client_id/);
});

test('only hashes in the database; no code, token or passcode in the server log', async () => {
  const dump = sql("select string_agg(t::text, ' ') from (select * from command.course_agent_tokens) t") +
    sql("select coalesce(string_agg(t::text, ' '), '') from (select * from command.course_oauth_codes) t") +
    sql("select coalesce(string_agg(t::text, ' '), '') from (select * from command.course_events) t");
  const log = fs.readFileSync(path.join(STATE, 'server.log'), 'utf8');
  for (const s of SECRETS) {
    assert.ok(!dump.includes(s), 'a secret is stored in the database');
    assert.ok(!log.includes(s), 'a secret is in the server log');
  }
});
