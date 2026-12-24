// node --test mystichearts/netlify/tests/land3d-email.test.mjs
// The emailed way in to the private page, whole: asked for, sent, opened, used up. Both real functions, a pretend database and
// a pretend mail service: nobody is emailed and nothing reaches the network.
import test from 'node:test';
import assert from 'node:assert/strict';

const ANA = 'ana@example.org', GUEST = 'guest@example.net';
for (const k of Object.keys(process.env)) if (/^(LAND3D_|MH_TODO_|SUPABASE_|RESEND_|EMAIL_|NETLIFY_DEV)/.test(k)) delete process.env[k];
Object.assign(process.env, { MH_TODO_PEOPLE: `Ana:${ANA}`, MH_TODO_SESSION_SECRET: 'test-secret-test-secret-test-secret-0001', SUPABASE_URL: 'https://proj.example.test', SUPABASE_SERVICE_ROLE_KEY: 'service', RESEND_API_KEY: 'pretend', EMAIL_FROM: 'Page <page@example.org>', LAND3D_OWNERS: ANA });
const mails = [], tokens = [], out = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url), method = init.method || 'GET', eq = (k) => decodeURIComponent((u.searchParams.get(k) || '').replace(/^eq\./, ''));
  if (u.host === 'api.resend.com') { mails.push(JSON.parse(init.body)); return out(200, { id: 'pretend' }); }
  if (u.pathname.endsWith('/rpc/land3d_door')) return out(200, { codes: [], invite: null, guests: [{ id: 'g', n: 1, email: GUEST, by: ANA, joined: null, invite: null }] });
  if (u.pathname.endsWith('/mh_todo_login_tokens')) {
    if (method === 'POST') { tokens.push(JSON.parse(init.body)); return out(201, []); }
    if (method === 'PATCH') { const t = tokens.find((x) => x.token_hash === eq('token_hash') && !x.used_at && Date.parse(x.expires_at) > Date.now()); if (t) t.used_at = 'now'; return out(200, t ? [{ email: t.email }] : []); }
    return out(200, tokens.filter((x) => x.email === eq('email')).map((_, id) => ({ id })));
  }
  return out(404, {});
};
const { default: todo } = await import('../functions/todo.mjs'), { default: gate } = await import('../functions/land3d.mjs');
const post = (path, body) => todo(new Request(`https://site.example.test/api/todo/auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://site.example.test' }, body: JSON.stringify(body) }));

test('a host asks, gets one email with a link to the private page, and is in with it as a host; the link works once', async () => {
  assert.equal((await post('request', { email: ' Ana@Example.org ', next: '3dland' })).status, 200); assert.equal(mails.length, 1); assert.deepEqual(mails[0].to, [ANA]);
  const link = new URL(mails[0].text.match(/https:\S+/)[0]); assert.equal(link.pathname, '/3dland/'); const token = link.searchParams.get('t'); assert.ok(!JSON.stringify(tokens).includes(token), 'only its hash is kept');
  const r = await post('verify', { token }); assert.equal(r.status, 200); const cookie = r.headers.getSetCookie().find((c) => c.startsWith('mh_todo=')).split(';')[0];
  const me = (await (await gate(new Request('https://site.example.test/3dland/api/together', { headers: { cookie } }))).json()).me; assert.equal(me.name, 'Ana'); assert.equal(me.host, true);
  assert.equal((await post('verify', { token })).status, 400, 'used');
});
test('an old link opens nothing', async () => {
  await post('request', { email: ANA, next: '3dland' }); const token = new URL(mails.at(-1).text.match(/https:\S+/)[0]).searchParams.get('t'); tokens.at(-1).expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await post('verify', { token })).status, 400);
});
test('somebody on the guest list, and a stranger, are sent nothing, and the answer is the same as a host\'s', async () => {
  const n = mails.length, said = []; for (const email of [GUEST, 'nobody@example.net', ANA]) said.push(await (await post('request', { email, next: '3dland' })).text());
  assert.equal(new Set(said).size, 1); assert.equal(mails.length, n + 1); assert.deepEqual(mails.at(-1).to, [ANA]);
});
