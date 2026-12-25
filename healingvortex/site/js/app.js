(function () {
  'use strict';
  var still = matchMedia('(prefers-reduced-motion: reduce)');
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.from((el || document).querySelectorAll(s)); };

  /* Countdown: midnight Central, January 11, 2027 */
  var target = Date.UTC(2027, 0, 11, 6);
  var count = $('#count');
  var out = {};
  $$('[data-u]', count).forEach(function (n) { out[n.dataset.u] = n; });
  function put(node, text) { if (node.textContent !== text) node.textContent = text; }
  function two(n) { return String(n).padStart(2, '0'); }
  function tick() {
    var left = Math.ceil((target - Date.now()) / 1000);
    if (left <= 0) {
      count.innerHTML = '<p class="count-out">Box No. 1 is out. Reserve Box No. 2.</p>';
      return;
    }
    put(out.d, String(Math.floor(left / 86400)));
    put(out.h, two(Math.floor(left / 3600) % 24));
    put(out.m, two(Math.floor(left / 60) % 60));
    put(out.s, two(left % 60));
    setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  }
  tick();

  /* The pause button. The class is set in the head on the next visit, before first paint. */
  var root = document.documentElement;
  var motion = $('#motion');
  function showMotion() {
    var off = root.classList.contains('motion-off');
    put($('.motion-label', motion), off ? 'Play motion' : 'Pause motion');
  }
  motion.addEventListener('click', function () {
    var off = root.classList.toggle('motion-off');
    try { localStorage.setItem('hv-motion', off ? 'paused' : 'playing'); } catch (e) { /* storage blocked: the choice lasts for this visit */ }
    showMotion();
  });
  showMotion();

  /* Whatever is scrolled out of view stops moving */
  var hero = $('.hero');
  if ('IntersectionObserver' in window) {
    var near = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { e.target.classList.toggle('is-away', !e.isIntersecting); });
    });
    [hero, $('.stage'), $('.shop'), $('.faq')].forEach(function (el) { near.observe(el); });
  }

  /* The 3D box replaces the drawn one, late and only where it can run: WebGL, no reduced motion, no data saver.
     A visitor who paused motion keeps the drawn box until they press play. ?boxt=2.2 freezes it for screenshots. */
  function load3d() {
    if (still.matches || (navigator.connection && navigator.connection.saveData)) return;
    if (root.classList.contains('motion-off')) { motion.addEventListener('click', load3d, { once: true }); return; }
    var probe = document.createElement('canvas').getContext('webgl2');
    if (!probe) return;
    var free = probe.getExtension('WEBGL_lose_context');
    if (free) free.loseContext();
    var at = new URLSearchParams(location.search).get('boxt');
    import('./box3d.js').then(function (m) {
      return m.start(hero, { frozen: at === null || isNaN(at) ? null : Number(at) });
    }).catch(function (err) {
      hero.classList.remove('is-3d', 'is-3d-in');
      console.warn('hv-box3d:', err.message);
    });
  }
  function soon() { (window.requestIdleCallback || setTimeout)(load3d, { timeout: 1500 }); }
  if (document.readyState === 'complete') soon();
  else addEventListener('load', soon, { once: true });

  /* Scrolling pushes the pinwheel along */
  var wheel = $('.wheel');
  var queued = false;
  addEventListener('scroll', function () {
    if (queued || still.matches || hero.classList.contains('is-away') || root.classList.contains('motion-off')) return;
    queued = true;
    requestAnimationFrame(function () {
      queued = false;
      wheel.style.setProperty('--turn', (scrollY * 0.09).toFixed(2) + 'deg');
    });
  }, { passive: true });

  /* Reveal once on entry. Only what is still below the fold is ever hidden. */
  if ('IntersectionObserver' in window && !still.matches) {
    var seen = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.remove('is-waiting');
        seen.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    $$('[data-reveal]').forEach(function (el) {
      if (el.getBoundingClientRect().top < innerHeight) return;
      el.classList.add('is-waiting');
      seen.observe(el);
    });
  }

  /* Monthly | Yearly on the sizes */
  var sizes = $('#size-row');
  var bills = $$('[data-bill]');
  bills.forEach(function (b) {
    b.addEventListener('click', function () {
      sizes.dataset.billing = b.dataset.bill;
      bills.forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
    });
  });

  /* ---------- the form ---------- */
  var form = $('#reserve-form');
  var email = $('#email');
  var other = $('#gift-other');
  var status = $('#form-status');
  var send = $('[type="submit"]', form);
  var LABEL = { box: 'Reserve my box', gift: 'Pledge my gift', news: 'Add me to the list' };
  var SIZE = { pocket: 'Pocket Vortex', box: 'Vortex Box', deep: 'Deep Vortex' };
  form.noValidate = true;

  function pick(name, value) {
    var r = $('input[name="' + name + '"][value="' + value + '"]', form);
    if (r) r.checked = true;
  }
  function picked(name) { var r = $('input[name="' + name + '"]:checked', form); return r ? r.value : ''; }

  /* Hidden groups are also disabled, so they are never sent. */
  function show(el, on) {
    el.hidden = !on;
    if ('disabled' in el) el.disabled = !on;
    else $$('input', el).forEach(function (i) { i.disabled = !on; });
  }
  function sync() {
    var intent = picked('intent');
    $$('[data-for]', form).forEach(function (g) { show(g, g.dataset.for === intent); });
    var wantsOther = picked('gift') === 'other';
    show($('#other-field'), wantsOther);
    if (picked('gift') && !wantsOther) setError(other, '');
    show($('#news-field'), intent !== 'news');
    var billing = picked('billing');
    $$('[data-monthly]', form).forEach(function (b) { put(b, b.dataset[billing]); });
    /* put() leaves an unchanged label alone: swapping it mid-click would lose the click */
    if (!send.disabled) put(send, LABEL[intent]);
  }
  form.addEventListener('change', sync);
  addEventListener('pageshow', sync); /* the browser may restore earlier choices */
  sync();

  /* Links that carry a choice down to the form. Without JS they still land on it. */
  $$('a[data-intent]').forEach(function (a) {
    a.addEventListener('click', function () {
      if (form.hidden) { form.hidden = false; say('', ''); }
      pick('intent', a.dataset.intent);
      if (a.dataset.size) {
        pick('size', a.dataset.size);
        pick('billing', sizes.dataset.billing);
      }
      if (a.dataset.gift) pick('gift', a.dataset.gift);
      sync();
    });
  });

  function setError(input, text) {
    $('#' + input.getAttribute('aria-describedby')).textContent = text;
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
  function check(input) {
    if (input === email) {
      return email.checkValidity() && /@[^@\s]+\.[^@\s.]+$/.test(email.value.trim()) ? '' : 'Enter an email address, like name@example.com.';
    }
    var gift = picked('gift');
    return gift && (gift !== 'other' || (other.value && other.checkValidity())) ? '' : 'Enter an amount in dollars, like 20.';
  }
  [email, other].forEach(function (input) {
    input.addEventListener('input', function () {
      if (input.hasAttribute('aria-invalid') && !check(input)) setError(input, '');
    });
  });

  function say(state, text) {
    status.dataset.state = state;
    status.textContent = text;
  }
  function doneText() {
    var intent = picked('intent');
    if (intent === 'box') return 'Your ' + SIZE[picked('size')] + ' is reserved. Nothing was charged. We\'ll write before January 11 to confirm.';
    if (intent === 'news') return 'You\'re on the list. We\'ll write before January 11.';
    var gift = picked('gift');
    var n = Number(gift === 'other' ? other.value : gift);
    return 'Thank you. We\'ve noted your gift of $' + (n % 1 ? n.toFixed(2) : n) + '. We\'ll send a secure link on January 11.';
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (send.disabled) return;
    say('', '');
    var bad = picked('intent') === 'gift' ? [other, email] : [email];
    bad = bad.filter(function (input) {
      var text = check(input);
      setError(input, text);
      return text;
    });
    if (bad.length) { (bad[0].disabled ? $('[name="gift"]', form) : bad[0]).focus(); return; }

    var done = doneText();
    var body = new URLSearchParams(new FormData(form)).toString();
    send.disabled = true;
    send.textContent = 'Sending';
    fetch('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body
    }).then(function (res) {
      if (!res.ok) throw new Error('Form post returned ' + res.status);
      form.hidden = true;
      say('done', done);
      status.focus({ preventScroll: true });
      var box = status.getBoundingClientRect();
      if (box.top < 0 || box.bottom > innerHeight) status.scrollIntoView({ block: 'center' });
      form.reset();
    }).catch(function (err) {
      console.warn('hv-reserve:', err.message);
      say('failed', 'That didn\'t go through. Please try again. If it keeps failing, reach us through healingvortex.org.');
    }).finally(function () {
      send.disabled = false;
      sync();
      if (!form.hidden) send.focus({ preventScroll: true });
    });
  });
})();
