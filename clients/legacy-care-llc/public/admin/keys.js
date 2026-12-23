/* Keys (owner only): replace the keys the site runs on, one card each.
   Server: /api/admin/keys (lib/keys-admin.mjs). Never shows a key: only a
   hint ("re_…WXYZ") and when it was replaced. Mounted into #keysbox by
   admin.js (the Keys place) through window.HandKeys.load(). */
(function () {
  'use strict';
  var d = document;
  var $ = function (s, r) { return (r || d).querySelector(s); };
  var state = { data: null, open: '', done: {}, poll: null, busy: false };

  function h(tag, attrs, children) {
    var el = d.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') el.className = attrs[k];
      else if (k === 'text') el.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] === true) el.setAttribute(k, '');
      else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c == null) return; el.appendChild(typeof c === 'string' ? d.createTextNode(c) : c); });
    return el;
  }
  function toast(msg, kind) {
    var box = $('#toasts'); if (!box) return;
    var t = h('div', { class: 'toast ' + (kind || '') }, [msg]);
    box.appendChild(t);
    setTimeout(function () { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; setTimeout(function () { t.remove(); }, 400); }, 3600);
  }
  async function api(method, path, body) {
    var res = await fetch(path, { method: method, credentials: 'same-origin', headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    var data = null; try { data = await res.json(); } catch (_) {}
    if (res.status === 401) { var e = new Error('Signed out'); e.signedOut = true; throw e; }
    if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || ('Request failed (' + res.status + ')'));
    return data;
  }
  function when(iso) { try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch (_) { return iso; } }
  function ext(href, label, cls) { return h('a', { class: 'btn btn--sm ' + (cls || 'btn--ghost'), href: href, target: '_blank', rel: 'noopener', text: label + ' ↗' }); }

  // A password box with Paste and Show, the way Payments has it.
  function secretField(label, placeholder, id) {
    var input = h('input', { type: 'password', id: id, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: placeholder });
    var paste = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Paste', onclick: async function () { try { input.value = (await navigator.clipboard.readText()).trim(); input.focus(); } catch (_) { input.focus(); toast('Long-press the box and choose Paste.', ''); } } });
    var show = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Show', onclick: function (ev) { var on = input.type === 'password'; input.type = on ? 'text' : 'password'; ev.target.textContent = on ? 'Hide' : 'Show'; } });
    return { el: h('label', { class: 'field' }, [h('span', { text: label }), input]), row: h('div', { class: 'row' }, [paste, show]), paste: paste, show: show, input: input };
  }

  function line(k) {
    if (!k.hint) return 'Not set yet.';
    if (k.source === 'site') return 'In use: ' + k.hint + ' · replaced ' + when(k.replaced_at) + (k.replaced_by ? ' by ' + k.replaced_by : '');
    return 'In use: ' + k.hint + ' · set by HAND on the server';
  }

  function siteKeyCard(k) {
    var isOpen = state.open === k.id, done = state.done[k.id];
    var card = h('article', { class: 'hcard keys__card', id: 'key-' + k.id }, [
      h('div', { class: 'keys__top' }, [
        h('div', {}, [h('p', { class: 'keys__label', text: k.label + ' (' + k.service + ')' }), h('p', { class: 'muted tiny', text: k.what })]),
        isOpen ? null : h('button', { class: 'btn btn--primary btn--sm', type: 'button', text: 'Replace', onclick: function () { state.open = k.id; render(); var i = $('#keyin-' + k.id); if (i) i.focus(); } }),
      ]),
      h('p', { class: 'hcard__line muted', text: line(k) }),
    ]);
    if (done) {
      card.appendChild(h('p', { class: 'keys__ok', role: 'status', text: done }));
      if (k.deleteOld) card.appendChild(h('div', { class: 'row' }, [ext(k.deleteOld, 'Delete the old key in Resend', 'btn--primary'), h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Done', onclick: function () { delete state.done[k.id]; render(); } })]));
    }
    if (!isOpen) return card;
    var f = secretField('The new key', k.id === 'resend_webhook' ? 'whsec_…' : 're_…', 'keyin-' + k.id);
    var msg = h('p', { class: 'pay__msg', role: 'status', 'aria-live': 'polite' });
    var save = h('button', { class: 'btn btn--primary', type: 'submit', text: 'Save the new key' });
    card.appendChild(h('ol', { class: 'pay__steps keys__steps' }, [
      h('li', { class: 'pay__step' }, [h('h3', { text: 'Make a new one' }), h('p', { text: k.makeHow }), h('div', { class: 'row' }, [ext(k.make, k.makeLabel, 'btn--primary')])]),
      h('li', { class: 'pay__step' }, [h('h3', { text: 'Paste it here' }), h('form', { class: 'pay__form', autocomplete: 'off', novalidate: true, onsubmit: async function (ev) {
        ev.preventDefault(); if (state.busy) return;
        state.busy = true; save.disabled = true; msg.className = 'pay__msg'; msg.textContent = 'Checking the key…';
        try {
          var r = await api('POST', '/api/admin/keys/' + encodeURIComponent(k.id), { key: f.input.value });
          f.input.value = '';
          state.data.keys = r.keys; state.open = ''; state.done[k.id] = r.message;
          render(); reveal(k.id); toast(k.label + ' replaced.', 'ok');
        } catch (err) { msg.className = 'pay__msg bad'; msg.textContent = err.message; save.disabled = false; }
        state.busy = false;
      } }, [f.el, h('div', { class: 'row' }, [f.paste, f.show, save, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Cancel', onclick: function () { state.open = ''; render(); } })]), msg])]),
    ]));
    return card;
  }

  function databaseCard(db) {
    var isOpen = state.open === 'database';
    var card = h('article', { class: 'hcard keys__card', id: 'key-database' }, [
      h('div', { class: 'keys__top' }, [
        h('div', {}, [h('p', { class: 'keys__label', text: 'Database key (Supabase)' }), h('p', { class: 'muted tiny', text: 'Lets the site read and save your bookings, customers and words. It lives in Netlify, so the site updates Netlify for you.' })]),
        isOpen || db.pending || !db.canReplace ? null : h('button', { class: 'btn btn--primary btn--sm', type: 'button', text: 'Replace', onclick: function () { state.open = 'database'; render(); var i = $('#keyin-db'); if (i) i.focus(); } }),
      ]),
      h('p', { class: 'hcard__line muted', text: (db.hint ? 'In use: ' + db.hint : 'Not set') + (db.replaced_at ? ' · replaced ' + when(db.replaced_at) : '') }),
    ]);
    if (!db.canReplace && db.why) card.appendChild(h('p', { class: 'muted tiny', text: db.why }));
    if (db.pending) {
      card.appendChild(h('p', { class: 'keys__ok', role: 'status', text: db.stuck ? 'The restart is taking longer than it should. Look at the latest deploy in Netlify.' : 'Updated. The site restarts in about a minute; this page checks for you.' + (db.signs_out ? ' Everyone signs in again once it has.' : '') }));
      if (db.stuck) card.appendChild(h('div', { class: 'row' }, [ext(db.deploysUrl, 'Open Netlify deploys', 'btn--primary')]));
      startPoll();
    } else if (db.live) {
      card.appendChild(h('p', { class: 'keys__ok', role: 'status', text: 'The new key is live.' + (db.old_hint ? ' Now delete the old one in Supabase: it is the secret key that starts ' + db.old_hint.split('…')[0] + '.' : '') }));
      card.appendChild(h('div', { class: 'row' }, [ext(db.keysUrl, 'Delete the old key in Supabase', 'btn--primary')]));
    }
    if (!isOpen) return card;
    var key = secretField('The new secret key', 'sb_secret_…', 'keyin-db');
    var tok = secretField('The Netlify token', 'nfp_…', 'keyin-nl');
    var msg = h('p', { class: 'pay__msg', role: 'status', 'aria-live': 'polite' });
    var go = h('button', { class: 'btn btn--primary', type: 'submit', text: 'Replace database key' });
    card.appendChild(h('form', { class: 'pay__form', autocomplete: 'off', novalidate: true, onsubmit: async function (ev) {
      ev.preventDefault(); if (state.busy) return;
      state.busy = true; go.disabled = true; msg.className = 'pay__msg'; msg.textContent = 'Checking the key, then updating Netlify…';
      try {
        var r = await api('POST', '/api/admin/keys/database', { key: key.input.value, token: tok.input.value });
        key.input.value = ''; tok.input.value = '';
        state.data.database = r.database; state.open = '';
        render(); reveal('database'); toast(r.message, 'ok');
      } catch (err) { msg.className = 'pay__msg bad'; msg.textContent = err.message; go.disabled = false; tok.input.value = ''; }
      state.busy = false;
    } }, [h('ol', { class: 'pay__steps keys__steps' }, [
      h('li', { class: 'pay__step' }, [h('h3', { text: 'Make a new secret key' }), h('p', { text: 'In Supabase, under Secret keys, tap New secret key, name it after this website, then copy it (it starts with sb_secret_). Keep the old one for now.' }), h('div', { class: 'row' }, [ext(db.keysUrl, 'Open my Supabase keys', 'btn--primary')]), key.el, key.row]),
      h('li', { class: 'pay__step' }, [h('h3', { text: 'Let the site update Netlify' }), h('p', { text: 'In Netlify, tap New access token, name it anything, pick the shortest expiry, then copy it. The site uses it once to save the new key and restart, then forgets it. Delete it in Netlify afterwards if you like.' }), h('div', { class: 'row' }, [ext(db.tokenUrl, 'Make a Netlify token', 'btn--primary')]), tok.el, tok.row]),
      h('li', { class: 'pay__step' }, [h('h3', { text: 'Replace it' }), h('p', { class: 'muted tiny', text: 'The site checks the new key opens your database before it changes anything. If any step fails, nothing changes.' }), h('div', { class: 'row' }, [go, h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Cancel', onclick: function () { state.open = ''; render(); } })]), msg]),
    ])]));
    return card;
  }

  function render() {
    var box = $('#keysbox'); if (!box) return;
    box.innerHTML = '';
    if (!state.data) { box.appendChild(h('p', { class: 'muted', text: 'Checking…' })); return; }
    state.data.keys.forEach(function (k) { box.appendChild(siteKeyCard(k)); });
    if (state.data.database) box.appendChild(databaseCard(state.data.database));
  }

  // after a save the form folds away: keep the card (and its "Delete the old key" button) in view
  function reveal(id) { var c = $('#key-' + id); if (c) setTimeout(function () { c.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 120); }

  function startPoll() {
    if (state.poll) return;
    state.poll = setInterval(async function () {
      if (!$('#keysbox') || d.hidden) return;
      try {
        var r = await api('GET', '/api/admin/keys/database');
        var was = state.data.database.pending;
        state.data.database = r.database;
        if (!r.database.pending) { clearInterval(state.poll); state.poll = null; if (was) toast('The new database key is live.', 'ok'); }
        if (!state.open) render(); // never under a half-typed form
      } catch (err) {
        if (err.signedOut) { clearInterval(state.poll); state.poll = null; toast('The site restarted with the new key. Sign in again to finish.', 'ok'); setTimeout(function () { location.reload(); }, 2500); }
      }
    }, 10000);
  }

  async function load() {
    if (!$('#keysbox')) return;
    render();
    try { state.data = await api('GET', '/api/admin/keys'); }
    catch (err) {
      var box = $('#keysbox'); box.innerHTML = '';
      box.appendChild(h('article', { class: 'hcard hcard--bad' }, [
        h('p', { class: 'hcard__big', text: 'Could not load your keys' }),
        h('p', { class: 'hcard__line', text: err.signedOut ? 'You are signed out. Sign in again, then come back here.' : 'Nothing is lost: the site could not be reached just now.' }),
        h('div', { class: 'row' }, [h('button', { class: 'btn btn--primary btn--sm', type: 'button', text: err.signedOut ? 'Sign in' : 'Try again', onclick: function () { if (err.signedOut) location.reload(); else load(); } })]),
      ]));
      return;
    }
    render();
  }

  window.HandKeys = { load: load };
})();
