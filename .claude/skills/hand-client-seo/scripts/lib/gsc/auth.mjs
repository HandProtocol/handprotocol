// Who we are to Google. getAuth() finds a credential, connect() makes one.
// Access tokens live in memory only, and no token or secret is ever printed.
//   1. GSC_ACCESS_TOKEN (with GSC_QUOTA_PROJECT if it needs one)
//   2. HAND's own sign-in: gsc-token.json + google-oauth-client.json in the config folder
//   3. gcloud's application-default sign-in (read, never rewritten)
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { readJson, tryUrl } from '../util.mjs';
import { GscError } from './client.mjs';
import { assertPrivate, closeFolder, configDir, writePrivate } from './store.mjs';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const SCOPE_READ = 'https://www.googleapis.com/auth/webmasters.readonly';
export const SCOPE_WRITE = 'https://www.googleapis.com/auth/webmasters';
const ONE_WORD = /^[\x21-\x7e]+$/;
const SIGN_IN = 'Sign in with "gsc connect".';

const tokenUrl = (opts) => opts.tokenUrl || (opts.env || process.env).GSC_TOKEN_URL || TOKEN_URL;

export function credentialPaths(opts = {}) {
  const dir = configDir(opts);
  return {
    token: join(dir, 'gsc-token.json'),
    client: join(dir, 'google-oauth-client.json'),
    gcloud: opts.adcFile || join(homedir(), '.config', 'gcloud', 'application_default_credentials.json'),
  };
}

// The parser's own message quotes the file, and this file holds a secret.
function readSecret(path) {
  try {
    return readJson(path);
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
}

// The "Desktop app" JSON from Google Cloud. → { client_id, client_secret }
export function readOauthClient(path) {
  const app = readSecret(path)?.installed;
  if (!app?.client_id || !app?.client_secret) throw new Error(`${path} is not a "Desktop app" OAuth client: create one of that type in Google Cloud and download its JSON`);
  return { client_id: app.client_id, client_secret: app.client_secret };
}

async function tokenRequest(form, opts) {
  let res;
  let data;
  try {
    res = await (opts.fetchImpl || fetch)(tokenUrl(opts), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(30_000) });
    data = await res.json().catch(() => ({}));
  } catch (err) {
    throw new GscError(`could not reach Google's sign-in service (${err.cause?.code || err.name})`, { hint: 'Check the internet connection and try again.' });
  }
  if (res.ok && data.access_token) return data;
  const reason = typeof data.error === 'string' ? data.error : null;
  if (reason === 'invalid_grant') throw new GscError('the saved Google sign-in has expired or was revoked', { status: 401, reason, hint: 'Sign in again with "gsc connect".' });
  throw new GscError(`Google refused the sign-in (${reason || `HTTP ${res.status}`})`, { status: res.status, reason, hint: SIGN_IN });
}

function refreshing({ source, quotaProject, creds }, opts) {
  const now = opts.now || Date.now;
  let pending = null;
  let expires = 0;
  const token = () => {
    if (pending && now() < expires) return pending;
    expires = Infinity; // callers that arrive during the refresh share it
    pending = tokenRequest({ grant_type: 'refresh_token', ...creds }, opts).then(
      (data) => {
        expires = now() + (Number(data.expires_in || 3600) - 60) * 1000;
        return data;
      },
      (err) => {
        pending = null;
        throw err;
      },
    );
    return pending;
  };
  return {
    source,
    quotaProject,
    async headers() {
      return bearer((await token()).access_token, quotaProject);
    },
    async scopes() {
      const { scope } = await token();
      return scope ? scope.split(' ') : null;
    },
  };
}

// fetch quotes a header it refuses, so a broken token must not get that far.
function bearer(token, quotaProject) {
  if (!ONE_WORD.test(token)) throw new GscError('the access token has a space or a line break in it, so it cannot be used', { status: 401, hint: SIGN_IN });
  return { authorization: `Bearer ${token}`, ...(quotaProject ? { 'x-goog-user-project': quotaProject } : {}) };
}

