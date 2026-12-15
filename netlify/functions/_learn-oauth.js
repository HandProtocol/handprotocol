// Learn with HAND's sign-in door, the part that touches the database: apps
// (registered or read from their client document), authorization codes,
// connections and their tokens. The rules are learn/lib/oauth.js; the HTTP
// side is learn-oauth.js; learn-mcp.js asks checkBearer() on every call.
//
// A connection is a row of command.course_agent_tokens (kind 'oauth',
// migration 068), so it is learner-scoped exactly like a pasted code: the
// same five-live cap, the same 90-day idle end, the same list and Disconnect
// on the course home, and "sign out everywhere" ends it.
//
// Never logged or stored: a code, a token, a passcode. Only SHA-256 hex.
// Underscore prefix keeps Netlify from deploying this as an endpoint.

const rules = require('../../learn/lib/oauth.js');
const shared = require('./_learn-shared.js');

const { sb, env, limit, logEvent, getLearner, checkAgentToken, coarseNetworkOf, registry, AGENT_TOKENS_MAX_LIVE } = shared;
const { hashKey, take } = require('./_ratelimit.js');

const MINUTE = 60;
// Limits of this door. The sign-in itself is learn-api's (actionLogin), with
// every one of its limits, so the consent page adds none of its own there.
const LIMITS = {
  // Registrations per network (an IPv6 /56). Claude.ai and ChatGPT read a
  // client document instead, so this counts apps on learners' own computers.
  register: ['learn:oauth:register', 60 * MINUTE, 20],
  // Showing the consent page per network: it may read a client document.
  authorize: ['learn:oauth:authorize', 10 * MINUTE, 120],
  // Token calls that fail, per network; a good one never counts here.
  tokenBad: ['learn:oauth:token-bad', 10 * MINUTE, 60],
  // Token calls per connection (refreshes) and per learner (code exchanges).
  tokenGrant: ['learn:oauth:token', 60 * MINUTE, 60],
  revoke: ['learn:oauth:revoke', 10 * MINUTE, 60],
};

const CIMD_TIMEOUT_MS = 5000;
const CIMD_MAX_BYTES = 10240;
const UNUSED_APP_DAYS = 30;
// last_used_at is written at most this often per connection (as for codes).
const TOUCH_MS = 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const base = () => rules.baseOf(env('LEARN_OAUTH_BASE'));
const iso = (d) => new Date(d).toISOString();
const ok = (fields) => ({ ok: true, ...fields });
// An endpoint's answer: status, JSON body (null: none), extra headers.
const answer = (status, body, headers = {}) => ({ status, body, headers });
const refuse = (error, description, status = 400, headers = {}) => answer(status, rules.oauthError(error, description), headers);
const enc = encodeURIComponent;

// --------------------------------------------------------- open or not --
// Migration 068 is the switch: until its tables exist the door says "not
// open yet" and learn-mcp answers exactly as it did before there was one.
// Asked of the table 068 makes last. The answer is kept a short while per
// running function, so applying the migration opens the door within a minute
// and taking its tables away shuts it within five.

const STATE_TTL_MS = { open: 5 * 60 * 1000, closed: 60 * 1000 };
let remembered = null; // { state, until }

const missing068 = (err) => /course_oauth_|refresh_hash|access_expires_at/.test(String(err && err.message)) &&
  (err.status === 404 || /PGRST20[45]|42P01|42703|does not exist|schema cache/.test(String(err.message)));

// 'open', 'closed' or 'unknown' (the database cannot be read and nothing is
// remembered). Never throws.
async function doorState({ now = Date.now() } = {}) {
  if (remembered && now < remembered.until) return remembered.state;
  if (!env('SUPABASE_URL') || !env('SUPABASE_SERVICE_ROLE_KEY')) return 'closed';
  let state;
  try {
    await sb('/course_oauth_codes?select=code_hash&limit=1');
    state = 'open';
  } catch (err) {
    if (!missing068(err)) {
      console.warn('learn-oauth cannot tell if sign-in is open:', rules.quietError(err));
      return remembered ? remembered.state : 'unknown';
    }
    state = 'closed';
  }
  remembered = { state, until: now + STATE_TTL_MS[state] };
  return state;
}

// ----------------------------------------------------------------- apps --

