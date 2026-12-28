// The three functions of migration 077, in memory: for the tests and for a practice preview (lib/land3d-practice.mjs).
export function makeFeedbackStandin({ now = Date.now, state } = {}) {
  const s = { rows: [], ...state }, since = (ms) => s.rows.filter((r) => Date.parse(r.at) > now() - ms);
  const fns = {
    land3d_feedback_add: ({ e }) => {
      if (s.rows.some((r) => r.id === e.id)) return { mail: false }; const email = e.email.toLowerCase();
      if (since(3600000).filter((r) => r.email === email).length >= 20) return { refused: 'many' };
      s.rows.push({ ...e, email, at: new Date(now()).toISOString(), mailed_at: null, state: 'new', answer: '' }); return { mail: since(86400000).length <= 60 };
    },
    land3d_feedback_mailed: ({ p_id }) => { const r = s.rows.find((x) => x.id === p_id); if (r) r.mailed_at = new Date(now()).toISOString(); return null; },
    land3d_feedback_list: ({ p_house }) => s.rows.filter((r) => r.house === p_house).slice(-200).reverse().map(({ id, at, name, email, body, place, state: st, answer }) => ({ id, at, name, email, body, place, state: st, answer })),
  };
  return { state: s, has: (name) => Object.hasOwn(fns, name), call: (name, args) => structuredClone(fns[name](structuredClone(args))), reset() { s.rows = []; } };
}
