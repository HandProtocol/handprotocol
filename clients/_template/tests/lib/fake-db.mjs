// A stand-in for the site's database, storage and CDN purge, in memory, for
// tests of whole requests. Speaks the small part of PostgREST the engine uses
// and fails the way the real one does. Not a test file itself.
//
//   const db = fakeDb();            // installs a global fetch; db.restore() in finally
//   db.tables.content / media / revisions / editors …   rows as plain objects
//   db.old = true                   // the database before gen-migration.mjs --door
//   db.fail = (call) => true        // make a matching call answer 500
//   db.before = async (call) => {}  // something that happens just before a call lands
//   db.calls                        // [{ method, table, query, body }]
import crypto from 'node:crypto';
import { config } from '../../netlify/functions/lib/config.mjs';

const NEW = { revisions: ['actor'], media: ['removed_at', 'replaced_in'] };
const jsonb = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
// jsonb does not keep key order: hand every object back the other way round.
const shuffle = (v) => (Array.isArray(v) ? v.map(shuffle) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, shuffle(x)])) : v);

export function fakeDb({ env = {} } = {}) {
  const names = Object.fromEntries(Object.entries(config.tables).map(([k, v]) => [v, k]));
  const db = { tables: Object.fromEntries(Object.keys(config.tables).map((k) => [k, []])), objects: new Map(), calls: [], purges: 0, old: false, fail: null, before: null, seq: 100 };
  const saved = { fetch: globalThis.fetch, env: {} };
  const vars = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key', NETLIFY_PURGE_API_TOKEN: 'purge', SITE_ID: 'site-1', ...env };
  for (const [k, v] of Object.entries(vars)) { saved.env[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }

  const reply = (status, body) => new Response(body === undefined || status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const noColumn = (c, t) => reply(400, { code: 'PGRST204', message: `Could not find the '${c}' column of '${t}' in the schema cache` });

  function defaults(table, row) {
    const now = new Date(Date.now() + db.seq++ / 1000).toISOString();
    if (table === 'revisions') return { id: db.seq++, created_at: now, editor_id: null, ...(db.old ? {} : { actor: null }), ...row };
    if (table === 'media') return { id: crypto.randomUUID(), sort: 0, is_placeholder: false, alt: '', caption: '', category: '', featured: false, width: null, height: null, bytes: null, mime: null, created_at: now, updated_at: now, ...(db.old ? {} : { removed_at: null, replaced_in: null }), ...row };
    if (table === 'drafts') return { id: crypto.randomUUID(), created_at: now, target_version: null, published_at: null, ...row };
    if (table === 'door_calls') return { created_at: now, response: null, ...row };
    return { ...row };
  }

  async function rest(method, url, init) {
    const real = url.pathname.replace('/rest/v1/', '');
    const table = names[real];
    const body = init.body ? JSON.parse(init.body) : undefined;
    const call = { method, table, query: url.search, body };
    db.calls.push(call);
    if (db.before) await db.before(call);
    if (db.fail && db.fail(call)) return reply(500, { message: 'boom' });
    if (!table) return reply(404, { code: 'PGRST205', message: `Could not find the table ${real}` });
    if (db.old && ['drafts', 'door_calls'].includes(table)) return reply(404, { code: 'PGRST205', message: `Could not find the table 'command.${real}' in the schema cache` });
    const q = [...url.searchParams].filter(([k]) => !['select', 'order', 'limit'].includes(k));
    const select = url.searchParams.get('select') || '*';
    if (db.old) {
      for (const c of NEW[table] || []) {
        if (body && c in body) return noColumn(c, real);
        if (q.some(([k]) => k === c) || select.split(',').includes(c)) return reply(400, { code: '42703', message: `column ${real}.${c} does not exist` });
      }
    }
    const match = (row) => q.every(([k, cond]) => {
      const dot = cond.indexOf('.'), op = cond.slice(0, dot), want = cond.slice(dot + 1);
      const have = row[k];
      if (op === 'eq') return have != null && (/_at$/.test(k) ? Date.parse(have) === Date.parse(want) : String(have) === want);
      if (op === 'lt') return have != null && Date.parse(have) < Date.parse(want);
      throw new Error(`fake-db: operator ${op}`);
    });
    const rows = db.tables[table];
    const prefer = (init.headers && init.headers.Prefer) || '';
    const answer = (status, out) => (prefer.includes('return=minimal') ? reply(204) : reply(status, shuffle(jsonb(out))));
    if (method === 'GET') {
      let out = rows.filter(match);
      for (const o of (url.searchParams.get('order') || '').split(',').filter(Boolean).reverse()) {
        const [k, dir] = o.split('.');
        out = [...out].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (dir === 'desc' ? -1 : 1));
      }
      out = out.slice(0, Number(url.searchParams.get('limit')) || 1000);
      return reply(200, shuffle(jsonb(out.map((r) => (select === '*' ? r : Object.fromEntries(Object.entries(r).filter(([k]) => select.split(',').includes(k))))))));
    }
    if (method === 'POST') {
      const pk = table === 'content' ? 'key' : 'id';
      const hit = body[pk] !== undefined && rows.find((r) => r[pk] === body[pk]);
      if (hit && prefer.includes('ignore-duplicates')) return answer(201, []);
      if (hit && prefer.includes('merge-duplicates')) { Object.assign(hit, jsonb(body)); return answer(200, [hit]); }
      if (hit) return reply(409, { code: '23505', message: 'duplicate key' });
      const row = defaults(table, jsonb(body));
      rows.push(row);
      return answer(201, [row]);
    }
    const hits = rows.filter(match);
    if (method === 'PATCH') { hits.forEach((r) => Object.assign(r, jsonb(body))); return answer(200, hits); }
    if (method === 'DELETE') { db.tables[table] = rows.filter((r) => !hits.includes(r)); return answer(200, hits); }
    throw new Error(`fake-db: ${method}`);
  }

  async function storage(method, url, init) {
    const path = decodeURIComponent(url.pathname.replace(/^\/storage\/v1\/object\/(public\/)?/, '').replace(`${config.bucket}/`, ''));
    if (method === 'HEAD') return new Response(null, { status: db.objects.has(path) ? 200 : 400 });
    if (method === 'POST') { db.objects.set(path, { bytes: Buffer.from(init.body), type: init.headers['Content-Type'] }); return reply(200, {}); }
    if (method === 'DELETE') { if (db.storageDown) return reply(500, {}); for (const p of JSON.parse(init.body).prefixes) db.objects.delete(p); return reply(200, []); }
    throw new Error(`fake-db storage: ${method}`);
  }

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method || 'GET';
    if (url.host === 'api.netlify.com') { db.purges++; return new Response(null, { status: 202 }); }
    if (url.pathname.startsWith('/rest/v1/')) return rest(method, url, init);
    if (url.pathname.startsWith('/storage/v1/object/')) return storage(method, url, init);
    throw new Error(`fake-db: unexpected request ${method} ${url}`);
  };
  db.restore = () => {
    globalThis.fetch = saved.fetch;
    for (const [k, v] of Object.entries(saved.env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  };
  db.photo = (over = {}) => { const row = defaults('media', { path: `uploads/${crypto.randomUUID()}.jpg`, width: 800, height: 600, mime: 'image/jpeg', alt: 'A photo', sort: (db.tables.media.length + 1) * 10, ...over }); db.tables.media.push(row); if (!row.path.startsWith('/')) db.objects.set(row.path, { bytes: Buffer.from('x'), type: row.mime }); return row; };
  return db;
}

// A signed-in editor and a way to call the admin API as them.
export async function editorFor(db, handler, role = 'owner') {
  const { COOKIE, signSession } = await import('../../netlify/functions/lib/session.mjs');
  const id = crypto.randomUUID();
  db.tables.editors.push({ id, email: 'owner@site.test', role, sessions_after: null });
  const cookie = `${COOKIE}=${encodeURIComponent(signSession(id))}`;
  return async (method, path, body) => {
    const res = await handler(new Request(`https://site.test${path}`, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: res.status, ...(await res.json()) };
  };
}

// The first text field with room, and another one: tests work on any pack.
export function textFields(sections, n = 2) {
  const out = [];
  for (const s of sections) for (const f of s.fields) if (['text', 'textarea'].includes(f.type) && f.max >= 20 && !f.private && !['seo', 'search', 'calendar'].includes(s.key)) out.push({ path: `${s.key}.${f.key}`, s: s.key, f: f.key, max: f.max });
  if (out.length < n) throw new Error('this pack has too few text fields');
  return out;
}
