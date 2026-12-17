// The four opt-in parts of a site's own editor, read from site.config.mjs:
// design, layout, pages, timed. Each is null until the pack asks for it, and a
// site that asks for none renders exactly as before. Imports nothing, so
// lib/config.mjs can use it.
//
//   design: true | {
//     palettes: [{ id, label, theme: { bg, ink, accent, … } }],   sets the pack approves (theme keys of config.theme)
//     accents:  [{ label, value: '#rrggbb' }],                    colours offered first
//     colour:   false,                                            only the colours above, no free one
//     accentOn: 'text',                                           the pack writes small text in the accent (4.5:1); default 'large' (3:1)
//     fonts:    [{ id, label, display, body, googleCss | css }],  Google Fonts, or a stylesheet on this site (/fonts/x.css)
//     corners | spacing | motion: { <value>: { '<css variable>': '<value>' } },   replaces the variables below
//   }
//   layout: { sections: [{ id, label, required? }], menu?: [{ id, label }] }      sections that may move; menu defaults to config.nav
//   pages:  true | { offers: ['services.items'], reserved: ['/shop'], read: ['word'] }
//   timed:  true | { tz: 'America/Chicago' }                      tz defaults to the booking calendar's

function must(ok, msg) {
  if (!ok) throw new Error(`site.config.mjs: ${msg}`);
}
const ID = /^[a-z][a-z0-9_-]{0,39}$/i;
const VAR = /^[a-z][a-z0-9-]*$/;
// A value that can only be a value: no ; { } url( or comment.
const VALUE = /^(?!.*url\()[#\w.%, ()'"+*-]{1,200}$/i;
const list = (v) => (Array.isArray(v) ? v : []);

const VARS = {
  corners: { square: { r: '0px', 'r-btn': '0px' }, soft: { r: '10px', 'r-btn': '10px' }, round: { r: '26px', 'r-btn': '999px' } },
  spacing: { tight: { space: '0.75' }, roomy: { space: '1.25' } },
  motion: { calm: { motion: '0.5' }, none: { motion: '0' } },
};

export function normalizeDesign(d) {
  if (!d) return null;
  const c = d === true ? {} : d;
  const named = (what, rows) => {
    const seen = new Set();
    return list(rows).map((r) => {
      must(r && ID.test(String(r.id || '')) && r.label && !seen.has(r.id), `design.${what}: each needs its own id and a label`);
      seen.add(r.id);
      return r;
    });
  };
  const palettes = named('palettes', c.palettes).map((p) => {
    for (const [k, v] of Object.entries(p.theme || {})) must(VAR.test(k) && VALUE.test(String(v)), `design.palettes ${p.id}: ${k} is not a plain value`);
    must(p.theme && Object.keys(p.theme).length, `design.palettes ${p.id} needs a theme`);
    return { id: p.id, label: String(p.label), theme: { ...p.theme } };
  });
  const accents = list(c.accents).map((a) => {
    must(a && /^#[0-9a-f]{6}$/i.test(String(a.value)) && a.label, 'design.accents: each needs a label and a value like #8b3dff');
    return { label: String(a.label), value: String(a.value).toLowerCase() };
  });
  const fonts = named('fonts', c.fonts).map((f) => {
    must(VALUE.test(String(f.display || '')) && VALUE.test(String(f.body || '')), `design.fonts ${f.id} needs display and body`);
    must(!f.googleCss || /^https:\/\/fonts\.googleapis\.com\/[^\s"'<>]+$/.test(f.googleCss), `design.fonts ${f.id}: googleCss must be a fonts.googleapis.com address`);
    must(!f.css || /^\/[^/\\\s"'<>][^\\\s"'<>]*\.css$/.test(f.css), `design.fonts ${f.id}: css must be a stylesheet on this site`);
    return { id: f.id, label: String(f.label), display: f.display, body: f.body, googleCss: f.googleCss || '', css: f.css || '' };
  });
  const vars = {};
  for (const kind of Object.keys(VARS)) {
    vars[kind] = c[kind] === false ? {} : c[kind] || VARS[kind];
    for (const set of Object.values(vars[kind])) for (const [k, v] of Object.entries(set)) must(VAR.test(k) && VALUE.test(String(v)), `design.${kind}: ${k} is not a plain value`);
  }
  return { palettes, accents, fonts, colour: c.colour !== false, accentOn: c.accentOn === 'text' ? 'text' : 'large', ...vars };
}

export function normalizeLayout(l, nav = []) {
  if (!l) return null;
  const rows = (what, v) => {
    const seen = new Set();
    return list(v).map((r) => {
      must(r && ID.test(String(r.id || '')) && r.label && !seen.has(r.id), `layout.${what}: each needs its own id and a label`);
      seen.add(r.id);
      return { id: r.id, label: String(r.label), ...(r.required ? { required: true } : {}) };
    });
  };
  const sections = rows('sections', l.sections);
  must(sections.length > 0, 'layout.sections must name the sections that may move');
  return { sections, menu: rows('menu', l.menu || nav) };
}

export function normalizePages(p) {
  if (!p) return null;
  const c = p === true ? {} : p;
  for (const r of list(c.reserved)) must(/^\/[a-z0-9-]+$/.test(r), `pages.reserved: ${JSON.stringify(r)} must look like /shop`);
  for (const o of list(c.offers)) must(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(o), `pages.offers: ${JSON.stringify(o)} must be "<section>.<list>"`);
  return { offers: Array.isArray(c.offers) ? c.offers : null, reserved: list(c.reserved), read: list(c.read).map(String).filter(Boolean) };
}

export function normalizeTimed(t, bookingTz = '') {
  if (!t) return null;
  const tz = (t !== true && t.tz) || bookingTz;
  must(tz, 'timed needs a time zone: timed: { tz: "America/Chicago" }');
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { must(false, `timed.tz ${JSON.stringify(tz)} is not a valid IANA timezone`); }
  return { tz };
}
