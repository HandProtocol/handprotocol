// Learn with HAND's sign-in door for a learner's own AI app (OAuth 2.1 for the
// learn-mcp endpoint). Pure rules only: no database, no network, the clock
// passed in. netlify/functions/_learn-oauth.js applies them; the consent page
// is learn/lib/oauth-page.js.
//
// The design follows these, read 2026-12-05: the MCP authorization spec
// (2025-11-25 and 2026-07-28), RFC 6749 (errors), RFC 7636 (PKCE, S256
// only), RFC 8252 7.3 (loopback redirects on any port), RFC 8414 (server
// metadata), RFC 8707 (resource), RFC 9207 (iss), RFC 9728 (protected
// resource metadata), RFC 7591 (registration), RFC 7009 (revocation) and the
// Client ID Metadata Document draft.
//
// A connection made here is a row of command.course_agent_tokens (kind
// 'oauth', migration 068): the same table as a pasted code, so it shares the
// five-connection cap, the 90-day idle end, the course home's list with its
// Disconnect button and the "sign out everywhere" that ends them all.
//
// CommonJS: the Netlify function requires it (esbuild bundles it) and the
// tests load it with learn/tests/helpers/load-cjs.mjs.

const crypto = require('crypto');

const SITE = 'https://handprotocol.org';
// The address people add to their app, and the old one the pasted codes use.
const MCP_PATH = '/api/learn-mcp';
const MCP_PATHS = Object.freeze([MCP_PATH, '/.netlify/functions/learn-mcp']);
const PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource';
const AUTHORIZATION_SERVER_PATH = '/.well-known/oauth-authorization-server';
const AUTHORIZE_PATH = '/oauth/learn/authorize';
const TOKEN_PATH = '/oauth/learn/token';
const REGISTER_PATH = '/oauth/learn/register';
const REVOKE_PATH = '/oauth/learn/revoke';

// One scope: the learner's courses, through their own app. A client that
// names others (offline_access, openid) is given this one; the answer's
// "scope" says what was granted (RFC 6749 3.3).
const SCOPE = 'learn';

const LIFETIMES = Object.freeze({
  codeSeconds: 60,
  accessSeconds: 3600,
  // The same as a pasted code (AGENT_TOKEN_IDLE_DAYS in _learn-shared.js):
  // a connection unused this long ends.
  idleDays: 90,
});

// Opaque tokens, 32 random bytes each. Only their SHA-256 is stored.
const PREFIX = Object.freeze({ code: 'hlc_', access: 'hla_', refresh: 'hlr_' });
const TOKEN_SHAPE = /^hl(c|a|r)_[A-Za-z0-9_-]{43}$/;
const KIND_BY_TAG = Object.freeze({ c: 'code', a: 'access', r: 'refresh' });
const CLIENT_PREFIX = 'hlcl_';
const CLIENT_ID_SHAPE = /^hlcl_[A-Za-z0-9_-]{32}$/;

// Where a client document (CIMD) is read from at all. Widening this is a
// code change with a test, never a setting.
const CIMD_HOSTS = Object.freeze(['claude.ai', 'chatgpt.com']);
// Where an https redirect may point (a registered client or a client
// document). Every other app signs in through a loopback address on the
// learner's own computer (Claude Code, Codex, Gemini CLI). Read 2026-12-05:
// claude.ai/api/mcp/auth_callback (claude.ai, the desktop and phone apps),
// chatgpt.com/connector_platform_oauth_redirect (ChatGPT, since this server
// sends iss), oauth-redirect.googleusercontent.com/r/... (the Gemini app,
// which registers itself).
const CALLBACK_HOSTS = Object.freeze(['claude.ai', 'claude.com', 'chatgpt.com', 'oauth-redirect.googleusercontent.com']);
const LOOPBACK_HOSTS = Object.freeze(['localhost', '127.0.0.1', '[::1]']);