// → { source, quotaProject, headers(), scopes() }. Throws when there is no credential.
export function getAuth(opts = {}) {
  const env = opts.env || process.env;
  if (env.GSC_ACCESS_TOKEN) {
    const quotaProject = env.GSC_QUOTA_PROJECT || null;
    const token = env.GSC_ACCESS_TOKEN.trim();
    if (!ONE_WORD.test(token)) throw new GscError('GSC_ACCESS_TOKEN has a space or a line break in it, so it is not a token', { status: 401, hint: 'Set it again with the token only.' });
    return { source: 'the GSC_ACCESS_TOKEN variable', quotaProject, headers: async () => bearer(token, quotaProject), scopes: async () => null };
  }

  const paths = credentialPaths(opts);
  const saved = readSecret(paths.token);
  if (saved?.refresh_token) {
    if (!existsSync(paths.client)) throw new GscError(`there is a saved sign-in but no OAuth client file at ${paths.client}`, { hint: 'Put the Desktop app JSON back, or run "gsc connect" again.' });
    return refreshing({ source: `HAND's own sign-in (${paths.token})`, quotaProject: null, creds: { ...readOauthClient(paths.client), refresh_token: saved.refresh_token } }, opts);
  }

  const adc = readSecret(paths.gcloud);
  if (adc?.type === 'authorized_user' && adc.refresh_token) {
    const { client_id, client_secret, refresh_token, quota_project_id } = adc;
    return refreshing({ source: `gcloud's application-default sign-in (${paths.gcloud})`, quotaProject: quota_project_id || null, creds: { client_id, client_secret, refresh_token } }, opts);
  }
  throw new GscError('no Google sign-in found on this machine', { status: 401, hint: SIGN_IN });
}

function openBrowser(url) {
  const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
  child.on('error', () => {}); // no browser here: the printed address still works
  child.unref();
}

// Waits on 127.0.0.1 for Google to send the browser back with a code.
function listenForCode({ port, state, timeoutMs }) {
  let settle;
  const code = new Promise((res, rej) => (settle = { res, rej }));
  code.catch(() => {}); // the caller awaits it later
  const server = createServer((req, res) => {
    const q = tryUrl(req.url, 'http://127.0.0.1')?.searchParams || new URLSearchParams();
    // `then` runs once the page is sent, because it ends in close().
    const reply = (status, text, then = () => {}) => res.once('close', then).writeHead(status, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' }).end(text);
    // Anything without our state (a favicon, another page) is not the answer.
    if (q.get('state') !== state || !(q.get('code') || q.get('error'))) return reply(404, 'Nothing here.');
    if (q.get('error')) {
      return reply(200, 'Sign-in was not finished. You can close this tab.', () => settle.rej(new GscError(`Google sign-in was not finished (${q.get('error')})`, { hint: 'Run "gsc connect" again and press Allow.' })));
    }
    reply(200, 'Signed in. You can close this tab and go back to the terminal.', () => settle.res(q.get('code')));
  });
  const timer = setTimeout(() => settle.rej(new GscError('nobody finished the Google sign-in in time', { hint: 'Run "gsc connect" again.' })), timeoutMs);
  const close = () => {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections(); // a browser's spare connection is not "idle" to Node
  };
  return new Promise((res, rej) => {
    server.once('error', (err) => {
      clearTimeout(timer);
      rej(new Error(err.code === 'EADDRINUSE' ? `port ${port} is busy: pass another one with --port=` : err.message));
    });
    server.listen(port, '127.0.0.1', () => res({ port: server.address().port, code, close }));
  });
}

// The installed-app sign-in: loopback address, PKCE, offline access.
// → { path, scope }
export async function connect(opts = {}) {
  const { write = false, port = 8765, open = openBrowser, log = console.log, timeoutMs = 300_000 } = opts;
  const paths = credentialPaths(opts);
  const clientFile = opts.clientFile ? resolve(opts.clientFile) : paths.client;
  if (!existsSync(clientFile)) throw new Error(`no OAuth client file at ${clientFile}`);
  const app = readOauthClient(clientFile);
  assertPrivate(paths.token);
  assertPrivate(paths.client);
  closeFolder(configDir(opts));
  if (existsSync(paths.client)) chmodSync(paths.client, 0o600); // saved by hand, so with loose modes

  const scope = write ? SCOPE_WRITE : SCOPE_READ;
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(16).toString('base64url');
  const door = await listenForCode({ port, state, timeoutMs });
  try {
    const redirect_uri = `http://127.0.0.1:${door.port}`;
    const url = new URL(opts.authUrl || AUTH_URL);
    url.search = new URLSearchParams({
      client_id: app.client_id,
      redirect_uri,
      response_type: 'code',
      scope,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
    }).toString();
    log(`Open this address and sign in with the account that can see the properties:\n\n${url.href}\n`);
    open(url.href);
    const code = await door.code;
    const data = await tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri, ...app }, opts);
    if (!data.refresh_token) throw new GscError('Google sent no lasting sign-in', { hint: 'Run "gsc connect" again and press Allow.' });
    if (data.scope && !data.scope.split(' ').includes(scope)) throw new GscError('the Search Console permission was not ticked', { hint: 'Run "gsc connect" again and allow Search Console access.' });
    if (clientFile !== paths.client) writePrivate(paths.client, `${JSON.stringify({ installed: app }, null, 2)}\n`);
    writePrivate(paths.token, `${JSON.stringify({ refresh_token: data.refresh_token, scope: data.scope || scope, savedAt: new Date().toISOString() }, null, 2)}\n`);
    return { path: paths.token, scope: data.scope || scope };
  } finally {
    door.close();
  }
}
