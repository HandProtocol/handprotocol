// What an owner may change beyond words: pages, look, order, timed changes,
// locks and photo fields (lib/{pages,design,layout,timed,options}.mjs). The unit
// half works on any pack; the half that needs the site to have opted in skips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import admin from '../netlify/functions/admin.mjs';
import contentApi from '../netlify/functions/content.mjs';
import door, { resetLimits } from '../netlify/functions/kohsi.mjs';
import { sitemapXml } from '../netlify/functions/sitemap.mjs';
import { config, seedMedia } from '../netlify/functions/lib/config.mjs';
import { designFor, designProblems } from '../netlify/functions/lib/design.mjs';
import { arrange, menuItems } from '../netlify/functions/lib/layout.mjs';
import { normalizeDesign, normalizeLayout, normalizePages, normalizeTimed } from '../netlify/functions/lib/options.mjs';
import { STARTERS, HINTS, needsRead, pageAt, renderBlock, sanitizePages, settlePages, slugFrom, slugTaken } from '../netlify/functions/lib/pages.mjs';
import { renderRoute } from '../netlify/functions/lib/render.mjs';
import { ROUTES, SECTIONS, sanitize } from '../netlify/functions/lib/site.mjs';
import { assertSections, sanitizeContent } from '../netlify/functions/lib/sanitize.mjs';
import { contrast } from '../netlify/functions/lib/theme.mjs';
import { safeHref } from '../netlify/functions/lib/html.mjs';
import { COOKIE, signSession } from '../netlify/functions/lib/session.mjs';
import { editorFor, fakeDb } from './lib/fake-db.mjs';

const ORIGIN = 'https://site.test';
const T0 = Date.parse('2027-01-10T12:00:00Z');
const page = (more = {}) => ({ title: 'Gift cards', status: 'live', blocks: [{ type: 'text', heading: 'Give', body: 'A card for a friend.' }], ...more });
const settle = (pages, before = {}, o = {}) => settlePages({ pages: sanitizePages(pages, before) }, { pages: before }, { now: T0, ...o }).pages;

// --- field types, locks, links ---

test('photo, color and datetime hold one shape or nothing; a fixed list always has every row once', () => {
  const S = assertSections([{ key: 'a', label: 'A', fields: [{ key: 'p', type: 'photo', label: 'P' }, { key: 'c', type: 'color', label: 'C' }, { key: 'd', type: 'datetime', label: 'D' }, { key: 'l', type: 'list', fixed: true, max: 3, label: 'L', item: [{ key: 'id', type: 'select', label: 'I', options: ['x', 'y', 'z'] }, { key: 'hide', type: 'toggle', label: 'H' }] }] }]);
  const one = (a) => sanitizeContent(S, { a }).a;
  assert.deepEqual(one({ p: 'abc-1', c: '#ABC', d: '2027-02-28T09:30:00' }).c, '#aabbcc');
  assert.equal(one({ d: '2027-02-28T09:30:00' }).d, '2027-02-28T09:30');
  for (const bad of ['"><img>', '../x', 'a b']) assert.equal(one({ p: bad }).p, '');
  for (const bad of ['red', '#12', '#fff;}', 'url(x)']) assert.equal(one({ c: bad }).c, '');
  for (const bad of ['2027-02-30T09:00', 'soon', '2027-01-01T25:00']) assert.equal(one({ d: bad }).d, '');
  assert.deepEqual(one({ l: [{ id: 'z', hide: 1 }, { id: 'nope' }, { id: 'z' }] }).l, [{ id: 'z', hide: true }, { id: 'x', hide: false }, { id: 'y', hide: false }]);
  assert.throws(() => assertSections([{ key: 'a', fields: [{ key: 'b', type: 'text', max: 5, locked: 'yes' }] }]), /locked/);
});

test('a link is https, mailto, tel or a path here, and nothing else', () => {
  for (const ok of ['https://a.example/x', 'mailto:a@b.co', 'tel:+15125550100', '/about', '#book']) assert.equal(safeHref(ok), ok);
  for (const bad of ['javascript:alert(1)', 'JaVaScript:x', '//evil.example', 'http://a.example', 'data:text/html,x', '/a"b', '/\\evil', 'https://a b', ' java\nscript:x']) assert.equal(safeHref(bad), '', bad);
});