const URI_MAX = 512;
const REDIRECTS_MAX = 10;
const NAME_MAX = 60;
const STATE_MAX = 2048;
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const CIMD_CACHE_SECONDS = Object.freeze({ min: 300, max: 86400 });

const ERRORS = Object.freeze([
  'invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client', 'unsupported_grant_type',
  'invalid_scope', 'access_denied', 'unsupported_response_type', 'server_error', 'temporarily_unavailable',
  'invalid_redirect_uri', 'invalid_client_metadata', 'unsupported_token_type', 'invalid_target', 'invalid_token',
]);

const isText = (v) => typeof v === 'string';
const fail = (error, description, extra = {}) => ({ ok: false, error, error_description: description, ...extra });

function oauthError(error, description) {
  if (!ERRORS.includes(error)) throw new Error(`"${error}" is not an OAuth error this server answers`);
  return { error, error_description: description };
}

// --------------------------------------------------------------- base --

// The site's own address with no trailing slash. LEARN_OAUTH_BASE overrides
// it (the local stack: http://127.0.0.1:<port>); anything but an http(s)
// origin falls back to the site.
function baseOf(value) {
  if (!isText(value) || !value) return SITE;
  try {
    const u = new URL(value);
    if ((u.protocol === 'https:' || u.protocol === 'http:') && (u.pathname === '/' || u.pathname === '')) return u.origin;
  } catch (_) { /* not a URL */ }
  return SITE;
}

const resourceOf = (base) => `${base}${MCP_PATH}`;
const resourceMetadataUrl = (base, mcpPath = MCP_PATH) => `${base}${PROTECTED_RESOURCE_PATH}${mcpPath}`;

// ------------------------------------------------------- metadata docs --

// RFC 9728, for the MCP address asked about (either path of the one server).
function protectedResourceMetadata(base, mcpPath = MCP_PATH) {
  return {
    resource: `${base}${MCP_PATHS.includes(mcpPath) ? mcpPath : MCP_PATH}`,
    authorization_servers: [base],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Learn with HAND',
    resource_documentation: `${base}/learn/`,
  };
}

