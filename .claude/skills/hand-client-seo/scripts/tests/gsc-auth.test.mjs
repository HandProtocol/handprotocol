import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, getAuth } from '../lib/gsc/auth.mjs';
import { startMock } from './helpers/gsc-mock.mjs';

let mock;
let root;
let n = 0;
before(async () => {
  mock = await startMock();
  root = mkdtempSync(join(tmpdir(), 'gsc-auth-'));
});
after(async () => {
  await mock.close();
  rmSync(root, { recursive: true, force: true });
});

// A fresh, empty config folder; nothing reaches the real home folder.
function setup() {
  const configDir = join(root, `c${n++}`);
  mkdirSync(configDir);
  mock.requests.length = 0;
  return { configDir, adcFile: join(configDir, 'adc.json'), env: {}, tokenUrl: mock.tokenUrl };
}
const put = (path, data) => writeFileSync(path, JSON.stringify(data));
const desktop = { installed: { client_id: 'own-id', client_secret: 'own-secret' } };
const adc = { type: 'authorized_user', client_id: 'g-id', client_secret: 'g-secret', refresh_token: 'g-refresh', quota_project_id: 'demo-project' };
// Plays the browser coming back from Google.
const back = (query) => (href) => {
  const u = new URL(href).searchParams;
  return fetch(`${u.get('redirect_uri')}/?${query}&state=${u.get('state')}`);
};

test('the environment token wins and needs no refresh', async () => {
  const opts = setup();
  put(opts.adcFile, adc);
  const auth = getAuth({ ...opts, env: { GSC_ACCESS_TOKEN: 'env-token', GSC_QUOTA_PROJECT: 'p1' } });
  assert.deepEqual(await auth.headers(), { authorization: 'Bearer env-token', 'x-goog-user-project': 'p1' });
  assert.equal(await auth.scopes(), null);
  assert.ok(!auth.source.includes('env-token'));
  assert.equal(mock.requests.length, 0);
});

test('HAND\'s own sign-in comes before gcloud and refreshes once for many callers', async () => {
  const opts = setup();
  put(opts.adcFile, adc);
  put(join(opts.configDir, 'gsc-token.json'), { refresh_token: 'own-refresh' });
  put(join(opts.configDir, 'google-oauth-client.json'), desktop);
  let clock = 0;
  const auth = getAuth({ ...opts, now: () => clock });
  const all = await Promise.all([auth.headers(), auth.headers(), auth.headers()]);
  assert.deepEqual(all[2], { authorization: 'Bearer test-access' });
  assert.deepEqual(await auth.scopes(), ['https://www.googleapis.com/auth/webmasters.readonly']);
  assert.equal(mock.to('token').length, 1);
  assert.deepEqual(mock.to('token')[0].body, { grant_type: 'refresh_token', client_id: 'own-id', client_secret: 'own-secret', refresh_token: 'own-refresh' });
  clock = 3_600_000; // the token has run out
  await auth.headers();
  assert.equal(mock.to('token').length, 2);
});

test('gcloud\'s sign-in is used last, with its quota project, and never rewritten', async () => {
  const opts = setup();
  put(opts.adcFile, adc);
  const was = readFileSync(opts.adcFile, 'utf8');
  const auth = getAuth(opts);
  assert.equal((await auth.headers())['x-goog-user-project'], 'demo-project');
  assert.equal(mock.to('token')[0].body.refresh_token, 'g-refresh');
  assert.equal(readFileSync(opts.adcFile, 'utf8'), was);
  for (const secret of ['g-secret', 'g-refresh']) assert.ok(!auth.source.includes(secret));
});

test('no credential, a lost client file, and a dead sign-in each say what to do', async () => {
  const opts = setup();
  assert.throws(() => getAuth(opts), (e) => /no Google sign-in/.test(e.message) && /gsc connect/.test(e.hint));
  put(join(opts.configDir, 'gsc-token.json'), { refresh_token: 'own-refresh' });
  assert.throws(() => getAuth(opts), /no OAuth client file/);
  put(join(opts.configDir, 'google-oauth-client.json'), { web: { client_id: 'x' } });
  assert.throws(() => getAuth(opts), /Desktop app/);
  put(join(opts.configDir, 'google-oauth-client.json'), desktop);
  mock.fail('token', { status: 400, body: { error: 'invalid_grant' }, times: 1 });
  const auth = getAuth(opts);
  await assert.rejects(auth.headers(), (e) => e.reason === 'invalid_grant' && /gsc connect/.test(e.hint) && !/own-(refresh|secret)/.test(e.message));
  assert.ok((await auth.headers()).authorization, 'a failed refresh is not remembered');
});