// --- options ---

test('what a pack approves is checked at startup: no free CSS, no unknown font host', () => {
  assert.equal(normalizeDesign(undefined), null);
  assert.throws(() => normalizeDesign({ palettes: [{ id: 'a', label: 'A', theme: { bg: 'red;}body{' } }] }), /plain value/);
  assert.throws(() => normalizeDesign({ corners: { x: { r: 'url(https://e.example)' } } }), /plain value/);
  assert.throws(() => normalizeDesign({ fonts: [{ id: 'a', label: 'A', display: 'X', body: 'Y', googleCss: 'https://evil.example/x.css' }] }), /googleapis/);
  assert.throws(() => normalizeTimed(true), /time zone/);
  assert.throws(() => normalizeLayout({ sections: [] }), /name the sections/);
  assert.throws(() => normalizePages({ reserved: ['shop'] }), /must look like/);
});

// --- layout ---

const LAY = normalizeLayout({ sections: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C', required: true }] }, [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]);
test('sections move and hide; the menu follows; a needed section stays', () => {
  const parts = { a: () => 'A', x: () => 'X', b: () => 'B', c: () => 'C' };
  assert.equal(arrange({}, parts, { join: '', cfg: LAY }), 'AXBC');
  const c = { layout: { sections: [{ id: 'c', hide: true }, { id: 'b', hide: true }, { id: 'a' }], menu: [{ id: 'c', label: 'Come' }, { id: 'b' }, { id: 'a', hide: false, label: '' }] } };
  assert.equal(arrange(c, parts, { join: '', cfg: LAY }), 'CXA');
  assert.deepEqual(menuItems(c, [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], {}, LAY).map((n) => n.label), ['Come', 'A']);
});

// --- design ---

const DES = normalizeDesign({ fonts: [{ id: 'own', label: 'Own', display: "'Own', serif", body: "'Own', serif", css: '/fonts/own.css' }] });
test('the accent must read on what it sits on: refused with the closest that does, and only variables come out', () => {
  assert.deepEqual(designProblems({ design: {} }, DES), []);
  const same = config.theme.bg.length === 7 ? config.theme.bg : '#000000';
  const [p] = designProblems({ design: { accent: same } }, DES);
  assert.match(p.message, /hard to read.*closest that works is #[0-9a-f]{6}/);
  assert.ok(contrast(p.closest, config.theme.bg) >= 3);
  assert.deepEqual(designProblems({ design: { accent: p.closest } }, DES), []);
  assert.equal(designFor({ design: { accent: '', font: '' } }, undefined, DES), null);
  const d = designFor({ design: { accent: p.closest, font: 'own', corners: 'square', motion: 'calm' } }, undefined, DES);
  assert.match(d.style, /^<style id="design">:root\{[^{}]*\}@media \(prefers-reduced-motion:reduce\)\{:root\{--motion:0\}\}<\/style>$/);
  assert.match(d.style, /--r:0px/);
  const on = /--on-accent:(#\w{6})/.exec(d.style)[1], accent = /--accent:(#\w{6})/.exec(d.style)[1];
  assert.ok(contrast(on, accent) >= 4.5);
  // a look that changed under a stored accent: moved to where it reads
  assert.ok(contrast(/--accent:(#\w{6})/.exec(designFor({ design: { accent: '#ffffff' } }, { bg: '#ffffff', 'bg-2': '#ffffff', 'bg-3': '#ffffff' }, DES).style)[1], '#ffffff') >= 3);
});

// --- pages: who may make one public ---

test('an owner publishes; an editor’s page waits for the owner; only an owner deletes', () => {
  const a = settle({ p_gift: page() }, {}, { role: 'owner', name: 'ana@x.co' }).p_gift;
  assert.deepEqual([a.status, a.slug, a.signed_by, a.needs], ['live', '/gift-cards', 'ana@x.co', '']);
  const b = settle({ p_gift: page({ signed_by: 'ana@x.co', signed_at: '2027-01-01T00:00:00Z', read_at: '2027-01-01T00:00:00Z' }) }, {}, { role: 'editor' }).p_gift;
  assert.deepEqual([b.status, b.needs, b.signed_by, b.read_at], ['review', 'owner', '', '']);
  assert.throws(() => settle({ p_gift: { ...a, status: 'deleted' } }, { p_gift: a }, { role: 'editor' }), /Only an owner/);
  const gone = settle({ p_gift: { ...a, nav: true, status: 'deleted' } }, { p_gift: a }, { role: 'owner' });
  assert.deepEqual([gone.p_gift.nav, gone.p_gift.deleted_at], [false, new Date(T0).toISOString()]);
  assert.equal(settle(gone, gone, { now: T0 + 31 * 86400000 }).p_gift, undefined);
  assert.ok(settle(gone, gone, { now: T0 + 29 * 86400000 }).p_gift);
});

test('an editor’s new words on a live page wait, and visitors keep the page they had', () => {
  const live = settle({ p_gift: page() }, {}, { role: 'owner' });
  const next = settle({ p_gift: { ...live.p_gift, blocks: [{ type: 'text', body: 'New words.' }] } }, live, { role: 'editor' });
  assert.equal(next.p_gift.status, 'review');
  assert.equal(pageAt({ pages: next }, '/gift-cards').blocks[0].body, 'A card for a friend.');
  assert.equal(pageAt({ pages: next }, '/gift-cards', { preview: true }).blocks[0].body, 'New words.');
  const yes = settle({ p_gift: { ...next.p_gift, status: 'live' } }, next, { role: 'owner' });
  assert.deepEqual([yes.p_gift.status, yes.p_gift.standing], ['live', null]);
});

test('privacy, terms and health words wait for HAND, whoever asks; words already read do not wait again', () => {
  const words = { blocks: [{ type: 'text', body: 'We are open. This treatment cures anxiety.' }] };
  const asked = settle({ p_care: page(words) }, {}, { role: 'owner' });
  assert.deepEqual([asked.p_care.status, asked.p_care.needs], ['review', 'hand']);
  assert.equal(pageAt({ pages: asked }, '/gift-cards'), null);
  const read = settle({ p_care: { ...asked.p_care, status: 'live' } }, asked, { role: 'hand' });
  assert.equal(read.p_care.status, 'live');
  const typo = settle({ p_care: { ...read.p_care, blocks: [{ type: 'text', body: 'We are open daily. This treatment cures anxiety.' }] } }, read, { role: 'owner' });
  assert.equal(typo.p_care.status, 'live');
  const more = settle({ p_care: { ...read.p_care, blocks: [{ type: 'text', body: 'This treatment cures cancer.' }] } }, read, { role: 'owner' });
  assert.equal(more.p_care.needs, 'hand');
  assert.equal(needsRead({ title: 'Política de privacidad' }, []).length, 1);
  assert.equal(needsRead({ title: 'A curious secure place' }, []).length, 0);
});

test('a new address redirects from every old one; taken addresses are refused', () => {
  const a = settle({ p_gift: page() }, {}, { role: 'owner' });
  const b = settle({ p_gift: { ...a.p_gift, slug: '/gifts' } }, a, { role: 'owner' });
  const c = settle({ p_gift: { ...b.p_gift, slug: '/presents' } }, b, { role: 'owner' });
  assert.deepEqual(c.p_gift.moved_from, ['/gift-cards', '/gifts']);
  const back = settle({ p_gift: { ...c.p_gift, slug: '/gifts' } }, c, { role: 'owner' });
  assert.deepEqual(back.p_gift.moved_from, ['/gift-cards', '/presents']);
  assert.equal(slugFrom('  ¿Qué es? '), '/que-es');
  for (const s of ['/admin', '/api', '/booking', '/assets', '/review', '/fonts', ...ROUTES]) assert.ok(slugTaken(s, ROUTES), s);
});

test('every folder this site publishes is an address no page can take', () => {
  const dir = new URL('../public/', import.meta.url);
  if (!fs.existsSync(dir)) return;
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) if (d.isDirectory() && /^[a-z0-9-]+$/.test(d.name)) assert.ok(slugTaken(`/${d.name}`, ROUTES) || !config.pages, `add /${d.name} to pages.reserved in site.config.mjs`);
});

test('blocks escape everything, skip what is empty, and a starter writes no words', () => {
  const ctx = { content: {}, photo: () => null, img: () => '', cta: () => null, offers: [] };
  const p = sanitizePages({ p_test: { title: 'x', blocks: [{ type: 'text', heading: '<b>h</b>', body: '<script>1</script>' }, { type: 'quote', text: '<i>q</i>', who: '"' }, { type: 'photo', photo: 'gone' }, { type: 'evil', html: 'x' }, { type: 'constructor' }] } }, {}).p_test;
  assert.deepEqual(p.blocks.map((b) => b.type), ['text', 'quote', 'photo']);
  const html = p.blocks.map((b) => renderBlock(b, ctx)).join('');
  assert.doesNotMatch(html, /<script|<b>|<i>|<figure/);
  for (const s of STARTERS) {
    const made = sanitizePages({ p_test: { title: 'x', blocks: s.blocks } }, {}).p_test;
    assert.equal(made.blocks.length, s.blocks.length, s.id);
    assert.equal(made.blocks.map((b) => renderBlock(b, ctx)).join(''), '', `${s.id} renders words nobody wrote`);
    for (const b of s.blocks) if (b.hint) assert.ok(HINTS[b.hint]);
  }
});

// --- whole requests, on a site that opted in ------------------------------------------------

const ON = config.pages && config.design && config.layout && config.timed;
const TOKEN = crypto.randomBytes(32).toString('base64url');
const run = (name, fn) => test(name, { skip: !ON && 'not opted in on this site' }, async () => {
  const db = fakeDb({ env: { [`${config.envPrefix}_KOHSI_TOKEN`]: TOKEN, [`${config.envPrefix}_PUBLISH_LOCK`]: undefined, [`${config.envPrefix}_HAND_EMAILS`]: undefined } });
  resetLimits();
  try { await fn(db); } finally { db.restore(); }
});
let n = 0;
const knock = async (method, path, body, v = 2) => {
  const r = await door(new Request(`${ORIGIN}/api/kohsi/${path}`, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...(v === 2 ? { 'kohsi-door': '2' } : {}) }, body: body && JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) };
};
const publish = (d) => knock('POST', 'publish', { draft: d.draft.id, base: d.draft.base, idempotency_key: `own-pages-${++n}` });
const get = (path, o = {}) => renderRoute(new Request(`${ORIGIN}${path}`), o);

run('through the door: a page is drafted, previewed, published, moved, and undone', async () => {
  const set = { 'pages.p_gift': page({ nav: true, nav_label: 'Gifts' }) };
  const waits = await knock('POST', 'draft', { set });
  assert.equal(waits.draft.changes[0].after.status, 'review', 'without as: owner it waits');
  const d = await knock('POST', 'draft', { set, as: 'owner', asked_by: 'the owner' });
  assert.equal(d.status, 201, JSON.stringify(d));
  assert.equal(d.preview.pages[0].path, '/gift-cards');
  const seen = await door(new Request(d.preview.pages[0].url));
  assert.equal(seen.status, 200);
  assert.match(await seen.text(), /A card for a friend/);
  assert.equal((await get('/gift-cards')).status, 404);
  const live = await publish(d);
  assert.equal(live.status, 200, JSON.stringify(live));
  const res = await get('/gift-cards');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<title>Gift cards<\/title>/);
  assert.match(html, /rel="canonical" href="[^"]+\/gift-cards"/);
  assert.match(await (await get('/')).text(), /href="\/gift-cards">Gifts</);
  assert.match(await sitemapXml(), /\/gift-cards<\/loc>/);
  assert.ok((await knock('GET', 'manifest')).pages.some((p) => p.id === 'p_gift'));
  await publish(await knock('POST', 'draft', { set: { 'pages.p_gift': { slug: '/gifts' } }, as: 'owner' }));
  const moved = await get('/gift-cards?a=1');
  assert.deepEqual([moved.status, moved.headers.get('location')], [301, `${ORIGIN}/gifts?a=1`]);
  const { revisions } = await knock('GET', 'revisions');
  const undo = await knock('POST', 'restore', { revision: revisions.at(-1).id, base: revisions[0].version, idempotency_key: 'own-pages-undo' });
  assert.equal(undo.status, 200, JSON.stringify(undo));
  assert.equal((await get('/gifts')).status, 404);
  assert.equal((await knock('GET', 'content')).content.pages.p_gift.status, 'deleted');
});

run('a version 1 caller sees what it always saw', async () => {
  const one = await knock('GET', 'manifest', undefined, 1), two = await knock('GET', 'manifest');
  assert.deepEqual([one.capabilities.door, two.capabilities.door], [1, 2]);
  assert.equal(one.schema.some((s) => ['pages', 'design', 'layout', 'timed'].includes(s.key)), false);
  assert.doesNotMatch(JSON.stringify(one), /"type":"photo"/);
  assert.equal('pages' in (await knock('GET', 'content', undefined, 1)).content, false);
  assert.equal((await knock('POST', 'draft', { set: { 'pages.p_gift': page() } }, 1)).code, 'unknown_field');
});

run('refusals name the reason: address taken, photo missing, contrast, a section the page needs', async () => {
  const refused = async (set) => { const r = await knock('POST', 'draft', { set, as: 'owner' }); return [r.status, r.code]; };
  assert.deepEqual(await refused({ 'pages.p_gift': page({ slug: '/admin' }) }), [400, 'bad_page']);
  assert.deepEqual(await refused({ 'pages.p_gift': page({ blocks: [] }) }), [400, 'bad_page']);
  assert.deepEqual(await refused({ 'pages.p_gift': page({ share: 'nope' }) }), [400, 'bad_photo']);
  assert.deepEqual(await refused({ 'pages.x': page() }), [400, 'unknown_field']);
  assert.deepEqual(await refused({ 'design.accent': config.theme.bg }), [400, 'bad_design']);
  const need = config.layout.sections.find((s) => s.required);
  if (need) assert.deepEqual(await refused({ 'layout.sections': [{ id: need.id, hide: true }] }), [400, 'bad_layout']);
  assert.deepEqual(await refused({ 'timed.changes': [{ path: 'design.accent', action: 'say', value: config.theme.bg, from: '2027-01-01T00:00' }] }), [400, 'bad_timed']);
});

run('a timed bar and a timed field start and end by themselves, and the cache lets go in time', async () => {
  const field = SECTIONS.flatMap((s) => s.fields.map((f) => ({ s, f }))).find(({ s, f }) => s.key === 'hero' && f.type === 'text' && f.key === 'headline');
  const at = (iso) => ({ now: Date.parse(iso), cfg: config });
  const tz = config.timed.tz;
  const local = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)).replace(' ', 'T');
  const d = await knock('POST', 'draft', { as: 'owner', set: {
    'timed.bar_text': 'Closed <today>', 'timed.bar_from': local('2027-01-10T12:00Z'), 'timed.bar_until': local('2027-01-10T14:00Z'),
    ...(field ? { 'timed.changes': [{ path: 'hero.headline', action: 'say', value: 'Holiday', from: local('2027-01-10T12:00Z'), until: local('2027-01-10T14:00Z') }] } : {}),
  } });
  assert.equal(d.status, 201, JSON.stringify(d));
  await publish(d);
  const before = await get('/', at('2027-01-10T11:55:00Z'));
  assert.match(before.headers.get('netlify-cdn-cache-control'), /s-maxage=300, stale-while-revalidate=0,/);
  assert.doesNotMatch(await before.text(), /Closed/);
  const during = await (await get('/', at('2027-01-10T12:00:00Z'))).text();
  assert.match(during, /<body[^>]*>\s*<style>[^<]*<\/style>\s*<div class="hand-bar"[^>]*><span>Closed &lt;today&gt;/);
  if (field) assert.match(during, /Holiday/);
  const after = await get('/', at('2027-01-10T14:00:00Z'));
  assert.match(after.headers.get('netlify-cdn-cache-control'), /s-maxage=600, stale-while-revalidate=86400/);
  assert.doesNotMatch(await after.text(), /Closed|Holiday/);
});

run('/admin/: an editor cannot sign off or delete, HAND can read, and visitors never see a draft', async (db) => {
  process.env[`${config.envPrefix}_HAND_EMAILS`] = 'hand@hand.test';
  await editorFor(db, admin, 'editor');
  const cookie = `${COOKIE}=${encodeURIComponent(signSession(db.tables.editors[0].id))}`;
  const call = async (method, path, body) => { const r = await admin(new Request(`${ORIGIN}/api/admin/${path}`, { method, headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })); return r; };
  const made = await (await call('PATCH', 'content', { set: { 'pages.p_gift': page() } })).json();
  assert.equal(made.content.pages.p_gift.needs, 'owner', JSON.stringify(made));
  assert.equal((await call('PATCH', 'content', { set: { 'pages.p_gift': { status: 'deleted' } } })).status, 403);
  const open = await (await contentApi(new Request(`${ORIGIN}/api/content`))).json();
  assert.deepEqual(open.content.pages, {});
  const shown = await call('POST', 'preview', new URLSearchParams({ path: '/gift-cards', content: JSON.stringify(made.content) }).toString());
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get('cache-control'), 'no-store');
  assert.match(await shown.text(), /A card for a friend/);
  // words that need a read: the owner's yes is kept, HAND's read makes it public
  db.tables.editors[0].role = 'owner';
  const care = await (await call('PATCH', 'content', { set: { 'pages.p_care': page({ title: 'Our privacy policy' }) } })).json();
  assert.deepEqual([care.content.pages.p_care.status, care.content.pages.p_care.needs], ['review', 'hand']);
  db.tables.editors[0].email = 'Hand@hand.test';
  const read = await (await call('PATCH', 'content', { set: { 'pages.p_care': { status: 'live' } } })).json();
  assert.equal(read.content.pages.p_care.status, 'live');
  db.tables.editors[0].email = 'owner@site.test';
  const signed = await (await call('PATCH', 'content', { set: { 'pages.p_gift': { status: 'live' } } })).json();
  assert.equal(signed.content.pages.p_gift.status, 'live');
  delete process.env[`${config.envPrefix}_HAND_EMAILS`];
});

test('a site that opted in and changed nothing renders what it rendered before', { skip: !ON }, async () => {
  const args = { media: seedMedia(), source: 'defaults' };
  const full = await (await get('/', { load: async () => ({ ...args, content: sanitize(undefined) }) })).text();
  assert.doesNotMatch(full, /id="design"|hand-bar/);
});

// A locked field: the template has none, so the check runs the publisher on a copy of the template that does.
test('a locked field is refused in /admin/ and at the door, kept by a restore, and opened by HAND’s sign-in', { skip: !ON }, async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os'), path = await import('node:path'), { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locked-'));
  try {
    for (const d of ['netlify', 'site', 'site.config.mjs', 'package.json', 'tests/lib']) fs.cpSync(path.join(root, d), path.join(dir, d), { recursive: true });
    if (fs.existsSync(path.join(root, 'node_modules'))) fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
    const schema = path.join(dir, 'site/schema.mjs');
    const text = fs.readFileSync(schema, 'utf8');
    fs.writeFileSync(schema, text.replace(/key: 'tagline', type: 'text',/, "$& locked: true,"));
    fs.writeFileSync(path.join(dir, 'try.mjs'), `
      import { publishContent, readRevision, restored } from './netlify/functions/lib/publish.mjs';
      import { createDraft, manifest } from './netlify/functions/lib/door.mjs';
      import { fakeDb } from './tests/lib/fake-db.mjs';
      fakeDb({ env: { [process.argv[2]]: process.argv[3] } });
      const out = [];
      const put = (role, tagline, more = {}) => publishContent({ role, build: (c) => ({ ...c, brand: { ...c.brand, tagline } }), ...more }).then((r) => r.content.brand.tagline, (e) => e.extra.code);
      out.push(await put('owner', 'Mine'), await put('hand', 'Ours'), await put('owner', 'Old', { restoring: true }));
      out.push(await createDraft({ set: { 'brand.tagline': 'x' }, as: 'owner', v: 2 }, 'https://site.test').then(() => 'open', (e) => e.extra.code));
      const f = (await manifest(2)).schema.find((s) => s.key === 'brand').fields.find((x) => x.key === 'tagline');
      out.push(f.locked, f.locked_by);
      console.log(JSON.stringify(out));
    `);
    if (!/locked: true/.test(fs.readFileSync(schema, 'utf8'))) return;
    const said = execFileSync(process.execPath, [path.join(dir, 'try.mjs'), `${config.envPrefix}_KOHSI_TOKEN`, TOKEN], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(said.trim().split('\n').at(-1)), ['locked_field', 'Ours', 'Ours', 'locked_field', true, 'hand']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