function rowToClient(row) {
  return { clientId: row.client_id, kind: row.kind, name: row.name || '', redirectUris: row.redirect_uris || [] };
}

async function clientRow(clientId) {
  const rows = await sb(`/course_oauth_clients?client_id=eq.${enc(clientId)}&select=client_id,kind,name,redirect_uris,cached_until`);
  return rows && rows[0] ? rows[0] : null;
}

// Reads a client document from an allowed host: no redirects, 5 seconds,
// 10 KB. fetchImpl is the global fetch (tests pass their own).
async function fetchClientDocument(clientId, fetchImpl = fetch) {
  const address = rules.checkClientIdUrl(clientId);
  if (!address.ok) return address;
  const no = (why) => ({ ok: false, error: 'invalid_client', error_description: `Learn with HAND could not read the app document at ${address.host} (${why}).` });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), CIMD_TIMEOUT_MS);
  try {
    const res = await fetchImpl(clientId, { redirect: 'manual', signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (res.status !== 200) return no(`it answered ${res.status}`);
    const text = await res.text();
    if (Buffer.byteLength(text) > CIMD_MAX_BYTES) return no('it is over 10 KB');
    let doc;
    try { doc = JSON.parse(text); } catch (_) { return no('it is not JSON'); }
    const checked = rules.checkCimdDocument(doc, clientId);
    if (!checked.ok) return checked;
    const cc = res.headers && typeof res.headers.get === 'function' ? res.headers.get('cache-control') : null;
    return ok({ client: checked.client, cacheSeconds: rules.cacheSecondsOf(cc) });
  } catch (err) {
    return no(err && err.name === 'AbortError' ? 'it took too long' : 'the request failed');
  } finally {
    clearTimeout(timer);
  }
}

// { ok, client: { clientId, kind, name, redirectUris } } or an invalid_client failure.
async function resolveClient(clientId, { now = new Date(), fetchImpl } = {}) {
  if (typeof clientId !== 'string' || !clientId) return { ok: false, error: 'invalid_client', error_description: 'client_id is required.' };
  if (clientId.startsWith('https://')) {
    const address = rules.checkClientIdUrl(clientId);
    if (!address.ok) return address;
    const cached = await clientRow(clientId);
    if (cached && cached.kind === 'cimd' && Date.parse(cached.cached_until || '') > now.getTime()) return ok({ client: rowToClient(cached) });
    const fetched = await fetchClientDocument(clientId, fetchImpl);
    if (!fetched.ok) return fetched;
    const row = {
      client_id: clientId,
      kind: 'cimd',
      name: fetched.client.name,
      redirect_uris: fetched.client.redirectUris,
      cached_until: iso(now.getTime() + fetched.cacheSeconds * 1000),
    };
    await sb('/course_oauth_clients?on_conflict=client_id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: row });
    return ok({ client: rowToClient(row) });
  }
  const row = rules.isRegisteredClientId(clientId) ? await clientRow(clientId) : null;
  if (!row || row.kind !== 'dcr') {
    return { ok: false, error: 'invalid_client', error_description: 'Learn with HAND does not know that client_id. The app registers first.' };
  }
  return ok({ client: rowToClient(row) });
}

// POST /oauth/learn/register (RFC 7591), public apps only. 201 with what was registered.
async function registerClient(body, { net, now = new Date() }) {
  const limited = await limit(LIMITS.register, `net:${coarseNetworkOf(net)}`, false);
  if (limited) return answer(limited.statusCode, rules.oauthError(limited.statusCode === 429 ? 'invalid_request' : 'temporarily_unavailable', 'Too many registrations from here for now. Try again later.'), limited.headers);
  const checked = rules.checkRegistration(body);
  if (!checked.ok) return refuse(checked.error, checked.error_description);
  // Anyone may register, so an app nobody ever signed in with does not stay:
  // 30 days. A failure here is harmless.
  await sb(`/course_oauth_clients?kind=eq.dcr&last_used_at=is.null&created_at=lt.${enc(iso(now.getTime() - UNUSED_APP_DAYS * 86400 * 1000))}`, { method: 'DELETE', prefer: 'return=minimal' })
    .catch((err) => console.warn('learn-oauth app sweep failed:', rules.quietError(err)));
  const clientId = rules.newClientId();
  await sb('/course_oauth_clients', {
    method: 'POST',
    prefer: 'return=minimal',
    body: { client_id: clientId, kind: 'dcr', name: checked.client.name, redirect_uris: checked.client.redirectUris, ip_hash: hashKey(`net:${coarseNetworkOf(net)}`) },
  });
  return answer(201, {
    client_id: clientId,
    client_id_issued_at: Math.floor(now.getTime() / 1000),
    client_name: checked.client.name,
    redirect_uris: checked.client.redirectUris,
    grant_types: checked.client.grantTypes,
    response_types: checked.client.responseTypes,
    token_endpoint_auth_method: 'none',
  });
}

// --------------------------------------------- the authorization request --

// Step one of the consent page (GET, and again on the POST): the app, then
// the request in RFC order. pairs: [key, value][] of the request.
//   { ok, client, request, facts }      show the page
//   { ok: false, onPage, error }         say it on HAND's page, never redirect
//   { ok: false, redirectTo }            send the browser back with the error
async function startRequest(pairs, { now = new Date(), fetchImpl } = {}) {
  const single = rules.singleParams(pairs);
  if (!single.ok) return { ok: false, onPage: true, error: single.error_description };
  const found = await resolveClient(single.params.client_id, { now, fetchImpl });
  if (!found.ok) return { ok: false, onPage: true, error: found.error_description };
  const checked = rules.checkAuthorizationRequest(single.params, { client: found.client, base: base() });
  if (!checked.ok && checked.onPage) return { ok: false, onPage: true, error: checked.error_description };
  if (!checked.ok) {
    return { ok: false, redirectTo: rules.errorRedirect(checked.redirectUri, { error: checked.error, description: checked.error_description, state: checked.state, iss: base() }) };
  }
  return ok({ client: found.client, request: checked.request, params: single.params, facts: rules.clientFacts(found.client, checked.request.redirectUri) });
}

function denyRedirect(request) {
  return rules.errorRedirect(request.redirectUri, { error: 'access_denied', description: 'The learner did not allow it.', state: request.state, iss: base() });
}

// Live (not revoked, not idle) connections of a learner, by the same rule as
// the course home's list (shared liveAgentTokens), counted for the cap.
// An idle one is ended here, so 066's cap trigger (which counts rows not
// revoked) agrees with the count.
async function liveCount(learnerId, now) {
  const rows = await sb(`/course_agent_tokens?learner_id=eq.${learnerId}&revoked_at=is.null&select=id,created_at,last_used_at`);
  const idle = (rows || []).filter((r) => rules.idleEnded(r, now));
  for (const r of idle) await revokeConnection(r.id, now);
  return (rows || []).length - idle.length;
}

// Allow: a code good for 60 seconds, once. { ok, redirectTo } or
// { ok: false, error } (the five-connection cap) to show on the page.
async function issueCode({ learner, client, request, now = new Date() }) {
  if ((await liveCount(learner.id, now)) >= AGENT_TOKENS_MAX_LIVE) {
    return { ok: false, error: `You have ${AGENT_TOKENS_MAX_LIVE} apps connected. Disconnect one on your course home first, then try again.` };
  }
  const code = rules.mintToken('code');
  // Old codes go (a day past their end); a failure here is harmless.
  await sb(`/course_oauth_codes?expires_at=lt.${enc(iso(now.getTime() - 86400 * 1000))}`, { method: 'DELETE', prefer: 'return=minimal' })
    .catch((err) => console.warn('learn-oauth code sweep failed:', rules.quietError(err)));
  await sb('/course_oauth_codes', {
    method: 'POST',
    prefer: 'return=minimal',
    body: {
      code_hash: code.hash,
      client_id: client.clientId,
      learner_id: learner.id,
      redirect_uri: request.redirectUri,
      code_challenge: request.codeChallenge,
      resource: request.resource,
      label: rules.plainName(client.name) || null,
      expires_at: rules.codeExpiresAt(now),
    },
  });
  await sb(`/course_oauth_clients?client_id=eq.${enc(client.clientId)}`, { method: 'PATCH', prefer: 'return=minimal', body: { last_used_at: iso(now) } })
    .catch((err) => console.warn('learn-oauth client touch failed:', rules.quietError(err)));
  return ok({ redirectTo: rules.successRedirect(request.redirectUri, { code: code.token, state: request.state, iss: base() }) });
}

// ------------------------------------------------------- connections --

const CONN_FIELDS = 'id,learner_id,label,kind,client_id,resource,created_at,last_used_at,revoked_at,access_expires_at';

async function revokeConnection(id, now = new Date()) {
  if (!UUID_RE.test(String(id))) return 0;
  const rows = await sb(`/course_agent_tokens?id=eq.${id}&revoked_at=is.null`, {
    method: 'PATCH', prefer: 'return=representation', body: { revoked_at: iso(now) },
  });
  return Array.isArray(rows) ? rows.length : 0;
}

const required = (params, names) => names.find((n) => typeof params[n] !== 'string' || params[n] === '');

// grant_type=authorization_code. The code (60 seconds, once), PKCE S256, the
// same redirect_uri and client_id it was issued for, and the same resource
// when one is sent. A code used twice is refused and the connection its
// first use made is ended (OAuth 2.1 4.1.3).
async function exchange(params, { now = new Date() } = {}) {
  const missing = required(params, ['code', 'code_verifier', 'redirect_uri', 'client_id']);
  if (missing) return refuse('invalid_request', `${missing} is required.`);
  const invalid = refuse('invalid_grant', 'That code is not valid. Start connecting again.');
  if (rules.tokenKindOf(params.code) !== 'code') return invalid;
  const hash = rules.hashToken(params.code);
  const rows = await sb(`/course_oauth_codes?code_hash=eq.${hash}&select=*`);
  const row = rows && rows[0];
  if (!row) return invalid;
  if (row.used_at) {
    if (row.grant_id) {
      const ended = await revokeConnection(row.grant_id, now);
      if (ended) await logEvent(row.learner_id, registry.defaultCourse, null, 'agent_revoke', { via: 'sign-in', reason: 'code_reused' });
    }
    return refuse('invalid_grant', 'That code was already used, so the connection it made has ended. Start connecting again.');
  }
  if (Date.parse(row.expires_at) <= now.getTime()) return refuse('invalid_grant', 'That code has run out (it lasts 60 seconds). Start connecting again.');
  if (params.client_id !== row.client_id) return refuse('invalid_grant', 'That code was issued to another app.');
  if (params.redirect_uri !== row.redirect_uri) return refuse('invalid_grant', 'The redirect_uri is not the one the code was issued for.');
  if (!rules.verifyPkce({ verifier: params.code_verifier, challenge: row.code_challenge })) {
    return refuse('invalid_grant', 'The code_verifier does not match the code_challenge.');
  }
  if (params.resource !== undefined) {
    const target = rules.checkResource(params.resource, base());
    if (!target.ok || target.resource !== row.resource) return refuse('invalid_target', `The resource must be ${row.resource}.`);
  }
  // Spent now, and only once even if two exchanges race.
  const spent = await sb(`/course_oauth_codes?code_hash=eq.${hash}&used_at=is.null`, {
    method: 'PATCH', prefer: 'return=representation', body: { used_at: iso(now) },
  });
  if (!Array.isArray(spent) || !spent.length) return refuse('invalid_grant', 'That code was already used. Start connecting again.');
  const learner = await getLearner(row.learner_id);
  if (!learner) return invalid;
  const limited = await limit(LIMITS.tokenGrant, `learner:${learner.id}`, true);
  if (limited) return refuse('invalid_request', 'Too many sign-ins from your apps this hour. Try again later.', 429, limited.headers);

  const access = rules.mintToken('access');
  const refresh = rules.mintToken('refresh');
  let made;
  try {
    made = await sb('/course_agent_tokens', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        learner_id: learner.id,
        token_hash: access.hash,
        label: row.label,
        kind: 'oauth',
        client_id: row.client_id,
        resource: row.resource,
        access_expires_at: rules.accessExpiresAt(now),
        refresh_hash: refresh.hash,
        last_used_at: iso(now),
      },
    });
  } catch (err) {
    // Two Allows at once both passed the count; 066's trigger held the cap.
    if (/course_agent_tokens_cap/.test(String(err.message))) {
      return refuse('access_denied', `The learner has ${AGENT_TOKENS_MAX_LIVE} apps connected. They disconnect one on their course home first.`);
    }
    throw err;
  }
  const conn = made && made[0];
  if (!conn) return refuse('server_error', 'Could not connect. Try again.', 500);
  await sb(`/course_oauth_codes?code_hash=eq.${hash}`, { method: 'PATCH', prefer: 'return=minimal', body: { grant_id: conn.id } });
  await logEvent(learner.id, registry.defaultCourse, null, 'agent_link', { via: 'sign-in', ...(row.label ? { label: row.label } : {}) });
  return answer(200, rules.tokenResponse({ accessToken: access.token, refreshToken: refresh.token }));
}

