/* /admin/ → Pages (config.pages): the owner's own pages. A list, then one page
   at a time: its words, its blocks, Preview, Save, Publish. Everything saves
   through PATCH /api/admin/content as one field, "pages.<id>"; the server
   decides what may go live (lib/pages.mjs). Uses what admin.js shares on
   window.HandEditor; no library. */
(function () {
  'use strict';
  var E, h, state, DATA = {}, open = null, before = '';
  var box = document.getElementById('pagesbox');
  try { DATA = JSON.parse(document.getElementById('editordata').textContent); } catch (_) { /* the panel says so below */ }

  function pages() { var all = (state.published && state.published.pages) || {}; return Object.keys(all).map(function (id) { return { id: id, p: all[id] }; }); }
  function isOwner() { return state.editor && state.editor.role === 'owner'; }
  function says(p) {
    if (p.status === 'live') return 'On your site';
    if (p.status === 'hidden') return 'Hidden';
    if (p.status === 'deleted') return 'Deleted, ' + Math.max(0, Math.ceil(DATA.keep_days - (Date.now() - Date.parse(p.deleted_at)) / 864e5)) + ' days left';
    var wait = p.status === 'draft' ? 'Draft' : p.needs === 'hand' ? 'Waiting for HAND to read it' : 'Waiting for the owner';
    return wait + (p.standing ? '. Visitors see the version before' : '');
  }
  function btn(text, fn, cls) { return h('button', { class: 'btn btn--sm ' + (cls || 'btn--ghost'), type: 'button', text: text, onclick: fn }); }
  function newId() { var s = ''; while (s.length < 10) s += Math.random().toString(36).slice(2); return 'p_' + s.slice(0, 10); }
  function dirty() { return open && JSON.stringify(open.p) !== before; }

  async function save(id, change, done) {
    var set = {}; set['pages.' + id] = change;
    try {
      var r = await E.patch(set);
      if (done !== '') E.toast(done || 'Saved.', 'ok');
      return (r.content.pages || {})[id] || null;
    } catch (err) { E.toast(err.message, 'bad'); return undefined; }
  }

  // --- the list ---
  function list() {
    open = null; box.innerHTML = '';
    var rows = pages(), kept = rows.filter(function (x) { return x.p.status !== 'deleted'; }), gone = rows.filter(function (x) { return x.p.status === 'deleted' && Date.now() - Date.parse(x.p.deleted_at) < DATA.keep_days * 864e5; });
    kept.sort(function (a, b) { return a.p.order - b.p.order || (a.p.title < b.p.title ? -1 : 1); });
    var add = h('div', { class: 'hcard hcard--todo' }, [h('h3', { text: 'Add a page' }), h('p', { class: 'muted tiny', text: 'Pick a start. Nothing shows on your site until you publish it.' }),
      h('div', { class: 'pgrow' }, (DATA.starters || []).map(function (s) { return btn(s.label, function () { edit(newId(), { title: '', slug: '', nav: false, nav_label: '', order: kept.length, status: 'draft', seo_title: '', seo_description: '', share: '', blocks: s.blocks.map(function (x) { return blank(x.type, x.hint); }) }, true); }); }))]);
    box.appendChild(add);
    if (!kept.length) box.appendChild(h('p', { class: 'muted', text: 'No pages of your own yet.' }));
    kept.forEach(function (x) { box.appendChild(card(x.id, x.p)); });
    if (gone.length) {
      box.appendChild(h('h3', { text: 'Deleted' }));
      gone.forEach(function (x) { box.appendChild(h('article', { class: 'hcard' }, [h('strong', { text: x.p.title || x.p.slug }), h('p', { class: 'muted tiny', text: says(x.p) }), h('div', { class: 'pgrow' }, [btn('Bring back', async function () { if (await save(x.id, { status: 'draft', deleted_at: '' }, 'Back, as a draft.')) list(); })])])); });
    }
  }
  function card(id, p) {
    var act = [btn('Edit', function () { edit(id, p); }, 'btn--primary')];
    if (p.status === 'live') act.push(h('a', { class: 'btn btn--ghost btn--sm', href: p.slug, target: '_blank', rel: 'noopener', text: 'View' }));
    if (p.status === 'review' && (isOwner() || p.needs === 'hand')) act.push(btn(p.needs === 'hand' ? 'Read it' : 'Read it and sign off', function () { edit(id, p); }));
    if (p.status !== 'hidden') act.push(btn('Hide', async function () { if (await save(id, { status: 'hidden' }, 'Hidden.')) list(); }));
    act.push(btn('Duplicate', function () { var c = JSON.parse(JSON.stringify(p)); edit(newId(), { title: (c.title + ' (copy)').slice(0, 100), slug: '', nav: false, nav_label: c.nav_label, order: p.order, status: 'draft', seo_title: '', seo_description: '', share: c.share, blocks: c.blocks }, true); }));
    if (isOwner()) act.push(btn('Delete', async function () { if (confirm('Delete “' + p.title + '”? You can bring it back for ' + DATA.keep_days + ' days.') && await save(id, { status: 'deleted' }, 'Deleted.')) list(); }));
    return h('article', { class: 'hcard' }, [h('strong', { text: p.title || 'No title yet' }), h('p', { class: 'muted tiny', text: p.slug + ' · ' + says(p) + (p.nav ? ' · in the menu' : '') }), h('div', { class: 'pgrow' }, act)]);
  }

  // --- one page ---
  function blank(type, hint) {
    var x = { type: type }; if (hint) x.hint = hint;
    DATA.blocks[type].fields.forEach(function (f) { x[f.key] = f.type === 'list' ? [] : f.type === 'select' ? (typeof f.options[0] === 'string' ? f.options[0] : f.options[0].value) : ''; });
    return x;
  }
  function edit(id, page, fresh) {
    open = { id: id, p: JSON.parse(JSON.stringify(page)), fresh: fresh };
    before = fresh ? '' : JSON.stringify(open.p);
    draw(); window.scrollTo(0, 0);
    var first = box.querySelector('input'); if (first && first.focus) first.focus();
  }
  function field(f, obj, hint) {
    var el = E.field(hint ? Object.assign({}, f, { help: (f.help ? f.help + ' ' : '') + hint }) : f, obj[f.key], function (v) { obj[f.key] = v; }, { wide: f.type === 'textarea' });
    return el;
  }
  function draw() {
    var p = open.p, known = !open.fresh;
    box.innerHTML = '';
    box.appendChild(btn('‹ All pages', function () { if (!dirty() || confirm('Leave without saving?')) list(); }));
    if (known && (p.status === 'review' || p.standing)) box.appendChild(h('p', { class: 'notice', text: says(p) + '.' }));
    var top = h('div', { class: 'grid2' }, [
      field({ key: 'title', type: 'text', label: 'Title', max: 100 }, p),
      field({ key: 'slug', type: 'text', label: 'Address', max: 80, help: known ? 'Change it and the old address leads here by itself.' : 'Empty = made from the title. For example /gift-cards.' }, p),
      field({ key: 'nav', type: 'toggle', label: 'Show in the menu' }, p),
      field({ key: 'nav_label', type: 'text', label: 'Name in the menu (empty = the title)', max: 30 }, p),
    ]);
    box.appendChild(h('section', { class: 'sec' }, [top]));
    p.blocks.forEach(function (x, i) { box.appendChild(block(x, i)); });
    box.appendChild(h('div', { class: 'hcard hcard--todo' }, [h('h3', { text: 'Add a block' }), h('div', { class: 'pgrow' }, Object.keys(DATA.blocks).map(function (t) {
      var b = btn(DATA.blocks[t].label, function () { if (p.blocks.length >= DATA.max_blocks) return E.toast('This page is full.', 'bad'); p.blocks.push(blank(t)); draw(); }); b.title = DATA.blocks[t].help; return b;
    }))]));
    box.appendChild(h('details', { class: 'sec' }, [h('summary', { text: 'In search results and when shared' }), h('div', { class: 'grid2' }, [
      field({ key: 'seo_title', type: 'text', label: 'Title in search results (empty = the title)', max: 70 }, p), field({ key: 'share', type: 'photo', label: 'Share photo' }, p), field({ key: 'seo_description', type: 'textarea', label: 'Description in search results', max: 200 }, p)])]));
    box.appendChild(h('div', { class: 'pgrow pgbar' }, [
      btn('Preview', function () { E.preview(merged(), slugOf(p)); }),
      btn('Save draft', function () { put('draft', 'Saved. Not on your site yet.'); }),
      btn('Publish this page', function () { put('live'); }, 'btn--primary'),
    ]));
  }
  // A page without an address yet is previewed at one nobody uses.
  function slugOf(p) { return p.slug ? (p.slug.charAt(0) === '/' ? p.slug : '/' + p.slug) : '/new-page-preview'; }
  function merged() { var doc = JSON.parse(JSON.stringify(state.content)); doc.pages = Object.assign({}, doc.pages); doc.pages[open.id] = Object.assign({}, open.p, { slug: slugOf(open.p) }); return doc; }
  async function put(status, done) {
    var sent = Object.assign({}, open.p, { status: status });
    var p = await save(open.id, sent, done || '');
    if (!p) return; // refused: what was typed stays on the screen
    if (status === 'live') E.toast(p.status === 'live' ? 'Published. The page is live.' : p.needs === 'hand' ? 'Saved. Words about privacy, terms or health are read by HAND before they go live.' : 'Saved. The owner signs it off before it goes live.', 'ok');
    open = { id: open.id, p: JSON.parse(JSON.stringify(p)) }; before = JSON.stringify(open.p); draw();
  }
  function block(x, i) {
    var def = DATA.blocks[x.type], hints = (x.hint && DATA.hints[x.hint]) || {}, all = open.p.blocks;
    function move(to) { all.splice(to, 0, all.splice(i, 1)[0]); draw(); }
    var fields = h('div', { class: 'item__fields' }, def.fields.map(function (f) {
      if (f.type === 'list') return rows(f, x);
      if (f.ui === 'offers') return field({ key: f.key, type: 'select', label: f.label, options: [{ value: '', label: 'Choose' }].concat(DATA.offers) }, x);
      return field(f, x, hints[f.key]);
    }));
    function tool(label, text, off, fn) { var b = h('button', { class: 'icon', type: 'button', title: label, 'aria-label': label + ': ' + def.label + ' ' + (i + 1), text: text, onclick: fn }); b.disabled = off; return b; }
    return h('div', { class: 'item' }, [h('div', {}, [h('h3', { text: def.label }), fields]), h('div', { class: 'item__tools' }, [
      tool('Move up', '↑', i === 0, function () { move(i - 1); }), tool('Move down', '↓', i === all.length - 1, function () { move(i + 1); }),
      tool('Remove', '×', false, function () { if (confirm('Remove this block?')) { all.splice(i, 1); draw(); } })])]);
  }
  function rows(f, x) {
    var wrap = h('div', { class: 'listfield' }, [h('div', { class: 'listfield__head' }, [h('span', { text: f.label }), btn('+ Add', function () { if (x[f.key].length < f.max) { var r = {}; f.item.forEach(function (c) { r[c.key] = ''; }); x[f.key].push(r); draw(); } })])]);
    x[f.key].forEach(function (r, i) { wrap.appendChild(h('div', { class: 'item' }, [h('div', { class: 'item__fields' }, f.item.map(function (c) { return field(c, r); })), h('div', { class: 'item__tools' }, [h('button', { class: 'icon', type: 'button', title: 'Remove', 'aria-label': 'Remove question ' + (i + 1), text: '×', onclick: function () { x[f.key].splice(i, 1); draw(); } })])])); });
    return wrap;
  }

  window.HandPages = {
    load: function () { E = window.HandEditor; h = E.h; state = E.state; if (!DATA.blocks) { box.textContent = 'This screen did not load. Reload the page.'; return; } if (!open) list(); },
  };
  window.addEventListener('beforeunload', function (ev) { if (dirty()) ev.preventDefault(); });
})();
