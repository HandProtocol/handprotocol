// Pages the owner adds (config.pages): content, not code. They live in the
// document as `pages: { <page id>: page }`, so versions, undo, history and the
// door treat a page like any other field ("pages.<id>").
//
//   status    draft | review (waiting) | live | hidden | deleted (30 days to bring back)
//   needs     why it waits: 'owner' (a sign-off) or 'hand' (words HAND must read first)
//   standing  what visitors keep seeing while a newer version is a draft or waits
//   moved_from  addresses it had; each answers 301 to the one it has now
//
// Who may do what (settlePages): every editor writes pages; only an owner's yes
// makes one public, and only an owner deletes. Words about privacy, terms or
// health also wait for HAND's read. needs, standing, moved_from, the sign-off
// and the read are decided here and never taken from what was sent.

import { config } from './config.mjs';
import { e, paragraphs, safeHref } from './html.mjs';
import { sanitizeField } from './sanitize.mjs';
import { RESERVED, redirectKey } from './search.mjs';
import { canonicalJson } from './version.mjs';

export const PAGES_SECTION = 'pages';
export const MAX_PAGES = 30;
export const MAX_BLOCKS = 40;
const MAX_PAGE_CHARS = 40000;
const MAX_ALL_CHARS = 240000;
export const KEEP_DAYS = 30;
const DAY = 86400000;
const ID = /^p_[a-z0-9]{4,20}$/;
const SLUG = /^\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STATUSES = ['draft', 'review', 'live', 'hidden', 'deleted'];

// --- blocks: the engine's own set ---------------------------------------------

const T = (key, label, max, type = 'text') => ({ key, label, max, type });
const SIZES = [{ value: 'wide', label: 'Wide' }, { value: 'arch', label: 'Tall' }, { value: 'small', label: 'Small' }];
const BUTTONS = [{ value: 'main', label: 'The site’s main button' }, { value: 'call', label: 'Call' }, { value: 'email', label: 'Email' }, { value: 'link', label: 'A link' }];
export const BLOCKS = {
  text: { label: 'Text', help: 'A heading and words. An empty line starts a new paragraph.', fields: [T('heading', 'Heading', 120), T('body', 'Words', 6000, 'textarea')] },
  photo: { label: 'Photo', help: 'One of the site’s photos.', fields: [{ key: 'photo', type: 'photo', label: 'Photo' }, T('caption', 'Caption', 200), { key: 'size', type: 'select', label: 'Size', options: SIZES }] },
  faq: { label: 'Questions', help: 'Questions and answers, also shown to search engines.', fields: [T('heading', 'Heading', 120), { key: 'items', type: 'list', label: 'Questions', max: 30, item: [T('q', 'Question', 200), T('a', 'Answer', 1500, 'textarea')] }] },
  offers: { label: 'Services', help: 'A list the site already has. Change it once, it changes everywhere.', fields: [T('heading', 'Heading', 120), { key: 'source', type: 'text', label: 'List', max: 80, ui: 'offers' }] },
  book: { label: 'Button', help: 'A next step.', fields: [T('heading', 'Heading', 120), T('body', 'Words', 600, 'textarea'), { key: 'button', type: 'select', label: 'Button', options: BUTTONS }, T('label', 'Words on the button', 30), { key: 'href', type: 'text', label: 'Link (https://, mailto:, tel: or /page)', max: 300, ui: 'link' }] },
  quote: { label: 'Quote', help: 'Someone’s own words.', fields: [T('text', 'Quote', 800, 'textarea'), T('who', 'Who said it', 80)] },
};

