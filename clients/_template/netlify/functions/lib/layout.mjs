// The engine's `layout` section (config.layout): which of the sections the pack
// declared movable are shown, in what order, and what the menu calls them.
// The pack renders through B.arrange() and B.menu() (lib/blocks.mjs).
// Both lists are `fixed`: one row per known id, always all of them, so a
// section added to the pack later simply appears at the end.

import { config } from './config.mjs';

export const LAYOUT_SECTION = 'layout';

export function layoutSection(l = config.layout) {
  const ids = (rows) => rows.map((r) => ({ value: r.id, label: r.label }));
  const required = l.sections.filter((s) => s.required).map((s) => s.id);
  return {
    key: LAYOUT_SECTION,
    label: 'Layout and menu',
    help: 'Move sections up or down, or hide one. A hidden section keeps its words and leaves the menu by itself.',
    fields: [
      { key: 'sections', type: 'list', fixed: true, label: 'Sections, in order', max: l.sections.length, required, item: [{ key: 'id', type: 'select', label: 'Section', options: ids(l.sections) }, { key: 'hide', type: 'toggle', label: 'Hide' }] },
      ...(l.menu.length ? [{ key: 'menu', type: 'list', fixed: true, label: 'Menu, in order', max: l.menu.length, item: [{ key: 'id', type: 'select', label: 'Goes to', options: ids(l.menu) }, { key: 'label', type: 'text', label: 'Name in the menu (empty = as set up)', max: 30 }, { key: 'hide', type: 'toggle', label: 'Leave out of the menu' }] }] : []),
    ],
  };
}

export function layoutProblems(content, l = config.layout) {
  const rows = (l && content && content[LAYOUT_SECTION] && content[LAYOUT_SECTION].sections) || [];
  return rows.filter((r) => r.hide && l.sections.some((s) => s.id === r.id && s.required))
    .map((r) => ({ path: 'layout.sections', message: `“${l.sections.find((s) => s.id === r.id).label}” cannot be hidden: the page needs it.` }));
}

export function sectionHidden(content, id, l = config.layout) {
  const known = l && l.sections.find((s) => s.id === id);
  if (!known || known.required) return false;
  const rows = (content && content[LAYOUT_SECTION] && content[LAYOUT_SECTION].sections) || [];
  return rows.some((r) => r.id === id && r.hide);
}

// parts: { id: () => html } in the pack's own order. Functions, so a pack that
// numbers its sections numbers them in the order shown. Parts the pack did not
// declare movable keep their place after the ones that moved around them.
export function arrange(content, parts, { join = '\n\n', cfg = config.layout } = {}) {
  const ids = Object.keys(parts);
  const rows = (cfg && content && content[LAYOUT_SECTION] && content[LAYOUT_SECTION].sections) || [];
  const moved = rows.map((r) => r.id).filter((id) => ids.includes(id));
  const movable = new Set(moved);
  let i = 0;
  const order = ids.map((id) => (movable.has(id) ? moved[i++] : id));
  return order.map((id) => (sectionHidden(content, id, cfg) ? '' : parts[id]())).join(join);
}

// nav: [{ id, label }] of the pack. has: { id: false } for sections with nothing in them.
export function menuItems(content, nav, has = {}, cfg = config.layout) {
  const shown = nav.filter((n) => has[n.id] !== false && !sectionHidden(content, n.id, cfg));
  const rows = (cfg && content && content[LAYOUT_SECTION] && content[LAYOUT_SECTION].menu) || [];
  if (!rows.length) return shown;
  const at = (n) => { const i = rows.findIndex((r) => r.id === n.id); return i < 0 ? rows.length : i; };
  return shown.filter((n) => !(rows[at(n)] || {}).hide).sort((a, b) => at(a) - at(b)).map((n) => ({ ...n, label: (rows[at(n)] || {}).label || n.label }));
}
