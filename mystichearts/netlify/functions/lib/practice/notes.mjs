// The notes table, as far as the gate asks of it, in memory: for a practice preview (lib/land3d-practice.mjs).
export function makeNotesStandin({ state } = {}) {
  const s = { rows: {}, ...state };
  const fns = {
    notes_read: ({ id, house, person }) => (id ? [s.rows[id]].filter(Boolean) : Object.values(s.rows).filter((r) => r.house === house && (!person || r.person === person)).sort((a, b) => a.created_at.localeCompare(b.created_at))),
    notes_put: ({ row }) => { s.rows[row.id] = { ...s.rows[row.id], ...row }; return [s.rows[row.id]]; },
    notes_patch: ({ id, change }) => { if (s.rows[id]) Object.assign(s.rows[id], change); return null; },
  };
  return { state: s, has: (name) => Object.hasOwn(fns, name), call: (name, args) => structuredClone(fns[name](structuredClone(args))) };
}