// RFC 8414. No offline_access, no OpenID scopes; public clients only.
function authorizationServerMetadata(base) {
  return {
    issuer: base,
    authorization_endpoint: `${base}${AUTHORIZE_PATH}`,
    token_endpoint: `${base}${TOKEN_PATH}`,
    registration_endpoint: `${base}${REGISTER_PATH}`,
    revocation_endpoint: `${base}${REVOKE_PATH}`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${base}/learn/`,
  };
}

// The 401's WWW-Authenticate (RFC 6750 3, RFC 9728 5.1). error only when a
// token came and is no good.
function bearerChallenge(base, { error = null, mcpPath = MCP_PATH } = {}) {
  const parts = ['realm="hand-learn"', `resource_metadata="${resourceMetadataUrl(base, MCP_PATHS.includes(mcpPath) ? mcpPath : MCP_PATH)}"`, `scope="${SCOPE}"`];
  if (error) parts.push(`error="${oauthError(error, '').error}"`);
  return `Bearer ${parts.join(', ')}`;
}

// --------------------------------------------------------------- PKCE --

const challengeOf = (verifier) => crypto.createHash('sha256').update(String(verifier), 'ascii').digest('base64url');
const isCodeChallenge = (v) => isText(v) && CHALLENGE.test(v);

// S256 only: with plain, the challenge alone would be the proof.
function verifyPkce({ verifier, challenge }) {
  if (!isText(verifier) || !VERIFIER.test(verifier) || !isCodeChallenge(challenge)) return false;
  return crypto.timingSafeEqual(Buffer.from(challengeOf(verifier)), Buffer.from(challenge));
}

// ---------------------------------------------------------- redirects --

function parseUrl(value) {
  if (!isText(value) || !value || value.length > URI_MAX) return null;
  try {
    return new URL(value);
  } catch (_) {
    return null;
  }
}

const isLoopbackUrl = (u) => u.protocol === 'http:' && LOOPBACK_HOSTS.includes(u.hostname);

// Loopback over http on any port (RFC 8252 7.3), or https on an allowed host
// with no port. Never a fragment or a name and password.
function checkRedirectUri(value, { hosts = CALLBACK_HOSTS } = {}) {
  const u = parseUrl(value);
  if (!u) return fail('invalid_redirect_uri', 'A redirect URI must be an absolute address of at most 512 characters.');
  if (u.hash || value.includes('#')) return fail('invalid_redirect_uri', 'A redirect URI has no fragment.');
  if (u.username || u.password) return fail('invalid_redirect_uri', 'A redirect URI has no name or password in it.');
  if (isLoopbackUrl(u)) return { ok: true, kind: 'loopback' };
  if (u.protocol === 'https:' && u.port === '' && hosts.includes(u.hostname)) return { ok: true, kind: 'https' };
  return fail('invalid_redirect_uri', `A redirect URI must be http://localhost, http://127.0.0.1 or http://[::1] on any port, or https on ${hosts.join(', ')}.`);
}

// The registered URI the presented one matches, as presented, or null. A
// loopback one matches with the port ignored; any other only as the same string.
function findRedirect(registered, presented) {
  if (!isText(presented) || !Array.isArray(registered)) return null;
  if (registered.includes(presented)) return presented;
  const asked = parseUrl(presented);
  if (!asked || !isLoopbackUrl(asked) || asked.hash || presented.includes('#') || asked.username || asked.password) return null;
  const same = (entry) => {
    const u = parseUrl(entry);
    return !!(u && isLoopbackUrl(u) && u.hostname === asked.hostname && u.pathname === asked.pathname && u.search === asked.search);
  };
  return registered.some(same) ? presented : null;
}

// The origin a browser is sent back to, for the consent page's form-action.
function redirectOrigin(uri) {
  const u = parseUrl(uri);
  return u ? u.origin : null;
}

// ----------------------------------------------------------- resource --

// RFC 8707. Either path of the one MCP server (scheme and host in any case,
// one trailing slash allowed), always answered as the canonical address.
// None sent means that address too (RFC 8707 2: a default).
function checkResource(value, base) {
  const canonical = resourceOf(base);
  if (value === undefined || value === null || value === '') return { ok: true, resource: canonical };
  const u = parseUrl(value);
  const no = fail('invalid_target', `The resource must be ${canonical}.`);
  if (!u || u.search || u.hash || value.includes('#') || u.username || u.password) return no;
  const p = u.pathname.length > 1 && u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname;
  if (u.origin.toLowerCase() !== base.toLowerCase() || !MCP_PATHS.includes(p)) return no;
  return { ok: true, resource: canonical };
}

// ------------------------------------------------------------- scopes --

// Whatever is asked, the one scope is granted; a request naming only others
// still gets it (the answer's scope says so). Nothing is refused here, so an
// app that adds a scope of its own still connects.
function grantedScope() {
  return SCOPE;
}

// ------------------------------------------------------------- tokens --

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

function mintToken(kind, random = crypto.randomBytes) {
  const prefix = PREFIX[kind];
  if (!prefix) throw new Error('A token is one of: code, access, refresh');
  const token = `${prefix}${random(32).toString('base64url')}`;
  return { token, hash: hashToken(token) };
}

function tokenKindOf(value) {
  const m = isText(value) ? TOKEN_SHAPE.exec(value) : null;
  return m ? KIND_BY_TAG[m[1]] : null;
}

function newClientId(random = crypto.randomBytes) {
  return `${CLIENT_PREFIX}${random(24).toString('base64url')}`;
}
const isRegisteredClientId = (v) => isText(v) && CLIENT_ID_SHAPE.test(v);

function tokenResponse({ accessToken, refreshToken }) {
  return { access_token: accessToken, token_type: 'Bearer', expires_in: LIFETIMES.accessSeconds, refresh_token: refreshToken, scope: SCOPE };
}

// ---------------------------------------------------------- lifetimes --

const plus = (now, ms) => new Date(new Date(now).getTime() + ms).toISOString();
const codeExpiresAt = (now) => plus(now, LIFETIMES.codeSeconds * 1000);
const accessExpiresAt = (now) => plus(now, LIFETIMES.accessSeconds * 1000);

// A connection row { last_used_at, created_at } left idle past the limit.
function idleEnded(row, now) {
  const used = Date.parse((row && (row.last_used_at || row.created_at)) || '');
  return Number.isFinite(used) && used < new Date(now).getTime() - LIFETIMES.idleDays * 86400 * 1000;
}

// ------------------------------------------------- client documents --

// One plain line: control characters and runs of space become one space;
// characters that hide or turn the text around are taken out.
function plainName(value) {
  if (!isText(value)) return '';
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
}

// The client_id as an address (CIMD draft 3): https, a plain path, no
// query, fragment, port or name; on an allowed host; in its plain form.
function checkClientIdUrl(value, { hosts = CIMD_HOSTS } = {}) {
  const u = parseUrl(value);
  if (!u) return fail('invalid_client', 'That client_id is neither a registered app nor an https address.');
  if (u.protocol !== 'https:') return fail('invalid_client', 'A client_id address must be https.');
  if (u.href !== value) return fail('invalid_client', 'A client_id address must be written in its plain form.');
  if (u.username || u.password || u.search || u.hash || u.port) return fail('invalid_client', 'A client_id address has no name, password, port, query or fragment.');
  if (u.pathname === '/' || /(^|\/)\.\.?(\/|$)/.test(u.pathname)) return fail('invalid_client', 'A client_id address needs a plain path.');
  if (!hosts.includes(u.hostname)) return fail('invalid_client', `Learn with HAND reads app documents only from ${hosts.join(', ')}.`);
  return { ok: true, host: u.hostname };
}

const SHARED_SECRET_METHODS = Object.freeze(['client_secret_basic', 'client_secret_post', 'client_secret_jwt']);
const GRANTS_KEPT = Object.freeze(['authorization_code', 'refresh_token']);

// authorization_code must be asked for; grant types not offered are dropped,
// not refused (RFC 7591 2), since claude.ai's document lists one more.
function checkGrantAndResponseTypes(doc) {
  const asked = doc.grant_types === undefined ? ['authorization_code'] : doc.grant_types;
  if (!Array.isArray(asked) || asked.some((t) => !isText(t)) || !asked.includes('authorization_code')) {
    return fail('invalid_client_metadata', 'grant_types must include authorization_code.');
  }
  const responseTypes = doc.response_types === undefined ? ['code'] : doc.response_types;
  if (!Array.isArray(responseTypes) || !responseTypes.length || responseTypes.some((t) => t !== 'code')) {
    return fail('invalid_client_metadata', 'response_types must be code.');
  }
  return { ok: true, grantTypes: [...new Set(asked.filter((t) => GRANTS_KEPT.includes(t)))], responseTypes: ['code'] };
}

function checkRedirectList(list, hosts) {
  if (!Array.isArray(list) || !list.length || list.length > REDIRECTS_MAX) {
    return fail('invalid_redirect_uri', `redirect_uris must list 1 to ${REDIRECTS_MAX} addresses.`);
  }
  for (const entry of list) {
    const r = checkRedirectUri(entry, { hosts });
    if (!r.ok) return r;
  }
  return { ok: true, redirectUris: [...new Set(list)] };
}

// A fetched client document (CIMD draft 4). Public clients only: a document
// naming private_key_jwt is taken when it also allows "none".
function checkCimdDocument(doc, clientId, { hosts = CALLBACK_HOSTS } = {}) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return fail('invalid_client', 'The app document must be a JSON object.');
  if (doc.client_id !== clientId) return fail('invalid_client', "The app document's client_id must be the address it was read from.");
  if ('client_secret' in doc || 'client_secret_expires_at' in doc) return fail('invalid_client', 'An app document must not hold a secret.');
  const method = doc.token_endpoint_auth_method === undefined ? 'none' : doc.token_endpoint_auth_method;
  if (SHARED_SECRET_METHODS.includes(method)) return fail('invalid_client', 'An app document must not use a shared secret.');
  const canBePublic = method === 'none' ||
    (Array.isArray(doc.token_endpoint_auth_methods_supported) && doc.token_endpoint_auth_methods_supported.includes('none'));
  if (!canBePublic) return fail('invalid_client', 'Learn with HAND takes public apps only: the document must allow token_endpoint_auth_method none.');
  const name = plainName(doc.client_name);
  if (!name) return fail('invalid_client', 'The app document needs a client_name.');
  const types = checkGrantAndResponseTypes(doc);
  if (!types.ok) return fail('invalid_client', types.error_description);
  const host = new URL(clientId).hostname;
  const redirects = checkRedirectList(doc.redirect_uris, [...new Set([host, ...hosts])]);
  if (!redirects.ok) return fail('invalid_client', `The app document's redirect_uris: ${redirects.error_description}`);
  return { ok: true, client: { clientId, name, redirectUris: redirects.redirectUris } };
}