// What an empty field of a starter asks for. Shown in the editor, never on the site.
export const HINTS = {
  post_text: { heading: 'What is the news, in one line?', body: 'What happened or changed, who it is for, and from when.' },
  event_when: { heading: 'Name of the event', body: 'Day, start and end time, place, and how to get there.' },
  event_what: { heading: 'What people will do there', body: 'What happens, who it is for, what to bring, what it costs.' },
  event_book: { heading: 'How to join', body: 'What someone should do to save a place, and by when.' },
  campaign_offer: { heading: 'The offer, in one line', body: 'What someone gets, for how much, and who it is for.' },
  campaign_book: { heading: 'The next step', body: 'One sentence: what happens after the button.' },
  campaign_end: { heading: 'The fine print', body: 'Until when it runs and what is not included.' },
  faq: { heading: 'For example: Questions people ask' },
  service_text: { heading: 'What it is', body: 'What happens, how long it takes, and who it suits.' },
};
const b = (type, hint) => ({ type, ...(hint ? { hint } : {}) });
export const STARTERS = [
  { id: 'blank', label: 'Blank', help: 'One text block.', blocks: [b('text')] },
  { id: 'faq', label: 'Questions (FAQ)', help: 'Questions and answers, and a button.', blocks: [b('faq', 'faq'), b('book')] },
  { id: 'service', label: 'A practice or service', help: 'What it is, a photo, and a button.', blocks: [b('text', 'service_text'), b('photo'), b('book')] },
  { id: 'post', label: 'News post', help: 'One piece of news.', blocks: [b('text', 'post_text'), b('photo')] },
  { id: 'event', label: 'Event', help: 'When, where, what, and how to join.', blocks: [b('text', 'event_when'), b('photo'), b('text', 'event_what'), b('book', 'event_book')] },
  { id: 'campaign', label: 'Campaign', help: 'One offer with one button.', blocks: [b('text', 'campaign_offer'), b('book', 'campaign_book'), b('faq', 'faq'), b('text', 'campaign_end')] },
];

// --- reading what is stored ------------------------------------------------------

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const TEXTS = [T('title', 'Title', 100), T('nav_label', 'Name in the menu', 30), T('seo_title', 'Title in search results', 70), T('seo_description', 'Description in search results', 200, 'textarea')];
const iso = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : '');

function cleanBlock(v) {
  if (!isObject(v) || !Object.hasOwn(BLOCKS, v.type)) return null;
  return { type: v.type, ...(Object.hasOwn(HINTS, v.hint || '') ? { hint: v.hint } : {}), ...Object.fromEntries(BLOCKS[v.type].fields.map((f) => [f.key, sanitizeField(f, v[f.key] ?? '', '')])) };
}

function cleanWords(v) {
  return {
    ...Object.fromEntries(TEXTS.map((f) => [f.key, sanitizeField(f, v[f.key] ?? '', '')])),
    share: sanitizeField({ type: 'photo' }, v.share ?? '', ''),
    blocks: (Array.isArray(v.blocks) ? v.blocks : []).map(cleanBlock).filter(Boolean).slice(0, MAX_BLOCKS),
  };
}

function cleanPage(v) {
  return {
    slug: String(v.slug ?? '').trim().toLowerCase().replace(/\/+$/, '').replace(/^(?=[^/])/, '/').slice(0, 81),
    ...cleanWords(v),
    nav: Boolean(v.nav),
    order: Math.max(0, Math.min(999, Math.trunc(Number(v.order)) || 0)),
    status: STATUSES.includes(v.status) ? v.status : 'draft',
    needs: ['owner', 'hand'].includes(v.needs) ? v.needs : '',
    standing: isObject(v.standing) ? cleanWords(v.standing) : null,
    moved_from: (Array.isArray(v.moved_from) ? v.moved_from : []).map(String).filter((s) => SLUG.test(s)).slice(-20),
    signed_by: sanitizeField(T('', '', 120), v.signed_by ?? '', ''), signed_at: iso(v.signed_at), read_at: iso(v.read_at), deleted_at: iso(v.deleted_at),
  };
}

