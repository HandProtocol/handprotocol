// Learn with HAND's sign-in door for a learner's own AI app: OAuth 2.1 in front
// of the learn-mcp endpoint, so Claude (claude.ai, the desktop and phone
// apps, Claude Code), ChatGPT, Codex and Gemini connect with one sign-in
// instead of a pasted code (which still works).
//
//   GET  /.well-known/oauth-protected-resource[/api/learn-mcp]   RFC 9728
//   GET  /.well-known/oauth-authorization-server                 RFC 8414
//   POST /oauth/learn/register     RFC 7591, public apps only
//   GET  /oauth/learn/authorize    the Learn with HAND page: sign in, Allow or Not now
//   POST /oauth/learn/authorize    that page's form
//   POST /oauth/learn/token        authorization_code (PKCE S256) and refresh_token
//   POST /oauth/learn/revoke       RFC 7009
//
// Those paths reach this function by rewrites (web/_redirects, netlify.toml);
// it routes on the request's own path, and on the part after
// /.netlify/functions/learn-oauth when called directly. Rules:
// learn/lib/oauth.js; the page: learn/lib/oauth-page.js; the database:
// _learn-oauth.js. Never logged: a code, a token, a passcode.
//
// Until migration 068 is applied the whole door says "not open yet".

const crypto = require('crypto');
const rules = require('../../learn/lib/oauth.js');
const page = require('../../learn/lib/oauth-page.js');
const shared = require('./_learn-shared.js');
const door = require('./_learn-oauth.js');

const { clientIp, networkOf, originAllowed, limit, lowerHeaders, registry, COURSES, actionLogin, missingMigrationOf } = shared;

const MAX_BODY = 16 * 1024;
const FN_PREFIX = '/.netlify/functions/learn-oauth';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

function jsonOut(status, body, headers = {}, cors = true) {
  return {
    statusCode: status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Pragma: 'no-cache', ...(cors ? CORS : {}), ...headers },
    body: body === null ? '' : JSON.stringify(body),
  };
}

function fromAnswer(a) {
  const headers = { ...(a.headers || {}) };
  delete headers['Content-Type'];
  return jsonOut(a.status, a.body, headers);
}

function htmlOut(status, html, { nonce, returnOrigin = null }) {
  return {
    statusCode: status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': page.consentCsp({ nonce, returnOrigin }),
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      // same-origin, not no-referrer: with no-referrer a browser posts the
      // form with Origin: null, which the Origin check must refuse.
      'Referrer-Policy': 'same-origin',
    },
    body: html,
  };
}

const redirect = (to) => ({ statusCode: 303, headers: { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }, body: '' });