// grant_type=refresh_token. Each refresh token works once and is replaced;
// one used again ends its connection (reuse means it leaked).
async function refresh(params, { now = new Date() } = {}) {
  const missing = required(params, ['refresh_token', 'client_id']);
  if (missing) return refuse('invalid_request', `${missing} is required.`);
  const invalid = refuse('invalid_grant', 'That refresh token is not valid. Connect again.');
  if (rules.tokenKindOf(params.refresh_token) !== 'refresh') return invalid;
  const hash = rules.hashToken(params.refresh_token);
  const rows = await sb(`/course_agent_tokens?refresh_hash=eq.${hash}&kind=eq.oauth&select=${CONN_FIELDS}`);
  const row = rows && rows[0];
  if (!row) {
    const old = await sb(`/course_agent_tokens?prev_refresh_hash=eq.${hash}&kind=eq.oauth&select=id,learner_id,revoked_at`);
    const reused = old && old[0];
    if (reused && !reused.revoked_at) {
      await revokeConnection(reused.id, now);
      await logEvent(reused.learner_id, registry.defaultCourse, null, 'agent_revoke', { via: 'sign-in', reason: 'refresh_reused' });
      return refuse('invalid_grant', 'That refresh token was already used, so this connection has ended. Connect again.');
    }
    return invalid;
  }
  if (row.revoked_at) return refuse('invalid_grant', 'This connection has ended. Connect again.');
  if (params.client_id !== row.client_id) return refuse('invalid_grant', 'That refresh token was issued to another app.');
  if (rules.idleEnded(row, now)) {
    await revokeConnection(row.id, now);
    return refuse('invalid_grant', 'This connection ended after 90 days unused. Connect again.');
  }
  if (params.resource !== undefined) {
    const target = rules.checkResource(params.resource, base());
    if (!target.ok || target.resource !== row.resource) return refuse('invalid_target', `The resource must be ${row.resource}.`);
  }
  const limited = await limit(LIMITS.tokenGrant, `grant:${row.id}`, true);
  if (limited) return refuse('invalid_request', 'Too many refreshes for this connection this hour. Try again later.', 429, limited.headers);
  const access = rules.mintToken('access');
  const next = rules.mintToken('refresh');
  const rotated = await sb(`/course_agent_tokens?id=eq.${row.id}&refresh_hash=eq.${hash}&revoked_at=is.null`, {
    method: 'PATCH',
    prefer: 'return=representation',
    body: {
      token_hash: access.hash,
      refresh_hash: next.hash,
      prev_refresh_hash: hash,
      access_expires_at: rules.accessExpiresAt(now),
      last_used_at: iso(now),
    },
  });
  if (!Array.isArray(rotated) || !rotated.length) return invalid;
  return answer(200, rules.tokenResponse({ accessToken: access.token, refreshToken: next.token }));
}