// Pages never vanish because a caller left them out; only status: 'deleted' removes one.
export function sanitizePages(input, base) {
  const out = {};
  for (const id of new Set([...Object.keys(base || {}), ...Object.keys(input || {})])) {
    const v = isObject(input && input[id]) ? input[id] : base && base[id];
    if (ID.test(id) && isObject(v) && Object.keys(out).length < MAX_PAGES * 3) out[id] = cleanPage(v);
  }
  return out;
}

export function pagesSection() {
  return {
    key: PAGES_SECTION, kind: 'pages', screen: 'pages', label: 'Pages', help: 'Add a page, change one, or take one off the site.', fields: [],
    sanitize: sanitizePages, isId: (id) => ID.test(id), publicView: publicPages,
  };
}

const all = (content) => Object.entries((content && content[PAGES_SECTION]) || {}).map(([id, p]) => ({ id, ...p }));
export const daysLeft = (p, now = Date.now()) => Math.max(0, Math.ceil(KEEP_DAYS - (now - Date.parse(p.deleted_at)) / DAY));

// The page as a visitor may see it, or null.
export function publicPage(p) {
  if (p.status === 'live') return p;
  return (p.status === 'draft' || p.status === 'review') && p.standing ? { ...p, ...p.standing } : null;
}
export const livePages = (content) => all(content).map(publicPage).filter(Boolean).sort((a, z) => a.order - z.order || (a.slug < z.slug ? -1 : 1));
export const pagePaths = (content) => livePages(content).map((p) => p.slug);

// GET /api/content for a visitor: public pages only, without the paperwork.
function publicPages(map) {
  return Object.fromEntries(livePages({ [PAGES_SECTION]: map }).map(({ id, slug, title, nav, nav_label, order, blocks }) => [id, { slug, title, nav, nav_label, order, status: 'live', blocks: blocks.map(({ hint, ...x }) => x) }]));
}

const clean = (path) => (path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path);
// preview: any page that is not deleted, as it is being written.
export function pageAt(content, path, { preview = false } = {}) {
  const p = clean(path);
  return (preview ? all(content).filter((x) => x.status !== 'deleted') : livePages(content)).find((x) => x.slug === p) || null;
}
// Where an address a page used to have goes now, or null.
export function movedTo(content, path) {
  const key = redirectKey(path);
  const hit = livePages(content).find((p) => p.moved_from.includes(key));
  return hit ? hit.slug : null;
}

// Menu entries: [{ id, label, href }], for a pack to add after its own.
export const pageLinks = (content) => livePages(content).filter((p) => p.nav).map((p) => ({ id: p.id, label: p.nav_label || p.title, href: p.slug }));

// --- what HAND must read -----------------------------------------------------------

const READ = [
  'privacy', 'terms (?:of|and)', 'cookies?', 'gdpr', 'hipaa', 'liability', 'warrant(?:y|ies)', 'refunds?', 'legal(?:ly)?', 'politica de privacidad', 'terminos y condiciones', 'reembolsos?',
  'cur(?:e|es|ed|ing)', 'treat(?:s|ed|ing|ment|ments)?', 'diagnos\\w*', 'diseases?', 'cancer', 'depression', 'anxiety', 'illness(?:es)?', 'symptoms?', 'medicines?', 'medications?', 'medical(?:ly)?', 'clinical(?:ly)?', 'fda',
  'side effects?', 'prescriptions?', 'pain relief', 'guaranteed? results?', 'curar?', 'enfermedad(?:es)?', 'tratamientos?', 'ansiedad', 'sintomas?', 'medicamentos?',
];
const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// The sentences of a page that touch privacy, terms or health.
export function needsRead(p, extra = config.pages ? config.pages.read : []) {
  const words = [...READ, ...extra.map((w) => plain(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))];
  const re = new RegExp(`(?:^|[^a-z0-9])(?:${words.join('|')})(?![a-z0-9])`);
  const texts = [p.title, p.nav_label, p.seo_title, p.seo_description];
  for (const x of p.blocks || []) for (const [k, v] of Object.entries(x)) {
    if (k === 'type' || k === 'hint') continue;
    if (Array.isArray(v)) v.forEach((r) => texts.push(...Object.values(r))); else texts.push(v);
  }
  return [...new Set(texts.filter(Boolean).flatMap((t) => plain(t).split(/(?<=[.!?])\s+|\n+/)).map((s) => s.trim()).filter((s) => re.test(s)))];
}