// The path this request is about: its own, or the part after the function's.
function routeOf(event) {
  let p = String(event.path || '/');
  if (p.startsWith(FN_PREFIX)) p = p.slice(FN_PREFIX.length) || '/';
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

// The query as [key, value] pairs, duplicates kept (RFC 6749 3.1 refuses them).
function queryPairs(event) {
  if (typeof event.rawQuery === 'string') return [...new URLSearchParams(event.rawQuery)];
  const multi = event.multiValueQueryStringParameters;
  if (multi && typeof multi === 'object') return Object.entries(multi).flatMap(([k, vs]) => (Array.isArray(vs) ? vs : [vs]).map((v) => [k, v]));
  return Object.entries(event.queryStringParameters || {});
}

function rawBody(event) {
  return event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : String(event.body || '');
}

// A form (or, leniently, JSON) body as [key, value] pairs. null: unreadable.
function bodyPairs(event) {
  const raw = rawBody(event);
  const type = String(lowerHeaders(event)['content-type'] || '').toLowerCase();
  if (/^application\/json\s*(;|$)/.test(type)) {
    try {
      const o = JSON.parse(raw);
      if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
      return Object.entries(o).filter(([, v]) => typeof v === 'string');
    } catch (_) {
      return null;
    }
  }
  return [...new URLSearchParams(raw)];
}

const nonceOf = () => crypto.randomBytes(16).toString('base64');

// ---------------------------------------------------------- the routes --

function metadataRoute(route, method) {
  if (method !== 'GET' && method !== 'HEAD') return jsonOut(405, { error: 'GET only.' }, { Allow: 'GET' });
  const base = door.base();
  const cache = { 'Cache-Control': 'public, max-age=300' };
  if (route === rules.AUTHORIZATION_SERVER_PATH) return jsonOut(200, rules.authorizationServerMetadata(base), cache);
  const rest = route.slice(rules.PROTECTED_RESOURCE_PATH.length);
  if (rest === '' || rules.MCP_PATHS.includes(rest)) return jsonOut(200, rules.protectedResourceMetadata(base, rest || rules.MCP_PATH), cache);
  return jsonOut(404, { error: 'No such resource.' });
}

async function registerRoute(event) {
  let body;
  try {
    body = JSON.parse(rawBody(event));
  } catch (_) {
    return jsonOut(400, rules.oauthError('invalid_client_metadata', 'The registration must be JSON.'));
  }
  return fromAnswer(await door.registerClient(body, { net: networkOf(clientIp(event)) }));
}

async function tokenRoute(event) {
  const pairs = bodyPairs(event);
  if (!pairs) return jsonOut(400, rules.oauthError('invalid_request', 'Send the parameters as a form.'));
  const single = rules.singleParams(pairs);
  if (!single.ok) return jsonOut(400, rules.oauthError('invalid_request', single.error_description));
  return fromAnswer(await door.tokenEndpoint(single.params, { net: networkOf(clientIp(event)) }));
}

async function revokeRoute(event) {
  const pairs = bodyPairs(event);
  if (!pairs) return jsonOut(400, rules.oauthError('invalid_request', 'Send the parameters as a form.'));
  const single = rules.singleParams(pairs);
  if (!single.ok) return jsonOut(400, rules.oauthError('invalid_request', single.error_description));
  return fromAnswer(await door.revoke(single.params, { net: networkOf(clientIp(event)) }));
}

const problem = (status, message) => {
  const nonce = nonceOf();
  return htmlOut(status, page.renderProblem({ nonce, message }), { nonce });
};

function consent(status, started, { error = null, email = '' } = {}) {
  const nonce = nonceOf();
  const html = page.renderConsent({ nonce, action: rules.AUTHORIZE_PATH, facts: started.facts, params: started.params, error, email });
  return htmlOut(status, html, { nonce, returnOrigin: rules.redirectOrigin(started.request.redirectUri) });
}

async function authorizeGet(event) {
  const net = networkOf(clientIp(event));
  const limited = await limit(door.LIMITS.authorize, `net:${shared.coarseNetworkOf(net)}`, true);
  if (limited) return problem(429, 'Too many tries from here. Wait a few minutes, then start again from your app.');
  const started = await door.startRequest(queryPairs(event));
  if (started.redirectTo) return redirect(started.redirectTo);
  if (!started.ok) return problem(400, started.error);
  return consent(200, started);
}

async function authorizePost(event) {
  const headers = lowerHeaders(event);
  // The form comes from this page only; another site's page cannot post it.
  if (headers.origin !== undefined && headers.origin !== '' && !originAllowed(event, headers.origin)) {
    return problem(403, 'That form did not come from Learn with HAND.');
  }
  const pairs = bodyPairs(event);
  if (!pairs) return problem(400, 'The form could not be read.');
  const fields = {};
  const requestPairs = [];
  for (const [k, v] of pairs) {
    if (page.CARRIED.includes(k)) requestPairs.push([k, v]);
    else if (k === 'email' || k === 'passcode' || k === 'decision') fields[k] = v;
  }
  const started = await door.startRequest(requestPairs);
  if (started.redirectTo) return redirect(started.redirectTo);
  if (!started.ok) return problem(400, started.error);
  if (fields.decision === 'deny') return redirect(door.denyRedirect(started.request));
  if (fields.decision !== 'allow') return consent(400, started, { error: 'Choose Sign in and allow, or Not now.' });

  // The site's own sign-in, with every one of its limits.
  const ctx = { course: COURSES.get(registry.defaultCourse), v2: true, legacyTab: null, oldLesson: null, held: false };
  const res = await actionLogin({ email: fields.email, passcode: fields.passcode }, networkOf(clientIp(event)), ctx);
  const email = String(fields.email || '').slice(0, 254);
  if (res.statusCode !== 200) {
    let words = 'That did not work. Try again in a minute.';
    try { words = JSON.parse(res.body).error || words; } catch (_) { /* keep the default */ }
    return consent(res.statusCode === 401 ? 401 : res.statusCode, started, { error: words, email });
  }
  const signedIn = JSON.parse(res.body).learner;
  const issued = await door.issueCode({ learner: signedIn, client: started.client, request: started.request });
  if (!issued.ok) return consent(409, started, { error: issued.error, email });
  return redirect(issued.redirectTo);
}

const ENDPOINTS = new Set([rules.TOKEN_PATH, rules.REGISTER_PATH, rules.REVOKE_PATH]);
const NOT_OPEN = 'Signing in to Learn with HAND from an app is not open yet.';

function notOpen(state, route, isMeta) {
  if (state === 'unknown') {
    if (route === rules.AUTHORIZE_PATH) return problem(503, 'Please try again in a minute.');
    return jsonOut(503, rules.oauthError('temporarily_unavailable', 'Please try again in a minute.'), { 'Retry-After': '60' });
  }
  if (isMeta) return jsonOut(404, { error: NOT_OPEN });
  if (route === rules.AUTHORIZE_PATH) {
    const nonce = nonceOf();
    return htmlOut(503, page.renderNotOpen({ nonce }), { nonce });
  }
  return jsonOut(503, rules.oauthError('temporarily_unavailable', NOT_OPEN));
}

exports.handler = async (event) => {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  const route = routeOf(event);
  const known = route === rules.AUTHORIZE_PATH || ENDPOINTS.has(route);
  const isMeta = route === rules.AUTHORIZATION_SERVER_PATH || route.startsWith(rules.PROTECTED_RESOURCE_PATH);
  if (method === 'OPTIONS' && route !== rules.AUTHORIZE_PATH) return { statusCode: 204, headers: { ...CORS, 'Cache-Control': 'no-store' }, body: '' };
  // Not open until migration 068 is applied. The documents answer 404, which
  // an app reads as "no sign-in here"; the rest says so in words.
  const state = isMeta || known ? await door.doorState() : 'open';
  if (state !== 'open') return notOpen(state, route, isMeta);
  if (isMeta) return metadataRoute(route, method);
  if (Buffer.byteLength(rawBody(event)) > MAX_BODY) return jsonOut(413, { error: 'The request is over 16 KB.' });
  try {
    if (route === rules.AUTHORIZE_PATH) {
      if (method === 'GET' || method === 'HEAD') return await authorizeGet(event);
      if (method === 'POST') return await authorizePost(event);
      return problem(405, 'Open this page from your app.');
    }
    if (method !== 'POST') return jsonOut(405, { error: 'POST only.' }, { Allow: 'POST' });
    if (route === rules.REGISTER_PATH) return await registerRoute(event);
    if (route === rules.TOKEN_PATH) return await tokenRoute(event);
    if (route === rules.REVOKE_PATH) return await revokeRoute(event);
    return jsonOut(404, { error: 'Not found.' });
  } catch (err) {
    if (missingMigrationOf(err) || door.missing068(err)) {
      console.error('learn-oauth: the database is missing migration 068 (or 066). Apply it.', rules.quietError(err));
    } else {
      console.error('learn-oauth error:', rules.quietError(err));
    }
    if (route === rules.AUTHORIZE_PATH) return problem(500, 'Something went wrong on our side. Try again in a minute.');
    return jsonOut(500, rules.oauthError('server_error', 'Something went wrong on our side. Try again in a minute.'));
  }
};

// For tests.
exports.routeOf = routeOf;