// POST /oauth/learn/token: the failure budget per network, then the grant type.
async function tokenEndpoint(params, { net, now = new Date() } = {}) {
  const bad = `net:${coarseNetworkOf(net)}`;
  const [bucket, windowSeconds, max] = LIMITS.tokenBad;
  const seen = await shared.rateCount(bucket, bad, windowSeconds);
  if (seen.ok && seen.n >= max) return refuse('invalid_request', 'Too many failed tries from here. Wait a few minutes.', 429, { 'Retry-After': String(windowSeconds) });
  let out;
  if (params.grant_type === 'authorization_code') out = await exchange(params, { now });
  else if (params.grant_type === 'refresh_token') out = await refresh(params, { now });
  else if (typeof params.grant_type !== 'string' || !params.grant_type) out = refuse('invalid_request', 'grant_type is required.');
  else out = refuse('unsupported_grant_type', 'grant_type is authorization_code or refresh_token.');
  if (out.status === 400 || out.status === 401) {
    // Recorded only once known to be a failure (rate_take records under its cap).
    await take(bucket, hashKey(bad), windowSeconds, max * 4);
  }
  return out;
}

// POST /oauth/learn/revoke (RFC 7009). A refresh token ends its connection;
// an access token ends alone (its app may refresh). A token HAND does not
// know answers 200 like a good one.
async function revoke(params, { net, now = new Date() } = {}) {
  const limited = await limit(LIMITS.revoke, `net:${coarseNetworkOf(net)}`, false);
  if (limited) return answer(limited.statusCode, rules.oauthError('invalid_request', 'Too many tries. Wait a few minutes.'), limited.headers);
  if (typeof params.token !== 'string' || !params.token) return refuse('invalid_request', 'token is required.');
  const kind = rules.tokenKindOf(params.token);
  if (kind === 'code') return refuse('unsupported_token_type', 'A code is not revoked; it lasts 60 seconds.');
  const done = answer(200, null);
  if (!kind) return done;
  const hash = rules.hashToken(params.token);
  const col = kind === 'access' ? 'token_hash' : 'refresh_hash';
  const rows = await sb(`/course_agent_tokens?${col}=eq.${hash}&kind=eq.oauth&select=${CONN_FIELDS}`);
  const row = rows && rows[0];
  if (!row || row.revoked_at) return done;
  if (params.client_id !== undefined && params.client_id !== row.client_id) return refuse('invalid_client', 'That token was issued to another app.', 401);
  if (kind === 'access') {
    await sb(`/course_agent_tokens?id=eq.${row.id}&token_hash=eq.${hash}`, { method: 'PATCH', prefer: 'return=minimal', body: { access_expires_at: iso(now) } });
  } else if (await revokeConnection(row.id, now)) {
    await logEvent(row.learner_id, registry.defaultCourse, null, 'agent_revoke', { via: 'sign-in', reason: 'app' });
  }
  return done;
}

