/* apply.handprotocol.org: multi-step application.
   Without JS the form is one plain page that posts to the function and
   lands on /apply/thanks/. With JS it becomes four steps with a progress bar,
   checks each step before moving on, keeps a draft in this tab, and posts JSON. */
(function () {
  'use strict';

  var form = document.getElementById('applyForm');
  if (!form) return;

  var steps = Array.prototype.slice.call(form.querySelectorAll('.step'));
  var fill = document.getElementById('progressFill');
  var progressText = document.getElementById('progressText');
  var backBtn = document.getElementById('backBtn');
  var nextBtn = document.getElementById('nextBtn');
  var submitBtn = document.getElementById('submitBtn');
  var formError = document.getElementById('formError');
  var DRAFT_KEY = 'hand-apply-draft-v1';
  var current = 0;

  document.getElementById('started_at').value = String(Date.now());

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  // Field rules for each step: [name, message, test(value, form)]
  var RULES = {
    1: [
      ['name', 'What should we call you?', function (v) { return v.trim().length > 0; }],
      ['email', 'Please enter an email we can reach you at.', function (v) { return EMAIL_RE.test(v.trim()); }],
      ['phone', "That phone number looks off. Digits only is fine, or leave it blank.", function (v) { return !v.trim() || /^[0-9+().\-\s]{7,40}$/.test(v.trim()); }]
    ],
    2: [
      ['business', 'What is it called?', function (v) { return v.trim().length > 0; }],
      ['org_type', 'Pick the closest match.', function (v) { return !!v; }],
      ['location', 'Which city or neighborhood are you in?', function (v) { return v.trim().length > 0; }]
    ],
    3: [
      ['story', 'Tell us a little more, a sentence or two is plenty.', function (v) { return v.trim().length >= 15; }],
      ['budget', 'Pick one. "Can\'t pay right now" is a fine answer.', function (v) { return !!v; }],
      ['timeline', 'Pick one.', function (v) { return !!v; }]
    ],
    4: [
      ['consent', 'We need your OK to contact you about this application.', function (v, f) { return f.elements.consent.checked; }]
    ]
  };

  function valueOf(name) {
    var el = form.elements[name];
    if (!el) return '';
    if (el instanceof RadioNodeList) return el.value || '';
    return el.value || '';
  }

  function targetFor(name) {
    // The element that gets aria-invalid and focus.
    var el = form.elements[name];
    if (el instanceof RadioNodeList) return el[0].closest('fieldset');
    return el;
  }

  function setError(name, message) {
    var errEl = document.getElementById(name + '-err');
    var target = targetFor(name);
    if (errEl) errEl.textContent = message || '';
    if (!target) return;
    if (message) {
      target.setAttribute('aria-invalid', 'true');
      if (errEl && target.tagName !== 'FIELDSET') target.setAttribute('aria-describedby', errEl.id);
    } else {
      target.removeAttribute('aria-invalid');
    }
  }

  function checkStep(n) {
    var first = null;
    (RULES[n] || []).forEach(function (rule) {
      var ok = rule[2](valueOf(rule[0]), form);
      setError(rule[0], ok ? '' : rule[1]);
      if (!ok && !first) first = rule[0];
    });
    if (first) {
      var t = targetFor(first);
      var focusable = t && t.tagName === 'FIELDSET' ? t.querySelector('input') : t;
      if (focusable) focusable.focus();
    }
    return !first;
  }

  function show(index, direction) {
    current = index;
    steps.forEach(function (s, i) {
      s.classList.toggle('is-active', i === index);
      s.classList.toggle('is-back', i === index && direction < 0);
    });
    var step = steps[index];
    var total = steps.length;
    fill.style.width = ((index + 1) / total * 100) + '%';
    progressText.textContent = 'Step ' + (index + 1) + ' of ' + total + ': ' + step.getAttribute('data-title');
    backBtn.hidden = index === 0;
    nextBtn.hidden = index === total - 1;
    submitBtn.hidden = index !== total - 1;
    formError.textContent = '';
  }

  function focusStepHeading() {
    var legend = steps[current].querySelector('legend');
    legend.setAttribute('tabindex', '-1');
    legend.focus({ preventScroll: true });
    var top = form.getBoundingClientRect().top + window.scrollY - 80;
    if (window.scrollY > top) window.scrollTo({ top: top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  nextBtn.addEventListener('click', function () {
    if (!checkStep(current + 1)) return;
    show(current + 1, 1);
    focusStepHeading();
  });
  backBtn.addEventListener('click', function () {
    show(current - 1, -1);
    focusStepHeading();
  });

  // Enter in a text input moves forward instead of submitting early.
  form.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox' && current < steps.length - 1) {
      e.preventDefault();
      nextBtn.click();
    }
  });

  // Clear a field's error as soon as it is fixed.
  form.addEventListener('input', function (e) {
    var name = e.target.name;
    if (!name) return;
    var target = targetFor(name);
    if (target && target.getAttribute('aria-invalid') === 'true') {
      (RULES[current + 1] || []).forEach(function (rule) {
        if (rule[0] === name && rule[2](valueOf(name), form)) setError(name, '');
      });
    }
    saveDraft();
  });

  // ---- draft in sessionStorage (this tab only; cleared on success) ----
  var DRAFT_FIELDS = ['name', 'email', 'phone', 'business', 'org_type', 'location', 'link', 'story', 'budget', 'timeline', 'heard', 'note'];
  function saveDraft() {
    try {
      var d = {};
      DRAFT_FIELDS.forEach(function (n) { d[n] = valueOf(n); });
      d.needs = Array.prototype.slice.call(form.querySelectorAll('input[name="needs"]:checked')).map(function (c) { return c.value; });
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch (_) { /* storage off: fine */ }
  }
  function loadDraft() {
    try {
      var d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
      if (!d) return;
      DRAFT_FIELDS.forEach(function (n) {
        var el = form.elements[n];
        if (!el || !d[n]) return;
        if (el instanceof RadioNodeList) {
          Array.prototype.forEach.call(el, function (r) { r.checked = r.value === d[n]; });
        } else {
          el.value = d[n];
        }
      });
      (d.needs || []).forEach(function (v) {
        var c = form.querySelector('input[name="needs"][value="' + v + '"]');
        if (c) c.checked = true;
      });
    } catch (_) { /* ignore a bad draft */ }
  }

  // ---- submit ----
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (current !== steps.length - 1) { nextBtn.click(); return; }
    for (var n = 1; n <= steps.length; n++) {
      if (!checkStep(n)) {
        if (n - 1 !== current) { show(n - 1, -1); checkStep(n); }
        return;
      }
    }

    var fd = new FormData(form);
    var payload = {};
    fd.forEach(function (v, k) {
      if (k === 'needs') (payload.needs = payload.needs || []).push(v);
      else payload[k] = v;
    });
    payload.consent = form.elements.consent.checked;

    submitBtn.disabled = true;
    backBtn.disabled = true;
    var label = submitBtn.textContent;
    submitBtn.textContent = 'Sending…';
    formError.textContent = '';

    fetch(form.action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { res: res, data: data }; });
    }).then(function (r) {
      if (r.res.ok) {
        try {
          sessionStorage.removeItem(DRAFT_KEY);
          sessionStorage.setItem('hand-apply-name', String(payload.name || '').split(' ')[0]);
        } catch (_) {}
        window.location.href = '/apply/thanks/';
        return;
      }
      if (r.res.status === 422 && r.data.errors) {
        var firstStep = null;
        r.data.errors.forEach(function (err) {
          setError(err.field, err.message);
          for (var s = 1; s <= steps.length; s++) {
            (RULES[s] || []).forEach(function (rule) {
              if (rule[0] === err.field && (firstStep === null || s < firstStep)) firstStep = s;
            });
          }
        });
        if (firstStep !== null && firstStep - 1 !== current) show(firstStep - 1, -1);
        formError.textContent = 'A few answers need a look.';
      } else {
        formError.textContent = r.data.error || 'Something went wrong on our side. Please try again, or email hand@handprotocol.org.';
      }
      throw null;
    }).catch(function (err) {
      if (err !== null && !formError.textContent) {
        formError.textContent = 'Could not reach us. Check your connection and try again, or email hand@handprotocol.org.';
      }
      submitBtn.disabled = false;
      backBtn.disabled = false;
      submitBtn.textContent = label;
    });
  });

  loadDraft();
  show(0, 1);
})();
