// public/admin/admin.js run in a tiny stand-in DOM (no dependencies), with
// /api/* answered by a stub. Checks the editor's behaviour where the server
// shell cannot: a load that fails is never drawn as an empty list or a zero.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../public/admin/admin.js', import.meta.url), 'utf8');

class Text { constructor(t) { this.nodeType = 3; this.textContent = String(t); } }
class El {
  constructor(tag, doc) { this.tagName = String(tag).toUpperCase(); this.doc = doc; this.children = []; this.attrs = {}; this.className = ''; this.hidden = false; this.disabled = false; this.dataset = {}; this.value = ''; this.style = { setProperty() {} }; this._text = ''; this.listeners = {}; this.parentNode = null; }
  get classList() { const el = this; const list = () => el.className.split(/\s+/).filter(Boolean); return { add: (c) => { if (!list().includes(c)) el.className = [...list(), c].join(' '); }, remove: (c) => { el.className = list().filter((x) => x !== c).join(' '); }, toggle: (c, on) => { const has = list().includes(c); if (on ?? !has) { if (!has) el.className = [...list(), c].join(' '); } else el.className = list().filter((x) => x !== c).join(' '); }, contains: (c) => list().includes(c) }; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c) { return this.appendChild(c); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this._text = String(v); this.children = []; }
  set innerHTML(v) { this._text = ''; this.children = []; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.doc.byId[v] = this; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  querySelector(sel) { return this.doc.querySelector(sel); }
  querySelectorAll() { return []; }
  closest() { return null; }
  focus() {} scrollIntoView() {} click() {}
  // every element below, depth first
  *walk() { for (const c of this.children) { if (c instanceof El) { yield c; yield* c.walk(); } } }
  buttons() { return [...this.walk()].filter((x) => x.tagName === 'BUTTON'); }
}

// Every selector the script asks for exists (the server-rendered shell), except
// the ones it creates itself; ids it sets on new elements are found again.
function makeDoc() {
  const doc = { byId: {}, sel: {}, listeners: {} };
  doc.createElement = (t) => new El(t, doc);
  doc.createTextNode = (t) => new Text(t);
  doc.querySelector = (sel) => {
    const id = /^#([\w-]+)$/.exec(sel);
    if (id && doc.byId[id[1]]) return doc.byId[id[1]];
    if (sel === '#bkfail' || sel === '#looks-tpl' || /^\.bk\[data-id/.test(sel) || / \.task/.test(sel)) return null;
    if (!doc.sel[sel]) { doc.sel[sel] = new El('div', doc); doc.sel[sel].parentNode = doc.body; }
    return doc.sel[sel];
  };
  doc.querySelectorAll = () => [];
  doc.body = new El('body', doc);
  doc.addEventListener = (t, f) => { (doc.listeners[t] ||= []).push(f); };
  return doc;
}

const settle = () => new Promise((r) => setTimeout(r, 30));

// routes: { '/api/…': data | number (an HTTP failure) }
async function boot(routes, hash = '#home', draft = null) {
  const store = { draft: draft ? JSON.stringify(draft) : null };
  const doc = makeDoc();
  const win = { listeners: {}, addEventListener(t, f) { (this.listeners[t] ||= []).push(f); } };
  const location = { hash, search: '', host: 'example.test', hostname: 'example.test', reload() {} };
  const res = (status, data) => ({ status, ok: status < 400, json: async () => data });
  const calls = [];
  const fetch = async (path, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ method: opts.method || 'GET', path, body });
    let hit = routes[String(path).split('?')[0]];
    if (typeof hit === 'function') hit = hit(opts.method || 'GET', body);
    if (hit && hit.httpStatus) return res(hit.httpStatus, Object.assign({ ok: false }, hit));
    if (hit === undefined) return res(404, { ok: false, error: 'not stubbed: ' + path });
    return typeof hit === 'number' ? res(hit, { ok: false, error: 'Request failed (' + hit + ')' }) : res(200, Object.assign({ ok: true }, hit));
  };
  const ctx = vm.createContext({
    window: win, document: doc, location, fetch, console, setTimeout, clearTimeout, URLSearchParams, Intl, Date, JSON, Math, Promise,
    history: { replaceState() {}, pushState(_, __, url) { location.hash = String(url).replace(/^[^#]*/, ''); } },
    localStorage: { getItem: () => store.draft, setItem(_, v) { store.draft = v; }, removeItem() { store.draft = null; } },
    navigator: {}, confirm: () => true,
  });
  win.matchMedia = () => ({ matches: true, addEventListener() {} });
  win.scrollTo = () => {};
  vm.runInContext(SRC, ctx);
  await settle();
  const $ = (s) => doc.querySelector(s);
  const goTo = async (h) => { location.hash = h; (win.listeners.popstate || []).forEach((f) => f()); await settle(); };
  return { $, goTo, routes, calls, store };
}

const BASE = () => ({
  '/api/content': { site: { slug: 'test', name: 'Test' }, schema: [], content: {}, media: [] },
  '/api/auth/me': { editor: { id: 'e1', email: 'owner@handprotocol.org', role: 'owner', fresh: false } },
  '/api/admin/bookings/summary': { requested: 0, upcoming: 0 },
  '/api/admin/payments': { connected: false, canManage: true, canStore: true, purpose: 'the deposit' },
  '/api/admin/editors': { editors: [] },
  '/api/admin/revisions': { revisions: [] },
});

const tryAgain = (el) => el.buttons().find((b) => b.textContent === 'Try again');
const click = async (b) => { (b.listeners.click || []).forEach((f) => f({ target: b, preventDefault() {} })); await settle(); };

test('control: a real empty inbox on Home says 0 waiting and all caught up', async () => {
  const { $ } = await boot(BASE());
  assert.match($('#homecards').textContent, /0 requests waiting\. All caught up\./);
});

test('Home: bookings that fail to load show "did not load" with Try again, never a zero or all caught up', async () => {
  const routes = Object.assign(BASE(), { '/api/admin/bookings/summary': 503 });
  const { $ } = await boot(routes);
  const home = $('#homecards');
  assert.doesNotMatch(home.textContent, /\b0 requests?\b/);
  assert.doesNotMatch(home.textContent, /caught up/i);
  assert.match(home.textContent, /did not load/);
  const btn = tryAgain(home);
  assert.ok(btn, 'a Try again button');
  // the retry works: the next answer is shown
  routes['/api/admin/bookings/summary'] = { requested: 2 };
  await click(btn);
  assert.match($('#homecards').textContent, /2 requests waiting for you/);
  assert.doesNotMatch($('#homecards').textContent, /did not load/);
});

test('Home: Stripe status that fails to load says so with Try again, not "Checking Stripe…" forever', async () => {
  const { $ } = await boot(Object.assign(BASE(), { '/api/admin/payments': 500 }));
  const home = $('#homecards');
  assert.match(home.textContent, /Could not check Stripe/);
  assert.doesNotMatch(home.textContent, /Checking Stripe/);
  assert.ok(tryAgain(home));
});

test('Bookings: a failed load hides the lists and the day strip and shows one notice with Try again', async () => {
  const routes = Object.assign(BASE(), { '/api/admin/bookings': 503 });
  const { $, goTo } = await boot(routes);
  await goTo('#bookings');
  const fail = $('#bkfail');
  assert.ok(fail && !fail.hidden, 'notice shown');
  assert.match(fail.textContent, /Your bookings did not load/);
  for (const s of ['#bkrequested', '#bkconfirmed', '#bkpast', '#bkclosed', '#bkstrip']) assert.equal($(s).hidden, true, s + ' hidden');
  assert.ok(tryAgain(fail));
});

for (const [place, path, list] of [['editors', '/api/admin/editors', '#editorlist'], ['history', '/api/admin/revisions', '#historylist']]) {
  test(`${place}: a failed load is a notice with Try again, not an empty list`, async () => {
    const { $, goTo } = await boot(Object.assign(BASE(), { [path]: 503 }));
    await goTo('#' + place);
    const ul = $(list);
    assert.match(ul.textContent, /did not load/);
    assert.doesNotMatch(ul.textContent, /Nothing published yet/);
    assert.ok(tryAgain(ul));
  });
}

// Words and info waits for Publish; Hours and days off (the calendar section) saves on its own.
function contentRoutes() {
  let published = { hero: { title: 'Hello' }, calendar: { lead: '4' } };
  return Object.assign(BASE(), {
    '/api/content': () => ({ site: { slug: 'test', name: 'Test' }, media: [], content: JSON.parse(JSON.stringify(published)),
      schema: [{ key: 'hero', label: 'Top of the page', fields: [{ key: 'title', type: 'text', label: 'Title', max: 60 }] },
        { key: 'calendar', label: 'Hours and days off', fields: [{ key: 'lead', type: 'text', label: 'Notice needed', max: 4 }] }] }),
    '/api/admin/content': (method, body) => {
      if (method === 'PATCH') for (const [path, v] of Object.entries(body.set)) { const [a, b] = path.split('.'); published[a] = Object.assign({}, published[a], { [b]: v }); }
      return { content: JSON.parse(JSON.stringify(published)) };
    },
  });
}
const inputIn = ($, path) => { const form = $('#contentform'); return [...form.walk()].find((x) => x.dataset.path === path).children.find((x) => x.tagName === 'INPUT'); };
const type = async (input, value) => { input.value = value; (input.listeners.input || []).forEach((f) => f({ target: input })); await settle(); };

test('save bar: shows on Words and info with a waiting change, and only there', async () => {
  const { $, goTo } = await boot(contentRoutes(), '#content');
  await type(inputIn($, 'hero.title'), 'Hello there');
  assert.equal($('#savebar').hidden, false);
  assert.match($('#savemsg').textContent, /1 change not on your site yet/);
  for (const place of ['#payments', '#editors', '#history', '#home', '#content/calendar']) {
    await goTo(place);
    assert.equal($('#savebar').hidden, true, 'no save bar on ' + place);
  }
  await goTo('#content');
  assert.equal($('#savebar').hidden, false);
});

test('Hours and days off save on their own: no Publish, no save bar, a saved tick', async () => {
  const { $, calls } = await boot(contentRoutes(), '#content/calendar');
  await type(inputIn($, 'calendar.lead'), '24');
  await new Promise((r) => setTimeout(r, 900));
  const patch = calls.find((c) => c.method === 'PATCH' && c.path === '/api/admin/content');
  assert.deepEqual(patch && patch.body, { set: { 'calendar.lead': '24' } });
  assert.equal(calls.some((c) => c.method === 'PUT'), false, 'nothing published in full');
  assert.equal($('#savebar').hidden, true);
  assert.match($('#instant-calendar').textContent, /Saved/);
});

test('help that names another place carries a button to it', async () => {
  const routes = contentRoutes();
  const base = routes['/api/content'];
  routes['/api/content'] = () => { const r = base(); r.schema[0].fields[0].help = 'Your featured photo is picked in Photos.'; r.schema[0].fields[0].go = { to: 'media', label: 'Open Photos' }; return r; };
  const { $ } = await boot(routes, '#content');
  const btn = $('#contentform').buttons().find((b) => b.getAttribute('data-go') === 'media');
  assert.ok(btn, 'a button to Photos');
  assert.equal(btn.textContent, 'Open Photos');
});

test('owner-facing words: no em dashes, no old place names', async () => {
  const { SECTIONS } = await import('../netlify/functions/lib/site.mjs');
  const { checklistItems } = await import('../netlify/functions/lib/checklist.mjs');
  const words = JSON.stringify([SECTIONS.map((s) => [s.label, s.help, s.fields.map((f) => [f.label, f.help])]), checklistItems()]);
  const literals = (SRC.match(/'(?:[^'\\\n]|\\.)*'/g) || []).join('\n');
  // a client's own copy (its site pack) is the client's; only the template's is held to this here
  const isTemplate = new URL('..', import.meta.url).pathname.endsWith('/_template/');
  for (const [where, text] of [...(isTemplate ? [['schema + setup', words]] : []), ['admin.js strings', literals]]) {
    assert.doesNotMatch(text, /—/, where + ': em dash');
    assert.doesNotMatch(text, /Media tab|Content tab|Open Media|from the logs/, where + ': old place names');
  }
});

// --- someone else changed the page ---------------------------------------------
const SCHEMA = [{ key: 'hero', label: 'Hero', fields: [{ key: 'headline', type: 'text', label: 'Headline', max: 80 }, { key: 'eyebrow', type: 'text', label: 'Eyebrow', max: 80 }, { key: 'note', type: 'text', label: 'Note', max: 80 }] }];
const hero = (headline, eyebrow, note) => ({ hero: { headline, eyebrow, note } });
const inputs = (el) => [...el.walk()].filter((x) => x.tagName === 'INPUT').map((x) => x.value || x.attrs.value);
const page = (content, version) => ({ site: { slug: 'test', name: 'Test' }, schema: SCHEMA, content, version, media: [] });

test('publishing sends the version that was read; a 409 keeps what was typed, takes in the other change, and says so', async () => {
  const draft = { base: JSON.stringify(hero('old', 'old', 'old')), content: hero('typed', 'typed', 'old') };
  const routes = Object.assign(BASE(), { '/api/content': page(hero('old', 'old', 'old'), 'v1') });
  let publish = { httpStatus: 409, error: 'changed', code: 'changed', version: 'v2' };
  routes['/api/admin/content'] = () => publish;
  const { $, calls, store } = await boot(routes, '#content', draft);
  routes['/api/content'] = page(hero('old', 'theirs', 'theirs'), 'v2');
  await click($('#publish'));
  const puts = () => calls.filter((c) => c.method === 'PUT');
  assert.equal(puts()[0].body.base, 'v1');
  assert.deepEqual(inputs($('#contentform')), ['typed', 'typed', 'theirs']);
  assert.deepEqual(JSON.parse(store.draft).content, hero('typed', 'typed', 'theirs'));
  const said = $('#contentform').textContent;
  assert.match(said, /Someone else changed the page/);
  assert.match(said, /You both changed: Hero: Eyebrow\./);
  publish = { content: hero('typed', 'typed', 'theirs'), version: 'v3', purged: true };
  await click($('#publish'));
  assert.equal(puts()[1].body.base, 'v2');
  assert.deepEqual(puts()[1].body.content, hero('typed', 'typed', 'theirs'));
  assert.equal(store.draft, null);
});

test('a draft typed before someone else published is still there after a reload', async () => {
  const draft = { base: JSON.stringify(hero('old', 'old', 'old')), content: hero('typed', 'old', 'old') };
  const { $ } = await boot(Object.assign(BASE(), { '/api/content': page(hero('old', 'theirs', 'old'), 'v2') }), '#content', draft);
  assert.deepEqual(inputs($('#contentform')), ['typed', 'theirs', 'old']);
});

test('Photos: what was removed is listed with the days left and can be put back; history tells words from photos', async () => {
  const gone = { id: 'm1', alt: 'A door', removed_at: '2026-12-01T00:00:00Z', days_left: 12, view: { src: '/x.jpg' } };
  const routes = Object.assign(BASE(), {
    '/api/admin/media/removed': { media: [gone] }, '/api/admin/media/m1/restore': {},
    '/api/admin/revisions': { revisions: [{ id: 3, kind: 'media', created_at: '2026-12-03T00:00:00Z', actor: 'Kohsi, asked by the owner' }, { id: 2, kind: 'content', created_at: '2026-12-02T00:00:00Z' }, { id: 1, kind: 'content', created_at: '2026-12-01T00:00:00Z', editor: { email: 'a@b.test' } }] },
  });
  const { $, goTo, calls } = await boot(routes);
  await goTo('#media');
  assert.equal($('#removedphotos').hidden, false);
  assert.match($('#removedlist').textContent, /A door.*12 days left/);
  await click($('#removedlist').buttons().find((b) => b.textContent === 'Put back'));
  assert.ok(calls.some((c) => c.method === 'POST' && c.path === '/api/admin/media/m1/restore'));
  await goTo('#history');
  const rows = $('#historylist').children.map((c) => c.textContent);
  assert.match(rows[0], /photos, before a change.*Kohsi, asked by the owner.*Restore/);
  assert.match(rows[1], /current/);
  assert.doesNotMatch(rows[1], /Restore/);
  assert.match(rows[2], /by a@b\.test.*Restore/);
});