// --- before a publish ----------------------------------------------------------------

const words = (p) => ({ title: p.title, nav_label: p.nav_label, seo_title: p.seo_title, seo_description: p.seo_description, share: p.share, blocks: p.blocks });
const same = (a, z) => canonicalJson(a) === canonicalJson(z);

export function slugFrom(title) {
  return `/${plain(title).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'page'}`;
}

// role: 'owner' | 'editor' | 'hand'. Returns a new document.
export function settlePages(next, before, { role = 'editor', name = '', now = Date.now() } = {}) {
  const map = next[PAGES_SECTION];
  if (!map) return next;
  const old = (before && before[PAGES_SECTION]) || {};
  const stamp = new Date(now).toISOString();
  const out = {};
  let search = next.search;
  for (const [id, sent] of Object.entries(map)) {
    const was = old[id] || null;
    if (was && same(sent, was)) {
      if (!(was.status === 'deleted' && now - Date.parse(was.deleted_at) > KEEP_DAYS * DAY)) out[id] = was;
      continue;
    }
    const p = { ...sent, needs: '', standing: null, moved_from: [], signed_by: '', signed_at: '', read_at: '', deleted_at: '' };
    if (was) for (const k of ['standing', 'moved_from', 'signed_by', 'signed_at', 'read_at']) p[k] = was[k];
    if (!p.slug || p.slug === '/') {
      const taken = [...Object.entries(map).filter(([k]) => k !== id).map(([, x]) => x.slug), ...Object.values(out).map((x) => x.slug)];
      const first = slugFrom(p.title);
      p.slug = first;
      for (let i = 2; taken.includes(p.slug); i++) p.slug = `${first}-${i}`;
    }
    if (p.status === 'deleted') {
      if (was && was.status !== 'deleted' && role !== 'owner') throw Object.assign(new Error('Only an owner can delete a page. Hide it instead.'), { status: 403, expose: true, extra: { code: 'owner_only', path: `pages.${id}` } });
      out[id] = { ...p, nav: false, standing: null, deleted_at: (was && was.deleted_at) || stamp };
      continue;
    }
    const shown = was && publicPage(was);
    if (was && was.slug !== p.slug && (shown || was.signed_at)) {
      p.moved_from = [...p.moved_from.filter((s) => s !== was.slug && s !== p.slug), was.slug].slice(-20);
      if (search && Array.isArray(search.pages)) search = { ...search, pages: search.pages.map((r) => (r.path === was.slug ? { ...r, path: p.slug } : r)) };
    }
    if (p.status === 'hidden') { out[id] = { ...p, standing: null }; continue; }
    p.standing = shown ? words(shown) : null;
    const flagged = needsRead(p);
    // Sentences HAND has read, or that stand on the site already, do not wait again.
    const read = new Set([...(was && was.read_at ? needsRead(was) : []), ...(shown ? needsRead(shown) : [])]);
    const changed = !was || !same(words(p), words(was));
    if (changed) {
      p.signed_by = ''; p.signed_at = '';
      if (!flagged.every((s) => read.has(s))) p.read_at = '';
    }
    if (role === 'hand' && p.status !== 'draft') p.read_at = stamp;
    if (role === 'owner' && p.status === 'live') { p.signed_at = stamp; p.signed_by = name || 'the owner'; }
    const needs = !p.signed_at ? 'owner' : !p.read_at && !flagged.every((s) => read.has(s)) ? 'hand' : '';
    if (p.status === 'live') { p.needs = needs; p.status = needs ? 'review' : 'live'; } else if (p.status === 'review') p.needs = needs || 'owner';
    if (p.status === 'live') p.standing = null;
    out[id] = p;
  }
  return { ...next, [PAGES_SECTION]: out, ...(search === next.search ? {} : { search }) };
}

