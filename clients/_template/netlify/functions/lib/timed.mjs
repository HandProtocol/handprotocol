// The engine's `timed` section (config.timed): an announcement bar, and any
// one field or section changed from a time until a time, in the site's time
// zone. Nothing is published when it starts or ends: the page is rendered with
// the clock, and the page cache is told to let go at the next change
// (cacheSeconds, used by lib/render.mjs).

import { config } from './config.mjs';
import { zonedToUtc } from './booking.mjs';
import { e, safeHref } from './html.mjs';
import { LAYOUT_SECTION } from './layout.mjs';
import { applyPaths, sanitizeContent, selectOptions } from './sanitize.mjs';

export const TIMED_SECTION = 'timed';
const ACTIONS = [{ value: 'say', label: 'Say this instead' }, { value: 'hide', label: 'Hide this section' }, { value: 'show', label: 'Show this section only then' }];
const WHEN = [
  { key: 'from', type: 'datetime', label: 'From (empty = now)' },
  { key: 'until', type: 'datetime', label: 'Until (empty = until you remove it)' },
];

export function timedSection(t = config.timed) {
  return {
    key: TIMED_SECTION,
    label: 'Timed changes',
    help: `These start and end by themselves. Times are in ${t.tz.replace(/_/g, ' ')} time.`,
    tz: t.tz,
    fields: [
      { key: 'bar_text', type: 'text', label: 'Announcement at the top of every page', max: 160, help: 'Empty = no announcement.' },
      { key: 'bar_link', type: 'text', label: 'Link (https://, mailto:, tel: or /page)', max: 300, ui: 'link' },
      { key: 'bar_link_label', type: 'text', label: 'Words on the link', max: 40 },
      ...WHEN.map((f) => ({ ...f, key: `bar_${f.key}` })),
      {
        key: 'changes', type: 'list', label: 'Changes for a while', max: 20, help: 'The place goes back to what it was when the time is over.',
        item: [
          { key: 'path', type: 'text', label: 'Place', max: 80, ui: 'timed' },
          { key: 'action', type: 'select', label: 'What happens', options: ACTIONS },
          { key: 'value', type: 'textarea', label: 'What it says then', max: 2000 },
          ...WHEN,
        ],
      },
    ],
  };
}

export function instant(local, tz = config.timed.tz) {
  if (!local) return null;
  const [day, time] = local.split('T');
  return zonedToUtc(day, Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)), tz).getTime();
}
const running = (from, until, now) => (from === null || from <= now) && (until === null || now < until);
const rowsOf = (content) => ((content && content[TIMED_SECTION] && content[TIMED_SECTION].changes) || []);

// Fields a timed row may change: plain ones a visitor sees. Lists, locked and
// private fields, and the engine's own paperwork stay out.
const SIMPLE = new Set(['text', 'textarea', 'select', 'toggle', 'photo', 'color']);
export function timedPlaces(sections, layout = config.layout) {
  const fields = sections.filter((s) => !s.hidden && !['pages', 'timed', 'layout', 'search', 'calendar', 'seo'].includes(s.key))
    .flatMap((s) => s.fields.filter((f) => SIMPLE.has(f.type) && !f.locked && !f.private).map((f) => ({ value: `${s.key}.${f.key}`, label: `${s.label}: ${f.label}`, field: f })));
  return { fields, sections: layout ? layout.sections.filter((s) => !s.required).map((s) => ({ value: s.id, label: s.label })) : [] };
}

const valueOf = (field, text) => (field.type === 'toggle' ? /^(true|yes|on|1)$/i.test(text) : text);

// The document as it reads at `now`. The same object when nothing is running.
export function applyTimed(content, sections, now = Date.now()) {
  const rows = rowsOf(content);
  if (!config.timed || !rows.length) return content;
  const places = timedPlaces(sections);
  let out = content;
  for (const r of rows) {
    const on = running(instant(r.from), instant(r.until), now);
    if (r.action === 'say') {
      const hit = on && places.fields.find((p) => p.value === r.path);
      if (hit) out = sanitizeContent(sections, applyPaths(sections, out, { [r.path]: valueOf(hit.field, r.value) }), out);
    } else if (places.sections.some((p) => p.value === r.path) && out[LAYOUT_SECTION]) {
      const hide = r.action === 'hide' ? on : !on;
      out = { ...out, [LAYOUT_SECTION]: { ...out[LAYOUT_SECTION], sections: out[LAYOUT_SECTION].sections.map((s) => (s.id === r.path && (hide || (r.action === 'show' && on)) ? { ...s, hide } : s)) } };
    }
  }
  return out;
}

