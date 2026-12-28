// What people make on the private 3D page (/3dland/): saves of the design, pictures, and pictures drawn slowly by the
// render machine. For people on the team list; a guest never gets here. The one public thing is a shared picture:
// /3dland/s#<token>, one still page that shows that picture and says nothing else.
//
// Every decision about what may change is taken inside the functions of migration 076, under a lock. This file checks
// what arrives, turns emails into first names, and moves files. Files go to the private bucket `land3d-studio`.
//
// Env: LAND3D_STUDIO=1 switches it on. LAND3D_RENDER_KEY (32 characters or more) lets the render machine in; without
// it nobody can ask for a render. A shared link's token is worked out from the link's own random id and
// MH_TODO_SESSION_SECRET, and only its sha256 is kept: whoever reads the tables cannot open a picture with them.
// A link works while the person who switched it on is on the team list.

import crypto from 'node:crypto';

const BUCKET = 'land3d-studio', MB = 1024 * 1024, OPENS = 60;   // OPENS: shared pictures one address may ask for in 15 minutes
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isId = (v) => typeof v === 'string' && UUID_RE.test(v);
const UNSOUND = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;   // text the database cannot hold
const soundIn = (v) => (typeof v === 'string' ? !UNSOUND.test(v) : !v || typeof v !== 'object' || Object.entries(v).every(([k, x]) => !UNSOUND.test(k) && soundIn(x)));
const words = (v, max) => Array.from(String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()).slice(0, max).join('').trim();
const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const nums = (a, n) => Array.isArray(a) && a.length === n && a.every((v) => Number.isFinite(v) && Math.abs(v) < 1e6);
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const when = (at) => (at ? Date.parse(at) : null);

// Is it a JPEG, and how large a picture? null when it is not.
export function jpegSize(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
    const m = b[i + 1]; if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: b[i + 7] * 256 + b[i + 8], h: b[i + 5] * 256 + b[i + 6] };
    i += 2 + b[i + 2] * 256 + b[i + 3];
  }
  return { w: 0, h: 0 };
}

