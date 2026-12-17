document.addEventListener('DOMContentLoaded', () => {

  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        revealObserver.unobserve(entry.target);
      }
    });
  }, {
    threshold: 0.1,
    rootMargin: '0px 0px -40px 0px'
  });

  document.querySelectorAll('.reveal').forEach((el) => revealObserver.observe(el));

  const nav = document.getElementById('nav');

  function updateNav() {
    if (window.scrollY > 80) nav.classList.add('nav--scrolled');
    else nav.classList.remove('nav--scrolled');
  }

  window.addEventListener('scroll', updateNav, { passive: true });
  updateNav();

  const navToggle = document.getElementById('navToggle');
  const navLinks = document.getElementById('navLinks');

  if (navToggle && navLinks) {
    function closeNav() {
      if (!navLinks.classList.contains('active')) return;
      navLinks.classList.remove('active');
      navToggle.setAttribute('aria-expanded', 'false');
    }

    navToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = navLinks.classList.toggle('active');
      navToggle.setAttribute('aria-expanded', String(isOpen));
      if (isOpen) nav.classList.add('nav--scrolled');
    });

    navLinks.querySelectorAll('.nav__link').forEach((link) => {
      link.addEventListener('click', closeNav);
    });

    // The links come before the button in the page, so Tab from the open button
    // goes to the first link, and Shift+Tab from the first link comes back.
    const firstLink = navLinks.querySelector('.nav__link');
    navToggle.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.shiftKey || !navLinks.classList.contains('active') || !firstLink) return;
      e.preventDefault();
      firstLink.focus();
    });
    if (firstLink) {
      firstLink.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab' || !e.shiftKey || !navLinks.classList.contains('active')) return;
        e.preventDefault();
        navToggle.focus();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && navLinks.classList.contains('active')) {
        closeNav();
        navToggle.focus();
      }
    });

    document.addEventListener('click', (e) => {
      if (!navLinks.classList.contains('active')) return;
      if (nav.contains(e.target)) return;
      closeNav();
    });

    // Wider than the phone layout the links sit in the bar and the button is
    // hidden. A menu left open (a tablet turned on its side, a window made
    // wider) is closed then, so the Tab handling above does not linger:
    // Shift+Tab on the first link would aim at a button that is not there.
    window.addEventListener('resize', () => {
      if (navLinks.classList.contains('active') && !navToggle.getClientRects().length) closeNav();
    });
  }

  const sameRefLinks = Array.from(navLinks ? navLinks.querySelectorAll('a[href^="#"]') : []);
  if (sameRefLinks.length) {
    const linkBySectionId = new Map();
    sameRefLinks.forEach((a) => {
      const id = a.getAttribute('href').slice(1);
      if (id) linkBySectionId.set(id, a);
    });

    // "Approach" link points at #problem but the section continues through #solution.
    const approachLink = linkBySectionId.get('problem');
    if (approachLink) linkBySectionId.set('solution', approachLink);

    const targets = Array.from(linkBySectionId.keys())
      .map((id) => document.getElementById(id))
      .filter(Boolean);

    const visible = new Set();
    const spyObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) visible.add(entry.target.id);
        else visible.delete(entry.target.id);
      });

      let activeId = null;
      targets.forEach((t) => {
        if (visible.has(t.id)) activeId = t.id;
      });
      const activeLink = activeId ? linkBySectionId.get(activeId) : null;
      sameRefLinks.forEach((a) => {
        a.classList.toggle('nav__link--active', a === activeLink);
        // The same "you are here" for screen readers as the highlight gives the eye.
        if (a === activeLink) a.setAttribute('aria-current', 'location');
        else a.removeAttribute('aria-current');
      });
    }, {
      rootMargin: '-30% 0px -55% 0px',
      threshold: 0
    });

    targets.forEach((t) => spyObserver.observe(t));
  }

  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener('click', (e) => {
      const href = anchor.getAttribute('href');
      if (href === '#' || href.length < 2) return;
      const target = document.querySelector(href);
      if (!target) return;
      e.preventDefault();
      const navHeight = nav.offsetHeight;
      const targetPosition = target.getBoundingClientRect().top + window.scrollY - navHeight - 16;
      window.scrollTo({ top: targetPosition, behavior: 'smooth' });
    });
  });

  // Arriving with a #hash (a shared /#contact link, or "Get in touch" on another page).
  // The browser's own jump runs as a smooth scroll whose end point is fixed before the
  // web font swaps in; the font makes every section taller, so the scroll stops short.
  // Jump again, without animation, each time the layout settles, until the visitor
  // scrolls on their own. Back/forward and reload keep the browser's restored position.
  (function settleHashArrival() {
    let id = '';
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (_) { return; }
    const target = id && document.getElementById(id);
    if (!target) return;
    const navEntry = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (navEntry && (navEntry.type === 'back_forward' || navEntry.type === 'reload')) return;

    const root = document.documentElement;
    let done = false;
    let resizeObserver = null;
    const stopEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    const finish = () => {
      if (done) return;
      done = true;
      stopEvents.forEach((ev) => window.removeEventListener(ev, finish, true));
      if (resizeObserver) resizeObserver.disconnect();
    };
    stopEvents.forEach((ev) => window.addEventListener(ev, finish, { capture: true, passive: true }));

    const aim = () => {
      if (done) return;
      const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || (nav ? nav.offsetHeight + 16 : 0);
      const top = Math.max(0, Math.round(target.getBoundingClientRect().top + window.scrollY - margin));
      const prev = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      window.scrollTo(0, top);
      root.style.scrollBehavior = prev;
    };

    if ('ResizeObserver' in window) {
      resizeObserver = new ResizeObserver(aim);
      resizeObserver.observe(document.body);
    }
    aim();
    const loaded = document.readyState === 'complete'
      ? Promise.resolve()
      : new Promise((ok) => window.addEventListener('load', ok, { once: true }));
    const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    Promise.all([loaded, fontsReady.catch(() => {})]).then(() => {
      aim();
      setTimeout(() => { aim(); finish(); }, 1500);
    });
    setTimeout(finish, 15000);
  })();

  const tabs = Array.from(document.querySelectorAll('.serve__tab'));
  const panels = Array.from(document.querySelectorAll('.serve__panel'));

  function activateTab(tab) {
    const targetId = tab.dataset.tab;
    tabs.forEach((t) => {
      const active = t === tab;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
      t.setAttribute('tabindex', active ? '0' : '-1');
    });
    panels.forEach((p) => {
      const active = p.id === `panel-${targetId}`;
      p.classList.toggle('active', active);
      p.hidden = !active;
      if (active) {
        const innerReveal = p.querySelector('.reveal');
        if (innerReveal) innerReveal.classList.add('visible');
      }
    });
  }

  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => {
      activateTab(tab);
      tab.focus();
    });
    tab.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight') next = tabs[(idx + 1) % tabs.length];
      else if (e.key === 'ArrowLeft') next = tabs[(idx - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') next = tabs[0];
      else if (e.key === 'End') next = tabs[tabs.length - 1];
      if (next) {
        e.preventDefault();
        activateTab(next);
        next.focus();
      }
    });
  });

  const counterObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        const el = entry.target;
        const target = parseInt(el.dataset.count, 10);
        counterObserver.unobserve(el);
        if (isNaN(target) || target <= 5) return;

        const suffix = el.dataset.countSuffix || '';
        let current = 0;
        const duration = 1200;
        const step = target / (duration / 16);

        function tick() {
          current += step;
          if (current >= target) {
            el.textContent = target + suffix;
            return;
          }
          el.textContent = Math.floor(current) + suffix;
          requestAnimationFrame(tick);
        }
        tick();
      }
    });
  }, { threshold: 0.5 });

  document.querySelectorAll('[data-count]').forEach((c) => counterObserver.observe(c));

  const subscribeForm = document.getElementById('subscribeForm');
  if (subscribeForm) {
    const submitBtn = document.getElementById('subscribeSubmit');
    const feedback = document.getElementById('subscribeFeedback');
    const emailInput = document.getElementById('sc-email');
    const nameInput = document.getElementById('sc-name');
    const emailErr = document.getElementById('sc-email-err');
    const nameErr = document.getElementById('sc-name-err');
    const audienceErr = document.getElementById('sc-audience-err');
    const honeypot = document.getElementById('sc-website');
    const messageInput = document.getElementById('sc-message');
    const messageErr = document.getElementById('sc-message-err');
    const submitLabel = submitBtn.querySelector('.stay-close__submit-label');
    const optinWrap = document.getElementById('sc-optin-wrap');
    const optinInput = document.getElementById('sc-optin');

    // The button says what will happen: a note gets sent, or you join the list.
    // With a note, an unticked "also send me updates" box appears: a note on
    // its own doesn't put anyone on the list.
    function syncSubmitLabel() {
      const hasNote = messageInput && messageInput.value.trim().length > 0;
      submitLabel.textContent = hasNote ? 'Send note' : 'Join the list';
      if (optinWrap) optinWrap.hidden = !hasNote;
    }
    if (messageInput) messageInput.addEventListener('input', syncSubmitLabel);

    // One next step after success, matching the confirmation email.
    const NEXT_STEP = {
      business: { href: '/reciprocates/', label: 'Tell us more about your work' },
      contributor: { href: '#tiers', label: 'See the ways to give' },
      builder: { href: 'https://discord.handprotocol.org', label: 'Come say hi in the HAND Discord' },
      curious: { href: '/academy/', label: 'Start the free AI course' }
    };
    function nextStepHtml(audienceValue) {
      const step = NEXT_STEP[audienceValue] || NEXT_STEP.curious;
      return `<p class="stay-close__next"><span>While you're here:</span> <a href="${step.href}">${step.label} &rarr;</a></p>`;
    }

    function setFeedback(state, html) {
      feedback.dataset.state = state || '';
      feedback.innerHTML = html || '';
    }

    // On a short phone screen the message sits below the button: bring it in.
    function revealFeedback() {
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      feedback.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    }

    function clearErrors() {
      emailErr.textContent = '';
      nameErr.textContent = '';
      audienceErr.textContent = '';
      if (messageErr) messageErr.textContent = '';
      if (messageInput) messageInput.removeAttribute('aria-invalid');
      emailInput.removeAttribute('aria-invalid');
      nameInput.removeAttribute('aria-invalid');
    }

    function setSubmitting(isSubmitting) {
      subscribeForm.classList.toggle('is-submitting', isSubmitting);
      submitBtn.disabled = isSubmitting;
      submitBtn.setAttribute('aria-busy', String(isSubmitting));
    }

    subscribeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearErrors();
      setFeedback('', '');

      const email = emailInput.value.trim();
      const name = nameInput.value.trim();
      const audience = subscribeForm.querySelector('input[name="audience"]:checked');
      const message = messageInput ? messageInput.value.trim() : '';

      let hasError = false;
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        emailErr.textContent = 'Please enter a valid email.';
        emailInput.setAttribute('aria-invalid', 'true');
        hasError = true;
      }
      if (!name) {
        nameErr.textContent = 'Please tell us what to call you.';
        nameInput.setAttribute('aria-invalid', 'true');
        hasError = true;
      }
      if (!audience) {
        audienceErr.textContent = 'Pick the one that fits best.';
        hasError = true;
      }
      if (message.length > 1000) {
        messageErr.textContent = 'A bit shorter, please. Under 1000 characters.';
        messageInput.setAttribute('aria-invalid', 'true');
        hasError = true;
      }

      if (hasError) {
        const firstInvalid = subscribeForm.querySelector('[aria-invalid="true"]')
          || (audience ? null : subscribeForm.querySelector('input[name="audience"]'));
        if (firstInvalid) firstInvalid.focus();
        return;
      }

      setSubmitting(true);
      setFeedback('loading', '<p class="stay-close__msg">Sending&hellip;</p>');

      try {
        const res = await fetch('/.netlify/functions/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            name,
            audience: audience.value,
            message,
            subscribe: message ? Boolean(optinInput && optinInput.checked) : true,
            website: honeypot ? honeypot.value : ''
          })
        });
        const data = await res.json().catch(() => ({}));
        const inbox = data.receipt ? ' A confirmation is on its way to your inbox.' : '';
        const next = nextStepHtml(audience.value);

        if (res.ok && data.note) {
          subscribeForm.reset();
          syncSubmitLabel();
          const listLine = data.list === 'added' ? " You're on the list for updates too." : '';
          setFeedback('success', `<p class="stay-close__msg stay-close__msg--success">Got it. Your note is with a real person at HAND, and we'll write back within five business days.${inbox}${listLine}</p>${next}`);
          revealFeedback();
        } else if (res.ok && data.status === 'subscribed') {
          subscribeForm.reset();
          syncSubmitLabel();
          setFeedback('success', `<p class="stay-close__msg stay-close__msg--success">You're on the list.${inbox || " We'll be in touch when there's something worth saying."}</p>${next}`);
          revealFeedback();
        } else if (res.ok && data.status === 'already_subscribed') {
          setFeedback('info', `<p class="stay-close__msg stay-close__msg--info">You're already on the list. Thanks for staying close. Want to say something? Add a note above and send it.</p>`);
          revealFeedback();
        } else if (res.status === 422 && data.field) {
          setFeedback('', '');
          if (data.field === 'email') {
            emailErr.textContent = data.message || 'That email looks off.';
            emailInput.setAttribute('aria-invalid', 'true');
            emailInput.focus();
          } else if (data.field === 'name') {
            nameErr.textContent = data.message || 'Please check your name.';
            nameInput.setAttribute('aria-invalid', 'true');
            nameInput.focus();
          } else if (data.field === 'audience') {
            audienceErr.textContent = data.message || 'Pick the one that fits best.';
            const firstRadio = subscribeForm.querySelector('input[name="audience"]');
            if (firstRadio) firstRadio.focus();
          } else if (data.field === 'message' && messageErr) {
            messageErr.textContent = data.message || 'Please shorten your note.';
            messageInput.setAttribute('aria-invalid', 'true');
            messageInput.focus();
          } else {
            setFeedback('error', '<p class="stay-close__msg stay-close__msg--error">Please check the form and try again.</p>');
          }
        } else if (res.status === 429) {
          setFeedback('error', '<p class="stay-close__msg stay-close__msg--error">Too many tries from this connection. Wait a few minutes and try again, or email <a href="mailto:hand@handprotocol.org">hand@handprotocol.org</a>.</p>');
          revealFeedback();
        } else if (message) {
          // The note didn't reach anyone. It's still in the box above.
          setFeedback('error', '<p class="stay-close__msg stay-close__msg--error">We couldn&rsquo;t send your note just now. Your text is still above: try again in a few minutes, or email it to <a href="mailto:hand@handprotocol.org">hand@handprotocol.org</a>.</p>');
          revealFeedback();
        } else {
          setFeedback('error', `<p class="stay-close__msg stay-close__msg--error">Something went sideways on our end. Email <a href="mailto:hand@handprotocol.org">hand@handprotocol.org</a> and we'll add you manually.</p>`);
          revealFeedback();
        }
      } catch (err) {
        setFeedback('error', `<p class="stay-close__msg stay-close__msg--error">Couldn't reach the server. Check your connection and try again, or email <a href="mailto:hand@handprotocol.org">hand@handprotocol.org</a>.</p>`);
      } finally {
        setSubmitting(false);
      }
    });
  }

  document.querySelectorAll('.crypto-address__copy').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy;
      if (!text) return;
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
        document.body.removeChild(ta);
      }
      const label = btn.querySelector('.crypto-address__copy-label');
      if (ok) {
        btn.classList.add('copied');
        if (label) {
          const prev = label.textContent;
          label.textContent = 'Copied';
          setTimeout(() => {
            label.textContent = prev;
            btn.classList.remove('copied');
          }, 1800);
        }
      } else if (label) {
        label.textContent = 'Press Ctrl+C';
        setTimeout(() => { label.textContent = 'Copy'; }, 1800);
      }
    });
  });

});
