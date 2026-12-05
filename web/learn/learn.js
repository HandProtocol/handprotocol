/* HAND Learn — course client.
   Progressive: every lesson is readable logged out; an account adds synced
   progress, pins, and the human-in-the-loop features (stuck alerts, coach
   visibility). Anonymous progress is kept on-device and synced up on signup. */

(function () {
  'use strict';

  var API = '/.netlify/functions/learn-api';
  var STORE_KEY = 'hand_learn_v2';
  // Read once to move a device's v1 store over; never written or deleted, so
  // a rollback to the old client still finds it.
  var V1_STORE_KEY = 'hand_learn_v1';

  // Courses and modules come from /learn/registry.js, built from
  // learn/courses.json (window.HAND_LEARN). Module number is its position.
  function registry() { return window.HAND_LEARN || null; }

  function courseByKey(key) {
    var r = registry();
    if (!r || !key) return null;
    for (var i = 0; i < r.courses.length; i++) {
      if (r.courses[i].key === key) return r.courses[i];
    }
    return null;
  }

  // The course a request without one means to the server: what old tabs and
  // old cached pages were about.
  function legacyCourseKey() {
    var r = registry();
    return r ? r.legacyDefaultCourse || r.defaultCourse : null;
  }

  // The course this page is about (set at boot, see pageCourseKey).
  var currentCourse = null;

  // data-course on <body>. A lesson or course home cached from before pages
  // carried it is a legacy-course page. Review and coach pages use the last
  // course visited.
  function pageCourseKey() {
    var body = document.body;
    var key = body.getAttribute('data-course');
    if (courseByKey(key)) return key;
    if (body.getAttribute('data-lesson') || body.getAttribute('data-page') === 'home') return legacyCourseKey();
    if (courseByKey(store.lastCourse)) return store.lastCourse;
    var r = registry();
    return r ? r.defaultCourse : null;
  }

  function lessonsOf(courseKey) {
    var c = courseByKey(courseKey);
    return c ? c.modules : [];
  }

  function lessonFor(courseKey, key) {
    var list = lessonsOf(courseKey);
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key) return list[i];
    }
    return null;
  }

  function lessonTitle(courseKey, key) {
    var lesson = lessonFor(courseKey, key);
    return lesson ? lesson.title : key;
  }

  function lessonUrl(courseKey, key) {
    var lesson = lessonFor(courseKey, key);
    return lesson ? lesson.url : '/learn/' + key + '/';
  }

  // ----------------------------------------------------------------- state --

  // Shared rules (grading, status, checkpoint merge, store shape) from
  // /learn/learn-core.js.
  function core() { return window.HandLearnCore; }

  function readJson(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  // Without the registry there is no course to stamp v1 rows with: keep the
  // store in memory only, so the move to v2 happens on a later, whole load.
  var persist = true;
  function saveStore(s) {
    if (!persist) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch (_) {}
  }

  var store = null;
  function initStore() {
    var v2 = readJson(STORE_KEY);
    if (v2) {
      store = core().normalizeStore(v2);
      return;
    }
    var legacy = legacyCourseKey();
    if (!legacy) {
      persist = false;
      store = core().emptyStore();
      return;
    }
    store = core().migrateStoreV1(readJson(V1_STORE_KEY), legacy);
    saveStore(store);
  }

  function signedIn() { return !!(store.token && store.learner); }

  function setSession(data) {
    store.token = data.token || store.token;
    store.learner = data.learner || store.learner;
    // An old server answers without course_key: its rows are the legacy course.
    if (data.progress) store.progress = core().stampCourse(data.progress, legacyCourseKey());
    if (data.pins) store.pins = core().stampCourse(data.pins, legacyCourseKey());
    if (data.enrollments && typeof data.enrollments === 'object') store.enrollments = data.enrollments;
    saveStore(store);
  }

  // Signing out keeps what was done on this device (local), queued saves
  // (sent only for their own learner) and the last course.
  function clearSession() {
    var keep = { local: store.local, outbox: store.outbox, lastCourse: store.lastCourse };
    store = Object.assign(core().emptyStore(), keep);
    saveStore(store);
  }

  function queuedFor(courseKey, lesson) {
    for (var i = 0; i < store.outbox.length; i++) {
      var e = store.outbox[i];
      if (e.action === 'progress' && e.learner_id === store.learner.id && e.data &&
          e.data.course === courseKey && e.data.lesson === lesson) return e;
    }
    return null;
  }

  function localLesson(courseKey, lesson) {
    var c = store.local[courseKey];
    return c && c.lessons ? c.lessons[lesson] || null : null;
  }

  function progressFor(courseKey, lesson) {
    if (signedIn()) {
      var row = null;
      for (var i = 0; i < store.progress.length; i++) {
        var r = store.progress[i];
        if (r.course_key === courseKey && r.lesson_key === lesson) { row = r; break; }
      }
      var queued = queuedFor(courseKey, lesson);
      if (!queued) return row;
      // Show a save that has not reached the server yet until it confirms.
      return {
        course_key: courseKey,
        lesson_key: lesson,
        status: core().nextStatus(row ? row.status : null, queued.data.status) || (row && row.status),
        checkpoint: row ? row.checkpoint : null,
        updated_at: row ? row.updated_at : null,
        queued: true,
      };
    }
    var local = localLesson(courseKey, lesson);
    return local ? { course_key: courseKey, lesson_key: lesson, status: local.status } : null;
  }

  function markLocal(courseKey, lesson, status, checkpoint) {
    core().localCourse(store.local, courseKey).lessons[lesson] = {
      status: status, checkpoint: checkpoint || null, at: new Date().toISOString(),
    };
    saveStore(store);
  }

  function openPinFor(courseKey, lesson, anchor) {
    for (var i = 0; i < store.pins.length; i++) {
      var p = store.pins[i];
      if (p.course_key === courseKey && p.lesson_key === lesson && p.anchor === anchor && !p.resolved_at) return p;
    }
    return null;
  }

  // ------------------------------------------------------------------- api --

  // Every request says which client shape it reads (v: 2) and which course
  // it is about (the page's course unless data names one).
  function api(action, data) {
    var body = Object.assign({ action: action }, data || {});
    body.v = 2;
    if (!body.course) body.course = currentCourse;
    if (store.token && action !== 'signup' && action !== 'login' && action !== 'coach') {
      body.token = store.token;
    }
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        if (res.status === 401 && action !== 'login' && action !== 'coach') {
          clearSession();
          renderAccountChip();
        }
        if (!res.ok) {
          var err = new Error(json.error || 'Request failed');
          err.status = res.status;
          throw err;
        }
        return json;
      });
    });
  }

  // ---------------------------------------------------------------- outbox --
  // A signed-in save that fails (offline, server hiccup) is kept here and
  // re-sent at the next page load and after signing in.

  // A server from before enroll and baseline existed (a deploy mid-way or a
  // rollback) answers them "Unknown action.": keep those queued, quietly.
  function isOldServer(err, action) {
    return (action === 'enroll' || action === 'baseline') && err && err.status === 400 &&
      err.message === 'Unknown action.';
  }

  // The server refused the write itself; sending it again would fail again.
  function isPermanentFailure(err, action) {
    if (isOldServer(err, action)) return false;
    var s = err && err.status;
    return s === 400 || s === 404 || s === 409 || s === 413;
  }

  function queueAction(learnerId, action, data) {
    store.outbox = core().queueAction(store.outbox, {
      action: action,
      learner_id: learnerId,
      data: data,
      at: new Date().toISOString(),
    });
    saveStore(store);
  }

  function queueProgress(learnerId, courseKey, lesson, status, checkpoint) {
    var data = { course: courseKey, lesson: lesson, status: status };
    if (checkpoint !== undefined) data.checkpoint = checkpoint;
    queueAction(learnerId, 'progress', data);
  }

  function dropQueued(entry) {
    // Only the exact entry sent: a newer save folded in meanwhile stays queued.
    store.outbox = store.outbox.filter(function (e) {
      return !(e === entry || (e.learner_id === entry.learner_id && e.action === entry.action &&
        e.data && e.data.course === entry.data.course && e.data.lesson === entry.data.lesson &&
        e.at === entry.at));
    });
    saveStore(store);
  }

  var flushing = null;
  function flushOutbox() {
    if (flushing) return flushing;
    if (!signedIn()) return Promise.resolve();
    var learnerId = store.learner.id;
    var mine = store.outbox.filter(function (e) {
      return e && e.learner_id === learnerId && e.action && e.data && e.data.course;
    });
    if (!mine.length) return Promise.resolve();

    var chain = Promise.resolve();
    mine.forEach(function (entry) {
      chain = chain.then(function () {
        if (!signedIn() || store.learner.id !== learnerId) return null; // signed out mid-flush
        return api(entry.action, Object.assign({}, entry.data)).then(function (json) {
          dropQueued(entry);
          setSession(json);
        }, function (err) {
          if (isPermanentFailure(err, entry.action)) {
            console.warn('HAND Learn: the server refused a queued save; dropping it.', err.message);
            dropQueued(entry);
          }
          // Anything else stays queued for the next page load or sign-in.
        });
      });
    });
    flushing = chain.then(function () { flushing = null; }, function (err) {
      flushing = null;
      console.error('HAND Learn: syncing saved progress failed.', err);
    });
    return flushing;
  }

  // -------------------------------------------------------------------- ui --

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var toastNode = null;
  var toastTimer = null;
  function toast(message) {
    if (!toastNode) {
      toastNode = el('div', 'toast');
      toastNode.setAttribute('role', 'status');
      document.body.appendChild(toastNode);
    }
    toastNode.textContent = message;
    toastNode.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastNode.classList.remove('is-visible');
    }, 3200);
  }

  function relTime(iso) {
    if (!iso) return 'never';
    var diff = Date.now() - new Date(iso).getTime();
    var mins = Math.round(diff / 60000);
    if (mins < 2) return 'just now';
    if (mins < 60) return mins + ' min ago';
    var hours = Math.round(mins / 60);
    if (hours < 24) return hours + 'h ago';
    var days = Math.round(hours / 24);
    if (days < 30) return days + 'd ago';
    return new Date(iso).toLocaleDateString();
  }

  function renderAccountChip() {
    var chip = document.querySelector('[data-account-chip]');
    if (!chip) return;
    if (signedIn()) {
      chip.classList.add('is-visible');
      chip.innerHTML =
        '<span class="nav__account-dot" aria-hidden="true"></span>' + esc(store.learner.name);
      var joinLink = document.querySelector('[data-join-link]');
      if (joinLink) joinLink.style.display = 'none';
    } else {
      chip.classList.remove('is-visible');
    }
  }

  // Copy buttons on prompt cards.
  function initCopyButtons(root) {
    (root || document).querySelectorAll('.prompt-card').forEach(function (card) {
      var btn = card.querySelector('.prompt-card__copy');
      var pre = card.querySelector('pre');
      if (!btn || !pre) return;
      btn.addEventListener('click', function () {
        var text = pre.textContent;
        var done = function () {
          btn.textContent = 'Copied ✓';
          btn.classList.add('is-copied');
          setTimeout(function () {
            btn.textContent = 'Copy';
            btn.classList.remove('is-copied');
          }, 1800);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done, done);
        } else {
          done();
        }
      });
    });
  }

  // ------------------------------------------------------------------ auth --

  function syncLocalProgress() {
    // After signing in, push any lessons completed anonymously on this
    // device, in every course.
    var chain = Promise.resolve();
    Object.keys(store.local || {}).forEach(function (courseKey) {
      var lessonsDone = (store.local[courseKey] && store.local[courseKey].lessons) || {};
      Object.keys(lessonsDone).forEach(function (lesson) {
        var entry = lessonsDone[lesson];
        if (!entry || entry.status !== 'complete' || !lessonFor(courseKey, lesson)) return;
        chain = chain.then(function () {
          var already = progressFor(courseKey, lesson);
          if (already && already.status === 'complete') return null;
          var data = { course: courseKey, lesson: lesson, status: 'complete' };
          if (entry.checkpoint) data.checkpoint = entry.checkpoint;
          return api('progress', data).then(function (json) {
            setSession(json);
          }).catch(function (err) {
            // Queue it so the next page load retries, not only the next sign-in.
            if (signedIn() && !isPermanentFailure(err, 'progress')) {
              queueProgress(store.learner.id, courseKey, lesson, 'complete', data.checkpoint);
            }
          });
        });
      });
    });
    return chain;
  }

  function initAuthCard() {
    var card = document.querySelector('[data-auth-card]');
    if (!card) return;

    var tabs = card.querySelectorAll('.auth-card__tab');
    var panels = card.querySelectorAll('[data-auth-panel]');
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        tabs.forEach(function (t) { t.classList.remove('is-active'); });
        tab.classList.add('is-active');
        panels.forEach(function (p) {
          p.style.display = p.getAttribute('data-auth-panel') === tab.getAttribute('data-auth-tab')
            ? '' : 'none';
        });
      });
    });

    function showError(form, message) {
      var box = form.querySelector('.form-error');
      if (box) { box.textContent = message; box.classList.add('is-visible'); }
    }

    function afterAuth(json, isNew) {
      setSession(json);
      syncLocalProgress().then(flushOutbox).then(function () {
        renderAccountChip();
        renderAuthState();
        renderModuleMap();
        toast(isNew
          ? 'Welcome aboard, ' + store.learner.name + '! Your progress now saves automatically.'
          : 'Welcome back, ' + store.learner.name + '.');
      });
    }

    var signupForm = card.querySelector('[data-signup-form]');
    if (signupForm) {
      signupForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = signupForm.querySelector('button[type=submit]');
        btn.disabled = true;
        api('signup', {
          name: signupForm.name.value,
          email: signupForm.email.value,
          passcode: signupForm.passcode.value,
          mode: signupForm.mode.value,
          website: signupForm.website ? signupForm.website.value : '',
        }).then(function (json) {
          afterAuth(json, true);
        }).catch(function (err) {
          showError(signupForm, err.message);
        }).finally(function () { btn.disabled = false; });
      });
    }

    var loginForm = card.querySelector('[data-login-form]');
    if (loginForm) {
      loginForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = loginForm.querySelector('button[type=submit]');
        btn.disabled = true;
        api('login', {
          email: loginForm.email.value,
          passcode: loginForm.passcode.value,
        }).then(function (json) {
          afterAuth(json, false);
        }).catch(function (err) {
          showError(loginForm, err.message);
        }).finally(function () { btn.disabled = false; });
      });
    }

    var signout = card.querySelector('[data-signout]');
    if (signout) {
      signout.addEventListener('click', function () {
        clearSession();
        renderAccountChip();
        renderAuthState();
        renderModuleMap();
        toast('Signed out. Your account and progress are safe.');
      });
    }

    renderAuthState();
  }

  function renderAuthState() {
    var card = document.querySelector('[data-auth-card]');
    if (!card) return;
    card.classList.toggle('is-signed-in', signedIn());
    if (signedIn()) {
      var nameNode = card.querySelector('[data-signed-name]');
      if (nameNode) nameNode.textContent = store.learner.name;
      var modeNode = card.querySelector('[data-signed-mode]');
      if (modeNode) {
        modeNode.textContent = store.learner.mode === 'guided'
          ? 'Guided: you’re walking through this with a HAND human.'
          : 'Self-serve: go at your own pace. A human is one button away.';
      }
    }
  }

  // ----------------------------------------------------------- module map --

  function firstOpenLesson() {
    var list = lessonsOf(currentCourse);
    for (var i = 0; i < list.length; i++) {
      var p = progressFor(currentCourse, list[i].key);
      if (!p || p.status !== 'complete') return list[i].key;
    }
    return null;
  }

  function renderModuleMap() {
    var cards = document.querySelectorAll('.module-card[data-lesson]');
    if (!cards.length) return;

    var completed = 0;
    var nextKey = firstOpenLesson();

    cards.forEach(function (card) {
      var key = card.getAttribute('data-lesson');
      var p = progressFor(currentCourse, key);
      var state = card.querySelector('.module-card__state');
      card.classList.remove('is-complete', 'is-active', 'is-stuck');
      if (p && p.status === 'complete') {
        completed++;
        card.classList.add('is-complete');
        if (state) state.textContent = 'Complete ✓';
      } else if (p && p.status === 'stuck') {
        card.classList.add('is-stuck', 'is-active');
        if (state) state.textContent = 'Stuck, help is coming';
      } else if (key === nextKey) {
        card.classList.add('is-active');
        if (state) state.textContent = p ? 'In progress' : 'Up next';
      } else if (state) {
        state.textContent = '';
      }
    });

    var total = lessonsOf(currentCourse).length;
    var wrap = document.querySelector('[data-course-progress]');
    if (wrap && total) {
      var pct = Math.round((completed / total) * 100);
      wrap.classList.toggle('is-visible', completed > 0 || signedIn());
      var fill = wrap.querySelector('.course-progress__fill');
      if (fill) fill.style.width = pct + '%';
      var label = wrap.querySelector('[data-progress-label]');
      if (label) {
        label.textContent = completed === total
          ? 'All ' + total + ' modules complete. You did it! 🎓'
          : completed + ' of ' + total + ' modules complete';
      }
    }

    var resume = document.querySelector('[data-resume-link]');
    if (resume && total) {
      if (nextKey) {
        resume.href = lessonUrl(currentCourse, nextKey);
        resume.textContent = completed > 0
          ? 'Continue: ' + lessonTitle(currentCourse, nextKey) + ' →'
          : 'Start the course →';
      } else {
        resume.href = lessonUrl(currentCourse, courseByKey(currentCourse).final);
        resume.textContent = 'Revisit the final module →';
      }
    }
  }

  // ------------------------------------------------------------- pins ------

  var PIN_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/></svg>';

  function initPins(lessonKey) {
    var sections = document.querySelectorAll('[data-pin]');
    sections.forEach(function (section) {
      var anchor = section.id;
      if (!anchor) return;
      var heading = section.querySelector('h2, h3');
      var title = heading ? heading.textContent.trim() : anchor;

      var btn = el('button', 'pin-btn');
      btn.type = 'button';
      btn.innerHTML = PIN_SVG;
      btn.setAttribute('aria-label', 'Pin “' + title + '” for review later');
      btn.title = 'Pin for review later';
      section.appendChild(btn);

      var noteWrap = el('div', 'pin-note');
      var noteInput = el('input');
      noteInput.type = 'text';
      noteInput.maxLength = 500;
      noteInput.placeholder = 'Optional: what feels fuzzy about this? (saves to your review list)';
      var noteSave = el('button', 'btn btn--small btn--ghost', 'Save note');
      noteSave.type = 'button';
      noteWrap.appendChild(noteInput);
      noteWrap.appendChild(noteSave);
      if (heading) heading.insertAdjacentElement('afterend', noteWrap);

      function setPinned(pinned) {
        btn.classList.toggle('is-pinned', pinned);
        btn.title = pinned ? 'Pinned. Click to mark reviewed' : 'Pin for review later';
      }

      var existing = openPinFor(currentCourse, lessonKey, anchor);
      if (existing) {
        setPinned(true);
        if (existing.note) noteInput.value = existing.note;
      }

      btn.addEventListener('click', function () {
        if (!signedIn()) {
          toast('Create a free account on the course home to save pins. It takes 20 seconds.');
          return;
        }
        var pinned = btn.classList.contains('is-pinned');
        if (!pinned) {
          setPinned(true);
          noteWrap.classList.add('is-visible');
          noteInput.focus();
          api('pin', { lesson: lessonKey, anchor: anchor, title: title })
            .then(function (json) { setSession(json); toast('Pinned for review. Find it under “My review list.”'); })
            .catch(function () { setPinned(false); toast('Could not save that pin. Try again.'); });
        } else {
          setPinned(false);
          noteWrap.classList.remove('is-visible');
          api('unpin', { lesson: lessonKey, anchor: anchor })
            .then(function (json) { setSession(json); toast('Marked as reviewed. Nice.'); })
            .catch(function () { setPinned(true); });
        }
      });

      function saveNote() {
        if (!signedIn()) return;
        api('pin', { lesson: lessonKey, anchor: anchor, title: title, note: noteInput.value })
          .then(function (json) {
            setSession(json);
            noteWrap.classList.remove('is-visible');
            toast('Note saved with your pin.');
          })
          .catch(function () { toast('Could not save the note. Try again.'); });
      }
      noteSave.addEventListener('click', saveNote);
      noteInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); saveNote(); }
      });
    });
  }

  // -------------------------------------------------------- lesson status --

  function renderLessonStatus(lessonKey) {
    var chip = document.querySelector('[data-lesson-status]');
    var p = progressFor(currentCourse, lessonKey);
    if (chip) {
      chip.classList.remove('is-visible', 'lesson-status--complete', 'lesson-status--stuck');
      if (p && p.status === 'complete') {
        chip.textContent = 'Complete ✓';
        chip.classList.add('is-visible', 'lesson-status--complete');
      } else if (p && p.status === 'stuck') {
        chip.textContent = 'Marked stuck: help is on the way';
        chip.classList.add('is-visible', 'lesson-status--stuck');
      }
    }
    var done = document.querySelector('[data-lesson-done]');
    if (done && p && p.status === 'complete') done.classList.add('is-visible');
  }

  function saveLessonComplete(lessonKey, checkpoint) {
    if (signedIn()) {
      var learnerId = store.learner.id;
      return api('progress', { lesson: lessonKey, status: 'complete', checkpoint: checkpoint })
        .then(function (json) {
          setSession(json);
          renderLessonStatus(lessonKey);
          toast('Progress saved. Module complete! 🎉');
        })
        .catch(function (err) {
          if (isPermanentFailure(err)) {
            toast(err.message);
            return;
          }
          toast('Saved on this device; syncing failed. It will retry next visit.');
          markLocal(currentCourse, lessonKey, 'complete', checkpoint);
          queueProgress(learnerId, currentCourse, lessonKey, 'complete', checkpoint);
          renderLessonStatus(lessonKey);
        });
    }
    markLocal(currentCourse, lessonKey, 'complete', checkpoint);
    renderLessonStatus(lessonKey);
    toast('Marked complete on this device. Create a free account to save it properly.');
    return Promise.resolve();
  }

  // ------------------------------------------------------------ checkpoint --

  function initCheckpoint(lessonKey) {
    var box = document.querySelector('[data-checkpoint]');
    if (!box) return;

    var quizzes = Array.prototype.slice.call(box.querySelectorAll('.quiz-q'));
    var checks = Array.prototype.slice.call(box.querySelectorAll('.check-list input[type=checkbox]'));
    var button = box.querySelector('[data-check]');
    var result = box.querySelector('.checkpoint__result');

    checks.forEach(function (input) {
      input.addEventListener('change', function () {
        input.closest('label').classList.toggle('is-checked', input.checked);
      });
    });

    if (!button) return;
    button.addEventListener('click', function () {
      var chosenInputs = quizzes.map(function (q) { return q.querySelector('input:checked'); });
      var grade = core().gradeCheckpoint({
        questions: quizzes.map(function (q, i) {
          var chosen = chosenInputs[i];
          return {
            name: chosen ? chosen.name : null,
            correct: q.getAttribute('data-correct'),
            chosen: chosen ? chosen.value : null,
          };
        }),
        checks: checks.map(function (c) { return c.checked; }),
      });

      quizzes.forEach(function (q, i) {
        var chosen = chosenInputs[i];
        q.classList.add('is-answered');
        q.classList.remove('is-right', 'is-wrong');
        q.querySelectorAll('label').forEach(function (l) { l.classList.remove('is-chosen'); });
        if (chosen) chosen.closest('label').classList.add('is-chosen');
        q.classList.add(grade.questions[i].right ? 'is-right' : 'is-wrong');
      });

      if (grade.outcome === 'pass') {
        result.textContent = 'Checkpoint passed!';
        result.className = 'checkpoint__result is-pass';
        saveLessonComplete(lessonKey, grade.checkpoint);
      } else if (grade.outcome === 'retry_tasks') {
        result.textContent = 'Almost there. Tick off each task above once you’ve done it.';
        result.className = 'checkpoint__result is-retry';
      } else {
        result.textContent = 'Almost there. Look at the highlighted answers and try again. No penalty.';
        result.className = 'checkpoint__result is-retry';
      }
    });
  }

  // ----------------------------------------------------------------- stuck --

  function initStuck(lessonKey) {
    var fab = document.querySelector('[data-stuck-fab]');
    var backdrop = document.querySelector('[data-stuck-modal]');
    if (!fab || !backdrop) return;

    var textarea = backdrop.querySelector('textarea');
    var send = backdrop.querySelector('[data-stuck-send]');
    var cancel = backdrop.querySelector('[data-stuck-cancel]');
    var intro = backdrop.querySelector('[data-stuck-intro]');
    var doneMsg = backdrop.querySelector('[data-stuck-done]');

    function open() {
      backdrop.classList.add('is-open');
      if (signedIn()) {
        intro.style.display = '';
        doneMsg.style.display = 'none';
        textarea.focus();
      } else {
        intro.textContent =
          'To send a stuck flag to a real human, create a free account first (it’s how we know who to help). Head to the course home, sign up, and come right back.';
        textarea.style.display = 'none';
        send.style.display = 'none';
      }
    }
    function close() { backdrop.classList.remove('is-open'); }

    fab.addEventListener('click', open);
    cancel.addEventListener('click', close);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });

    send.addEventListener('click', function () {
      send.disabled = true;
      api('stuck', { lesson: lessonKey, note: textarea.value })
        .then(function (json) {
          setSession(json);
          intro.style.display = 'none';
          textarea.style.display = 'none';
          send.style.display = 'none';
          doneMsg.style.display = '';
          renderLessonStatus(lessonKey);
        })
        .catch(function () {
          toast('Could not send that. Check your connection and try again.');
        })
        .finally(function () { send.disabled = false; });
    });
  }

  // ------------------------------------------------ enroll and baseline --
  // No page calls these yet: the start-here flow (doors, baseline) builds on
  // them. Signed out, the choice is kept on this device. Signed in, a write
  // that does not reach the server (offline, or a server from before these
  // actions) is queued quietly and sent again later.

  function sendOrQueue(action, data) {
    var learnerId = store.learner.id;
    return api(action, data).then(function (json) {
      setSession(json);
      return json;
    }, function (err) {
      if (isPermanentFailure(err, action)) throw err;
      queueAction(learnerId, action, data);
      return { queued: true };
    });
  }

  function enroll(courseKey, door) {
    if (!courseByKey(courseKey)) return Promise.reject(new Error('Unknown course.'));
    if (!signedIn()) {
      if (door) core().localCourse(store.local, courseKey).door = door;
      saveStore(store);
      return Promise.resolve({ local: true });
    }
    var data = { course: courseKey };
    if (door) data.door = door;
    return sendOrQueue('enroll', data);
  }

  // baseline: { answers, known, start }
  function saveBaseline(courseKey, baseline) {
    if (!courseByKey(courseKey)) return Promise.reject(new Error('Unknown course.'));
    if (!signedIn()) {
      core().localCourse(store.local, courseKey).baseline = baseline;
      saveStore(store);
      return Promise.resolve({ local: true });
    }
    return sendOrQueue('baseline', {
      course: courseKey, answers: baseline.answers, known: baseline.known, start: baseline.start,
    });
  }

  window.HandLearnClient = {
    enroll: enroll,
    saveBaseline: saveBaseline,
    course: function () { return currentCourse; },
  };

  // ----------------------------------------------------------- review page --

  function initReview() {
    var listNode = document.querySelector('[data-pin-list]');
    if (!listNode) return;

    function render() {
      listNode.innerHTML = '';
      if (!signedIn()) {
        listNode.innerHTML =
          '<div class="empty-note">Sign in on the <a href="/learn/">course home</a> to see your pinned review topics.</div>';
        return;
      }
      if (!store.pins.length) {
        listNode.innerHTML =
          '<div class="empty-note">No pins yet. On any lesson, click the pin next to a section heading to save it here for review.</div>';
        return;
      }

      function row(p) {
        var item = el('div', 'pin-item' + (p.resolved_at ? ' is-resolved' : ''));
        var lesson = lessonFor(p.course_key, p.lesson_key);
        var html =
          '<div class="pin-item__row"><div>' +
          '<div class="pin-item__module">' +
          (lesson ? 'Module ' + esc(lesson.num) + ' · ' : '') +
          esc(lessonTitle(p.course_key, p.lesson_key)) + '</div>' +
          '<div class="pin-item__title"><a href="' + esc(lessonUrl(p.course_key, p.lesson_key)) + '#' +
          esc(p.anchor) + '">' + esc(p.title || p.anchor) + '</a></div>' +
          (p.note ? '<div class="pin-item__note">“' + esc(p.note) + '”</div>' : '') +
          '</div>';
        if (!p.resolved_at) {
          html += '<button class="btn btn--small btn--ghost" data-resolve>Reviewed it ✓</button>';
        }
        html += '</div>';
        item.innerHTML = html;
        var resolve = item.querySelector('[data-resolve]');
        if (resolve) {
          resolve.addEventListener('click', function () {
            api('unpin', { course: p.course_key, lesson: p.lesson_key, anchor: p.anchor })
              .then(function (json) { setSession(json); render(); toast('Nice, marked as reviewed.'); })
              .catch(function () { toast('Could not update that pin. Try again.'); });
          });
        }
        return item;
      }

      // One group per course, the last course visited first; a course
      // heading only once pins come from more than one course.
      var order = [currentCourse];
      (registry() ? registry().courses : []).forEach(function (c) {
        if (order.indexOf(c.key) === -1) order.push(c.key);
      });
      store.pins.forEach(function (p) {
        if (order.indexOf(p.course_key) === -1) order.push(p.course_key);
      });
      var groups = order.map(function (key) {
        return store.pins.filter(function (p) { return p.course_key === key; });
      }).filter(function (pins) { return pins.length; });

      groups.forEach(function (pins, gi) {
        if (groups.length > 1) {
          var c = courseByKey(pins[0].course_key);
          var title = el('p', 'eyebrow eyebrow--accent', c ? c.title : pins[0].course_key);
          title.style.margin = gi ? '40px 0 10px' : '0 0 10px';
          listNode.appendChild(title);
        }
        var open = pins.filter(function (p) { return !p.resolved_at; });
        var resolved = pins.filter(function (p) { return p.resolved_at; });
        open.forEach(function (p) { listNode.appendChild(row(p)); });
        if (resolved.length) {
          var h = el('p', 'eyebrow', 'Already reviewed');
          h.style.margin = '26px 0 10px';
          listNode.appendChild(h);
          resolved.forEach(function (p) { listNode.appendChild(row(p)); });
        }
      });
    }

    if (signedIn()) {
      api('me').then(function (json) { setSession(json); render(); }).catch(render);
    }
    render();
  }

  // ------------------------------------------------------------ coach page --

  function initCoach() {
    var page = document.querySelector('[data-coach]');
    if (!page) return;

    var form = page.querySelector('[data-coach-form]');
    var dash = page.querySelector('[data-coach-dash]');
    var COURSE_KEY = 'hand_learn_coach_course';
    var coachCourse = courseByKey(sessionStorage.getItem(COURSE_KEY))
      ? sessionStorage.getItem(COURSE_KEY) : currentCourse;

    function load(password) {
      api('coach', { password: password, course: coachCourse })
        .then(function (json) {
          sessionStorage.setItem('hand_learn_coach', password);
          form.style.display = 'none';
          dash.style.display = '';
          renderDash(json);
        })
        .catch(function (err) {
          var box = form.querySelector('.form-error');
          box.textContent = err.message;
          box.classList.add('is-visible');
        });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      load(form.password.value);
    });

    var cached = sessionStorage.getItem('hand_learn_coach');
    if (cached) load(cached);

    // A course switcher, only when the registry has more than one course.
    function renderSwitcher() {
      var courses = registry() ? registry().courses : [];
      var summary = page.querySelector('[data-coach-summary]');
      if (courses.length < 2 || !summary || !summary.parentNode) return;
      var wrap = page.querySelector('[data-coach-course]');
      if (!wrap) {
        wrap = el('div', 'field');
        wrap.setAttribute('data-coach-course', '');
        wrap.style.maxWidth = '380px';
        summary.parentNode.insertBefore(wrap, summary);
      }
      wrap.innerHTML = '<label for="coach-course">Course</label><select id="coach-course">' +
        courses.map(function (c) {
          return '<option value="' + esc(c.key) + '"' + (c.key === coachCourse ? ' selected' : '') + '>' +
            esc(c.title) + (c.status === 'draft' ? ' (draft)' : '') + '</option>';
        }).join('') + '</select>';
      wrap.querySelector('select').addEventListener('change', function (e) {
        coachCourse = e.target.value;
        sessionStorage.setItem(COURSE_KEY, coachCourse);
        var cachedPassword = sessionStorage.getItem('hand_learn_coach');
        if (cachedPassword) load(cachedPassword);
      });
    }

    function renderDash(data) {
      renderSwitcher();
      // Enrollments say who is in this course and who graduated from it. An
      // older server sends none: everyone is listed, graduation from the learner row.
      var enrolled = null;
      if (Array.isArray(data.enrollments)) {
        enrolled = {};
        data.enrollments.forEach(function (e) {
          if (e.course_key === coachCourse) enrolled[e.learner_id] = e;
        });
      }
      var inCourse = data.learners.filter(function (l) { return !enrolled || enrolled[l.id]; })
        .map(function (l) {
          return enrolled ? Object.assign({}, l, { graduated_at: enrolled[l.id].graduated_at }) : l;
        });
      var byId = {};
      data.learners.forEach(function (l) { byId[l.id] = l; });
      var progByLearner = {};
      data.progress.forEach(function (p) {
        (progByLearner[p.learner_id] = progByLearner[p.learner_id] || {})[p.lesson_key] = p;
      });
      var pinsByLearner = {};
      data.pins.forEach(function (p) {
        (pinsByLearner[p.learner_id] = pinsByLearner[p.learner_id] || []).push(p);
      });

      var QUIET_DAYS = 5;
      var now = Date.now();
      function isQuiet(l) {
        return !l.graduated_at &&
          now - new Date(l.last_seen_at).getTime() > QUIET_DAYS * 86400000;
      }
      function stuckLessons(l) {
        var prog = progByLearner[l.id] || {};
        return Object.keys(prog).filter(function (k) { return prog[k].status === 'stuck'; });
      }

      // Summary, as a plain key-value list
      var active7 = inCourse.filter(function (l) {
        return now - new Date(l.last_seen_at).getTime() < 7 * 86400000;
      }).length;
      var stuckCount = inCourse.filter(function (l) { return stuckLessons(l).length; }).length;
      var gradCount = inCourse.filter(function (l) { return l.graduated_at; }).length;
      var summary = page.querySelector('[data-coach-summary]');
      summary.innerHTML = '';
      [
        [inCourse.length, 'Learners'],
        [active7, 'Active this week'],
        [stuckCount, 'Flagged stuck'],
        [gradCount, 'Graduated'],
      ].forEach(function (pair) {
        var row = el('div', 'key-value__row');
        row.appendChild(el('dt', null, pair[1]));
        row.appendChild(el('dd', null, String(pair[0])));
        summary.appendChild(row);
      });

      // Learner cards — stuck first, then quiet, then recent activity.
      var learners = inCourse.slice().sort(function (a, b) {
        var sa = stuckLessons(a).length ? 0 : isQuiet(a) ? 1 : 2;
        var sb = stuckLessons(b).length ? 0 : isQuiet(b) ? 1 : 2;
        if (sa !== sb) return sa - sb;
        return new Date(b.last_seen_at) - new Date(a.last_seen_at);
      });

      var cardsNode = page.querySelector('[data-coach-learners]');
      cardsNode.innerHTML = '';
      if (!learners.length) {
        cardsNode.innerHTML = '<div class="empty-note">No learners yet. Share https://handprotocol.org/learn/ to get the first one in.</div>';
      }

      learners.forEach(function (l) {
        var prog = progByLearner[l.id] || {};
        var stuck = stuckLessons(l);
        var card = el('div', 'learner-card' + (stuck.length ? ' is-stuck' : ''));

        var badges = '';
        if (l.mode === 'guided') badges += '<span class="badge badge--guided">Guided</span>';
        if (l.graduated_at) badges += '<span class="badge badge--done">Graduated 🎓</span>';
        if (stuck.length) badges += '<span class="badge badge--stuck">Stuck</span>';
        else if (isQuiet(l)) badges += '<span class="badge badge--quiet">Quiet ' + relTime(l.last_seen_at) + '</span>';

        var dots = lessonsOf(coachCourse).map(function (lesson) {
          var p = prog[lesson.key];
          var cls = 'mod-dot';
          if (p && p.status === 'complete') cls += ' mod-dot--complete';
          else if (p && p.status === 'stuck') cls += ' mod-dot--stuck';
          else if (p) cls += ' mod-dot--active';
          return '<span class="' + cls + '" title="' + esc(lesson.title) +
            (p ? ': ' + p.status : ': not started') + '">' + lesson.num + '</span>';
        }).join('');

        var detail = 'Joined ' + relTime(l.created_at) + ' · Last seen <strong>' +
          relTime(l.last_seen_at) + '</strong>';
        stuck.forEach(function (k) {
          var note = prog[k].checkpoint && prog[k].checkpoint.stuck_note;
          detail += '<br>🆘 Stuck on <strong>' + esc(lessonTitle(coachCourse, k)) + '</strong>' +
            (note ? ': “' + esc(note) + '”' : '');
        });

        var openPins = (pinsByLearner[l.id] || []).filter(function (p) { return !p.resolved_at; });
        var pinsHtml = openPins.length
          ? '<ul class="learner-card__pins">' + openPins.map(function (p) {
              return '<li>📌 ' + esc(p.title || p.anchor) + ' <em>(' +
                esc(lessonTitle(coachCourse, p.lesson_key)) + ')</em>' +
                (p.note ? ': “' + esc(p.note) + '”' : '') + '</li>';
            }).join('') + '</ul>'
          : '';

        card.innerHTML =
          '<div class="learner-card__head"><div>' +
          '<div class="learner-card__name">' + esc(l.name) + '</div>' +
          '<div class="learner-card__email">' + esc(l.email) + '</div></div>' +
          '<div class="learner-card__badges">' + badges + '</div></div>' +
          '<div class="learner-card__modules">' + dots + '</div>' +
          '<div class="learner-card__detail">' + detail + '</div>' + pinsHtml;
        cardsNode.appendChild(card);
      });

      // Event feed
      var feed = page.querySelector('[data-coach-events]');
      feed.innerHTML = '';
      var ICONS = {
        signup: '🎒', login: '🔑', lesson_view: '👀', complete: '📗',
        stuck: '🆘', unstuck: '💪', pin: '📌', unpin: '✅', graduated: '🎓',
        skipped: '⏭', enroll: '📘', door: '🚪', baseline: '🧭',
      };
      data.events.slice(0, 60).forEach(function (ev) {
        var who = byId[ev.learner_id] ? byId[ev.learner_id].name : 'Someone';
        var row = el('div', 'event-row');
        var what = ev.kind.replace(/_/g, ' ');
        var lesson = ev.lesson_key ? ' · ' + lessonTitle(ev.course_key || coachCourse, ev.lesson_key) : '';
        var note = ev.detail && ev.detail.note ? ': “' + ev.detail.note + '”' : '';
        row.innerHTML = '<time>' + esc(relTime(ev.created_at)) + '</time><span>' +
          (ICONS[ev.kind] || '·') + ' <strong>' + esc(who) + '</strong> ' +
          esc(what + lesson + note) + '</span>';
        feed.appendChild(row);
      });
    }
  }

  // ------------------------------------------------------------------ boot --

  // A page cached from before learn-core.js or registry.js existed won't
  // load them: fetch what is missing here so an old page with this script
  // still works.
  function withDeps(run) {
    var missing = [];
    if (!core()) missing.push('/learn/learn-core.js');
    if (!registry()) missing.push('/learn/registry.js');
    (function next() {
      if (!missing.length) return run();
      var src = missing.shift();
      var s = document.createElement('script');
      s.src = src;
      s.onload = next;
      s.onerror = function () {
        console.error('HAND Learn: could not load ' + src + '; some features will not work.');
        next();
      };
      document.head.appendChild(s);
    })();
  }

  // Re-send saves that failed earlier, after the server state has loaded.
  // The me/view calls on boot are best effort: a failure leaves the
  // on-device state showing and the next load tries again.
  function syncThenFlush(mePromise, rerender) {
    mePromise.catch(function () {}).then(flushOutbox).then(rerender);
  }

  document.addEventListener('DOMContentLoaded', function () { withDeps(boot); });

  function boot() {
    initStore();
    currentCourse = pageCourseKey();
    if (document.body.getAttribute('data-course') || document.body.getAttribute('data-lesson') ||
        document.body.getAttribute('data-page') === 'home') {
      if (currentCourse && store.lastCourse !== currentCourse) {
        store.lastCourse = currentCourse;
        saveStore(store);
      }
    }
    renderAccountChip();
    initCopyButtons(document);

    var lessonKey = document.body.getAttribute('data-lesson');
    if (lessonKey) {
      initPins(lessonKey);
      initCheckpoint(lessonKey);
      initStuck(lessonKey);
      renderLessonStatus(lessonKey);

      if (signedIn()) {
        api('view', { lesson: lessonKey }).catch(function () {});
        syncThenFlush(api('me').then(function (json) {
          setSession(json);
          renderLessonStatus(lessonKey);
        }), function () { renderLessonStatus(lessonKey); });
      }

      var completeBtn = document.querySelector('[data-mark-complete]');
      if (completeBtn) {
        completeBtn.addEventListener('click', function () {
          saveLessonComplete(lessonKey, { manual: true });
        });
      }
    }

    if (document.body.getAttribute('data-page') === 'home') {
      initAuthCard();
      renderModuleMap();
      if (signedIn()) {
        syncThenFlush(api('me').then(function (json) {
          setSession(json);
          renderAuthState();
          renderModuleMap();
        }), renderModuleMap);
      }
    } else if (!lessonKey && signedIn()) {
      flushOutbox();
    }

    if (document.body.getAttribute('data-page') === 'review') initReview();
    if (document.body.getAttribute('data-page') === 'coach') initCoach();
  }
})();