// How long a fetched document is kept: its max-age, held to 5 minutes..24 hours.
function cacheSecondsOf(header) {
  const text = isText(header) ? header.toLowerCase() : '';
  if (/(^|,)\s*no-(store|cache)\b/.test(text)) return CIMD_CACHE_SECONDS.min;
  const age = /(^|,)\s*max-age=(\d+)\s*(,|$)/.exec(text);
  const seconds = age ? Number(age[2]) : 0;
  return Math.min(CIMD_CACHE_SECONDS.max, Math.max(CIMD_CACHE_SECONDS.min, seconds));
}

// ------------------------------------------------------- registration --

// RFC 7591, public clients only: the method is set to "none" whatever was
// asked (3.2.1 lets a server replace a value; the answer says so).
function checkRegistration(body, { hosts = CALLBACK_HOSTS } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('invalid_client_metadata', 'The registration must be a JSON object.');
  const redirects = checkRedirectList(body.redirect_uris, hosts);
  if (!redirects.ok) return redirects;
  const types = checkGrantAndResponseTypes(body);
  if (!types.ok) return types;
  if (body.client_name !== undefined && !isText(body.client_name)) return fail('invalid_client_metadata', 'client_name must be text.');
  return {
    ok: true,
    client: { name: plainName(body.client_name), redirectUris: redirects.redirectUris, grantTypes: types.grantTypes, responseTypes: types.responseTypes },
  };
}

