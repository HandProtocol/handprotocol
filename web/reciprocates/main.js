/* HAND Protocol — Reciprocates intake
   Variant tabs + intake form submission + reveal animations.
   Mirrors the patterns proven in foundation-campaign/main.js
   so behavior is consistent across surfaces.
*/

document.addEventListener('DOMContentLoaded', () => {

  /* ---- Scroll reveal ---- */
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.1, rootMargin: '0px 0px -40px 0px' });

  document.querySelectorAll('.reveal').forEach((el) => revealObserver.observe(el));

  /* ---- Mobile nav toggle ---- */
  const nav = document.getElementById('nav');
  const navToggle = document.getElementById('navToggle');
  const navLinks = document.getElementById('navLinks');

  if (navToggle && navLinks) {
    // Same behaviour as the homepage menu (foundation-campaign/main.js).
    const isOpen = () => navLinks.classList.contains('active');
    const closeNav = () => {
      if (!isOpen()) return;
      navLinks.classList.remove('active');
      navToggle.setAttribute('aria-expanded', 'false');
    };
    navToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = navLinks.classList.toggle('active');
      navToggle.setAttribute('aria-expanded', String(open));
    });
    navLinks.querySelectorAll('.nav__link').forEach((link) => {
      link.addEventListener('click', closeNav);
    });
    // The links come before the button in the page, so Tab from the open button
    // goes to the first link, and Shift+Tab from the first link comes back.
    const firstLink = navLinks.querySelector('.nav__link');
    navToggle.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.shiftKey || !isOpen() || !firstLink) return;
      e.preventDefault();
      firstLink.focus();
    });
    if (firstLink) {
      firstLink.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab' || !e.shiftKey || !isOpen()) return;
        e.preventDefault();
        navToggle.focus();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) {
        closeNav();
        navToggle.focus();
      }
    });
    document.addEventListener('click', (e) => {
      if (!isOpen() || (nav && nav.contains(e.target))) return;
      closeNav();
    });
    // Wider than the phone layout the button is hidden: close a menu left open,
    // so Shift+Tab on the first link does not aim at a button that is not there.
    window.addEventListener('resize', () => {
      if (isOpen() && !navToggle.getClientRects().length) closeNav();
    });
  }

  /* ---- Smooth scroll with nav offset ---- */
  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener('click', (e) => {
      const href = anchor.getAttribute('href');
      if (href === '#' || href.length < 2) return;
      const targetSelector = href.startsWith('#') ? href : `#${href}`;
      // Variant-link anchors are handled below; let them through to scroll AND switch variant
      const target = document.querySelector(targetSelector);
      if (!target) return;
      e.preventDefault();
      const offset = (nav?.offsetHeight || 0) + 16;
      const top = target.getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo({ top, behavior: 'smooth' });
    });
  });

  /* ---- Variant tabs ---- */
  const VARIANTS = ['business', 'local_business', 'grassroots'];
  const VARIANT_GROUP_LABELS = {
    business: 'About the business',
    local_business: 'About the business',
    grassroots: 'About the organization'
  };

  const tabs = Array.from(document.querySelectorAll('.intake-tab'));
  const panels = Array.from(document.querySelectorAll('.intake-variant'));
  const variantLegend = document.querySelector('[data-variant-text]');

  function setVariantInputsEnabled(variant, enabled) {
    document.querySelectorAll(`[data-variant-input="${variant}"]`).forEach((input) => {
      input.disabled = !enabled;
    });
  }

  function activateVariant(variant, { focusTab = false, updateHash = true } = {}) {
    if (!VARIANTS.includes(variant)) return;

    tabs.forEach((t) => {
      const active = t.dataset.variant === variant;
      t.setAttribute('aria-selected', String(active));
      t.setAttribute('tabindex', active ? '0' : '-1');
      if (active && focusTab) t.focus();
    });

    panels.forEach((p) => {
      const active = p.dataset.variant === variant;
      p.hidden = !active;
    });

    // Only the active variant's inputs are enabled — keeps non-visible fields
    // out of the submission payload, and avoids native validation on hidden fields.
    VARIANTS.forEach((v) => setVariantInputsEnabled(v, v === variant));

    if (variantLegend) {
      variantLegend.textContent = VARIANT_GROUP_LABELS[variant] || 'About the work';
    }

    if (updateHash && history && typeof history.replaceState === 'function') {
      const newHash = `#${variant}`;
      if (window.location.hash !== newHash) {
        history.replaceState(null, '', newHash);
      }
    }
  }

  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => {
      activateVariant(tab.dataset.variant, { focusTab: true });
    });
    tab.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight') next = tabs[(idx + 1) % tabs.length];
      else if (e.key === 'ArrowLeft') next = tabs[(idx - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') next = tabs[0];
      else if (e.key === 'End') next = tabs[tabs.length - 1];
      if (next) {
        e.preventDefault();
        activateVariant(next.dataset.variant, { focusTab: true });
      }
    });
  });

  // "This is me" cards switch variant + scroll to intake
  document.querySelectorAll('[data-variant-link]').forEach((link) => {
    link.addEventListener('click', (e) => {
      const variant = link.dataset.variantLink;
      if (!VARIANTS.includes(variant)) return;
      e.preventDefault();
      activateVariant(variant);
      const intake = document.getElementById('intake');
      if (intake) {
        const offset = (nav?.offsetHeight || 0) + 16;
        const top = intake.getBoundingClientRect().top + window.scrollY - offset;
        window.scrollTo({ top, behavior: 'smooth' });
      }
    });
  });

  // Initial variant from URL hash, default to business
  const initialHash = (window.location.hash || '').replace('#', '');
  const initialVariant = VARIANTS.includes(initialHash) ? initialHash : 'business';
  activateVariant(initialVariant, { updateHash: false });

  // Arriving on /reciprocates/#local_business etc. (the homepage's per-path
  // "Start here" links): the tab is picked, now bring the form into view.
  if (VARIANTS.includes(initialHash)) {
    const scrollToIntake = () => {
      const intake = document.getElementById('intake');
      if (!intake) return;
      const offset = (nav?.offsetHeight || 0) + 16;
      const top = intake.getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo({ top, behavior: 'auto' });
    };
    if (document.readyState === 'complete') requestAnimationFrame(scrollToIntake);
    else window.addEventListener('load', () => requestAnimationFrame(scrollToIntake), { once: true });
  }

  /* ---- Character counter for the story textarea ---- */
  const story = document.getElementById('i-story');
  const storyCount = document.getElementById('i-story-count');
  if (story && storyCount) {
    const update = () => { storyCount.textContent = String(story.value.length); };
    story.addEventListener('input', update);
    update();
  }

  /* ---- Intake form submission ---- */
  const form = document.getElementById('intakeForm');
  if (!form) return;

  const submitBtn = document.getElementById('intakeSubmit');
  const feedback = document.getElementById('intakeFeedback');
  const successTpl = document.getElementById('intakeSuccessTemplate');
  const intakeCard = form.closest('.intake-card');

  const fields = {
    name: document.getElementById('i-name'),
    email: document.getElementById('i-email'),
    location: document.getElementById('i-location'),
    role: document.getElementById('i-role'),
    story: document.getElementById('i-story'),
    honeypot: document.getElementById('i-website')
  };

  const errs = {
    name: document.getElementById('i-name-err'),
    email: document.getElementById('i-email-err'),
    story: document.getElementById('i-story-err')
  };

  function clearErrors() {
    Object.values(errs).forEach((e) => { if (e) e.textContent = ''; });
    Object.values(fields).forEach((f) => {
      if (f && f.removeAttribute) f.removeAttribute('aria-invalid');
    });
  }

  function setError(field, message) {
    if (errs[field]) errs[field].textContent = message;
    if (fields[field]) fields[field].setAttribute('aria-invalid', 'true');
  }

  function setFeedback(state, html) {
    feedback.dataset.state = state || '';
    feedback.innerHTML = html || '';
  }

  function setSubmitting(isSubmitting) {
    form.classList.toggle('is-submitting', isSubmitting);
    if (submitBtn) {
      submitBtn.disabled = isSubmitting;
      submitBtn.setAttribute('aria-busy', String(isSubmitting));
    }
  }

  // Compute "reply by" date: 5 US business days from now, skipping Sat/Sun.
  function replyByDate(from = new Date()) {
    const d = new Date(from);
    let added = 0;
    while (added < 5) {
      d.setDate(d.getDate() + 1);
      const day = d.getDay();
      if (day !== 0 && day !== 6) added += 1;
    }
    return d;
  }

  function formatReplyDate(d) {
    try {
      return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    } catch (_) {
      return d.toDateString();
    }
  }

  function gatherVariantFields(variant) {
    const out = {};
    document.querySelectorAll(`[data-variant-input="${variant}"]`).forEach((input) => {
      if (input.type === 'radio') {
        if (input.checked) out[input.name] = input.value;
      } else if (input.id) {
        const key = input.id.replace(/^i-/, '');
        if (input.value && input.value.trim().length) {
          out[key] = input.value.trim();
        }
      }
    });
    return out;
  }

  function gatherSignals() {
    return Array.from(form.querySelectorAll('input[name="signals"]:checked')).map((i) => i.value);
  }

  function activeVariant() {
    const tab = document.querySelector('.intake-tab[aria-selected="true"]');
    return tab ? tab.dataset.variant : 'business';
  }

  function showSuccess({ followUp = false, receipt = false } = {}) {
    if (!successTpl || !intakeCard) return;
    const node = successTpl.content.firstElementChild.cloneNode(true);
    const dateEl = node.querySelector('[data-success-date]');
    if (dateEl) dateEl.textContent = formatReplyDate(replyByDate());
    const followEl = node.querySelector('[data-success-followup]');
    if (followEl) followEl.hidden = !followUp;
    const receiptEl = node.querySelector('[data-success-receipt]');
    if (receiptEl) receiptEl.hidden = !receipt;

    // Replace form + tabs with success node
    const tabsEl = intakeCard.querySelector('.intake-tabs');
    if (tabsEl) tabsEl.remove();
    form.replaceWith(node);

    // Scroll the success state into view nicely
    const offset = (nav?.offsetHeight || 0) + 16;
    const top = node.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top, behavior: 'smooth' });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors();
    setFeedback('', '');

    const name = (fields.name?.value || '').trim();
    const email = (fields.email?.value || '').trim();
    const story = (fields.story?.value || '').trim();

    let hasError = false;
    if (!name) { setError('name', 'What should we call you?'); hasError = true; }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('email', 'Please enter an email we can reach you at.');
      hasError = true;
    }
    if (!story || story.length < 20) {
      setError('story', 'Tell us a bit more so we can write a real reply.');
      hasError = true;
    }

    if (hasError) {
      const firstInvalid = form.querySelector('[aria-invalid="true"]');
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    const variant = activeVariant();
    const payload = {
      variant,
      name,
      email,
      location: (fields.location?.value || '').trim(),
      role: (fields.role?.value || '').trim(),
      story,
      signals: gatherSignals(),
      variant_fields: gatherVariantFields(variant),
      website: fields.honeypot ? fields.honeypot.value : ''
    };

    setSubmitting(true);
    setFeedback('loading', '<p class="intake-msg">Sending&hellip;</p>');

    try {
      const res = await fetch('/.netlify/functions/intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && (data.status === 'received' || data.status === 'already_received')) {
        // A repeat sender's note was delivered too: it's a follow-up, not a no-op.
        showSuccess({ followUp: data.status === 'already_received', receipt: data.receipt === true });
        return;
      }

      if (res.status === 429) {
        setFeedback('error', `<p class="intake-msg intake-msg--error">Too many notes from this connection for now. Email <a href="mailto:hand@handprotocol.org?subject=Reaching%20out%20about%20HAND">hand@handprotocol.org</a> and we'll pick up from there.</p>`);
        return;
      }

      if (res.status === 422 && data.field) {
        setError(data.field, data.message || 'Please check this and try again.');
        if (fields[data.field]) fields[data.field].focus();
        setSubmitting(false);
        return;
      }

      setFeedback('error', `<p class="intake-msg intake-msg--error">Something went sideways on our end. Email <a href="mailto:hand@handprotocol.org?subject=Reaching%20out%20about%20HAND">hand@handprotocol.org</a> and we'll pick up from there.</p>`);
    } catch (err) {
      setFeedback('error', `<p class="intake-msg intake-msg--error">Couldn't reach the server. Check your connection and try again, or email <a href="mailto:hand@handprotocol.org?subject=Reaching%20out%20about%20HAND">hand@handprotocol.org</a>.</p>`);
    } finally {
      setSubmitting(false);
    }
  });
});