test('connect: PKCE address, code exchange, and a 0600 token file', async () => {
  const opts = setup();
  const clientFile = join(root, 'downloaded.json');
  put(clientFile, desktop);
  mock.tokenReply = { ...mock.tokenReply, refresh_token: 'new-refresh', scope: 'https://www.googleapis.com/auth/webmasters' };
  let asked;
  const lines = [];
  const open = async (href) => {
    asked = new URL(href);
    const back = asked.searchParams.get('redirect_uri');
    assert.equal((await fetch(`${back}/favicon.ico`)).status, 404);
    assert.equal((await fetch(`${back}/?code=forged&state=wrong`)).status, 404);
    assert.equal((await fetch(`${back}/?code=the-code&state=${asked.searchParams.get('state')}`)).status, 200);
  };
  const saved = await connect({ ...opts, write: true, port: 0, clientFile, open, log: (l) => lines.push(l) });

  const q = Object.fromEntries(asked.searchParams);
  assert.equal(asked.origin, 'https://accounts.google.com');
  assert.match(q.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.deepEqual([q.response_type, q.code_challenge_method, q.access_type, q.prompt, q.scope], ['code', 'S256', 'offline', 'consent', 'https://www.googleapis.com/auth/webmasters']);
  const sent = mock.to('token')[0].body;
  assert.equal(sent.code, 'the-code');
  assert.equal(sent.redirect_uri, q.redirect_uri);
  assert.equal(createHash('sha256').update(sent.code_verifier).digest('base64url'), q.code_challenge);
  assert.equal(statSync(saved.path).mode & 0o777, 0o600);
  assert.ok(!/own-secret|new-refresh|test-access/.test(lines.join('\n')));
  // The client file came along, so the saved sign-in works by itself.
  await getAuth(opts).headers();
  assert.equal(mock.to('token')[1].body.refresh_token, 'new-refresh');
});

test('connect: a refusal, a missing permission and a timeout save nothing', async () => {
  const opts = setup();
  put(join(opts.configDir, 'google-oauth-client.json'), desktop);
  const answer = (query) => (href) => {
    const u = new URL(href).searchParams;
    return fetch(`${u.get('redirect_uri')}/?${query}&state=${u.get('state')}`);
  };
  const go = (open, more = {}) => connect({ ...opts, port: 0, log: () => {}, open, ...more });
  await assert.rejects(go(answer('error=access_denied')), /access_denied/);
  mock.tokenReply = { ...mock.tokenReply, scope: 'openid' };
  await assert.rejects(go(answer('code=x')), /permission was not ticked/);
  await assert.rejects(go(() => {}, { timeoutMs: 20 }), /in time/);
  assert.throws(() => statSync(join(opts.configDir, 'gsc-token.json')), /ENOENT/);
});

test('a token with a line break inside is refused without being shown', () => {
  const opts = setup();
  const make = (token) => () => getAuth({ ...opts, env: { GSC_ACCESS_TOKEN: token } });
  assert.throws(make('secret-token\nWARN something'), (e) => /GSC_ACCESS_TOKEN/.test(e.message) && !/secret-token/.test(`${e.message}${e.hint}`));
  assert.doesNotThrow(make('secret-token\n'), 'a trailing line break is only how it was captured');
});

test('a broken credential file is named, its content is not', () => {
  const opts = setup();
  for (const file of [join(opts.configDir, 'gsc-token.json'), opts.adcFile]) {
    writeFileSync(file, 'GOCSPX-abcdef');
    assert.throws(() => getAuth(opts), (e) => e.message.includes(file) && /not valid JSON/.test(e.message) && !/GOCSPX/.test(`${e.message}${e.cause || ''}`));
    rmSync(file);
  }
});

test('connect closes the folder and the client file to other users', async () => {
  const opts = setup();
  const file = join(opts.configDir, 'google-oauth-client.json');
  put(file, desktop);
  chmodSync(opts.configDir, 0o755);
  chmodSync(file, 0o644);
  mock.tokenReply = { ...mock.tokenReply, refresh_token: 'r', scope: 'https://www.googleapis.com/auth/webmasters.readonly' };
  await connect({ ...opts, port: 0, log: () => {}, open: back('code=x') });
  assert.equal(statSync(opts.configDir).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('connect: a spare connection does not hold it open, and a malformed request does not end it', async () => {
  const opts = setup();
  put(join(opts.configDir, 'google-oauth-client.json'), desktop);
  mock.tokenReply = { ...mock.tokenReply, refresh_token: 'r', scope: 'https://www.googleapis.com/auth/webmasters.readonly' };
  let spare;
  let page;
  const open = async (href) => {
    const { port } = new URL(new URL(href).searchParams.get('redirect_uri'));
    spare = createConnection(Number(port), '127.0.0.1');
    spare.closed_ = new Promise((r) => spare.once('close', r));
    await new Promise((r) => spare.once('connect', r));
    const status = await new Promise((r) => request({ port, host: '127.0.0.1', path: '//' }, (res) => r(res.resume().statusCode)).end());
    assert.equal(status, 404);
    page = back('code=x')(href).then((r) => r.text());
  };
  await connect({ ...opts, port: 0, log: () => {}, open });
  assert.match(await page, /Signed in/, 'the browser still gets its page');
  const ended = await Promise.race([spare.closed_.then(() => true), new Promise((r) => setTimeout(r, 2000, false))]);
  spare.destroy();
  assert.equal(ended, true);
});