// ------------------------------------------------------- the MCP check --

// An access token, for learn-mcp. Returns { learner, tokenId }, null (not
// ours, unknown, revoked, run out or for another resource), or
// { expired: true } (unused for 90 days: the connection ends now).
async function checkAccess(token, { now = new Date() } = {}) {
  if (rules.tokenKindOf(token) !== 'access') return null;
  const hash = rules.hashToken(token);
  const rows = await sb(`/course_agent_tokens?token_hash=eq.${hash}&kind=eq.oauth&select=${CONN_FIELDS},token_hash`);
  const row = rows && rows[0];
  if (!row || row.token_hash !== hash || row.revoked_at) return null;
  if (rules.idleEnded(row, now)) {
    await revokeConnection(row.id, now).catch((err) => console.warn('learn-oauth idle end failed:', rules.quietError(err)));
    return { expired: true };
  }
  if (!(Date.parse(row.access_expires_at) > now.getTime())) return null;
  if (row.resource !== rules.resourceOf(base())) return null;
  const learner = await getLearner(row.learner_id);
  if (!learner) return null;
  if (!(Date.parse(row.last_used_at || '') > now.getTime() - TOUCH_MS)) {
    await sb(`/course_agent_tokens?id=eq.${row.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { last_used_at: iso(now) } })
      .catch((err) => console.warn('learn-oauth touch failed:', rules.quietError(err)));
  }
  return { learner, tokenId: row.id, via: 'sign-in' };
}

// Either kind of bearer learn-mcp takes: an app's access token (hla_) or a
// pasted code (hl_). The shapes never overlap, so each goes to its own check.
async function checkBearer(token) {
  if (rules.tokenKindOf(token) === 'access') {
    // No such token exists while sign-in is not open, and its columns do not either.
    return (await doorState()) === 'closed' ? null : checkAccess(token);
  }
  return checkAgentToken(token);
}

module.exports = {
  LIMITS, doorState, missing068, base, answer, refuse, resolveClient, fetchClientDocument, registerClient, startRequest, denyRedirect, issueCode,
  exchange, refresh, tokenEndpoint, revoke, checkAccess, checkBearer,
};
