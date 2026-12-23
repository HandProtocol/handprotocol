// /p/2/: the hand in each project starts in the pose of the one before it and moves into its own.
// Without this script, or when motion is turned down, every hand is already in its pose.
(function () {
  'use strict';
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still || !('IntersectionObserver' in window)) return;

  // The projects lie on one another like hands in a pile: each stays put while the next slides
  // over it. A project taller than the screen is read to its end first, then it stays.
  var pile = [].slice.call(document.querySelectorAll('.proj'));
  function stack() {
    var vh = window.innerHeight;
    pile.forEach(function (p) {
      p.style.setProperty('--stick', Math.min(0, vh - p.offsetHeight) + 'px');
      p.classList.add('deck');
    });
  }
  stack();
  window.addEventListener('resize', stack);
  window.addEventListener('load', stack);

  // Keyboard: a link that takes focus while the next project lies over it is brought back into the open.
  document.addEventListener('focusin', function (e) {
    var el = e.target, p = el.closest && el.closest('.proj.deck');
    if (!p) return;
    var r = el.getBoundingClientRect();
    var top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (top && p.contains(top)) return;
    var natural = p.parentNode.getBoundingClientRect().top + window.pageYOffset;
    for (var i = 0; pile[i] !== p; i++) natural += pile[i].offsetHeight;
    var inside = r.top - p.getBoundingClientRect().top;
    var y = Math.min(natural + inside - window.innerHeight / 2, natural + p.offsetHeight - window.innerHeight);
    window.scrollTo(0, Math.max(0, y));
  });

  function nums(d) { return d.match(/-?[\d.]+/g).map(Number); }
  function path(n) { return 'M' + n[0] + ' ' + n[1] + 'L' + n[2] + ' ' + n[3] + 'L' + n[4] + ' ' + n[5]; }
  // a soft overshoot, so the fingers settle like a hand does
  function ease(t) { var c = 1.4; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }

  var projects = [].slice.call(document.querySelectorAll('.proj'));
  var hands = projects.map(function (proj) {
    var g = proj.querySelector('.h[data-from]');
    if (!g) return null;
    var fingers = [].slice.call(g.querySelectorAll('.h-f path'));
    var from = g.getAttribute('data-from').split('|').map(nums);
    var to = fingers.map(function (f) { return nums(f.getAttribute('d')); });
    return { proj: proj, fingers: fingers, from: from, to: to, snip: g.getAttribute('data-pose') === 'snip' };
  });

  function set(h, k) {
    h.fingers.forEach(function (f, i) {
      var a = h.from[i], b = h.to[i];
      f.setAttribute('d', path(a.map(function (v, j) { return Math.round((v + (b[j] - v) * k) * 10) / 10; })));
    });
  }

  function play(h) {
    var start = null, ms = 820;
    function step(now) {
      if (start === null) start = now;
      var t = Math.min(1, (now - start) / ms);
      set(h, ease(t));
      if (t < 1) requestAnimationFrame(step); else { h.proj.classList.remove('wait'); if (h.snip) snip(h); }
    }
    requestAnimationFrame(step);
  }

  // Ed's: once the two fingers are blades, they close and open one time.
  function snip(h) {
    var start = null, ms = 460, m = h.to[2], i = h.to[3], mx = (m[4] + i[4]) / 2;
    function step(now) {
      if (start === null) start = now;
      var t = Math.min(1, (now - start) / ms), k = Math.sin(Math.PI * t) * 0.8;
      h.fingers[2].setAttribute('d', path([m[0], m[1], m[2], m[3], Math.round(m[4] + (mx + 14 - m[4]) * k), m[5]]));
      h.fingers[3].setAttribute('d', path([i[0], i[1], i[2], i[3], Math.round(i[4] + (mx - 14 - i[4]) * k), i[5]]));
      if (t < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  var seen = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      seen.unobserve(e.target);
      var h = hands[projects.indexOf(e.target.closest('.proj'))];
      if (h) play(h);
    });
  }, { threshold: 0.35 });

  hands.forEach(function (h) {
    if (!h) return;
    var fig = h.proj.querySelector('.proj__fig');
    var r = fig.getBoundingClientRect();
    if (r.top < window.innerHeight * 0.6 && r.bottom > 0) return; // already in view: leave it posed
    set(h, 0);
    h.proj.classList.add('wait');
    seen.observe(fig);
  });
})();
