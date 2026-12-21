/*
  HAND — "Ask HAND" chat bubble, with feedback beside it.

  Adds an "Ask HAND" bubble to any page. Two tabs: "Ask us" (a question
  and the asker's email, so a person at HAND can write back) and
  "Feedback" (anonymous by default, quick tags). Both POST to
  /.netlify/functions/feedback, which pins them into command.feedback_pins
  so they show up in the Command Center at /pins and /inspector and page a
  human in the Telegram "🎯 Inspector" topic.

  Drop-in (before </body>):
    <script defer src="/assets/feedback-widget.js?v=1" data-source="Airstream Studio"></script>

  Config via data-* on the <script> tag (all optional):
    data-source  human label for provenance, e.g. "Airstream Studio"
                 (falls back to document.title, then the path)
    data-accent  accent colour (default HAND amber #d97706)
    data-tags    comma-separated quick tags (default: the set below)
    data-label   button text (default "Ask HAND")
    data-mode    tab open first: "ask" (default) or "feedback"
    data-avoid   CSS selector; the button lifts above any matching element
                 it would cover (e.g. a hero button on a phone)

  Privacy: feedback is anonymous by default. An ask carries the email the
  person typed, only so HAND can reply; no cookies,
  no tracking. localStorage is used only to (a) auto-fill a name the user
  chose to type before and (b) hold an offline retry queue so a note is
  never lost. Everything degrades gracefully when storage is blocked.
*/
(function () {
  'use strict';

  if (window.__handFeedbackMounted) return;
  window.__handFeedbackMounted = true;

  // ---------- Config ------------------------------------------------------
  var script =
    document.currentScript ||
    document.querySelector('script[src*="feedback-widget"]');
  var ds = (script && script.dataset) || {};

  var ENDPOINT = '/.netlify/functions/feedback';
  var ACCENT = ds.accent || '#d97706';
  var BTN_LABEL = ds.label || 'Ask HAND';
  var AVOID = ds.avoid || '';
  var START_MODE = ds.mode === 'feedback' ? 'feedback' : 'ask';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var DEFAULT_TAGS = ['👍 love it', '🐛 issue', '💡 idea', '❓ question', '✍️ copy'];
  var TAGS = ds.tags
    ? ds.tags.split(',').map(function (t) { return t.trim(); }).filter(Boolean)
    : DEFAULT_TAGS;

  var LS_NAME = 'hand_fb_name_v1';
  var LS_EMAIL = 'hand_ask_email_v1';
  var LS_QUEUE = 'hand_fb_queue_v1';
  var MAX_TEXT = 2000;
  var LIMITED_RETRY_MS = 10 * 60 * 1000; // matches the server's Retry-After

  function pathNow() {
    var p = location.pathname || '/';
    return p;
  }
  function sourceLabel() {
    if (ds.source) return ds.source;
    var t = (document.title || '').split('·')[0].split('—')[0].trim();
    if (t) return t;
    return pathNow();
  }

  // ---------- Style (self-contained, theme-agnostic) ----------------------
  // Scoped under #hand-fb-root so it can never leak into the host page.
  var css = [
    '#hand-fb-root{--fb-accent:' + ACCENT + ';--fb-ink:#f5efe1;--fb-dim:#a8a29a;',
    'font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;}',
    '#hand-fb-root *{box-sizing:border-box;}',
    '#hand-fb-root [hidden]{display:none!important;}',

    /* Launcher button */
    '#hand-fb-btn{position:fixed;right:max(18px,env(safe-area-inset-right));',
    'bottom:calc(max(18px,env(safe-area-inset-bottom)) + var(--fb-lift,0px));z-index:2147483000;',
    'display:inline-flex;align-items:center;gap:8px;border:0;cursor:pointer;',
    'padding:11px 16px;border-radius:999px;font-size:14px;font-weight:600;',
    'color:#1b1206;background:var(--fb-accent);',
    'box-shadow:0 6px 22px rgba(0,0,0,.28),0 0 0 1px rgba(255,255,255,.06) inset;',
    'transition:transform .18s ease,box-shadow .18s ease,opacity .18s ease;}',
    /* 44px to tap, with no change to the look */
    '#hand-fb-btn::before{content:"";position:absolute;top:50%;left:50%;width:100%;height:100%;',
    'min-width:44px;min-height:44px;transform:translate(-50%,-50%);}',
    '#hand-fb-btn:hover{transform:translateY(-2px);box-shadow:0 10px 30px rgba(0,0,0,.34);}',
    '#hand-fb-btn:active{transform:translateY(0);}',
    '#hand-fb-btn:focus-visible{outline:2px solid var(--fb-accent);outline-offset:3px;}',
    '#hand-fb-btn svg{width:16px;height:16px;display:block;}',
    '@media(max-width:520px){#hand-fb-btn{padding:10px 14px;font-size:13.5px;}}',

    /* Overlay + scrim */
    '#hand-fb-overlay{position:fixed;inset:0;z-index:2147483001;display:none;',
    'align-items:flex-end;justify-content:center;padding:0;}',
    '#hand-fb-overlay.open{display:flex;}',
    '@media(min-width:560px){#hand-fb-overlay{align-items:center;padding:24px;}}',
    '#hand-fb-scrim{position:absolute;inset:0;',
    'background:rgba(8,6,3,.62);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);',
    'opacity:0;transition:opacity .2s ease;}',
    '#hand-fb-overlay.open #hand-fb-scrim{opacity:1;}',

    /* Card */
    '#hand-fb-card{position:relative;width:100%;max-width:460px;',
    'background:#16130e;color:var(--fb-ink);',
    'border:1px solid rgba(245,239,225,.1);border-bottom:0;',
    'border-radius:18px 18px 0 0;padding:20px 20px 18px;',
    'box-shadow:0 -10px 50px rgba(0,0,0,.5);',
    'transform:translateY(16px);opacity:0;transition:transform .24s cubic-bezier(.2,.9,.3,1),opacity .24s ease;}',
    '@media(min-width:560px){#hand-fb-card{border:1px solid rgba(245,239,225,.1);',
    'border-radius:18px;transform:translateY(10px) scale(.98);}}',
    '#hand-fb-overlay.open #hand-fb-card{transform:none;opacity:1;}',

    '#hand-fb-card h2{margin:0;font-size:16px;font-weight:650;letter-spacing:-.01em;}',
    '#hand-fb-card .fb-sub{margin:3px 0 0;font-size:12px;color:var(--fb-dim);}',
    '#hand-fb-x{position:absolute;top:14px;right:14px;width:30px;height:30px;',
    'border:0;border-radius:8px;background:rgba(245,239,225,.06);color:var(--fb-dim);',
    'font-size:16px;line-height:1;cursor:pointer;transition:background .15s,color .15s;}',
    '#hand-fb-x:hover{background:rgba(245,239,225,.12);color:var(--fb-ink);}',

    /* Tags */
    '#hand-fb-tags{display:flex;flex-wrap:wrap;gap:6px;margin:14px 0 12px;}',
    '.hand-fb-tag{border:1px solid rgba(245,239,225,.14);background:transparent;',
    'color:var(--fb-dim);border-radius:999px;padding:5px 11px;font-size:12.5px;',
    'cursor:pointer;transition:all .15s ease;font-family:inherit;}',
    '.hand-fb-tag:hover{border-color:rgba(245,239,225,.3);color:var(--fb-ink);}',
    '.hand-fb-tag[aria-pressed="true"]{background:var(--fb-accent);border-color:var(--fb-accent);color:#1b1206;}',

    /* Fields */
    '#hand-fb-text{width:100%;min-height:104px;resize:vertical;',
    'background:rgba(8,6,3,.5);border:1px solid rgba(245,239,225,.14);',
    'border-radius:11px;padding:11px 12px;color:var(--fb-ink);font-size:14px;',
    'font-family:inherit;line-height:1.5;transition:border-color .15s;}',
    '#hand-fb-text:focus{outline:0;border-color:var(--fb-accent);}',
    '#hand-fb-text::placeholder{color:#6f6a61;}',
    '#hand-fb-name{width:100%;margin-top:8px;background:rgba(8,6,3,.5);',
    'border:1px solid rgba(245,239,225,.14);border-radius:11px;padding:9px 12px;',
    'color:var(--fb-ink);font-size:13px;font-family:inherit;transition:border-color .15s;}',
    '#hand-fb-name:focus{outline:0;border-color:var(--fb-accent);}',
    '#hand-fb-name::placeholder{color:#6f6a61;}',
    '.hand-fb-hp{position:absolute!important;left:-9999px!important;width:1px;height:1px;opacity:0;}',

    /* Footer */
    '#hand-fb-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px;}',
    '#hand-fb-status{font-size:11.5px;color:var(--fb-dim);min-height:16px;flex:1;}',
    '#hand-fb-send{border:0;cursor:pointer;background:var(--fb-accent);color:#1b1206;',
    'font-weight:650;font-size:13.5px;border-radius:10px;padding:10px 18px;',
    'font-family:inherit;transition:filter .15s,opacity .15s;white-space:nowrap;}',
    '#hand-fb-send:hover{filter:brightness(1.07);}',
    '#hand-fb-send:disabled{opacity:.55;cursor:default;}',
    '#hand-fb-done{text-align:center;padding:26px 8px 18px;}',
    '#hand-fb-done .fb-check{font-size:34px;}',
    '#hand-fb-done p{margin:10px 0 0;font-size:14px;color:var(--fb-ink);}',
    '#hand-fb-done .fb-sub2{font-size:12px;color:var(--fb-dim);margin-top:4px;}',

    /* Chat head, tabs, bubbles */
    '#hand-fb-head{display:flex;align-items:center;gap:10px;padding-right:36px;}',
    '#hand-fb-ava{flex:none;width:34px;height:34px;border-radius:50%;background:var(--fb-accent);',
    'color:#1b1206;display:grid;place-items:center;font-weight:750;font-size:15px;}',
    '#hand-fb-tabs{display:flex;gap:4px;margin:14px 0 12px;padding:3px;border-radius:11px;',
    'background:rgba(8,6,3,.5);border:1px solid rgba(245,239,225,.1);}',
    '.hand-fb-tab{flex:1;border:0;border-radius:8px;padding:8px 10px;background:transparent;',
    'color:var(--fb-dim);font:600 13px/1 inherit;font-family:inherit;cursor:pointer;transition:background .15s,color .15s;}',
    '.hand-fb-tab[aria-selected="true"]{background:rgba(245,239,225,.1);color:var(--fb-ink);}',
    '.hand-fb-bubble{max-width:88%;margin:0 0 10px;padding:10px 13px;border-radius:14px 14px 14px 4px;',
    'background:rgba(245,239,225,.07);font-size:13.5px;line-height:1.5;color:var(--fb-ink);}',
    '.hand-fb-bubble.me{margin-left:auto;border-radius:14px 14px 4px 14px;background:var(--fb-accent);color:#1b1206;white-space:pre-wrap;word-break:break-word;}',
    '#hand-fb-email{width:100%;margin-top:8px;background:rgba(8,6,3,.5);',
    'border:1px solid rgba(245,239,225,.14);border-radius:11px;padding:9px 12px;',
    'color:var(--fb-ink);font-size:13px;font-family:inherit;transition:border-color .15s;}',
    '#hand-fb-email:focus{outline:0;border-color:var(--fb-accent);}',
    '#hand-fb-email::placeholder{color:#6f6a61;}',
    '#hand-fb-thread{text-align:left;padding:4px 0 2px;}',
    '#hand-fb-again{margin-top:6px;border:1px solid rgba(245,239,225,.18);background:transparent;color:var(--fb-ink);',
    'border-radius:10px;padding:8px 14px;font:600 13px/1 inherit;font-family:inherit;cursor:pointer;}',
    '@media(prefers-reduced-motion:reduce){#hand-fb-root *{transition:none!important;}}',
  ].join('');

  // ---------- Build DOM ---------------------------------------------------
  var root = document.createElement('div');
  root.id = 'hand-fb-root';

  var style = document.createElement('style');
  style.textContent = css;
  root.appendChild(style);

  // Launcher
  var btn = document.createElement('button');
  btn.id = 'hand-fb-btn';
  btn.type = 'button';
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7A8.38 ' +
    '8.38 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5z"/></svg>' +
    '<span>' + escapeHtml(BTN_LABEL) + '</span>';
  root.appendChild(btn);

  // Overlay + card
  var overlay = document.createElement('div');
  overlay.id = 'hand-fb-overlay';
  overlay.setAttribute('aria-hidden', 'true');

  var tagButtons = TAGS.map(function (t, i) {
    return (
      '<button type="button" class="hand-fb-tag" data-tag="' +
      escapeHtml(t) + '" aria-pressed="false" id="hand-fb-tag-' + i + '">' +
      escapeHtml(t) + '</button>'
    );
  }).join('');

  overlay.innerHTML =
    '<div id="hand-fb-scrim"></div>' +
    '<div id="hand-fb-card" role="dialog" aria-modal="true" aria-labelledby="hand-fb-title">' +
      '<button id="hand-fb-x" type="button" aria-label="Close">✕</button>' +
      '<div id="hand-fb-head">' +
        '<div id="hand-fb-ava" aria-hidden="true">H</div>' +
        '<div><h2 id="hand-fb-title">Ask HAND</h2>' +
        '<p class="fb-sub">A person at HAND reads every message.</p></div>' +
      '</div>' +
      '<div id="hand-fb-form-wrap">' +
        '<div id="hand-fb-tabs" role="tablist" aria-label="Ask or give feedback">' +
          '<button type="button" class="hand-fb-tab" role="tab" data-mode="ask" id="hand-fb-tab-ask">Ask us</button>' +
          '<button type="button" class="hand-fb-tab" role="tab" data-mode="feedback" id="hand-fb-tab-feedback">Feedback</button>' +
        '</div>' +
        '<p class="hand-fb-bubble" id="hand-fb-hello"></p>' +
        '<div id="hand-fb-tags" role="group" aria-label="Quick tags">' + tagButtons + '</div>' +
        '<textarea id="hand-fb-text" maxlength="' + MAX_TEXT + '"></textarea>' +
        '<input id="hand-fb-email" type="email" autocomplete="email" maxlength="200" ' +
          'placeholder="Your email, so we can write back">' +
        '<input id="hand-fb-name" type="text" autocomplete="name" maxlength="80" ' +
          'placeholder="Name (optional)">' +
        '<input class="hand-fb-hp" type="text" tabindex="-1" autocomplete="off" ' +
          'aria-hidden="true" id="hand-fb-website" placeholder="Leave this empty">' +
        '<div id="hand-fb-foot">' +
          '<span id="hand-fb-status" role="status" aria-live="polite"></span>' +
          '<button id="hand-fb-send" type="button">Send</button>' +
        '</div>' +
      '</div>' +
      '<div id="hand-fb-done" hidden>' +
        '<div id="hand-fb-thread"></div>' +
        '<button id="hand-fb-again" type="button">Send another</button>' +
      '</div>' +
    '</div>';
  root.appendChild(overlay);

  (document.body || document.documentElement).appendChild(root);

  // ---------- Keep clear of data-avoid elements ---------------------------
  // When the button's resting spot covers a matching element, lift it to sit
  // just above that element; it drops back once the element scrolls clear.
  if (AVOID) {
    var lift = 0;
    var queued = false;
    var placeLauncher = function () {
      queued = false;
      var els;
      try { els = document.querySelectorAll(AVOID); } catch (_) { return; }
      var b = btn.getBoundingClientRect();
      var restTop = b.top + lift;
      var restBottom = b.bottom + lift;
      var next = 0;
      for (var pass = 0; pass < 4; pass++) {
        var hit = null;
        for (var i = 0; i < els.length; i++) {
          var r = els[i].getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (r.left < b.right && r.right > b.left &&
              r.top < restBottom - next && r.bottom > restTop - next) { hit = r; break; }
        }
        if (!hit) break;
        next = Math.ceil(restBottom - hit.top + 8);
      }
      if (next !== lift) {
        lift = next;
        btn.style.setProperty('--fb-lift', lift + 'px');
      }
    };
    var queuePlace = function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(placeLauncher);
    };
    window.addEventListener('scroll', queuePlace, { passive: true });
    window.addEventListener('resize', queuePlace);
    window.addEventListener('load', queuePlace);
    // Entrance animations move the element after load without resizing the page.
    document.addEventListener('animationend', queuePlace, true);
    document.addEventListener('transitionend', function (e) {
      if (e.target !== btn) queuePlace();
    }, true);
    if (window.ResizeObserver) new ResizeObserver(queuePlace).observe(document.body);
    queuePlace();
  }

  // ---------- Refs --------------------------------------------------------
  var scrim = root.querySelector('#hand-fb-scrim');
  var card = root.querySelector('#hand-fb-card');
  var closeX = root.querySelector('#hand-fb-x');
  var tagsWrap = root.querySelector('#hand-fb-tags');
  var textEl = root.querySelector('#hand-fb-text');
  var nameEl = root.querySelector('#hand-fb-name');
  var hpEl = root.querySelector('#hand-fb-website');
  var statusEl = root.querySelector('#hand-fb-status');
  var sendEl = root.querySelector('#hand-fb-send');
  var formWrap = root.querySelector('#hand-fb-form-wrap');
  var doneEl = root.querySelector('#hand-fb-done');
  var emailEl = root.querySelector('#hand-fb-email');
  var helloEl = root.querySelector('#hand-fb-hello');
  var threadEl = root.querySelector('#hand-fb-thread');
  var againEl = root.querySelector('#hand-fb-again');
  var tabEls = root.querySelectorAll('.hand-fb-tab');
  var mode = START_MODE;

  var WORDS = {
    ask: {
      hello: 'Hi! What can we help with? Joining HAND, a project, your website, anything.',
      placeholder: 'Type your question…',
      send: 'Send',
    },
    feedback: {
      hello: 'Tell us what works, what does not, and what is missing. Anonymous unless you add your name.',
      placeholder: 'What works, what doesn’t, what’s missing…',
      send: 'Send feedback',
    },
  };

  function setMode(next) {
    mode = next === 'feedback' ? 'feedback' : 'ask';
    Array.prototype.forEach.call(tabEls, function (t) {
      var on = t.getAttribute('data-mode') === mode;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    helloEl.textContent = WORDS[mode].hello;
    textEl.placeholder = WORDS[mode].placeholder;
    sendEl.textContent = WORDS[mode].send;
    tagsWrap.hidden = mode !== 'feedback';
    emailEl.hidden = mode !== 'ask';
    setStatus('');
  }
  Array.prototype.forEach.call(tabEls, function (t) {
    t.addEventListener('click', function () { setMode(t.getAttribute('data-mode')); textEl.focus(); });
  });
  try {
    var savedEmail = localStorage.getItem(LS_EMAIL);
    if (savedEmail) emailEl.value = savedEmail;
  } catch (_) {}

  var activeTags = {};
  var lastFocus = null;

  // Pre-fill remembered name (the user opted in by typing it before).
  try {
    var savedName = localStorage.getItem(LS_NAME);
    if (savedName) nameEl.value = savedName;
  } catch (_) {}

  // ---------- Open / close ------------------------------------------------
  function open() {
    lastFocus = document.activeElement;
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    setStatus('');
    setTimeout(function () { textEl.focus(); }, 60);
    document.addEventListener('keydown', onKey, true);
  }
  function close() {
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    document.removeEventListener('keydown', onKey, true);
    // reset to form view for next open
    setTimeout(function () {
      formWrap.hidden = false;
      doneEl.hidden = true;
      sendEl.disabled = false;
      setMode(mode);
    }, 200);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') trapFocus(e);
  }
  function trapFocus(e) {
    var f = card.querySelectorAll(
      'button,textarea,input:not([tabindex="-1"]),[href]'
    );
    var list = Array.prototype.filter.call(f, function (el) {
      return !el.disabled && el.offsetParent !== null;
    });
    if (!list.length) return;
    var first = list[0];
    var last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault(); first.focus();
    }
  }

  setMode(START_MODE);
  btn.addEventListener('click', open);
  againEl.addEventListener('click', function () {
    formWrap.hidden = false;
    doneEl.hidden = true;
    sendEl.disabled = false;
    setMode(mode);
    textEl.focus();
  });
  closeX.addEventListener('click', close);
  scrim.addEventListener('click', close);

  // ---------- Tags --------------------------------------------------------
  tagsWrap.addEventListener('click', function (e) {
    var t = e.target.closest('.hand-fb-tag');
    if (!t) return;
    var tag = t.getAttribute('data-tag');
    var on = t.getAttribute('aria-pressed') === 'true';
    t.setAttribute('aria-pressed', on ? 'false' : 'true');
    if (on) delete activeTags[tag]; else activeTags[tag] = true;
  });

  // ---------- Status helper ----------------------------------------------
  function setStatus(msg, kind) {
    statusEl.textContent = msg || '';
    statusEl.style.color =
      kind === 'err' ? '#fca5a5' :
      kind === 'warn' ? '#fbbf24' :
      kind === 'ok' ? '#86efac' : '';
  }

  // ---------- Submit ------------------------------------------------------
  sendEl.addEventListener('click', submit);
  textEl.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submit(); }
  });

  function buildPayload() {
    var name = nameEl.value.trim();
    if (name) { try { localStorage.setItem(LS_NAME, name); } catch (_) {} }
    var scrollMax = Math.max(
      0,
      (document.documentElement.scrollHeight || 0) - window.innerHeight
    );
    var scrollPct = scrollMax > 0 ? Math.min(1, (window.scrollY || 0) / scrollMax) : 0;
    var email = mode === 'ask' ? emailEl.value.trim() : '';
    if (email) { try { localStorage.setItem(LS_EMAIL, email); } catch (_) {} }
    return {
      kind: mode,
      email: email,
      text: textEl.value.trim(),
      path: pathNow(),
      title: document.title || '',
      name: name,
      source: sourceLabel(),
      tags: mode === 'feedback' ? Object.keys(activeTags) : [],
      scroll: scrollPct,
      vw: window.innerWidth || null,
      vh: window.innerHeight || null,
      ua: (navigator.userAgent || '').slice(0, 200),
      ts: Date.now(),
      website: hpEl.value || '',
    };
  }

  function submit() {
    var text = textEl.value.trim();
    if (text.length < 2) {
      setStatus(mode === 'ask' ? 'Type your question first.' : 'Add a note before sending.', 'warn');
      textEl.focus();
      return;
    }
    if (mode === 'ask' && !EMAIL_RE.test(emailEl.value.trim())) {
      setStatus('Add your email so we can write back.', 'warn');
      emailEl.focus();
      return;
    }
    var payload = buildPayload();
    sendEl.disabled = true;
    sendEl.textContent = 'Sending…';
    setStatus('Sending…');

    send(payload).then(function (result) {
      if (result === 'ok') {
        showDone(payload);
        resetForm();
      } else if (result === 'limited') {
        // Server is rate limiting: keep the note, wait, don't hammer.
        enqueue(payload);
        resetForm();
        setStatus('Lots of notes right now. Yours is saved and will send in a few minutes.', 'warn');
        sendEl.disabled = false;
        sendEl.textContent = WORDS[mode].send;
        scheduleFlush(LIMITED_RETRY_MS);
      } else {
        enqueue(payload);
        setStatus('Saved offline. It will send when you’re back online.', 'warn');
        sendEl.disabled = false;
        sendEl.textContent = 'Retry';
        scheduleFlush(3000);
      }
    });
  }

  // The sent message and HAND's answer, as a short chat thread. An ask stays
  // open so the person can read where the reply will come.
  function showDone(payload) {
    var reply = payload.kind === 'ask'
      ? 'Got it. A person at HAND will write back to ' + escapeHtml(payload.email) + '.'
      : 'Thank you. Your note is in, and the team reads every one.';
    threadEl.innerHTML =
      '<p class="hand-fb-bubble me">' + escapeHtml(payload.text) + '</p>' +
      '<p class="hand-fb-bubble">' + reply + '</p>';
    formWrap.hidden = true;
    doneEl.hidden = false;
    againEl.focus();
  }

  function resetForm() {
    textEl.value = '';
    activeTags = {};
    Array.prototype.forEach.call(
      tagsWrap.querySelectorAll('.hand-fb-tag'),
      function (t) { t.setAttribute('aria-pressed', 'false'); }
    );
  }

  // ---------- Transport ---------------------------------------------------
  // Resolves 'ok' | 'limited' (HTTP 429) | 'fail'.
  function send(payload) {
    return fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    })
      .then(function (res) {
        if (res.status === 429) return 'limited';
        if (!res.ok) return 'fail';
        return res.json()
          .catch(function () { return {}; })
          .then(function (data) { return data && data.status === 'synced' ? 'ok' : 'fail'; });
      })
      .catch(function () { return 'fail'; });
  }

  // ---------- Offline retry queue ----------------------------------------
  function loadQueue() {
    try { return JSON.parse(localStorage.getItem(LS_QUEUE) || '[]'); }
    catch (_) { return []; }
  }
  function saveQueue(q) {
    try { localStorage.setItem(LS_QUEUE, JSON.stringify(q.slice(0, 100))); }
    catch (_) {}
  }
  function enqueue(payload) {
    var q = loadQueue();
    if (!q.some(function (e) { return e.ts === payload.ts; })) {
      q.push(payload);
      saveQueue(q);
    }
  }

  var flushTimer = 0;
  var flushing = false;
  function scheduleFlush(ms) {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, ms);
  }
  function flush() {
    if (flushing) return;
    if (navigator.onLine === false) return;
    var q = loadQueue();
    if (!q.length) return;
    flushing = true;
    var remaining = [];
    var limited = false;
    var chain = Promise.resolve();
    q.forEach(function (entry) {
      chain = chain.then(function () {
        // Once the server says 429, hold the rest instead of sending them too.
        if (limited) { remaining.push(entry); return; }
        return send(entry).then(function (result) {
          if (result === 'limited') limited = true;
          if (result !== 'ok') remaining.push(entry);
        });
      });
    });
    chain.then(function () {
      saveQueue(remaining);
      flushing = false;
      if (remaining.length) scheduleFlush(limited ? LIMITED_RETRY_MS : 20000);
    });
  }

  window.addEventListener('online', function () { flush(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') flush();
  });
  // Flush anything left from a previous session.
  setTimeout(flush, 1500);

  // ---------- Util --------------------------------------------------------
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
})();