export function makeStudio({ sb, allowed, isHost, nameOf, json, fail, safe, house, on, renderKey, from }) {
  const no = (status, message, more = {}) => Object.assign(fail(status, message), { more });
  const OFF = () => no(404, 'This is not switched on for this page yet.', { off: true });
  const REFUSED = {
    none: () => no(404, 'That is not here.'), theirs: () => no(403, 'That belongs to someone else.'), gone: () => no(409, 'That picture was removed.', { ended: true }),
    ended: () => no(409, 'That one is finished and does not change any more.', { ended: true }), open: () => no(409, 'They are still changing it. Try again when they are done.'),
    moved: (r) => no(409, 'Someone kept another version just now.', { moved: true, head: r.head ?? null }), loop: () => no(400, 'That version cannot rest on itself.'),
    full: () => no(429, 'There is no more room. Remove some pictures first.', { full: true }), many: () => no(429, 'You have used your share of the room for now.', { full: true }),
    active: () => no(429, 'You already have two on the way. Wait for one to finish.'), day: () => no(429, 'That is ten in one day. Try again tomorrow.'), queue: () => no(429, 'Many are waiting already. Try again later.'),
    parts: () => no(409, 'Not all of it arrived. Try again.', { parts: true }),
  };
  // One call of the database. A refusal comes back as `refused` and becomes a plain line here.
  async function rpc(name, args = {}) {
    let out; try { out = await (await sb(`/rest/v1/rpc/land3d_studio_${name}`, { method: 'POST', body: args })).json(); }
    catch (err) {
      if (err.db === 404) throw OFF();                                      // migration 076 is not there
      if (/^(22|23|54)|^PGRST102$/.test(err.dbCode || '')) throw no(400, 'That could not be kept as it is.');
      throw err;
    }
    if (out && out.refused) throw (REFUSED[out.refused] || REFUSED.none)(out);
    return out;
  }
  const at = (name, args) => rpc(name, { p_house: house(), ...args });

  // --- files ---
  const url = (path) => `/storage/v1/object/${BUCKET}/${path}`, missing = (err) => err.db === 404 || (err.db === 400 && /not.?found/i.test(err.message));   // the store says 400 for a file that is not there
  const put = (path, bytes, type) => sb(url(path), { method: 'POST', body: bytes, headers: { 'Content-Type': type, 'x-upsert': 'true' } });
  const drop = async (path) => { try { await sb(url(path), { method: 'DELETE' }); } catch (err) { if (!missing(err)) throw err; } };
  async function give(path, type, keep) {
    let res; try { res = await sb(url(path)); } catch (err) { if (!missing(err)) throw err; res = { status: 404 }; }
    if (res.status === 404) throw no(404, 'That is not here.');
    return new Response(res.body, { status: 200, headers: { ...safe, 'Content-Type': type, 'Cache-Control': keep ? `private, max-age=${keep}` : 'no-store', Vary: 'Cookie' } });
  }
  // Files nothing points at any more. The database lists them; one that cannot be deleted now stays on the list for next time.
  async function sweep() {
    try { const done = []; for (const path of await rpc('trash') || []) { try { await drop(path); done.push(path); } catch (err) { console.error('[3dland studio] a file was not deleted', err.message); } } if (done.length) await rpc('swept', { p_paths: done }); }
    catch (err) { console.error('[3dland studio] tidying', err.message); }
  }
  // Upload between two questions: may it, and (when it has arrived) is it still wanted? If not, the file goes again.
  async function store(ask, path, bytes, type) {
    const first = await ask(false); if (first.had) return first;
    await put(path, bytes, type);
    try { return await ask(true); } catch (err) { if (err.status && err.status < 500) await drop(path).catch(() => {}); throw err; }
  }

  async function bytesOf(req, max, say) {
    if (Number(req.headers.get('content-length') || 0) > max) throw no(413, say);
    const b = new Uint8Array(await req.arrayBuffer()); if (!b.length || b.length > max) throw no(b.length ? 413 : 400, say); return b;
  }
  async function jpeg(req, max) { const b = await bytesOf(req, max, 'That picture is too big.'), size = jpegSize(b); if (!size) throw no(400, 'That is not a picture this page can keep.'); return { b, size }; }
  async function body(req, max = 4000) {
    const text = await req.text(); if (Buffer.byteLength(text) > max) throw no(413, 'That is too much at once.');
    try { const j = JSON.parse(text || '{}'); if (j && typeof j === 'object' && !Array.isArray(j) && soundIn(j)) return j; } catch { /* said below */ }
    throw no(400, 'That did not arrive whole. Try again.');
  }
  const maybeId = (v) => { if (v === undefined || v === null) return null; if (!isId(v)) throw no(400, 'That could not be read.'); return v; };
  const only = (req, ...ways) => { if (!ways.includes(req.method)) throw no(405, 'Not that way.'); };
  const nothing = () => no(404, 'Nothing at this address.');

  // --- saves ---
  const saveOut = (v, me) => ({ ...v, by: nameOf(v.by), mine: v.by === me, made: when(v.made), at: when(v.at) });
  async function saves(req, [id, act, more], me) {
    if (id === undefined) { only(req, 'GET'); const r = await at('saves'); return json(200, { head: r.head, saves: r.saves.map((v) => saveOut(v, me)) }); }
    if (!isId(id) || more !== undefined) throw nothing();
    const mine = { p_id: id, p_who: me }, path = `${house()}/thumbs/${id}.jpg`;
    if (act === undefined) {
      only(req, 'GET', 'PUT');
      if (req.method === 'GET') { const v = await at('save', { p_id: id }); if (!v) throw REFUSED.none(); return json(200, saveOut(v, me)); }
      const n = await body(req, 96 * 1024), d = n.data;
      if (!d || typeof d !== 'object' || Array.isArray(d) || Object.keys(d).some((k) => !k || k.length > 160)) throw no(400, 'That design could not be read.');
      if (Buffer.byteLength(JSON.stringify(d)) > 64 * 1024) throw no(413, 'That design is too big to keep.');
      if (!whole(n.rev, 0, Number.MAX_SAFE_INTEGER)) throw no(400, 'That could not be read.');
      const r = await at('save_put', { ...mine, p_parent: maybeId(n.parent), p_rev: n.rev, p_device: words(n.device, 60), p_data: d, p_count: whole(n.count, 0, 1e6) ? n.count : 0, p_says: (Array.isArray(n.says) ? n.says : []).slice(0, 6).map((l) => words(l, 140)).filter(Boolean) });
      return json(200, { ok: true, rev: r.rev, state: r.state });
    }
    if (act === 'thumb') {
      only(req, 'GET', 'PUT'); if (req.method === 'GET') { const v = await at('save', { p_id: id }); if (!v?.thumb) throw REFUSED.none(); return give(path, 'image/jpeg', 300); }
      const { b } = await jpeg(req, 40 * 1024); await store((done) => at('save_set', { ...mine, p_act: done ? 'thumbed' : 'thumb', p_name: null }), path, b, 'image/jpeg'); return json(200, { ok: true });
    }
    only(req, 'PUT'); const n = await body(req);
    if (act === 'keep') return json(200, { head: (await at('save_keep', { ...mine, p_expect: maybeId(n.expect), p_parent2: maybeId(n.parent2), p_name: words(n.name, 60) || null })).head });
    if (!['discard', 'restore', 'name'].includes(act)) throw nothing();
    await at('save_set', { ...mine, p_act: act, p_name: act === 'name' ? words(n.name, 60) || null : null }); return json(200, { ok: true });
  }

  // --- pictures ---
  const tokenOf = (link) => { const s = process.env.MH_TODO_SESSION_SECRET || ''; if (s.length < 32) throw new Error('MH_TODO_SESSION_SECRET is not set'); return crypto.createHmac('sha256', s).update(`land3d-link|${link}`).digest('base64url'); };
  const linkOut = (req, l) => { if (!l || !allowed(l.by)) return null; const t = tokenOf(l.id); return sha(t) === l.hash ? { url: `${new URL(req.url).origin}/3dland/s#${t}`, until: when(l.until) } : null; };   // a changed secret ends every link, as it ends every sign-in
  const shotPath = (id) => `${house()}/shots/${id}.jpg`;
  async function shots(req, [id, act, more], me) {
    if (id === undefined) { only(req, 'GET'); return json(200, { shots: (await at('shots')).map((h) => ({ ...h, by: nameOf(h.by), mine: h.by === me, at: when(h.at), link: linkOut(req, h.link) })) }); }
    if (!isId(id) || more !== undefined) throw nothing();
    const mine = { p_id: id, p_who: me };
    if (act === 'file') {
      only(req, 'GET', 'PUT'); if (req.method === 'GET') { if (!await at('shot', { p_id: id })) throw REFUSED.none(); return give(shotPath(id), 'image/jpeg', 3600); }
      const { b } = await jpeg(req, 4.5 * MB); await store((done) => at('shot_file', { ...mine, p_bytes: b.length, p_done: done }), shotPath(id), b, 'image/jpeg'); return json(200, { ok: true });
    }
    only(req, 'PUT'); const n = await body(req);
    if (act === undefined) {
      if (!whole(n.w, 1, 20000) || !whole(n.h, 1, 20000)) throw no(400, 'That could not be read.');
      await at('shot_put', { ...mine, p_label: words(n.label, 80), p_w: n.w, p_h: n.h, p_save: maybeId(n.save) }); return json(200, { ok: true });
    }
    if (act === 'link') {
      if (typeof n.on !== 'boolean' || (n.on && ![1, 7, 30, null].includes(n.days))) throw no(400, 'That could not be read.');
      // A link it has that opens nothing (made under another secret, or by someone who left) does not come back to life: it is replaced.
      const had = n.on ? (await at('shot', { p_id: id }))?.link : null, dead = had && !linkOut(req, had) ? had.id : null, link = crypto.randomUUID();
      const r = await at('shot_link', { ...mine, p_host: isHost(me), p_on: n.on, p_days: n.on ? n.days : null, p_link: link, p_hash: sha(tokenOf(link)), p_dead: dead });
      return json(200, n.on ? linkOut(req, { id: r.link, hash: r.hash, until: r.until, by: me }) : { ok: true });
    }
    if (act === 'forget') { await at('shot_forget', { ...mine, p_host: isHost(me) }); await sweep(); return json(200, { ok: true }); }
    throw nothing();
  }

  // --- renders ---
  const canRender = () => renderKey().length >= 32;
  function sceneOf(v) {
    const c = v?.cam, s = v?.sun;
    if (!nums(c?.p, 3) || !nums(c?.q, 4) || !(c.fov > 1 && c.fov < 170) || !(c.aspect > 0.1 && c.aspect < 10) || !nums(s?.dir, 3) || !Number.isFinite(s?.elevation) || Buffer.byteLength(JSON.stringify(v)) > 3000) throw no(400, 'That view could not be read.');
    return { cam: { p: c.p, q: c.q, fov: c.fov, aspect: c.aspect }, sun: { dir: s.dir, elevation: s.elevation, on: !!s.on }, inside: !!v.inside };
  }
  async function renders(req, [id, act, n, more], me) {
    if (id === undefined) { only(req, 'GET'); const r = await at('renders'); return json(200, { on: canRender(), ahead: r.ahead, renders: r.renders.map((x) => ({ ...x, by: nameOf(x.by), mine: x.by === me, at: when(x.at) })) }); }
    if (!isId(id) || more !== undefined || (act !== 'part' && n !== undefined)) throw nothing();
    only(req, 'PUT'); const mine = { p_id: id, p_who: me };
    if (act === 'cancel') { await at('render_cancel', { ...mine, p_host: isHost(me) }); await sweep(); return json(200, { ok: true }); }
    if (!canRender()) throw OFF();
    if (act === undefined) {
      const v = await body(req); if (!['hd', '4k'].includes(v.size) || !whole(v.parts, 1, 16) || !whole(v.bytes, 12, v.parts * 4 * MB)) throw no(400, 'That could not be read.');
      await at('render_put', { ...mine, p_label: words(v.label, 80), p_size: v.size, p_parts: v.parts, p_bytes: v.bytes, p_scene: sceneOf(v.scene) }); return json(200, { ok: true });
    }
    if (act === 'part') {
      if (!/^\d{1,2}$/.test(n || '') || +n > 15) throw nothing();
      const b = await bytesOf(req, 4 * MB, 'That piece is too big.'), view = new DataView(b.buffer, b.byteOffset), first = +n === 0;
      if (first && (b.length < 12 || view.getUint32(0) !== 0x676c5446 || view.getUint32(4, true) !== 2)) throw no(400, 'That is not a model this page can draw.');   // "glTF", version 2
      await store(async (done) => { const r = await at('render_part', { ...mine, p_n: +n, p_bytes: b.length, p_done: done }); if (first && !r.had && view.getUint32(8, true) !== r.bytes) throw no(400, 'That is not a model this page can draw.'); return r; }, `${house()}/renders/${id}/${+n}`, b, 'application/octet-stream');
      return json(200, { ok: true });
    }
    if (act === 'send') { await at('render_send', mine); return json(200, { ok: true }); }
    throw nothing();
  }

  // --- the render machine: its key and nothing else ---
  async function work(req, [id, act, n, more]) {
    const key = renderKey(); if (!on() || key.length < 32) throw OFF();
    if (!crypto.timingSafeEqual(Buffer.from(sha(String(req.headers.get('x-render-key') || ''))), Buffer.from(sha(key)))) throw no(403, 'Not from here.');
    if (id === 'claim' && act === undefined) {
      only(req, 'PUT'); const { freeGb } = await body(req); if (!(Number.isFinite(freeGb) && freeGb >= 5)) return json(200, { job: null, low: true });   // no room on that machine's disk
      const job = await at('claim'); await sweep(); return json(200, { job: job || null });
    }
    if (!isId(id) || more !== undefined || (act !== 'part' && n !== undefined)) throw nothing();
    const say = (p_act, x = {}) => at('work', { p_id: id, p_act, p_pct: null, p_say: null, p_w: null, p_h: null, p_bytes: null, ...x });
    if (act === 'part') { only(req, 'GET'); const r = await say('look'); if (!/^\d{1,2}$/.test(n || '') || +n >= r.parts) throw nothing(); return give(`${house()}/renders/${id}/${+n}`, 'application/octet-stream'); }
    only(req, 'PUT');
    if (act === 'progress') {
      const { pct } = await body(req); if (!Number.isFinite(pct)) throw no(400, 'That could not be read.');
      try { await say('progress', { p_pct: Math.round(Math.min(99, Math.max(0, pct))) }); return json(200, { stop: false }); } catch (err) { if (err.status === 409 || err.status === 404) return json(200, { stop: true }); throw err; }
    }
    if (act === 'result') {
      const { b, size } = await jpeg(req, 5 * MB); if (!size.w || !size.h) throw no(400, 'That is not a whole picture.');
      await store((done) => say(done ? 'result' : 'look', { p_w: size.w, p_h: size.h, p_bytes: b.length }), shotPath(id), b, 'image/jpeg');
      await sweep(); return json(200, { ok: true });
    }
    if (act === 'failed') { const v = await body(req); await say('failed', { p_say: words(v.say, 200) || 'It did not work this time.' }); await sweep(); return json(200, { ok: true }); }
    throw nothing();
  }

  // --- a shared picture, for anyone who has its link ---
  async function shared(req) {
    only(req, 'PUT'); if (!on()) throw OFF();
    const { token } = await body(req, 400), GONE = 'This link has ended, or it was not copied whole.';
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw no(404, GONE);
    const r = await at('shared', { p_hash: sha(token), p_who: from(req, 'shared'), p_max: OPENS });
    if (r?.many) throw no(429, 'Too many tries. Wait a while, then try again.');
    if (!r || !allowed(r.by) || tokenOf(r.link) !== token) throw no(404, GONE);
    return give(shotPath(r.id), 'image/jpeg');
  }

  const parts = { saves, shots, renders };
  return {
    has: (head) => Object.hasOwn(parts, head),
    async handle(head, req, rest, email) { if (!on()) throw OFF(); return parts[head](req, rest, String(email).toLowerCase()); },
    open: { shared: (req) => shared(req), 'render-work': (req, rest) => work(req, rest) },   // these two are asked by people and machines that are not signed in
    page: () => new Response(SHARED_PAGE, { status: 200, headers: { ...safe, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': `default-src 'none'; script-src ${hash(SHARED_JS)}; style-src ${hash(SHARED_CSS)}; img-src blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` } }),
  };
}

// --- the page of a shared picture: one picture, and nothing about whose it is ---
const hash = (t) => `'sha256-${crypto.createHash('sha256').update(t).digest('base64')}'`;
const SHARED_JS = `
const note = document.getElementById('note'), img = document.getElementById('img');
addEventListener('hashchange', () => location.reload());
fetch('/3dland/api/shared', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: location.hash.slice(1) }) }).then(async (r) => {
  if (!r.ok) { note.textContent = (await r.json().catch(() => ({}))).error || 'The picture could not be shown. Try again in a moment.'; return; }
  img.src = URL.createObjectURL(await r.blob()); await img.decode(); img.hidden = false; note.textContent = '';
}).catch(() => { note.textContent = 'The picture could not be shown. Check your connection and try again.'; });
`;
const SHARED_CSS = `html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#1d1f1b;color:#f4efe2;font:17px/1.5 system-ui,sans-serif}main{display:grid;place-items:center;width:100%}h1{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}img{display:block;max-width:100%;max-height:100vh;max-height:100dvh}p{margin:0;padding:24px;max-width:24rem;text-align:center}p:empty,[hidden]{display:none}`;
const SHARED_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive"><title>A shared picture</title>
<meta property="og:title" content="A shared picture"><meta property="og:description" content="Open the link to see it."><meta property="og:type" content="website"><meta name="twitter:card" content="summary">
<style>${SHARED_CSS}</style></head><body><main><h1>A shared picture</h1><img id="img" alt="A shared picture" hidden><p id="note" role="status">Opening the picture…</p></main><script>${SHARED_JS}</script></body></html>`;
