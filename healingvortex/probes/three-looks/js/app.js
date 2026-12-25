(function () {
  'use strict';
  var root = document.documentElement;
  var still = matchMedia('(prefers-reduced-motion: reduce)');
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.from((el || document).querySelectorAll(s)); };

  /* Look switcher (preview only) */
  var buttons = $$('.switcher [data-set]');
  function press(look) {
    buttons.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.set === look)); });
  }
  function setLook(look) {
    root.dataset.look = look;
    $('#look-fonts').href = 'https://fonts.googleapis.com/css2?family=' + window.HV_FONTS[look] + '&display=swap';
    var url = new URL(location.href);
    url.searchParams.set('look', look);
    history.replaceState(null, '', url);
    press(look);
  }
  buttons.forEach(function (b) { b.addEventListener('click', function () { setLook(b.dataset.set); }); });
  press(root.dataset.look);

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
      count.classList.add('is-out');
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

  /* Scrolling pushes the pinwheel along */
  var wheel = $('.wheel');
  var queued = false;
  addEventListener('scroll', function () {
    if (queued || still.matches) return;
    queued = true;
    requestAnimationFrame(function () {
      queued = false;
      if (scrollY < innerHeight * 1.5) wheel.style.setProperty('--turn', (scrollY * 0.09).toFixed(2) + 'deg');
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

  /* News list */
  var form = $('#list-form');
  var email = $('#email');
  var error = $('#email-error');
  var status = $('#form-status');
  var send = $('button', form);
  var sendText = send.textContent;
  form.noValidate = true;

  function problem() {
    if (!email.value.trim()) return 'Add your email so we can write to you.';
    if (!email.checkValidity()) return 'That email looks incomplete. It should look like name@example.com.';
    return '';
  }
  function showError(text) {
    error.textContent = text;
    if (text) email.setAttribute('aria-invalid', 'true');
    else email.removeAttribute('aria-invalid');
  }
  function say(state, text) {
    status.dataset.state = state;
    status.textContent = text;
  }
  email.addEventListener('input', function () { if (error.textContent && !problem()) showError(''); });

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (send.disabled) return;
    var text = problem();
    showError(text);
    if (text) { say('', ''); email.focus(); return; }
    send.disabled = true;
    send.textContent = 'Sending';
    say('sending', '');
    fetch('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(new FormData(form)).toString()
    }).then(function (res) {
      if (!res.ok) throw new Error('Form post returned ' + res.status);
      form.hidden = true;
      say('done', "You're on the list. We'll write before January 11.");
      status.focus({ preventScroll: true });
    }).catch(function (err) {
      console.warn('hv-list:', err.message);
      say('failed', "That didn't go through. Try again, or email us.");
    }).finally(function () {
      send.disabled = false;
      send.textContent = sendText;
      if (!form.hidden) send.focus({ preventScroll: true });
    });
  });
})();
