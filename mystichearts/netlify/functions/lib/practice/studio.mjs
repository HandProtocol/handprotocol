// The functions of migration 076 (saves, pictures, renders), in memory: for the gate's tests, for the page's own
// stand-in server, and for a practice preview (lib/land3d-practice.mjs), which keeps `state` between calls. So `state`
// is plain JSON. tests/land3d-studio-sql.test.mjs runs the same steps against this and against the real SQL.
const MIN = 60000, DAY = 86400000;
export const LIMITS = { saves: 2000, savesDay: 100, shots: 200, shotsEach: 120, bytes: 400e6, bytesEach: 240e6, flight: 268435456, active: 2, rendersDay: 10, queue: 12 };
const empty = () => ({ n: 0, saves: {}, heads: {}, shots: {}, renders: {}, tries: [], trash: [] });

export function makeStudioStandin({ now = Date.now, state } = {}) {
  const s = Object.assign(empty(), state || {}), iso = () => new Date(now()).toISOString(), age = (at) => now() - Date.parse(at), no = (why, more) => ({ refused: why, ...more });
  const all = (kind, house) => Object.values(s[kind]).filter((x) => x.house === house), one = (kind, house, id) => { const x = s[kind][id]; return x && x.house === house ? x : null; };
  const toss = (...paths) => { for (const p of paths) if (!s.trash.includes(p)) s.trash.push(p); };
  const check = (ok, why) => { if (!ok) throw Object.assign(new Error(`check: ${why}`), { code: '23514' }); };

  // --- saves. `state` in the table is sitting, previous, kept or discarded; what is told is open, previous, kept or discarded.
  const told = (v) => (v.state !== 'sitting' ? v.state : age(v.touched) > 30 * MIN || all('saves', v.house).some((o) => o.by === v.by && o.device === v.device && o.n > v.n) ? 'previous' : 'open');
  const saveOut = (v, data) => ({ id: v.id, parent: v.parent, parent2: v.parent2, by: v.by, made: v.made, at: v.touched, state: told(v), name: v.name, count: v.count, says: v.says, thumb: v.thumb, ...(data ? { data: v.data, rev: v.rev } : {}) });
  const above = (house, from, id, seen = new Set()) => { const todo = [from]; while (todo.length) { const x = todo.pop(); if (!x || seen.has(x)) continue; if (x === id) return true; seen.add(x); const v = one('saves', house, x); if (v) todo.push(v.parent, v.parent2); } return false; };

  // --- pictures
  const shotOut = (h) => ({ id: h.id, by: h.by, at: h.made, label: h.label, w: h.w, h: h.h, kind: h.kind, link: h.link && (!h.until || age(h.until) < 0) ? { id: h.link, hash: h.hash, until: h.until, by: h.link_by } : null });
  const live = (house) => all('shots', house).filter((h) => !h.gone);
  const shotPath = (house, id) => `${house}/shots/${id}.jpg`;

  // --- renders
  const ACTIVE = ['waiting', 'working'], partsOf = (r) => Object.keys(r.got).map((n) => `${r.house}/renders/${r.id}/${n}`);
  const end = (r, state, say = '') => { toss(...partsOf(r)); Object.assign(r, { state, say, got: {}, touched: iso() }); };
  const line = (house) => all('renders', house).filter((r) => ACTIVE.includes(r.state)).sort((a, b) => (a.state === 'working' ? 0 : 1) - (b.state === 'working' ? 0 : 1) || a.sent - b.sent);
  const tidy = (house) => { for (const r of all('renders', house)) if (r.state === 'sending' && age(r.touched) > 60 * MIN) end(r, 'cancelled'); };

  const fns = {
    land3d_studio_saves: ({ p_house: house }) => { const head = s.heads[house] ?? null, list = all('saves', house).sort((a, b) => b.n - a.n), top = list.slice(0, 299); const h = head && one('saves', house, head); if (h && !top.includes(h)) top.push(h); return { head, saves: top.map((v) => saveOut(v)) }; },
    land3d_studio_save: ({ p_house, p_id }) => { const v = one('saves', p_house, p_id); return v ? saveOut(v, true) : null; },
    land3d_studio_save_put: ({ p_house, p_id, p_who, p_parent, p_rev, p_device, p_data, p_count, p_says }) => {
      if (s.saves[p_id] && s.saves[p_id].house !== p_house) return no('none');
      let v = s.saves[p_id];
      if (v && v.by !== p_who) return no('theirs');
      if (v && ['kept', 'discarded'].includes(v.state)) return no('ended', { state: v.state });
      if (v && p_rev <= v.rev) return { ok: true, rev: v.rev, state: told(v) };
      if (p_parent && above(p_house, p_parent, p_id)) return no('loop');
      check(JSON.stringify(p_data).length <= 80000, 'data');
      if (!v) {
        const mine = all('saves', p_house);
        if (mine.length >= LIMITS.saves) return no('full');
        if (mine.filter((o) => o.by === p_who && age(o.made) < DAY).length >= LIMITS.savesDay) return no('many');
        v = s.saves[p_id] = { id: p_id, house: p_house, by: p_who, n: ++s.n, parent2: null, name: null, thumb: false, made: iso() };
      }
      Object.assign(v, { parent: p_parent, rev: p_rev, device: p_device, data: p_data, count: p_count, says: p_says, state: 'sitting', touched: iso() });
      return { ok: true, rev: v.rev, state: told(v) };
    },
    land3d_studio_save_keep: ({ p_house, p_id, p_who, p_expect, p_parent2, p_name }) => {
      const v = one('saves', p_house, p_id), head = s.heads[p_house] ?? null; if (!v) return no('none');
      if (v.state === 'kept') return { head };   // asked twice, or something newer rests on it already: nothing goes back
      if (v.state === 'discarded') return no('ended', { state: v.state });
      if (v.by !== p_who && told(v) === 'open') return no('open');
      if ((p_expect ?? null) !== head) return no('moved', { head });
      if (p_parent2 && above(p_house, p_parent2, p_id)) return no('loop');
      Object.assign(v, { state: 'kept', kept_by: p_who, touched: iso() }, p_parent2 ? { parent2: p_parent2 } : {}, p_name ? { name: p_name } : {});
      s.heads[p_house] = p_id; return { head: p_id };
    },
    land3d_studio_save_set: ({ p_house, p_id, p_who, p_act, p_name }) => {
      const v = one('saves', p_house, p_id); if (!v) return no('none');
      if (p_act === 'name') { v.name = p_name || null; return { ok: true }; }
      if (p_act === 'restore') { if (v.state === 'discarded') v.state = 'previous'; return { ok: true }; }
      if (v.by !== p_who) return no('theirs');
      if (p_act === 'discard') { if (v.state === 'kept') return no('ended', { state: v.state }); v.state = 'discarded'; return { ok: true }; }
      if (v.thumb && ['kept', 'discarded'].includes(v.state)) return { ok: true, had: true };   // thumb, thumbed
      if (p_act === 'thumbed') v.thumb = true; return { ok: true };
    },

    land3d_studio_shots: ({ p_house }) => live(p_house).filter((h) => h.ready).sort((a, b) => b.n - a.n).slice(0, 200).map(shotOut),
    land3d_studio_shot: ({ p_house, p_id }) => { const h = one('shots', p_house, p_id); return h && h.ready && !h.gone ? shotOut(h) : null; },
    land3d_studio_shot_put: ({ p_house, p_id, p_who, p_label, p_w, p_h, p_save }) => {
      let h = s.shots[p_id]; if ((h && h.house !== p_house) || s.renders[p_id]) return no('none');
      if (h?.gone) return no('gone'); if (h && h.by !== p_who) return no('theirs');
      for (const o of live(p_house)) if (!o.ready && o.id !== p_id && age(o.made) > DAY) { toss(shotPath(p_house, o.id)); delete s.shots[o.id]; }
      if (!h) {
        const list = live(p_house); if (list.length >= LIMITS.shots) return no('full'); if (list.filter((o) => o.by === p_who).length >= LIMITS.shotsEach) return no('many');
        h = s.shots[p_id] = { id: p_id, house: p_house, by: p_who, n: ++s.n, kind: 'photo', bytes: 0, ready: false, gone: false, link: null, hash: null, until: null, made: iso() };
      }
      Object.assign(h, { label: p_label }, h.kind === 'photo' ? { w: p_w, h: p_h, save: p_save ?? null } : {}); return { ok: true };
    },
    land3d_studio_shot_file: ({ p_house, p_id, p_who, p_bytes, p_done }) => {
      const h = one('shots', p_house, p_id); if (!h) return no('none'); if (h.gone) return no('gone'); if (h.by !== p_who || h.kind !== 'photo') return no('theirs');
      s.trash = s.trash.filter((p) => p !== shotPath(p_house, p_id));
      if (p_done) { h.ready = true; h.bytes = Math.max(h.bytes, p_bytes); return { ok: true }; }
      const rest = live(p_house).filter((o) => o !== h), sum = (l) => l.reduce((t, o) => t + o.bytes, 0);
      if (sum(rest) + p_bytes > LIMITS.bytes) return no('full'); if (sum(rest.filter((o) => o.by === p_who)) + p_bytes > LIMITS.bytesEach) return no('many');
      h.bytes = p_bytes; return { ok: true };
    },
    land3d_studio_shot_link: ({ p_house, p_id, p_who, p_host, p_on, p_days, p_link, p_hash, p_dead }) => {
      const h = one('shots', p_house, p_id); if (!h || h.gone || !h.ready) return no('none'); if (h.by !== p_who && !p_host) return no('theirs');
      if (!p_on) { Object.assign(h, { link: null, hash: null, until: null, link_by: null }); return { ok: true }; }
      h.link_by = p_who; if (!shotOut(h).link || h.link === p_dead) Object.assign(h, { link: p_link, hash: p_hash });
      h.until = p_days ? new Date(now() + p_days * DAY).toISOString() : null; return { link: h.link, hash: h.hash, until: h.until };
    },
    land3d_studio_shot_forget: ({ p_house, p_id, p_who, p_host }) => {
      const h = one('shots', p_house, p_id); if (!h) return no('none'); if (h.gone) return { ok: true }; if (h.by !== p_who && !p_host) return no('theirs');
      toss(shotPath(p_house, p_id)); Object.assign(h, { gone: true, ready: false, label: '', bytes: 0, save: null, link: null, hash: null, until: null, link_by: null });
      if (s.renders[p_id]) s.renders[p_id].shot = null; return { ok: true };
    },
    land3d_studio_shared: ({ p_house, p_hash, p_who, p_max }) => {
      s.tries = s.tries.filter((t) => now() - t.at < DAY);
      if (s.tries.filter((t) => t.who === p_who && now() - t.at < 15 * MIN).length >= p_max) return { many: true };
      s.tries.push({ at: now(), who: p_who });
      const h = live(p_house).find((o) => o.ready && o.hash === p_hash), out = h && shotOut(h); return out?.link ? { id: h.id, link: h.link, by: h.link_by } : null;
    },

    land3d_studio_renders: ({ p_house }) => {
      tidy(p_house); const q = line(p_house);
      return { ahead: q.length, renders: all('renders', p_house).sort((a, b) => b.n - a.n).slice(0, 100).map((r) => ({ id: r.id, by: r.by, at: r.made, label: r.label, size: r.size, state: r.state, ahead: Math.max(0, q.indexOf(r)), progress: r.progress, say: r.say, shot: r.shot })) };
    },
    land3d_studio_render_put: ({ p_house, p_id, p_who, p_label, p_size, p_parts, p_bytes, p_scene }) => {
      let r = s.renders[p_id]; if ((r && r.house !== p_house) || (!r && s.shots[p_id])) return no('none'); if (r && r.by !== p_who) return no('theirs');
      if (r && r.state !== 'sending') return ACTIVE.includes(r.state) || r.state === 'done' ? { ok: true } : no('ended', { state: r.state });
      if (!r) {
        tidy(p_house); const mine = all('renders', p_house).filter((o) => o.by === p_who);
        if (live(p_house).length >= LIMITS.shots) return no('full');
        for (const o of mine) if (o.state === 'sending' && age(o.touched) > 10 * MIN) end(o, 'cancelled');   // begun and left: it makes room
        if (mine.filter((o) => [...ACTIVE, 'sending'].includes(o.state)).length >= LIMITS.active) return no('active');
        if (mine.filter((o) => age(o.made) < DAY).length >= LIMITS.rendersDay) return no('day');
        if (line(p_house).length >= LIMITS.queue) return no('queue');
      }
      if (all('renders', p_house).filter((o) => o !== r && [...ACTIVE, 'sending'].includes(o.state)).reduce((t, o) => t + o.bytes, 0) + p_bytes > LIMITS.flight) return no('queue');
      if (!r) {
        r = s.renders[p_id] = { id: p_id, house: p_house, by: p_who, n: ++s.n, state: 'sending', got: {}, progress: 0, say: '', shot: null, tries: 0, sent: null, made: iso() };
      }
      Object.assign(r, { label: p_label, size: p_size, parts: p_parts, bytes: p_bytes, scene: p_scene, touched: iso() }); return { ok: true };
    },
    land3d_studio_render_part: ({ p_house, p_id, p_who, p_n, p_bytes, p_done }) => {
      const r = one('renders', p_house, p_id); if (!r) return no('none'); if (r.by !== p_who) return no('theirs');
      if (['waiting', 'working', 'done'].includes(r.state)) return { ok: true, had: true }; if (r.state !== 'sending') return no('ended', { state: r.state });
      const sum = Object.entries(r.got).reduce((t, [n, b]) => t + (+n === p_n ? 0 : b), 0);
      if (p_n >= r.parts || sum + p_bytes > r.bytes) return no('parts');
      if (p_done) r.got[p_n] = p_bytes; r.touched = iso(); return { ok: true, bytes: r.bytes };
    },
    land3d_studio_render_send: ({ p_house, p_id, p_who }) => {
      const r = one('renders', p_house, p_id); if (!r) return no('none'); if (r.by !== p_who) return no('theirs');
      if (['waiting', 'working', 'done'].includes(r.state)) return { ok: true }; if (r.state !== 'sending') return no('ended', { state: r.state });
      if (Object.keys(r.got).length !== r.parts || Object.values(r.got).reduce((a, b) => a + b, 0) !== r.bytes) return no('parts');
      const q = line(p_house); if (q.filter((o) => o.by === p_who).length >= LIMITS.active) return no('active'); if (q.length >= LIMITS.queue) return no('queue');
      Object.assign(r, { state: 'waiting', sent: ++s.n, touched: iso() }); return { ok: true };
    },
    land3d_studio_render_cancel: ({ p_house, p_id, p_who, p_host }) => {
      const r = one('renders', p_house, p_id); if (!r) return no('none'); if (r.by !== p_who && !p_host) return no('theirs');
      if (['sending', ...ACTIVE].includes(r.state)) end(r, 'cancelled'); return { ok: true };
    },
    land3d_studio_claim: ({ p_house }) => {
      tidy(p_house);
      for (const r of all('renders', p_house)) if (r.state === 'working' && age(r.touched) > 45 * MIN) { if (r.tries < 2) Object.assign(r, { state: 'waiting', progress: 0 }); else end(r, 'failed', 'It stopped twice. Try again, or pick the smaller size.'); }
      const r = line(p_house)[0]; if (!r || r.state === 'working') return null;
      Object.assign(r, { state: 'working', tries: r.tries + 1, progress: 0, touched: iso() }); return { id: r.id, size: r.size, scene: r.scene, parts: r.parts };
    },
    // what the render machine says about a job: look, progress, result, failed
    land3d_studio_work: ({ p_house, p_id, p_act, p_pct, p_say, p_w, p_h, p_bytes }) => {
      const r = one('renders', p_house, p_id); if (!r) return no('none');
      if (['look', 'result'].includes(p_act) && r.state === 'done') return { ok: true, had: true };
      if (r.state !== 'working') return no('ended', { state: r.state });
      if (p_act === 'progress') Object.assign(r, { progress: p_pct, touched: iso() });
      if (p_act === 'failed') end(r, 'failed', p_say);
      if (p_act === 'result') {
        s.shots[p_id] = { id: p_id, house: p_house, by: r.by, n: ++s.n, kind: 'render', label: r.label, w: p_w, h: p_h, bytes: p_bytes, save: null, ready: true, gone: false, link: null, hash: null, until: null, made: iso() };
        end(r, 'done'); Object.assign(r, { progress: 100, shot: p_id });
      }
      return { ok: true, parts: r.parts };
    },
    land3d_studio_trash: () => s.trash.slice(0, 40),
    land3d_studio_swept: ({ p_paths }) => { s.trash = s.trash.filter((p) => !p_paths.includes(p)); return null; },
  };
  return { state: s, has: (name) => Object.hasOwn(fns, name), call: (name, args = {}) => structuredClone(fns[name](structuredClone(args))), reset() { Object.assign(s, empty()); } };
}