// An older version of the pages laid over the ones there are now: a page made
// since then goes to Deleted, where it can be brought back.
export function restorePages(current = {}, snapshot = {}, now = Date.now()) {
  const made = Object.entries(current).filter(([id]) => !snapshot[id]).map(([id, p]) => [id, p.status === 'deleted' ? p : { ...p, status: 'deleted', nav: false, standing: null, deleted_at: new Date(now).toISOString() }]);
  return { ...Object.fromEntries(made), ...snapshot };
}

// Public folders and addresses the engine, the host or the pack answers.
export function slugTaken(slug, routes) {
  return RESERVED.test(slug) || /^\/(fonts|media|videos?|audio|images|files|js|css|404)$/.test(slug) || routes.some((r) => r === slug || r.startsWith(`${slug}/`)) || Boolean(config.pages && config.pages.reserved.includes(slug));
}

export function pagesProblems(next, before, routes) {
  const map = next[PAGES_SECTION] || {}, old = (before && before[PAGES_SECTION]) || {};
  const out = [];
  if (same(map, old)) return out;
  const kept = Object.entries(map).filter(([, p]) => p.status !== 'deleted');
  if (kept.length > MAX_PAGES && kept.length > Object.values(old).filter((p) => p.status !== 'deleted').length) out.push({ path: PAGES_SECTION, message: `A site can have ${MAX_PAGES} pages of its own. Delete one first.` });
  if (JSON.stringify(map).length > MAX_ALL_CHARS) out.push({ path: PAGES_SECTION, message: 'All pages together are too long. Shorten or delete one.' });
  for (const [id, p] of kept) {
    if (old[id] && same(old[id], p)) continue;
    const bad = (message) => out.push({ path: `${PAGES_SECTION}.${id}`, message });
    if (!p.title) bad('Give the page a title.');
    if (!SLUG.test(p.slug) || p.slug.length > 80) bad(`“${p.slug}” cannot be an address. Use small letters, digits and hyphens, like /gift-cards.`);
    else if (slugTaken(p.slug, routes)) bad(`“${p.slug}” is used by the site itself. Choose another address.`);
    else if (kept.some(([k, x]) => k !== id && x.slug === p.slug)) bad(`Another page already has the address ${p.slug}.`);
    if (JSON.stringify(words(p)).length > MAX_PAGE_CHARS) bad('This page is too long. Make two of it.');
    for (const x of p.blocks) if (x.type === 'book' && x.button === 'link' && x.href && !safeHref(x.href)) bad(`“${x.href}” is not a link. Start it with https://, mailto:, tel: or /.`);
    if (p.status === 'live' && !p.blocks.some((x) => !blockEmpty(x))) bad('There is nothing on this page yet.');
  }
  return out;
}

// --- rendering -------------------------------------------------------------------------

function blockEmpty(x) {
  return x.type === 'photo' ? !x.photo : x.type === 'faq' ? !x.items.some((r) => r.q && r.a) : x.type === 'offers' ? !x.source : x.type === 'book' ? x.button === 'link' && !safeHref(x.href) : x.type === 'quote' ? !x.text : !x.heading && !x.body;
}

// The pack's lists an offers block may show: config.pages.offers, or every
// list whose rows have a title and a price.
export function offerLists(sections, cfg = config.pages) {
  const out = [];
  for (const s of sections) for (const f of s.fields) {
    if (f.type !== 'list' || f.private || s.hidden || s.screen) continue;
    const keys = f.item.filter((x) => !x.private).map((x) => x.key), path = `${s.key}.${f.key}`;
    if (cfg && cfg.offers ? cfg.offers.includes(path) : keys.includes('title') && keys.includes('price')) out.push({ value: path, label: `${s.label}: ${f.label}` });
  }
  return out;
}

