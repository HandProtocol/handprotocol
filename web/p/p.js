// The hand of cards: one project open at a time. Without this script every project shows, stacked.
(function () {
  'use strict';
  const hand = document.querySelector('.hand');
  const stage = document.querySelector('.stage');
  const cards = [...hand.children];
  const projects = [...stage.children];
  const ticks = [...document.querySelectorAll('.ticks i')];
  const status = document.querySelector('.controls [role=status]');
  const cycle = document.querySelector('.cycle');
  const nav = document.getElementById('nav');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const count = cards.length;
  const half = Math.floor(count / 2);
  const wrap = (n) => ((n % count) + count) % count;
  let now = half;
  let playing = false;

  function show(n, dir) {
    stage.style.setProperty('--dir', dir || (n < now ? -1 : 1));
    stage.classList.toggle('moved', n !== now || stage.classList.contains('moved'));
    now = n;
    cards.forEach((card, i) => {
      const o = wrap(i - n + half) - half; // place around the picked card, for the phone layout
      card.style.setProperty('--o', o);
      card.style.setProperty('--z', 10 - Math.abs(i - n));
      card.style.setProperty('--zo', 10 - Math.abs(o)); // on phones the cards wrap round, so stack them by where they sit
      card.classList.toggle('far', Math.abs(o) > 2); // phones show the picked card and two each side
      card.classList.toggle('on', i === n);
      if (i === n) card.firstElementChild.setAttribute('aria-current', 'true');
      else card.firstElementChild.removeAttribute('aria-current');
      projects[i].classList.toggle('on', i === n);
      ticks[i].classList.toggle('on', i === n);
    });
  }

  function play(on) {
    playing = on;
    cycle.firstChild.data = on ? 'Pause' : 'Play';
  }

  // Someone chose this project: the cards stop taking turns for good.
  function pick(n, dir) {
    play(false);
    show(n, dir);
    history.replaceState(null, '', '#' + projects[n].id);
    status.textContent = cards[n].textContent + ', ' + (n + 1) + ' of ' + count;
  }
  const move = (d) => pick(wrap(now + d), d);

  cards.forEach((card, i) => card.firstElementChild.addEventListener('click', (e) => {
    e.preventDefault();
    pick(i);
    const head = projects[i].querySelector('h2').getBoundingClientRect();
    if (head.bottom > innerHeight) {
      projects[i].scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth' });
      // A key press (not a tap or a mouse click) moved the page off the card: take focus to the project it opened.
      if (!e.detail) {
        const name = projects[i].querySelector('h2');
        name.tabIndex = -1;
        name.focus({ preventScroll: true });
      }
    }
  }));
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => move(+b.dataset.go)));
  document.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!d || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest('input,textarea,select,[contenteditable]')) return;
    if (stage.getBoundingClientRect().bottom < 0) return;
    e.preventDefault();
    move(d);
    if (hand.contains(document.activeElement)) cards[now].firstElementChild.focus({ preventScroll: true });
  });

  // Swipe the hand or the project itself.
  [hand, stage].forEach((el) => {
    let x, y;
    el.addEventListener('touchstart', (e) => { x = e.touches.length === 1 ? e.touches[0].clientX : null; y = e.touches[0].clientY; }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (x === null) return;
      const dx = e.changedTouches[0].clientX - x;
      const dy = e.changedTouches[0].clientY - y;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1);
    }, { passive: true });
  });

  // The cards take turns every 3 seconds until anyone does anything but look.
  cycle.addEventListener('click', () => play(!playing));
  ['pointerdown', 'keydown', 'wheel'].forEach((type) => document.addEventListener(type, (e) => {
    if (!e.target.closest || !e.target.closest('.cycle')) play(false);
  }, { passive: true }));
  document.addEventListener('focusin', (e) => { if (e.target !== cycle) play(false); });
  setInterval(() => {
    if (playing && !document.hidden && !hand.matches(':hover') && !stage.matches(':hover')) show(wrap(now + 1), 1);
  }, 3000);

  const onScroll = () => {
    nav.classList.toggle('nav--scrolled', scrollY > 80);
    if (scrollY > 80) play(false);
  };
  addEventListener('scroll', onScroll, { passive: true });

  // /p/#kohsi opens on that card.
  const linked = () => projects.findIndex((p) => p.id === location.hash.slice(1));
  addEventListener('hashchange', () => { if (linked() >= 0) { play(false); show(linked()); } });
  show(linked() < 0 ? half : linked());
  play(linked() < 0 && !still.matches);
  onScroll();
})();
