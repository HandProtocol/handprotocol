// Sign-in by link and adding an editor, against an in-memory PostgREST that
// honours LIKE wildcards. Password sign-in is in auth-password.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.SUPABASE_URL = 'https://db.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { config } = await import('../netlify/functions/lib/config.mjs');
const { COOKIE, hashToken, signSession } = await import('../netlify/functions/lib/session.mjs');
const { default: auth } = await import('../netlify/functions/auth.mjs');
const { default: admin } = await import('../netlify/functions/admin.mjs');

const T = config.tables;
const ED = '11111111-1111-4111-8111-111111111111';
// PostgREST ilike: * and % match any run, _ one char, \ escapes the next.
const likeRe = (pat) => new RegExp(`^${[...pat.matchAll(/\\(.)|([*%])|(_)|(.)/gs)].map(([, esc, many, one, ch]) =>
  esc !== undefined ? esc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : many ? '.*' : one ? '.' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('')}$`, 'is');

function fakeDb(editors) {
  const db = { [T.editors]: editors, [T.login_tokens]: [] };
  const filt = (rows, qs) => rows.filter((r) => [...qs].every(([k, v]) => {
    if (['select', 'order', 'limit'].includes(k)) return true;
    const [op, val] = [v.slice(0, v.indexOf('.')), v.slice(v.indexOf('.') + 1)];
    if (op === 'eq') return String(r[k]) === val;
    if (op === 'ilike') return likeRe(val).test(String(r[k]));
    if (op === 'is') return val === 'null' ? r[k] == null : String(r[k]) === val;
    if (op === 'gte') return String(r[k]) >= val;
    throw new Error(`fake db: unknown operator ${op}`);
  }));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), table = u.pathname.replace('/rest/v1/', '');
    const rows = db[table];
    if (!rows) throw new Error('unexpected fetch ' + url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    let out = [];
    if (method === 'GET') out = filt(rows, u.searchParams).map((r) => ({ ...r }));
    else if (method === 'PATCH') {
      out = filt(rows, u.searchParams);
      for (const r of out) Object.assign(r, body);
    } else if (method === 'POST') {
      out = [{ id: `row${rows.length + 1}`, created_at: new Date().toISOString(), ...body }];
      rows.push(out[0]);
    }
    const answers = method === 'GET' || /return=representation/.test(init.headers?.Prefer || '');
    return { ok: true, status: answers ? 200 : 204, json: async () => out, text: async () => '' };
  };
  return { db, restore() { globalThis.fetch = realFetch; } };
}

const req = (path, body, cookie = '') => new Request(`https://site.test/api/${path}`, {
  method: 'POST',
  headers: { origin: 'https://site.test', 'content-type': 'application/json', ...(cookie ? { cookie: `${COOKIE}=${encodeURIComponent(cookie)}` } : {}) },
  body: JSON.stringify(body),
});
const call = async (action, body) => {
  const res = await auth(req(`auth/${action}`, body), { params: { action } });
  return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie') || '' };
};
const addEditor = async (email) => {
  const res = await admin(req('admin/editors', { email, role: 'editor' }, signSession(ED)), { params: { 0: 'editors' } });
  return { status: res.status, data: await res.json() };
};
// No sender is configured here, so the link is logged; keep it out of the test output.
async function quiet(fn) {
  const log = console.log;
  console.log = () => {};
  try { return await fn(); } finally { console.log = log; }
}

test('wildcards in the email never match an editor when a link is asked for', async () => {
  const { db, restore } = fakeDb([{ id: ED, email: 'alex_b@x.io', role: 'owner' }]);
  try {
    await quiet(async () => {
      for (const email of ['*@*.io', '%@x.io', 'alex*@x.io', 'alex\\_b@x.io', 'alexxb@x.io']) {
        const r = await call('request', { email });
        assert.equal(r.status, 200, email);
        assert.deepEqual(r.data, { ok: true, sent: true }, 'the same answer as for any unknown address');
        assert.equal(db[T.login_tokens].length, 0, `no link minted for ${email}`);
      }
      await call('request', { email: 'ALEX_B@x.io' });
    });
    assert.equal(db[T.login_tokens].length, 1, 'the real address, any case, with its underscore, still gets a link');
    assert.equal(db[T.login_tokens][0].editor_id, ED);
  } finally { restore(); }
});

test('a stranger\'s underscore does not match another letter', async () => {
  const { db, restore } = fakeDb([{ id: ED, email: 'alexxb@x.io', role: 'owner' }]);
  try {
    await quiet(() => call('request', { email: 'alex_b@x.io' }));
    assert.equal(db[T.login_tokens].length, 0);
  } finally { restore(); }
});

test('a sign-in link works once, even when clicked twice at the same moment', async () => {
  const { db, restore } = fakeDb([{ id: ED, email: 'alex@x.io', role: 'owner' }]);
  const token = 'B'.repeat(43);
  db[T.login_tokens].push({ id: 't1', editor_id: ED, token_hash: hashToken(token), expires_at: new Date(Date.now() + 600000).toISOString(), used_at: null });
  try {
    const both = await Promise.all([call('verify', { token }), call('verify', { token })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
    assert.equal(both.filter((r) => r.cookie).length, 1);
    assert.equal((await call('verify', { token })).status, 400, 'and not a third time later');
  } finally { restore(); }
});

test('adding an editor: an underscore is a letter, a wildcard is not an address, a double is refused', async () => {
  const { db, restore } = fakeDb([{ id: ED, email: 'alexxb@x.io', role: 'owner' }]);
  try {
    assert.equal((await addEditor('alex_b@x.io')).status, 200, 'alexxb is someone else');
    assert.equal((await addEditor('ALEX_B@x.io')).status, 409);
    for (const email of ['*@x.io', '%@x.io']) {
      const r = await addEditor(email);
      assert.equal(r.status, 400, email);
      assert.equal(r.data.error, 'Enter a valid email');
    }
    assert.equal(db[T.editors].length, 2);
  } finally { restore(); }
});
