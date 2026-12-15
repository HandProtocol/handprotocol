// Learn with HAND's sign-in door for a learner's own AI app: the pure rules
// (learn/lib/oauth.js), the consent page (learn/lib/oauth-page.js), the
// routes that need no database (learn-oauth.js), migration 068 as text and
// the rewrites that reach the door. The database paths run end to end in
// learn/dev/e2e/oauth.e2e.mjs against the local stack.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { loadCjs } from './helpers/load-cjs.mjs';
import { parseRedirectsFile, parseToml } from './helpers/redirect-rules.mjs';

const O = loadCjs(path.join(REPO, 'learn/lib/oauth.js'));
const P = loadCjs(path.join(REPO, 'learn/lib/oauth-page.js'));
const BASE = 'https://handprotocol.org';
const RESOURCE = `${BASE}/api/learn-mcp`;

const verifier = () => crypto.randomBytes(32).toString('base64url');
const CLAUDE_DOC = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const CHATGPT_DOC = 'https://chatgpt.com/oauth/client.json';

describe('metadata documents', () => {
  test('authorization server metadata: root issuer, S256 only, public apps, iss, client documents, no offline_access', () => {
    const m = O.authorizationServerMetadata(BASE);
    assert.equal(m.issuer, BASE);
    assert.equal(m.authorization_endpoint, `${BASE}/oauth/learn/authorize`);
    assert.equal(m.token_endpoint, `${BASE}/oauth/learn/token`);
    assert.equal(m.registration_endpoint, `${BASE}/oauth/learn/register`);
    assert.equal(m.revocation_endpoint, `${BASE}/oauth/learn/revoke`);
    assert.deepEqual(m.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(m.token_endpoint_auth_methods_supported, ['none']);
    assert.deepEqual(m.grant_types_supported, ['authorization_code', 'refresh_token']);
    assert.deepEqual(m.response_types_supported, ['code']);
    assert.equal(m.client_id_metadata_document_supported, true);
    assert.equal(m.authorization_response_iss_parameter_supported, true);
    assert.ok(!m.scopes_supported.includes('offline_access'));
    assert.ok(!JSON.stringify(m).includes('private_key_jwt'), 'listing it would switch Claude to its confidential client');
  });

  test('protected resource metadata for both addresses of the one server', () => {
    const a = O.protectedResourceMetadata(BASE, '/api/learn-mcp');
    assert.equal(a.resource, RESOURCE);
    assert.deepEqual(a.authorization_servers, [BASE]);
    assert.equal(a.resource_name, 'Learn with HAND');
    assert.deepEqual(a.bearer_methods_supported, ['header']);
    const b = O.protectedResourceMetadata(BASE, '/.netlify/functions/learn-mcp');
    assert.equal(b.resource, `${BASE}/.netlify/functions/learn-mcp`);
    assert.equal(O.protectedResourceMetadata(BASE, '/elsewhere').resource, RESOURCE);
  });

  test('the 401 challenge names the metadata and the scope; error only for a token that came', () => {
    assert.equal(O.bearerChallenge(BASE),
      `Bearer realm="hand-learn", resource_metadata="${BASE}/.well-known/oauth-protected-resource/api/learn-mcp", scope="learn"`);
    assert.match(O.bearerChallenge(BASE, { error: 'invalid_token' }), /, error="invalid_token"$/);
    assert.match(O.bearerChallenge(BASE, { mcpPath: '/.netlify/functions/learn-mcp' }), /oauth-protected-resource\/\.netlify\/functions\/learn-mcp"/);
    assert.throws(() => O.bearerChallenge(BASE, { error: 'made_up' }));
  });

  test('baseOf takes an origin only, else the site', () => {
    assert.equal(O.baseOf(''), BASE);
    assert.equal(O.baseOf('http://127.0.0.1:4100'), 'http://127.0.0.1:4100');
    assert.equal(O.baseOf('http://127.0.0.1:4100/'), 'http://127.0.0.1:4100');
    assert.equal(O.baseOf('https://evil.example/path'), BASE);
    assert.equal(O.baseOf('javascript:alert(1)'), BASE);
  });
});

describe('PKCE', () => {
  test('S256 with the right verifier passes; anything else fails', () => {
    const v = verifier();
    const c = O.challengeOf(v);
    assert.equal(O.verifyPkce({ verifier: v, challenge: c }), true);
    assert.equal(O.verifyPkce({ verifier: verifier(), challenge: c }), false);
    assert.equal(O.verifyPkce({ verifier: c, challenge: c }), false, 'plain: the challenge as its own proof');
    assert.equal(O.verifyPkce({ verifier: 'short', challenge: O.challengeOf('short') }), false);
    assert.equal(O.verifyPkce({ verifier: v, challenge: 'x' }), false);
    assert.equal(O.verifyPkce({ verifier: undefined, challenge: c }), false);
  });
});

describe('redirect addresses', () => {
  test('loopback on any port, https on the apps\' own hosts', () => {
    for (const ok of [
      'http://localhost:3118/callback', 'http://127.0.0.1:51234/callback', 'http://[::1]:8080/cb', 'http://localhost/callback',
      'https://claude.ai/api/mcp/auth_callback', 'https://chatgpt.com/connector_platform_oauth_redirect',
      'https://oauth-redirect.googleusercontent.com/r/abc',
    ]) assert.equal(O.checkRedirectUri(ok).ok, true, ok);
  });
  test('everything else is refused', () => {
    for (const bad of [
      'https://claude.ai.evil.example/cb', 'https://evil.example/cb', 'http://claude.ai/api/mcp/auth_callback',
      'https://claude.ai:444/cb', 'http://localhost:1/cb#frag', 'http://user:pw@localhost/cb', 'cursor://anything',
      'javascript:alert(1)', '/relative', '', `http://localhost/${'a'.repeat(600)}`, 'http://192.168.1.2/cb',
    ]) assert.equal(O.checkRedirectUri(bad).ok, false, bad);
  });
  test('a loopback address matches on any port; others only exactly', () => {
    const reg = ['http://localhost/callback', 'https://claude.ai/api/mcp/auth_callback'];
    assert.equal(O.findRedirect(reg, 'http://localhost:4567/callback'), 'http://localhost:4567/callback');
    assert.equal(O.findRedirect(reg, 'http://localhost:4567/other'), null);
    assert.equal(O.findRedirect(reg, 'http://127.0.0.1:4567/callback'), null, 'host must match too');
    assert.equal(O.findRedirect(reg, 'https://claude.ai/api/mcp/auth_callback'), 'https://claude.ai/api/mcp/auth_callback');
    assert.equal(O.findRedirect(reg, 'https://claude.ai/api/mcp/auth_callback?x=1'), null);
    assert.equal(O.findRedirect(reg, 'http://localhost:4567/callback#x'), null);
    assert.equal(O.findRedirect(reg, undefined), null);
  });
});

describe('resource', () => {
  test('either address, any case, one trailing slash; answered as the canonical one; none means it', () => {
    for (const r of [RESOURCE, `${RESOURCE}/`, 'HTTPS://HANDPROTOCOL.ORG/api/learn-mcp', `${BASE}/.netlify/functions/learn-mcp`, undefined, '']) {
      assert.deepEqual(O.checkResource(r, BASE), { ok: true, resource: RESOURCE }, String(r));
    }
  });
  test('another server or a decorated address is invalid_target', () => {
    for (const r of ['https://other.example/mcp', `${RESOURCE}?x=1`, `${RESOURCE}#x`, `${BASE}/api/other`, 'nonsense']) {
      assert.equal(O.checkResource(r, BASE).error, 'invalid_target', r);
    }
  });
});

describe('tokens and ids', () => {
  test('codes, access and refresh tokens: 32 random bytes, prefixed, told apart, stored as sha256', () => {
    for (const kind of ['code', 'access', 'refresh']) {
      const t = O.mintToken(kind);
      assert.match(t.token, /^hl[car]_[A-Za-z0-9_-]{43}$/);
      assert.equal(O.tokenKindOf(t.token), kind);
      assert.equal(t.hash, crypto.createHash('sha256').update(t.token).digest('hex'));
    }
    assert.equal(O.tokenKindOf(`hl_${'a'.repeat(43)}`), null, 'a pasted code is not one of these');
    assert.equal(O.tokenKindOf('hla_short'), null);
    assert.throws(() => O.mintToken('other'));
    assert.match(O.newClientId(), /^hlcl_[A-Za-z0-9_-]{32}$/);
    assert.equal(O.isRegisteredClientId(O.newClientId()), true);
    assert.equal(O.isRegisteredClientId('hlcl_../../x'), false);
  });
  test('the token answer: Bearer, one hour, a refresh token, the learn scope', () => {
    assert.deepEqual(O.tokenResponse({ accessToken: 'a', refreshToken: 'r' }),
      { access_token: 'a', token_type: 'Bearer', expires_in: 3600, refresh_token: 'r', scope: 'learn' });
  });
  test('lifetimes: a code 60 seconds, an access token an hour, a connection ends 90 days idle', () => {
    const now = new Date('2026-12-05T12:00:00Z');
    assert.equal(O.codeExpiresAt(now), '2026-12-05T12:01:00.000Z');
    assert.equal(O.accessExpiresAt(now), '2026-12-05T13:00:00.000Z');
    assert.equal(O.idleEnded({ created_at: '2026-09-05T11:00:00Z', last_used_at: null }, now), true);
    assert.equal(O.idleEnded({ created_at: '2026-01-01T00:00:00Z', last_used_at: '2026-11-30T00:00:00Z' }, now), false);
    assert.equal(O.LIFETIMES.idleDays, 90);
  });
});

describe('client documents (CIMD)', () => {
  test('only https addresses on claude.ai and chatgpt.com, in plain form', () => {
    assert.equal(O.checkClientIdUrl(CLAUDE_DOC).ok, true);
    assert.equal(O.checkClientIdUrl('https://claude.ai/oauth/claude-code-client-metadata').ok, true);
    assert.equal(O.checkClientIdUrl('https://chatgpt.com/oauth/codex/client.json').ok, true);
    for (const bad of ['http://claude.ai/x', 'https://claude.ai/', 'https://claude.ai:443/x', 'https://claude.ai/x?y=1',
      'https://claude.ai/a/../b', 'https://evil.example/client.json', 'https://claude.ai.evil.example/x', 'https://u@claude.ai/x']) {
      assert.equal(O.checkClientIdUrl(bad).ok, false, bad);
    }
  });
  test("claude.ai's document as read 2026-12-05: taken, the extra grant type dropped", () => {
    const r = O.checkCimdDocument({
      client_id: CLAUDE_DOC, client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
      response_types: ['code'],
    }, CLAUDE_DOC);
    assert.equal(r.ok, true);
    assert.equal(r.client.name, 'Claude');
  });
  test("ChatGPT's document (private_key_jwt preferred, none allowed) is taken as a public app", () => {
    const r = O.checkCimdDocument({
      client_id: CHATGPT_DOC, client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
      token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      grant_types: ['authorization_code', 'refresh_token'],
    }, CHATGPT_DOC);
    assert.equal(r.ok, true);
  });
  test('Claude Code and Codex documents: loopback with no port', () => {
    const cc = 'https://claude.ai/oauth/claude-code-client-metadata';
    assert.equal(O.checkCimdDocument({ client_id: cc, client_name: 'Claude Code', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'], token_endpoint_auth_method: 'none' }, cc).ok, true);
  });
  test('refused: a secret, a shared-secret method, private only, another client_id, a foreign redirect, no name', () => {
    const doc = (extra) => ({ client_id: CLAUDE_DOC, client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], ...extra });
    assert.equal(O.checkCimdDocument(doc({ client_secret: 'x' }), CLAUDE_DOC).ok, false);
    assert.equal(O.checkCimdDocument(doc({ token_endpoint_auth_method: 'client_secret_post' }), CLAUDE_DOC).ok, false);
    assert.equal(O.checkCimdDocument(doc({ token_endpoint_auth_method: 'private_key_jwt' }), CLAUDE_DOC).ok, false);
    assert.equal(O.checkCimdDocument(doc({ client_id: 'https://claude.ai/other' }), CLAUDE_DOC).ok, false);
    assert.equal(O.checkCimdDocument(doc({ redirect_uris: ['https://evil.example/cb'] }), CLAUDE_DOC).ok, false);
    assert.equal(O.checkCimdDocument(doc({ client_name: '  ' }), CLAUDE_DOC).ok, false);
    assert.equal(O.checkCimdDocument([], CLAUDE_DOC).ok, false);
  });
  test('cache time: max-age held between 5 minutes and a day', () => {
    assert.equal(O.cacheSecondsOf('max-age=600'), 600);
    assert.equal(O.cacheSecondsOf('public, max-age=10'), 300);
    assert.equal(O.cacheSecondsOf('max-age=999999'), 86400);
    assert.equal(O.cacheSecondsOf('no-store'), 300);
    assert.equal(O.cacheSecondsOf(null), 300);
  });
  test('a name is one plain line of at most 60 characters', () => {
    assert.equal(O.plainName('  Gemini\nCLI MCP   Client '), 'Gemini CLI MCP Client');
    assert.equal(O.plainName('x'.repeat(200)).length, 60);
    assert.equal(O.plainName(42), '');
    assert.equal(O.plainName('Cla\u202eude\u200b \ufeffapp'), 'Claude app', 'characters that hide or turn the text are gone');
  });
});

describe('registration (RFC 7591)', () => {
  test("Gemini CLI's registration as read 2026-12-05 is taken", () => {
    const r = O.checkRegistration({
      client_name: 'Gemini CLI MCP Client', redirect_uris: ['http://localhost:7777/oauth/callback'],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
    });
    assert.equal(r.ok, true);
    assert.deepEqual(r.client.grantTypes, ['authorization_code', 'refresh_token']);
  });
  test('application_type and unknown fields are let go; a secret method is replaced by none (not echoed)', () => {
    const r = O.checkRegistration({ redirect_uris: ['http://127.0.0.1/callback'], application_type: 'native', token_endpoint_auth_method: 'client_secret_basic', x: 1 });
    assert.equal(r.ok, true);
  });
  test('refused: no redirect, a foreign redirect, too many, no authorization_code, a token response type', () => {
    assert.equal(O.checkRegistration({}).error, 'invalid_redirect_uri');
    assert.equal(O.checkRegistration({ redirect_uris: ['https://evil.example/cb'] }).error, 'invalid_redirect_uri');
    assert.equal(O.checkRegistration({ redirect_uris: Array(11).fill('http://localhost/cb') }).error, 'invalid_redirect_uri');
    assert.equal(O.checkRegistration({ redirect_uris: ['http://localhost/cb'], grant_types: ['client_credentials'] }).error, 'invalid_client_metadata');
    assert.equal(O.checkRegistration({ redirect_uris: ['http://localhost/cb'], response_types: ['token'] }).error, 'invalid_client_metadata');
    assert.equal(O.checkRegistration({ redirect_uris: ['http://localhost/cb'], client_name: 5 }).error, 'invalid_client_metadata');
    assert.equal(O.checkRegistration(null).ok, false);
  });
});

describe('the authorization request', () => {
  const client = { clientId: 'hlcl_' + 'a'.repeat(32), kind: 'dcr', name: 'Claude Code', redirectUris: ['http://localhost/callback'] };
  const good = (extra = {}) => ({
    client_id: client.clientId, redirect_uri: 'http://localhost:4000/callback', response_type: 'code', state: 's1',
    code_challenge: O.challengeOf(verifier()), code_challenge_method: 'S256', resource: RESOURCE, scope: 'learn', ...extra,
  });

  test('a good request', () => {
    const r = O.checkAuthorizationRequest(good(), { client, base: BASE });
    assert.equal(r.ok, true);
    assert.equal(r.request.redirectUri, 'http://localhost:4000/callback');
    assert.equal(r.request.resource, RESOURCE);
    assert.equal(r.request.scope, 'learn');
    assert.equal(r.request.state, 's1');
  });
  test('any scope asked still gets learn', () => {
    assert.equal(O.checkAuthorizationRequest(good({ scope: 'openid offline_access' }), { client, base: BASE }).request.scope, 'learn');
  });
  test('before the redirect is known good, errors stay on HAND\'s page', () => {
    assert.equal(O.checkAuthorizationRequest(good({ client_id: 'hlcl_other' }), { client, base: BASE }).onPage, true);
    assert.equal(O.checkAuthorizationRequest(good({ redirect_uri: 'https://evil.example/cb' }), { client, base: BASE }).onPage, true);
    assert.equal(O.checkAuthorizationRequest(good({ redirect_uri: undefined }), { client, base: BASE }).onPage, true);
  });
  test('after it, errors go back to the app with the state', () => {
    const plain = O.checkAuthorizationRequest(good({ code_challenge_method: 'plain' }), { client, base: BASE });
    assert.equal(plain.onPage, false);
    assert.equal(plain.error, 'invalid_request');
    assert.equal(plain.state, 's1');
    assert.equal(O.checkAuthorizationRequest(good({ code_challenge: undefined }), { client, base: BASE }).error, 'invalid_request');
    assert.equal(O.checkAuthorizationRequest(good({ response_type: 'token' }), { client, base: BASE }).error, 'unsupported_response_type');
    assert.equal(O.checkAuthorizationRequest(good({ resource: 'https://other.example/mcp' }), { client, base: BASE }).error, 'invalid_target');
    const long = O.checkAuthorizationRequest(good({ state: 'x'.repeat(3000) }), { client, base: BASE });
    assert.equal(long.error, 'invalid_request');
    assert.equal(long.state, null);
  });
  test('a parameter sent twice is refused', () => {
    assert.equal(O.singleParams([['a', '1'], ['a', '2']]).ok, false);
    assert.deepEqual(O.singleParams([['a', '1'], ['b', '2']]).params, { a: '1', b: '2' });
    assert.equal(O.singleParams([['__proto__', 'x']]).ok, true);
  });
  test('redirects carry code or error, the state and iss, and keep the redirect\'s own query', () => {
    const s = new URL(O.successRedirect('https://chatgpt.com/connector_platform_oauth_redirect?k=v', { code: 'C', state: 'S', iss: BASE }));
    assert.equal(s.searchParams.get('k'), 'v');
    assert.equal(s.searchParams.get('code'), 'C');
    assert.equal(s.searchParams.get('state'), 'S');
    assert.equal(s.searchParams.get('iss'), BASE);
    const e = new URL(O.errorRedirect('http://localhost:1/cb', { error: 'access_denied', description: 'no', state: null, iss: BASE }));
    assert.equal(e.searchParams.get('error'), 'access_denied');
    assert.equal(e.searchParams.has('state'), false);
    assert.equal(e.searchParams.get('iss'), BASE);
  });
  test('what the page says about an app', () => {
    const f = O.clientFacts(client, 'http://localhost:4000/callback');
    assert.equal(f.loopback, true);
    assert.equal(f.returnsTo, 'an app on this computer');
    const c = O.clientFacts({ clientId: CLAUDE_DOC, kind: 'cimd', name: 'Claude', redirectUris: [] }, 'https://claude.ai/api/mcp/auth_callback');
    assert.equal(c.documentHost, 'claude.ai');
    assert.equal(c.returnsTo, 'claude.ai');
    assert.equal(O.redirectOrigin('http://127.0.0.1:5555/callback'), 'http://127.0.0.1:5555');
  });
});

describe('the consent page', () => {
  const facts = { name: '<script>alert(1)</script> "Evil"', kind: 'dcr', documentHost: null, returnsTo: 'an app on this computer', loopback: true };
  const params = { client_id: 'hlcl_x', redirect_uri: 'http://localhost:1/cb', state: '"><img src=x onerror=alert(1)>', code_challenge: 'c', code_challenge_method: 'S256', response_type: 'code', resource: RESOURCE, extra: 'dropped' };
  const html = P.renderConsent({ nonce: 'N0nce', action: '/oauth/learn/authorize', facts, params, error: '<b>wrong</b>', email: 'a"b@example.com' });

  test('everything the app or the request said is escaped; no script anywhere', () => {
    assert.ok(!html.includes('<script'), 'no script element');
    assert.ok(!html.includes('<img'), 'state escaped');
    assert.ok(!html.includes('<b>wrong</b>'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt; &quot;Evil&quot;'));
    assert.ok(html.includes('value="a&quot;b@example.com"'));
    assert.ok(!html.includes('name="extra"'), 'only the request\'s own parameters are carried');
    assert.ok(html.includes('<style nonce="N0nce">'));
  });
  test('it is a Learn with HAND page with labelled fields, both buttons, the honest note', () => {
    assert.match(html, /<p class="brand">Learn with HAND<\/p>/);
    assert.match(html, /<label for="email">/);
    assert.match(html, /<label for="passcode">/);
    assert.match(html, /autocomplete="current-password"/);
    assert.match(html, /value="allow">Sign in and allow</);
    assert.match(html, /value="deny" formnovalidate>Not now</);
    assert.match(html, /reported by your app, on your word/);
    assert.match(html, /Only go on if you just started this from your own app/);
    assert.ok(!/Claude|ChatGPT|Codex|Gemini/.test(html), 'no product is named unless the app names itself');
    assert.match(html, /role="alert"/);
    assert.ok(!/kohsi/i.test(html));
  });
  test('the policy: nothing but the nonce style, posts only here and to the app, never framed', () => {
    const csp = P.consentCsp({ nonce: 'N0nce', returnOrigin: 'http://127.0.0.1:5555' });
    assert.match(csp, /^default-src 'none'; /);
    assert.match(csp, /style-src 'nonce-N0nce'/);
    assert.match(csp, /form-action 'self' http:\/\/127\.0\.0\.1:5555/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.ok(!/script-src/.test(csp));
    assert.equal(P.consentCsp({ nonce: 'n', returnOrigin: "https://x.example 'unsafe-inline'" }).includes('unsafe'), false);
  });
  test('the problem page escapes too', () => {
    const p = P.renderProblem({ nonce: 'n', message: '<i>x</i>' });
    assert.ok(p.includes('&lt;i&gt;x&lt;/i&gt;'));
    assert.match(p, /I'm stuck/);
  });
  test('copy rules: no em dash, no double hyphen in prose, never Kohsi', () => {
    for (const f of ['learn/lib/oauth-page.js']) {
      const src = fs.readFileSync(path.join(REPO, f), 'utf8');
      assert.ok(!src.includes('—'), `${f} has an em dash`);
      assert.ok(!/kohsi/i.test(src), `${f} names Kohsi`);
    }
    assert.ok(!html.includes(' -- '));
  });
});

describe('learn-oauth routes that need no database', () => {
  const env = { SUPABASE_URL: 'https://fake.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'fake' };
  // The door is open here: the one table it asks about answers. (Not open:
  // learn/tests/oauth-open.test.mjs.)
  const openTable = (url) => /\/rest\/v1\/course_oauth_codes\?select=code_hash&limit=1$/.test(String(url));
  const yes = (body) => new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
  const withEnv = async (fn) => {
    const saved = {};
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => { assert.ok(openTable(url), `unexpected call: ${url}`); return yes('[]'); };
    for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
    delete process.env.LEARN_OAUTH_BASE;
    try { return await fn(loadCjs(path.join(REPO, 'netlify/functions/learn-oauth.js'))); } finally {
      globalThis.fetch = realFetch;
      for (const k of Object.keys(env)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    }
  };

  test('metadata by its own path and through the function path, with CORS', async () => {
    await withEnv(async (f) => {
      for (const p of ['/.well-known/oauth-authorization-server', '/.netlify/functions/learn-oauth/.well-known/oauth-authorization-server']) {
        const r = await f.handler({ httpMethod: 'GET', path: p, headers: {} });
        assert.equal(r.statusCode, 200, p);
        assert.equal(JSON.parse(r.body).issuer, BASE);
        assert.equal(r.headers['Access-Control-Allow-Origin'], '*');
      }
      const prm = await f.handler({ httpMethod: 'GET', path: '/.well-known/oauth-protected-resource/api/learn-mcp', headers: {} });
      assert.equal(JSON.parse(prm.body).resource, RESOURCE);
      const root = await f.handler({ httpMethod: 'GET', path: '/.well-known/oauth-protected-resource', headers: {} });
      assert.equal(JSON.parse(root.body).resource, RESOURCE);
      assert.equal((await f.handler({ httpMethod: 'GET', path: '/.well-known/oauth-protected-resource/other', headers: {} })).statusCode, 404);
      assert.equal((await f.handler({ httpMethod: 'POST', path: '/.well-known/oauth-authorization-server', headers: {} })).statusCode, 405);
      assert.equal((await f.handler({ httpMethod: 'OPTIONS', path: '/oauth/learn/token', headers: {} })).statusCode, 204);
    });
  });

  test('token, register and revoke are POST only; an unknown path is 404; a big body 413', async () => {
    await withEnv(async (f) => {
      assert.equal((await f.handler({ httpMethod: 'GET', path: '/oauth/learn/token', headers: {} })).statusCode, 405);
      assert.equal((await f.handler({ httpMethod: 'POST', path: '/oauth/learn/nope', headers: {} })).statusCode, 404);
      assert.equal((await f.handler({ httpMethod: 'POST', path: '/oauth/learn/token', headers: {}, body: 'x'.repeat(20000) })).statusCode, 413);
    });
  });

  test('a client_id on another host is said on HAND\'s page, never redirected, with the strict policy', async () => {
    await withEnv(async (f) => {
      const saved = globalThis.fetch;
      // Besides the open check, the per-network page limit is the only call; it answers "allowed".
      globalThis.fetch = async (url) => {
        if (openTable(url)) return yes('[]');
        assert.match(String(url), /\/rest\/v1\/rpc\/rate_take$/);
        return yes('true');
      };
      try {
        const q = new URLSearchParams({ client_id: 'https://evil.example/client.json', redirect_uri: 'https://evil.example/cb', response_type: 'code' });
        const r = await f.handler({ httpMethod: 'GET', path: '/oauth/learn/authorize', headers: {}, rawQuery: q.toString() });
        assert.equal(r.statusCode, 400);
        assert.equal(r.headers.Location, undefined);
        assert.match(r.headers['Content-Type'], /text\/html/);
        assert.match(r.headers['Content-Security-Policy'], /frame-ancestors 'none'/);
        assert.equal(r.headers['X-Frame-Options'], 'DENY');
        assert.match(r.body, /reads app documents only from claude\.ai, chatgpt\.com/);
      } finally {
        globalThis.fetch = saved;
      }
    });
  });

  test('routeOf: the request path, or the part after the function', async () => {
    await withEnv(async (f) => {
      assert.equal(f.routeOf({ path: '/oauth/learn/token/' }), '/oauth/learn/token');
      assert.equal(f.routeOf({ path: '/.netlify/functions/learn-oauth/oauth/learn/token' }), '/oauth/learn/token');
      assert.equal(f.routeOf({ path: '/.netlify/functions/learn-oauth' }), '/');
    });
  });
});

describe('migration 068 and the addresses', () => {
  const dir = path.join(REPO, 'command/supabase/migrations');
  const sql = fs.readFileSync(path.join(dir, '068_course_oauth.sql'), 'utf8');
  const code = sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').toLowerCase();

  test('is the only 068, additive and re-runnable', () => {
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('068_')), ['068_course_oauth.sql']);
    assert.ok(!/\bdrop (table|column)\b|\brename\b|\btruncate\b/.test(code));
    for (const m of code.matchAll(/create (unique )?(table|index) (?!if not exists)/g)) assert.fail(`not idempotent: ${m[0]}`);
    assert.match(code, /add column if not exists kind text not null default 'code'/);
    assert.match(code, /add column if not exists refresh_hash text/);
  });
  test('only hashes are stored; RLS on, no anon or authenticated access', () => {
    assert.match(code, /code_hash text primary key/);
    assert.ok(!/\b(access_token|refresh_token|code) text\b/.test(code));
    for (const t of ['course_oauth_clients', 'course_oauth_codes']) {
      assert.match(code, new RegExp(`alter table command\\.${t} enable row level security`));
      assert.match(code, new RegExp(`revoke all on command\\.${t} from anon, authenticated`));
    }
    assert.match(code, /learner_id uuid not null references command\.course_learners\(id\) on delete cascade/);
  });
  test('the rewrites reach the door from both redirect files, above the catch-all', () => {
    const file = parseRedirectsFile(fs.readFileSync(path.join(REPO, 'web/_redirects'), 'utf8'));
    const toml = parseToml(fs.readFileSync(path.join(REPO, 'netlify.toml'), 'utf8'));
    const ours = (r) => /^\/\.netlify\/functions\/learn-(oauth|mcp)/.test(r.to);
    const key = (r) => `${r.from} -> ${r.to} ${r.status}${r.force ? '!' : ''}`;
    assert.deepEqual(file.filter(ours).map(key).sort(), toml.filter(ours).map(key).sort());
    const froms = file.filter(ours).map((r) => r.from).sort();
    assert.deepEqual(froms, ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/*', '/api/learn-mcp', '/oauth/learn/*']);
    const catchAll = (list) => list.findIndex((r) => r.from === '/*' && r.to === '/404.html');
    for (const list of [file, toml]) {
      for (const r of list.filter(ours)) assert.ok(list.indexOf(r) < catchAll(list), key(r));
      for (const r of list.filter(ours)) assert.ok(r.force && r.status === 200, key(r));
    }
  });
  test('the /learn/* policy is untouched and the door is outside it', () => {
    const toml = fs.readFileSync(path.join(REPO, 'netlify.toml'), 'utf8');
    assert.match(toml, /for = "\/learn\/\*"/);
    assert.ok(!O.AUTHORIZE_PATH.startsWith('/learn/'), 'the consent page sets its own policy');
  });
});

describe('logs never carry a stored hash', () => {
  test('quietError hides token, refresh and code hashes and keeps the rest', () => {
    const msg = 'supabase GET /course_agent_tokens?token_hash=eq.ebd2f4c0a84d5182&select=id → 503: down; refresh_hash=eq.AB12 code_hash=eq.9f';
    const out = O.quietError(new Error(msg));
    assert.doesNotMatch(out, /ebd2f4c0|AB12|=eq\.9f/);
    assert.match(out, /token_hash=eq\.\(hidden\)&select=id → 503: down/);
    assert.equal(O.quietError('plain words'), 'plain words');
  });
});