// Every time something starts or ends, as instants.
function edges(content) {
  const t = content && content[TIMED_SECTION];
  if (!config.timed || !t) return [];
  return [...(t.bar_text ? [t.bar_from, t.bar_until] : []), ...rowsOf(content).flatMap((r) => (r.path ? [r.from, r.until] : []))].filter(Boolean).map((l) => instant(l));
}

// How long the CDN may keep a page: { fresh, stale } in seconds, so it is never
// kept past the next start or end. The given values when nothing is coming.
export function cacheSeconds(content, { fresh, stale }, now = Date.now()) {
  const next = Math.min(...edges(content).filter((at) => at > now));
  if (!Number.isFinite(next)) return { fresh, stale };
  const left = Math.max(1, Math.ceil((next - now) / 1000));
  return { fresh: Math.min(fresh, left), stale: Math.max(0, Math.min(stale, left - fresh)) };
}

// The bar as HTML, '' when there is none right now. ink on bg the other way
// round: the pair every theme already reads in.
export function announcement(content, now = Date.now()) {
  const t = content && content[TIMED_SECTION];
  if (!config.timed || !t || !t.bar_text || !running(instant(t.bar_from), instant(t.bar_until), now)) return '';
  const href = safeHref(t.bar_link);
  return `<style>.hand-bar{position:relative;z-index:95;display:flex;flex-wrap:wrap;justify-content:center;gap:.2rem 1rem;padding:.7rem 1rem;background:var(--ink);color:var(--bg);text-align:center;font-size:1rem;line-height:1.4}.hand-bar a{color:inherit;text-decoration:underline;font-weight:700}</style>
<div class="hand-bar" role="region" aria-label="Announcement"><span>${e(t.bar_text)}</span>${href ? `<a href="${e(href)}">${e(t.bar_link_label || 'Read more')}</a>` : ''}</div>
`;
}

export function timedProblems(content, sections) {
  const t = content[TIMED_SECTION], out = [];
  if (!config.timed || !t) return out;
  const bad = (path, message) => out.push({ path: `${TIMED_SECTION}.${path}`, message });
  const order = (from, until, path) => { if (from && until && instant(until) <= instant(from)) bad(path, 'The end must be after the start.'); };
  if (t.bar_link && !safeHref(t.bar_link)) bad('bar_link', `“${t.bar_link}” is not a link. Start it with https://, mailto:, tel: or /.`);
  order(t.bar_from, t.bar_until, 'bar_until');
  const places = timedPlaces(sections);
  for (const r of t.changes) {
    if (!r.path && !r.value && !r.from && !r.until) continue; // a row just added
    const say = r.action === 'say', hit = (say ? places.fields : places.sections).find((p) => p.value === r.path);
    if (!hit) { bad('changes', r.path ? `“${r.path}” cannot be changed for a while.` : 'Choose the place to change.'); continue; }
    if (!r.from && !r.until) bad('changes', `${hit.label}: say from when or until when.`);
    order(r.from, r.until, 'changes');
    if (!say) continue;
    const f = hit.field;
    if (f.max && r.value.length > f.max) bad('changes', `${hit.label}: at most ${f.max} characters.`);
    if (f.type === 'select' && !selectOptions(f).some((o) => o.value === r.value)) bad('changes', `${hit.label}: choose one of ${selectOptions(f).map((o) => o.value || '(empty)').join(', ')}.`);
    if (f.type === 'color' && r.value && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(r.value)) bad('changes', `${hit.label}: write a colour like #8b3dff.`);
  }
  return out;
}

// The documents the timed rows will make, one per row: what a check must also pass.
export function timedVariants(content, sections) {
  if (!config.timed) return [];
  return rowsOf(content).filter((r) => r.action === 'say' && r.path.startsWith('design.')).map((r) => applyTimed({ ...content, [TIMED_SECTION]: { ...content[TIMED_SECTION], changes: [{ ...r, from: '', until: '' }] } }, sections));
}
