// HAND Protocol: phone menu for the Discovery-style pages (below 1024px).
// Same behaviour as the homepage menu in foundation-campaign/main.js.
(function () {
  'use strict';

  var nav = document.querySelector('nav.nav');
  var navToggle = document.getElementById('navToggle');
  var navLinks = document.getElementById('navLinks');
  if (!nav || !navToggle || !navLinks) return;

  function isOpen() {
    return navLinks.classList.contains('active');
  }

  function closeNav() {
    if (!isOpen()) return;
    navLinks.classList.remove('active');
    navToggle.setAttribute('aria-expanded', 'false');
  }

  navToggle.addEventListener('click', function (e) {
    e.stopPropagation();
    var open = navLinks.classList.toggle('active');
    navToggle.setAttribute('aria-expanded', String(open));
  });

  navLinks.querySelectorAll('.nav__link').forEach(function (link) {
    link.addEventListener('click', closeNav);
  });

  // The links come before the button in the page, so Tab from the open button
  // goes to the first link, and Shift+Tab from the first link comes back.
  var firstLink = navLinks.querySelector('.nav__link');
  navToggle.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab' || e.shiftKey || !isOpen() || !firstLink) return;
    e.preventDefault();
    firstLink.focus();
  });
  if (firstLink) {
    firstLink.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab' || !e.shiftKey || !isOpen()) return;
      e.preventDefault();
      navToggle.focus();
    });
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && isOpen()) {
      closeNav();
      navToggle.focus();
    }
  });

  document.addEventListener('click', function (e) {
    if (!isOpen()) return;
    if (nav.contains(e.target)) return;
    closeNav();
  });

  // At desktop width the links sit in the bar again: keep the button's state true.
  var wide = window.matchMedia('(min-width: 1024px)');
  var onWide = function (m) { if (m.matches) closeNav(); };
  if (wide.addEventListener) wide.addEventListener('change', onWide);
  else if (wide.addListener) wide.addListener(onWide);
})();
