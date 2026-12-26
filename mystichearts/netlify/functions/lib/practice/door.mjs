// The nine functions of migration 075, in memory: for the gate's tests, for the page's own stand-in server, and for a
// practice preview (lib/land3d-practice.mjs), which keeps `state` between calls. So `state` is plain JSON.
// tests/land3d-door-sql.test.mjs holds the real SQL to the same behaviour.
import crypto from 'node:crypto';
export function makeDoorStandin({ now = Date.now, state } = {}) {
  const s = { codes: [], invites: [], guests: [], tries: [], visits: [], n: 0, t: 0, ...state }, iso = () => new Date(now()).toISOString(), current = () => s.invites.find((i) => !i.ended && Date.parse(i.until) > now()) || null;
  const fns = {
    land3d_door: () => ({ codes: s.codes, invite: current() && { id: current().id, at: current().at, by: current().by, until: current().until }, guests: s.guests }),
    land3d_door_try: ({ p_door, p_who, p_who_max, p_door_max }) => {
      if (s.tries.filter((t) => t.who === p_who && t.door === p_door && t.at > now() - 900000).length >= p_who_max) return null;
      if (p_door_max !== null && s.tries.filter((t) => t.door === p_door && t.at > now() - 3600000).length >= p_door_max) return null;
      s.tries.push({ id: ++s.t, at: now(), door: p_door, who: p_who }); return s.t;
    },
    land3d_door_right: ({ p_id }) => { s.tries = s.tries.filter((t) => t.id !== p_id); return null; },
    land3d_door_code: ({ p_email, p_hash }) => { const row = { email: p_email.toLowerCase(), hash: p_hash, ver: crypto.randomUUID(), at: iso() }; s.codes = [...s.codes.filter((c) => c.email !== row.email), row]; return row.ver; },
    land3d_door_invite: ({ p_by, p_old }) => { const c = current(); if (c && c.id !== p_old) return c.id; for (const o of s.invites) o.ended ||= iso(); const i = { id: crypto.randomUUID(), at: iso(), by: p_by, until: new Date(now() + 30 * 86400000).toISOString() }; s.invites.push(i); return i.id; },
    land3d_door_join: ({ p_invite, p_email, p_who }) => {
      if (current()?.id !== p_invite) return { no: 'ended' }; const email = p_email.toLowerCase(); let g = s.guests.find((x) => x.email === email);
      if (!g) { if (s.guests.length >= 2000) return { no: 'full' }; if (s.tries.filter((t) => t.door === 'join' && t.who === p_who && t.at > now() - 86400000).length >= 40) return { no: 'many' }; s.tries.push({ id: ++s.t, at: now(), door: 'join', who: p_who }); g = { id: crypto.randomUUID(), n: ++s.n, email, by: null, at: iso() }; s.guests.push(g); }
      Object.assign(g, { invite: p_invite, joined: iso() }); return { id: g.id };
    },
    land3d_door_add: ({ p_email, p_by }) => { const email = p_email.toLowerCase(); if (s.guests.some((g) => g.email === email)) return true; if (s.guests.length >= 2000) return false; s.guests.push({ id: crypto.randomUUID(), n: ++s.n, email, by: p_by, at: iso(), invite: null, joined: null }); return true; },
    land3d_door_visit: ({ p_email, p_name, p_role, p_who }) => {
      const email = p_email.toLowerCase(), log = (name) => s.visits.push({ at: iso(), email, name, role: p_role }); if (p_role === 'owner') { log(p_name || ''); return {}; }
      let g = s.guests.find((x) => x.email === email); if (!g?.name && !p_name) return { no: 'name' };
      if (!g) { if (s.guests.length >= 2000) return { no: 'full' }; if (s.tries.filter((t) => t.door === 'join' && t.who === p_who && t.at > now() - 86400000).length >= 40) return { no: 'many' }; s.tries.push({ id: ++s.t, at: now(), door: 'join', who: p_who }); g = { id: crypto.randomUUID(), n: ++s.n, email, by: null, at: iso(), invite: null, joined: null }; s.guests.push(g); }
      Object.assign(g, { name: g.name || p_name, last: iso(), visits: (g.visits || 0) + 1 }); log(g.name); return { id: g.id, name: g.name };
    },
    land3d_door_forget: ({ p_id }) => { s.guests = s.guests.filter((g) => g.id !== p_id); return null; },
  };
  return { state: s, has: (name) => Object.hasOwn(fns, name), call: (name, args) => structuredClone(fns[name](args)), reset() { Object.assign(s, { codes: [], invites: [], guests: [], tries: [], visits: [], n: 0, t: 0 }); } };
}