// One block as plain HTML themed by the site's own variables. ctx: { content,
// photo(id), img(view, opts), cta, offers }.
export function renderBlock(x, ctx) {
  if (blockEmpty(x)) return '';
  const h = x.heading ? `<h2>${e(x.heading)}</h2>` : '';
  if (x.type === 'text') return `<section class="pg-text">${h}${paragraphs(x.body)}</section>`;
  if (x.type === 'photo') {
    const view = ctx.photo(x.photo);
    return view ? `<figure class="pg-photo pg-photo--${e(x.size)}">${ctx.img(view, { sizes: x.size === 'small' ? '320px' : '(min-width: 800px) 760px, 100vw' })}${x.caption ? `<figcaption>${e(x.caption)}</figcaption>` : ''}</figure>` : '';
  }
  if (x.type === 'faq') return `<section class="pg-faq">${h}${x.items.filter((r) => r.q && r.a).map((r) => `<details><summary>${e(r.q)}</summary>${paragraphs(r.a)}</details>`).join('')}</section>`;
  if (x.type === 'offers') {
    const [s, f] = x.source.split('.');
    const rows = ctx.offers.some((o) => o.value === x.source) ? ((ctx.content[s] || {})[f] || []) : [];
    return rows.length ? `<section class="pg-offers">${h}${rows.map((r) => `<article><h3>${e(r.title || r.name || '')}</h3>${paragraphs(r.description || r.body || '')}${r.price ? `<p class="pg-price">${e(r.price)}</p>` : ''}</article>`).join('')}</section>` : '';
  }
  if (x.type === 'quote') return `<blockquote class="pg-quote">${paragraphs(x.text)}${x.who ? `<footer>${e(x.who)}</footer>` : ''}</blockquote>`;
  const cta = ctx.cta(x);
  return cta ? `<section class="pg-book">${h}${paragraphs(x.body)}<p><a class="btn btn--primary" href="${e(cta.href)}"${cta.external ? ' target="_blank" rel="noopener"' : ''}><span>${e(cta.label)}</span></a></p></section>` : '';
}

export function faqLd(blocks) {
  const items = blocks.filter((x) => x.type === 'faq').flatMap((x) => x.items).filter((r) => r.q && r.a);
  return items.length ? { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map((r) => ({ '@type': 'Question', name: r.q, acceptedAnswer: { '@type': 'Answer', text: r.a } })) } : null;
}

export const PAGE_CSS = `.pg{max-width:46rem;margin:0 auto;padding:calc(var(--nav-h,4rem) + 2rem) 1.25rem 5rem}.pg h1{margin-bottom:1.5rem;font-size:clamp(2rem,6vw,3.4rem)}.pg>*+*{margin-top:2.4rem}.pg h2{font-size:clamp(1.4rem,3.5vw,2rem);margin-bottom:.8rem}.pg p+p{margin-top:1em}.pg a:not(.btn){text-decoration:underline}.pg-photo img{width:100%;height:auto;border-radius:var(--r,12px)}.pg-photo--arch img{aspect-ratio:4/5;object-fit:cover;max-width:30rem}.pg-photo--small{max-width:20rem}.pg figcaption,.pg-quote footer{opacity:.85;font-size:.95em;margin-top:.5rem}.pg details{border-top:1px solid currentColor;padding:.9rem 0}.pg summary{cursor:pointer;font-weight:600;min-height:1.6em}.pg article+article{margin-top:1.4rem}.pg-price{font-weight:700}.pg-quote{border-left:3px solid var(--accent);padding-left:1.2rem;font-size:1.15em}.pg-nav{display:flex;flex-wrap:wrap;gap:.6rem 1.2rem;align-items:center;padding:1rem 1.25rem}.pg-nav a{padding:.6rem 0}.pg-nav+.pg{padding-top:2rem}.pg-foot{padding:2rem 1.25rem}`;