// --------------------------------------------- the authorization request --

// RFC 6749 3.1: a parameter sent twice is an error. pairs: [key, value][].
function singleParams(pairs) {
  const params = {};
  for (const [k, v] of pairs) {
    if (Object.prototype.hasOwnProperty.call(params, k)) return fail('invalid_request', `The parameter "${String(k).slice(0, 40)}" was sent more than once.`);
    params[k] = v;
  }
  return { ok: true, params };
}

// params: the request's parameters; client: { clientId, redirectUris },
// already found. Until the redirect is known good, an error is shown on
// HAND's page (onPage) and never redirected; after it, an error goes back to
// the app with the state.
function checkAuthorizationRequest(params, { client, base }) {
  if (params.client_id !== client.clientId) return fail('invalid_request', 'The client_id does not match this app.', { onPage: true });
  const redirectUri = findRedirect(client.redirectUris, params.redirect_uri);
  if (!redirectUri) return fail('invalid_request', 'The redirect_uri is missing or is not one this app registered.', { onPage: true });
  const state = isText(params.state) ? params.state : null;
  const back = (error, description) => fail(error, description, { onPage: false, redirectUri, state: state !== null && state.length <= STATE_MAX ? state : null });
  if (state !== null && state.length > STATE_MAX) return back('invalid_request', `The state can be at most ${STATE_MAX} characters.`);
  if (params.response_type === undefined) return back('invalid_request', 'response_type is required.');
  if (params.response_type !== 'code') return back('unsupported_response_type', 'Only response_type=code.');
  if (params.code_challenge_method !== 'S256') return back('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
  if (!isCodeChallenge(params.code_challenge)) return back('invalid_request', 'code_challenge must be 43 base64url characters (S256).');
  const target = checkResource(params.resource, base);
  if (!target.ok) return back(target.error, target.error_description);
  return {
    ok: true,
    request: { clientId: client.clientId, redirectUri, state, codeChallenge: params.code_challenge, resource: target.resource, scope: grantedScope() },
  };
}

// The success redirect: code, state and iss (RFC 9207) on the redirect's own query.
function successRedirect(redirectUri, { code, state, iss }) {
  const u = new URL(redirectUri);
  u.searchParams.set('code', code);
  if (state !== null && state !== undefined) u.searchParams.set('state', state);
  u.searchParams.set('iss', iss);
  return u.href;
}

// An error redirect (RFC 6749 4.1.2.1), with iss as RFC 9207 asks for errors too.
function errorRedirect(redirectUri, { error, description, state, iss }) {
  const body = oauthError(error, description);
  const u = new URL(redirectUri);
  u.searchParams.set('error', body.error);
  if (body.error_description) u.searchParams.set('error_description', body.error_description);
  if (state !== null && state !== undefined) u.searchParams.set('state', state);
  u.searchParams.set('iss', iss);
  return u.href;
}

// What the consent page says about an app: its name (its own words for a
// registered app), and the host it sends the learner back to, which is the
// part a stranger cannot fake.
function clientFacts(client, redirectUri) {
  const u = new URL(redirectUri);
  const loopback = isLoopbackUrl(u);
  return {
    name: client.name || (loopback ? 'An app on this computer' : u.hostname),
    kind: client.kind,
    documentHost: client.kind === 'cimd' ? new URL(client.clientId).hostname : null,
    returnsTo: loopback ? 'an app on this computer' : u.hostname,
    loopback,
  };
}

// A database error's words with any stored hash taken out, for a log line:
// a hash is not the secret, but it is the key to a learner's connection.
function quietError(err) {
  const words = String(err && err.message !== undefined ? err.message : err);
  return words.replace(/\b(token_hash|refresh_hash|prev_refresh_hash|code_hash)=eq\.[0-9a-fA-F]+/g, '$1=eq.(hidden)');
}

module.exports = {
  quietError,
  SITE, MCP_PATH, MCP_PATHS, PROTECTED_RESOURCE_PATH, AUTHORIZATION_SERVER_PATH, AUTHORIZE_PATH, TOKEN_PATH, REGISTER_PATH, REVOKE_PATH,
  SCOPE, LIFETIMES, PREFIX, CIMD_HOSTS, CALLBACK_HOSTS, STATE_MAX, NAME_MAX, CIMD_CACHE_SECONDS,
  oauthError, baseOf, resourceOf, resourceMetadataUrl, protectedResourceMetadata, authorizationServerMetadata, bearerChallenge,
  challengeOf, isCodeChallenge, verifyPkce, checkRedirectUri, findRedirect, redirectOrigin, checkResource, grantedScope,
  hashToken, mintToken, tokenKindOf, newClientId, isRegisteredClientId, tokenResponse, codeExpiresAt, accessExpiresAt, idleEnded,
  plainName, checkClientIdUrl, checkCimdDocument, cacheSecondsOf, checkRegistration, singleParams, checkAuthorizationRequest,
  successRedirect, errorRedirect, clientFacts,
};
