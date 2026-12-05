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

  // Courses replaced by another (registry.retired; the replacing course's
  // legacy block names the old one).
  function retiredKeys() {
    var r = registry();
    return r && Array.isArray(r.retired) ? r.retired : [];
  }

  function notRetired(row) { return retiredKeys().indexOf(row.course_key) === -1; }

  // After a switch: what was done on this device in the retired course moves
  // to the course that replaced it, once (store.remapped says so); the old
  // course's own entry stays for a rollback. Cached server rows of the
  // retired course are dropped when the server next answers (setSession).
  function foldRetiredCourses() {
    var r = registry();
    var retired = retiredKeys();
    if (!r || !retired.length) return;
    var changed = false;
    for (var i = 0; i < r.courses.length; i++) {
      var c = r.courses[i];
      var L = c.legacy;
      if (!L || retired.indexOf(L.course) === -1) continue;
      if (!store.remapped) store.remapped = {};
      if (!store.remapped[L.course]) {
        store.local = core().remapLocal(store.local, L, core().legacySourceCounts(L), c.key);
        store.remapped[L.course] = c.key;
        changed = true;
      }
      if (store.lastCourse === L.course) {
        store.lastCourse = c.key;
        changed = true;
      }
    }
    if (changed) saveStore(store);
  }

  // A link to a section that lives on another module of this course (an
  // old link to a section that moved), or a page of a retired course still
  // in the browser's cache: go where it is now. Returns true when leaving.
  function hopIfMoved() {
    var loc = window.location;
    if (!loc || typeof loc.replace !== 'function') return false;
    var url = core().legacyHop(registry(), {
      course: document.body.getAttribute('data-course'),
      lesson: document.body.getAttribute('data-lesson'),
      hash: loc.hash || '',
      onPage: function (id) { return !!document.getElementById(id); },
    });
    if (!url) return false;
    loc.replace(url);
    return true;
  }

  function signedIn() { return !!(store.token && store.learner); }

  function setSession(data) {
    store.token = data.token || store.token;
    store.learner = data.learner || store.learner;
    // An old server answers without course_key: its rows are the legacy course.
    // Rows of a retired course are not shown (065 copied them over).
    if (data.progress) store.progress = core().stampCourse(data.progress, legacyCourseKey()).filter(notRetired);
    if (data.pins) store.pins = core().stampCourse(data.pins, legacyCourseKey()).filter(notRetired);
    if (data.enrollments && typeof data.enrollments === 'object') store.enrollments = data.enrollments;
    if (Array.isArray(data.achievements)) store.achievements = data.achievements;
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
      var merged = core().mergeCheckpoint(row ? row.checkpoint : null, queued.data.checkpoint);
      return {
        course_key: courseKey,
        lesson_key: lesson,
        status: core().nextStatus(row ? row.status : null, queued.data.status) || (row && row.status),
        checkpoint: merged.ok ? merged.checkpoint : row ? row.checkpoint : null,
        updated_at: row ? row.updated_at : null,
        queued: true,
      };
    }
    var local = localLesson(courseKey, lesson);
    return local
      ? { course_key: courseKey, lesson_key: lesson, status: local.status, checkpoint: local.checkpoint || null }
      : null;
  }

  // Saves on this device by the server's rules: the status moves on as it
  // would there, and checkpoint data merges into what is kept.
  function markLocal(courseKey, lesson, status, checkpoint) {
    var lessons = core().localCourse(store.local, courseKey).lessons;
    var prev = lessons[lesson] || null;
    var merged = core().mergeCheckpoint(prev ? prev.checkpoint : null, checkpoint);
    lessons[lesson] = {
      status: core().nextStatus(prev ? prev.status : null, status) || 'in_progress',
      checkpoint: merged.ok && Object.keys(merged.checkpoint).length ? merged.checkpoint : null,
      at: new Date().toISOString(),
    };
    saveStore(store);
  }

  function statusOf(courseKey, lesson) {
    var p = progressFor(courseKey, lesson);
    return p ? p.status : null;
  }

  function checkpointOf(courseKey, lesson) {
    var p = progressFor(courseKey, lesson);
    return p && p.checkpoint && typeof p.checkpoint === 'object' ? p.checkpoint : {};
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
    // After signing in, push what was done anonymously on this device, in
    // every course: completes, skips, sections marked known, videos watched
    // (core.localProgressWrite decides what the server still lacks).
    var chain = Promise.resolve();
    Object.keys(store.local || {}).forEach(function (courseKey) {
      var lessonsDone = (store.local[courseKey] && store.local[courseKey].lessons) || {};
      Object.keys(lessonsDone).forEach(function (lesson) {
        var entry = lessonsDone[lesson];
        if (!entry || !lessonFor(courseKey, lesson)) return;
        chain = chain.then(function () {
          if (!signedIn()) return null;
          var write = core().localProgressWrite(entry, progressFor(courseKey, lesson));
          if (!write) return null;
          var data = { course: courseKey, lesson: lesson };
          if (write.status) data.status = write.status;
          if (write.checkpoint) data.checkpoint = write.checkpoint;
          return api('progress', data).then(function (json) {
            setSession(json);
          }).catch(function (err) {
            // Queue it so the next page load retries, not only the next sign-in.
            if (signedIn() && !isPermanentFailure(err, 'progress')) {
              queueProgress(store.learner.id, courseKey, lesson, data.status, data.checkpoint);
            }
          });
        });
      });
    });
    return chain;
  }

  // A door or "Start here" result chosen signed out on this device, sent
  // once there is an account. Each is cleared here once the server has it,
  // or once it is queued (the outbox sends it later), or when the server
  // refuses it (it would be refused again).
  function syncLocalChoices() {
    if (!signedIn()) return Promise.resolve();
    var keys = registry() ? registry().courses.map(function (c) { return c.key; }) : [];
    var writes = core().pendingChoices(store.local, store.enrollments, keys);
    var chain = Promise.resolve();
    writes.forEach(function (w) {
      chain = chain.then(function () {
        if (!signedIn()) return null;
        function clear() {
          var c = store.local[w.data.course];
          if (!c) return;
          if (w.action === 'enroll') c.door = null;
          else { c.baseline = null; c.baseline_at = null; }
          saveStore(store);
        }
        return sendOrQueue(w.action, w.data).then(clear, function (err) {
          console.warn('HAND Learn: the server refused a choice saved on this device; dropping it.', err.message);
          clear();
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
      syncLocalProgress().then(syncLocalChoices).then(flushOutbox).then(function () {
        renderAccountChip();
        renderAuthState();
        renderModuleMap();
        renderBaseline();
        renderDoor();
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
        var payload = {
          name: signupForm.name.value,
          email: signupForm.email.value,
          passcode: signupForm.passcode.value,
          mode: signupForm.mode.value,
          website: signupForm.website ? signupForm.website.value : '',
        };
        // A course with doors: the door picked on this device comes along.
        var door = currentDoor();
        if (door) payload.door = door;
        api('signup', payload).then(function (json) {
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

    function signedOut(message) {
      clearSession();
      renderAccountChip();
      renderAuthState();
      renderModuleMap();
      renderBaseline();
      toast(message);
    }

    // The server is told (best effort; the page forgets the token either way).
    var signout = card.querySelector('[data-signout]');
    if (signout) {
      signout.addEventListener('click', function () {
        if (signedIn()) api('signout').catch(function () {});
        signedOut('Signed out. Your account and progress are safe.');
      });
    }

    // Sign out on every device: every session made before stops working.
    var signoutAll = card.querySelector('[data-signout-all]');
    if (signoutAll) {
      signoutAll.addEventListener('click', function () {
        if (!signedIn()) return;
        api('signout', { everywhere: true }).then(function () {
          signedOut('Signed out on every device. Your account and progress are safe.');
        }, function (err) {
          toast(err.status === 401 ? 'Signed out.' : 'Could not sign out everywhere. Try again in a minute.');
        });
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
    renderAgentConnect();
  }

  // ----------------------------------------------------------- module map --

  function lessonKeys(courseKey) {
    return lessonsOf(courseKey).map(function (l) { return l.key; });
  }

  // Up next passes over skipped modules while anything else is open.
  function firstOpenLesson() {
    return core().nextUp(lessonKeys(currentCourse), function (k) { return statusOf(currentCourse, k); });
  }

  function renderModuleMap() {
    var cards = document.querySelectorAll('.module-card[data-lesson]');
    if (!cards.length) return;

    var keys = lessonKeys(currentCourse);
    var counts = core().courseCounts(keys, function (k) { return statusOf(currentCourse, k); });
    var completed = counts.complete;
    var nextKey = firstOpenLesson();
    var baseline = baselineFor(currentCourse);
    var knownByBaseline = baseline && Array.isArray(baseline.known) ? baseline.known : [];

    cards.forEach(function (card) {
      var key = card.getAttribute('data-lesson');
      var p = progressFor(currentCourse, key);
      var shown = core().progressState(p);
      var state = card.querySelector('.module-card__state');
      var lesson = lessonFor(currentCourse, key);
      // A module the Start here check says is known links to its
      // checkpoint, when it offers test-out; otherwise to its first page.
      var href = lesson ? lesson.url : card.getAttribute('href');
      card.classList.remove('is-complete', 'is-active', 'is-stuck', 'is-skipped', 'is-known');
      if (shown === 'complete' || shown === 'testout') {
        card.classList.add('is-complete');
        if (state) state.textContent = shown === 'testout' ? 'Tested out ✓' : 'Complete ✓';
      } else if (shown === 'stuck') {
        card.classList.add('is-stuck', 'is-active');
        if (state) state.textContent = 'Stuck, help is coming';
      } else if (shown === 'skipped') {
        card.classList.add('is-skipped');
        if (state) state.textContent = 'Skipped, come back any time';
      } else if (knownByBaseline.indexOf(key) !== -1) {
        card.classList.add('is-known');
        if (key === nextKey) card.classList.add('is-active');
        if (lesson && lesson.testOut) href = lesson.url + '#checkpoint';
        if (state) state.textContent = lesson && lesson.testOut ? 'You likely know this: try the checkpoint' : 'You likely know this';
      } else if (key === nextKey) {
        card.classList.add('is-active');
        if (state) state.textContent = p ? 'In progress' : 'Up next';
      } else if (state) {
        state.textContent = '';
      }
      if (href) card.setAttribute('href', href);
    });

    var total = keys.length;
    var wrap = document.querySelector('[data-course-progress]');
    if (wrap && total) {
      var pct = Math.round((completed / total) * 100);
      wrap.classList.toggle('is-visible', completed > 0 || counts.skipped > 0 || signedIn());
      var fill = wrap.querySelector('.course-progress__fill');
      if (fill) fill.style.width = pct + '%';
      var label = wrap.querySelector('[data-progress-label]');
      if (label) {
        // Skipped is never counted as complete; it is named beside the count.
        label.textContent = completed === total
          ? 'All ' + total + ' modules complete. You did it! 🎓'
          : completed + ' of ' + total + ' modules complete' +
            (counts.skipped ? ', ' + counts.skipped + ' skipped for now' : '');
      }
    }

    renderRealCount(wrap);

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
            .then(function (json) {
              setSession(json);
              renderSectionMarks(lessonKey);
              toast('Pinned for review. Find it under “My review list.”');
            })
            .catch(function () { setPinned(false); toast('Could not save that pin. Try again.'); });
        } else {
          setPinned(false);
          noteWrap.classList.remove('is-visible');
          api('unpin', { lesson: lessonKey, anchor: anchor })
            .then(function (json) { setSession(json); renderSectionMarks(lessonKey); toast('Marked as reviewed. Nice.'); })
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
    var shown = core().progressState(p);
    if (chip) {
      chip.classList.remove('is-visible', 'lesson-status--complete', 'lesson-status--stuck', 'lesson-status--skipped');
      if (shown === 'complete' || shown === 'testout') {
        chip.textContent = shown === 'testout' ? 'Complete ✓ (tested out)' : 'Complete ✓';
        chip.classList.add('is-visible', 'lesson-status--complete');
      } else if (shown === 'stuck') {
        chip.textContent = 'Marked stuck: help is on the way';
        chip.classList.add('is-visible', 'lesson-status--stuck');
      } else if (shown === 'skipped') {
        chip.textContent = 'Skipped for now';
        chip.classList.add('is-visible', 'lesson-status--skipped');
      }
    }
    var done = document.querySelector('[data-lesson-done]');
    if (done && p && p.status === 'complete') done.classList.add('is-visible');
    renderSkipBar(lessonKey);
  }

  // A save from the skip bar, "I know this" or the video: signed in it goes
  // to the server (queued when that fails for a reason worth retrying);
  // signed out it stays on this device until there is an account.
  // status: 'skipped', 'in_progress' or undefined (keep the current one).
  function saveProgress(lessonKey, status, checkpoint) {
    if (!signedIn()) {
      markLocal(currentCourse, lessonKey, status, checkpoint);
      return Promise.resolve({ local: true });
    }
    var learnerId = store.learner.id;
    var data = { lesson: lessonKey };
    if (status) data.status = status;
    if (checkpoint) data.checkpoint = checkpoint;
    return api('progress', data).then(function (json) {
      setSession(json);
      return json;
    }, function (err) {
      if (isPermanentFailure(err, 'progress')) throw err;
      queueProgress(learnerId, currentCourse, lessonKey, status, checkpoint);
      return { queued: true };
    });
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

  // ----------------------------------------------------------------- doors --
  // A course with doors (rep / owner) shows a few blocks to one door only.
  // The head script sets html[data-door] before first paint; this keeps it
  // in step after a choice, a sign-in or a sync. No door: both show.

  function doorKeysOf(courseKey) {
    var c = courseByKey(courseKey);
    return c && c.doors ? c.doors.map(function (d) { return d.key; }) : [];
  }

  function currentDoor() {
    return core().doorOf(store, currentCourse, doorKeysOf(currentCourse));
  }

  // "Rep door": the same words the build puts on door blocks (fragment.mjs doorTagText).
  function doorTag(key) {
    return key.charAt(0).toUpperCase() + key.slice(1).replace(/-/g, ' ') + ' door';
  }

  // The door a node is for: its own data-door or the nearest block's (never <html>).
  function doorOfNode(node) {
    var n = node && node.closest ? node.closest('[data-door]') : null;
    if (!n || n === document.documentElement) return null;
    return n.getAttribute('data-door') || null;
  }

  function isHidden(node) {
    return !!(node && typeof node.getClientRects === 'function' && !node.getClientRects().length);
  }

  function renderDoor() {
    if (!doorKeysOf(currentCourse).length) return;
    var door = currentDoor();
    var root = document.documentElement;
    if (root) {
      if (door) root.setAttribute('data-door', door);
      else root.removeAttribute('data-door');
    }
    document.querySelectorAll('[data-door-choice]').forEach(function (btn) {
      var on = btn.getAttribute('data-door-choice') === door;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.classList.toggle('is-chosen', on);
    });
    var chip = document.querySelector('[data-door-chip]');
    if (chip) chip.textContent = door ? doorTag(door) + ' · Switch' : 'Pick your door';
  }

  function sayDoor(text) {
    document.querySelectorAll('[data-door-status]').forEach(function (n) { n.textContent = text; });
  }

  function chooseDoor(key) {
    if (doorKeysOf(currentCourse).indexOf(key) === -1) return;
    if (key === currentDoor()) {
      sayDoor('You are using the ' + doorTag(key).toLowerCase() + '.');
      return;
    }
    // Show it at once; renderDoor puts back what is really saved if the save fails.
    if (document.documentElement) document.documentElement.setAttribute('data-door', key);
    enroll(currentCourse, key).then(function (res) {
      renderDoor();
      sayDoor((res && res.local ? 'Saved on this device. ' : 'Saved. ') +
        'You are using the ' + doorTag(key).toLowerCase() + '. You can switch any time.');
      renderScorecardGate(document.body.getAttribute('data-lesson'));
    }, function (err) {
      renderDoor();
      toast(err.message || 'Could not save that. Try again.');
    });
  }

  function initDoors() {
    if (!doorKeysOf(currentCourse).length) return;
    document.querySelectorAll('[data-door-picker]').forEach(function (p) { p.hidden = false; });
    document.querySelectorAll('[data-door-choice]').forEach(function (btn) {
      btn.addEventListener('click', function () { chooseDoor(btn.getAttribute('data-door-choice')); });
    });
    var chip = document.querySelector('[data-door-chip]');
    var panel = document.querySelector('[data-door-switch]');
    if (chip && panel) {
      chip.hidden = false;
      chip.addEventListener('click', function () {
        var open = panel.hidden;
        panel.hidden = !open;
        chip.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) {
          var first = panel.querySelector('[data-door-choice]');
          if (first) first.focus();
        }
      });
    }
    renderDoor();
  }

  // ------------------------------------------------------------- scorecard --
  // The audit scorecard on the module with scorecard: true. Answers restore
  // from the module's checkpoint, score live (core.scoreScorecard), save a
  // moment after each change (signed out: on this device) and print.

  var scorecard = null; // { a, biz, date, at } for this page

  function scorecardDef() {
    var c = courseByKey(currentCourse);
    return c && c.scorecardDef ? c.scorecardDef : null;
  }

  function hasScorecard(lessonKey) {
    var lesson = lessonFor(currentCourse, lessonKey);
    return !!(lesson && lesson.scorecard && scorecardDef());
  }

  // How many scorecard questions still have no answer (0 when there is no scorecard).
  function scorecardLeft(lessonKey) {
    if (!hasScorecard(lessonKey)) return 0;
    var saved = scorecard || core().normalizeScorecard(checkpointOf(currentCourse, lessonKey).scorecard, scorecardDef());
    var r = core().scoreScorecard(scorecardDef(), saved.a);
    return r.of - r.answered;
  }

  function scorecardGateText(left) {
    return 'This module completes once every scorecard question has an answer. ' +
      (left === 1 ? '1 question is' : left + ' questions are') + ' still open. Not sure counts as an answer.';
  }

  // The plain reason next to the Complete button while the scorecard is open.
  function renderScorecardGate(lessonKey) {
    if (!lessonKey || !hasScorecard(lessonKey)) return;
    var actions = document.querySelector('[data-checkpoint] .checkpoint__actions');
    if (!actions) return;
    var note = actions.querySelector('[data-scorecard-gate]');
    if (!note) {
      note = el('p', 'checkpoint__gate');
      note.setAttribute('data-scorecard-gate', '');
      actions.appendChild(note);
    }
    var left = scorecardLeft(lessonKey);
    note.hidden = !left;
    note.textContent = left ? scorecardGateText(left) : '';
  }

  function scorecardCompact() {
    var out = { a: scorecard.a, at: scorecard.at };
    if (scorecard.biz) out.biz = scorecard.biz;
    if (scorecard.date) out.date = scorecard.date;
    return out;
  }

  // The urgency headings of the fix list, most urgent first (scorecard.json).
  function scorecardLevels(def) {
    var list = def && Array.isArray(def.urgency) ? def.urgency : [];
    return list.length ? list : core().SCORECARD_URGENCY.map(function (k) { return { key: k, title: '' }; });
  }

  // Items that do not apply (no website, no shop) or wait on another (no
  // profile yet) are hidden with a plain line saying why; an area with
  // nothing left to ask is hidden whole.
  function renderScorecardApplies(box) {
    var def = scorecardDef();
    var states = core().scorecardApplies(def, scorecard.a);
    def.areas.forEach(function (area) {
      var set = box.querySelector('[data-scorecard-area="' + area.key + '"]');
      if (!set) return;
      var skipped = 0;
      var waiting = 0;
      area.items.forEach(function (item) {
        var node = set.querySelector('[data-scorecard-item="' + item.id + '"]');
        var state = states[item.id];
        if (node) node.hidden = !!state;
        if (state === 'skip') skipped++;
        else if (state === 'zero') waiting++;
      });
      var shown = area.items.length - skipped - waiting;
      set.hidden = !shown && !waiting;
      var note = set.querySelector('[data-scorecard-skipped]');
      var text = '';
      if (waiting) {
        text = (waiting === 1 ? '1 question here waits' : waiting + ' questions here wait') +
          ' until the business is on Google Maps. They count as No for now, and getting on the map is the fix.';
      } else if (skipped && shown) {
        text = skipped === 1 ? '1 question here does not apply to this business, so it is skipped and does not count.'
          : skipped + ' questions here do not apply to this business, so they are skipped and do not count.';
      }
      if (!text) { if (note) note.remove(); return; }
      if (!note) {
        note = el('p', 'scorecard__note');
        note.setAttribute('data-scorecard-skipped', '');
        set.appendChild(note);
      }
      note.textContent = text;
    });
  }

  function renderScorecardResult(box) {
    var def = scorecardDef();
    var r = core().scoreScorecard(def, scorecard.a);
    var total = box.querySelector('[data-scorecard-total]');
    if (total) {
      var line = '';
      if (!r.answered) line = 'Answer a question to see the score.';
      else {
        line = 'Score: ' + r.total + ' out of 100' +
          (r.complete ? '.' : ' so far, with ' + r.answered + ' of ' + r.of + ' questions answered.');
        if (r.best > r.total) {
          line += ' It could be up to ' + r.best + ' once you find out the ' +
            (r.unsure === 1 ? 'one not-sure answer.' : r.unsure + ' not-sure answers.');
        }
        if (r.urgent) {
          line += ' ' + (r.urgent === 1 ? 'One thing' : r.urgent + ' things') +
            ' can lose a caller today: ' + (r.urgent === 1 ? 'it is' : 'they are') + ' at the top of the list.';
          if (r.capped) line += ' Until ' + (r.urgent === 1 ? 'it is' : 'they are') + ' fixed, the score stops at ' + r.total + '.';
        }
      }
      total.textContent = line;
    }
    var areas = box.querySelector('[data-scorecard-areas]');
    if (areas) {
      areas.innerHTML = '';
      def.areas.forEach(function (area, i) {
        var a = r.areas[i];
        var li = el('li');
        if (a.applies === false) {
          li.appendChild(el('strong', null, area.title + ': '));
          li.appendChild(el('span', null, 'does not apply to this business, so it is left out of the score'));
        } else {
          li.appendChild(el('strong', null, area.title + ': ' + a.score + ' of 100'));
          li.appendChild(el('span', null, ' (' + a.yes + ' of ' + a.of + ' yes' +
            (a.unsure ? ', ' + a.unsure + ' not sure' : '') + ')'));
        }
        areas.appendChild(li);
      });
    }
    // The fixes, most urgent first. The first fix of each urgency level
    // carries the level's heading (scorecard.json urgency titles).
    var fixWrap = box.querySelector('[data-scorecard-fixes]');
    if (fixWrap) {
      fixWrap.hidden = !r.fixes.length;
      var fixList = fixWrap.querySelector('ol');
      if (fixList) {
        fixList.innerHTML = '';
        var titles = {};
        scorecardLevels(def).forEach(function (lv) { titles[lv.key] = lv.title; });
        var lastLevel = null;
        r.fixes.forEach(function (f) {
          var li = el('li');
          if (f.urgency && f.urgency !== lastLevel && titles[f.urgency]) {
            li.appendChild(el('h5', 'scorecard__level', titles[f.urgency]));
          }
          lastLevel = f.urgency;
          li.appendChild(el('strong', null, f.text));
          li.appendChild(el('p', null, f.fix));
          var lesson = lessonFor(currentCourse, f.module);
          if (lesson) {
            var a = el('a', null, 'Learn how: Module ' + lesson.num + ' · ' + lesson.title + ' →');
            a.href = lesson.url;
            li.appendChild(a);
          }
          fixList.appendChild(li);
        });
      }
    }
    var unsureWrap = box.querySelector('[data-scorecard-unsure]');
    if (unsureWrap) {
      var list = unsureWrap.querySelector('ul');
      unsureWrap.hidden = !r.toFindOut.length;
      if (list) {
        list.innerHTML = '';
        r.toFindOut.forEach(function (f) {
          var li = el('li');
          li.appendChild(el('strong', null, f.text));
          li.appendChild(el('p', null, 'How to find out: ' + f.how));
          list.appendChild(li);
        });
      }
    }
  }

  function initScorecard(lessonKey) {
    if (!hasScorecard(lessonKey)) return;
    var def = scorecardDef();
    scorecard = core().normalizeScorecard(checkpointOf(currentCourse, lessonKey).scorecard, def);
    var box = document.querySelector('[data-scorecard]');
    if (!box) return;
    var savedNote = box.querySelector('[data-scorecard-saved]');
    var timer = null;

    function note(text) { if (savedNote) savedNote.textContent = text; }

    function save() {
      timer = null;
      scorecard.at = new Date().toISOString();
      saveProgress(lessonKey, undefined, { scorecard: scorecardCompact() }).then(function (res) {
        note(res && res.local ? 'Saved on this device.'
          : res && res.queued ? 'Saved on this device. It will sync when you are back online.' : 'Saved.');
      }, function () {
        note('Could not save. Your answers are still on this page.');
      });
    }

    function changed() {
      renderScorecardApplies(box);
      renderScorecardResult(box);
      renderScorecardGate(lessonKey);
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, 800);
    }

    box.querySelectorAll('input[type=radio]').forEach(function (input) {
      var id = input.name.replace(/^sc-/, '');
      input.checked = scorecard.a[id] === input.value;
      input.addEventListener('change', function () {
        if (!input.checked) return;
        scorecard.a[id] = input.value;
        changed();
      });
    });
    var biz = box.querySelector('[data-scorecard-biz]');
    if (biz) {
      biz.value = scorecard.biz;
      biz.addEventListener('input', function () {
        scorecard.biz = biz.value.trim().slice(0, core().SCORECARD_BIZ_MAX);
        changed();
      });
    }
    var date = box.querySelector('[data-scorecard-date]');
    if (date) {
      date.value = scorecard.date;
      date.addEventListener('change', function () {
        scorecard.date = /^\d{4}-\d{2}-\d{2}$/.test(date.value) ? date.value : '';
        changed();
      });
    }

    // Print only the scorecard: everything off the path down to it is hidden
    // for the print (style.css, .is-printing-scorecard).
    var print = box.querySelector('[data-scorecard-print]');
    if (print && window.print) {
      print.addEventListener('click', function () {
        var root = document.documentElement;
        var path = [];
        for (var n = box.parentNode; n && n !== document.body; n = n.parentNode) {
          n.classList.add('print-path');
          path.push(n);
        }
        document.body.classList.add('print-path');
        path.push(document.body);
        root.classList.add('is-printing-scorecard');
        var cleared = false;
        var clear = function () {
          if (cleared) return;
          cleared = true;
          if (window.removeEventListener) window.removeEventListener('afterprint', clear);
          root.classList.remove('is-printing-scorecard');
          path.forEach(function (p) { p.classList.remove('print-path'); });
        };
        // A desktop browser waits inside print() and fires afterprint first;
        // a phone (iOS Safari, Android Chrome) returns at once and prints
        // later, so the marks stay until afterprint says it is done.
        if (window.addEventListener) window.addEventListener('afterprint', clear);
        window.print();
        if (!window.addEventListener) clear();
      });
    }

    var result = box.querySelector('[data-scorecard-result]');
    if (result) result.hidden = false;
    renderScorecardApplies(box);
    renderScorecardResult(box);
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
    renderScorecardGate(lessonKey);
    button.addEventListener('click', function () {
      // The capstone completes only once every scorecard question has an answer.
      var left = scorecardLeft(lessonKey);
      if (left) {
        result.textContent = scorecardGateText(left);
        result.className = 'checkpoint__result is-retry';
        return;
      }
      var chosenInputs = quizzes.map(function (q) { return q.querySelector('input:checked'); });
      // Questions and boxes for the other door are left out of the grade.
      var grade = core().gradeCheckpoint({
        questions: quizzes.map(function (q, i) {
          var chosen = chosenInputs[i];
          return {
            name: chosen ? chosen.name : null,
            correct: q.getAttribute('data-correct'),
            chosen: chosen ? chosen.value : null,
            door: doorOfNode(q),
          };
        }),
        checks: checks.map(function (c) { return { checked: c.checked, door: doorOfNode(c) }; }),
        door: currentDoor(),
      });

      quizzes.forEach(function (q, i) {
        var chosen = chosenInputs[i];
        if (grade.questions[i].hidden) return;
        q.classList.add('is-answered');
        q.classList.remove('is-right', 'is-wrong');
        q.querySelectorAll('label').forEach(function (l) { l.classList.remove('is-chosen'); });
        if (chosen) chosen.closest('label').classList.add('is-chosen');
        q.classList.add(grade.questions[i].right ? 'is-right' : 'is-wrong');
      });

      if (grade.outcome === 'pass') {
        // Came here through "Jump to the checkpoint": the module is complete
        // by test-out, and the coach sees it that way.
        var viaTestOut = testOutArmed && canTestOut(lessonKey) && statusOf(currentCourse, lessonKey) !== 'complete';
        if (viaTestOut) grade.checkpoint.via = 'testout';
        result.textContent = viaTestOut ? 'Checkpoint passed. You tested out of this module!' : 'Checkpoint passed!';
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

  // ------------------------------------------------------------ skip ahead --
  // The skip bar, "Jump to the checkpoint" (test-out), the "On this page"
  // section list and "I know this" on each section. Nothing ever locks.

  var testOutArmed = false;

  function canTestOut(lessonKey) {
    var lesson = lessonFor(currentCourse, lessonKey);
    return !!(lesson && lesson.testOut);
  }

  function armTestOut(lessonKey) {
    if (canTestOut(lessonKey) && statusOf(currentCourse, lessonKey) !== 'complete') testOutArmed = true;
  }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function scrollToNode(node) {
    if (!node || !node.scrollIntoView) return;
    node.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    var heading = node.querySelector ? node.querySelector('h2, h3') || node : node;
    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  }

  function nextLessonAfter(lessonKey) {
    var list = lessonsOf(currentCourse);
    for (var i = 0; i < list.length - 1; i++) {
      if (list[i].key === lessonKey) return list[i + 1];
    }
    return null;
  }

  function renderSkipBar(lessonKey) {
    var bar = document.querySelector('[data-skip-bar]');
    if (!bar) return;
    var shown = core().progressState(progressFor(currentCourse, lessonKey));
    var btn = bar.querySelector('[data-skip-module]');
    if (btn) {
      btn.hidden = shown === 'complete' || shown === 'testout';
      btn.textContent = shown === 'skipped' ? 'Take it off skipped' : 'Skip for now';
    }
    var jump = bar.querySelector('[data-jump-checkpoint]');
    if (jump) jump.hidden = shown === 'complete' || shown === 'testout';
    var lead = bar.querySelector('.skip-bar__lead');
    var baseline = baselineFor(currentCourse);
    if (lead && baseline && Array.isArray(baseline.known) && baseline.known.indexOf(lessonKey) !== -1 &&
        shown !== 'complete' && shown !== 'testout') {
      lead.textContent = canTestOut(lessonKey)
        ? 'Your Start here check says you likely know this. Try the checkpoint first.'
        : 'Your Start here check says you likely know this. Skim it, or skip for now.';
    }
  }

  function initSkipBar(lessonKey) {
    var bar = document.querySelector('[data-skip-bar]');
    if (!bar) return;
    var btn = bar.querySelector('[data-skip-module]');
    var note = bar.querySelector('[data-skip-status]');
    var jump = bar.querySelector('[data-jump-checkpoint]');
    if (jump) jump.addEventListener('click', function () { armTestOut(lessonKey); });

    function say(text, link) {
      if (!note) return;
      note.textContent = link ? text + ' ' : text;
      if (link) {
        var a = el('a', null, link.label);
        a.href = link.href;
        note.appendChild(a);
      }
    }

    if (btn) {
      btn.addEventListener('click', function () {
        var wasSkipped = statusOf(currentCourse, lessonKey) === 'skipped';
        btn.disabled = true;
        saveProgress(lessonKey, wasSkipped ? 'in_progress' : 'skipped').then(function () {
          renderLessonStatus(lessonKey);
          if (wasSkipped) {
            say('Off the skipped list. Welcome back.');
            return;
          }
          var next = nextLessonAfter(lessonKey);
          var course = courseByKey(currentCourse);
          say(signedIn()
            ? 'Saved as skipped. Come back any time: it stays on your course map.'
            : 'Saved as skipped on this device. Come back any time: it stays on your course map.',
          next
            ? { href: next.url, label: 'Next: Module ' + next.num + ' · ' + next.title + ' →' }
            : { href: course ? course.home : '/learn/', label: 'Back to the course home →' });
        }, function (err) {
          toast(err.message || 'Could not save that. Try again.');
        }).then(function () { btn.disabled = false; });
      });
    }
    renderSkipBar(lessonKey);
  }

  // Marks on the "On this page" list: sections known or pinned.
  function renderSectionMarks(lessonKey) {
    var list = document.querySelector('[data-section-list]');
    if (!list) return;
    var known = knownSections(lessonKey);
    list.querySelectorAll('[data-section-link]').forEach(function (a) {
      var id = a.getAttribute('data-section-link');
      var marks = [];
      if (known.indexOf(id) !== -1) marks.push('known');
      if (openPinFor(currentCourse, lessonKey, id)) marks.push('pinned');
      var mark = a.querySelector('.section-list__mark');
      if (!marks.length) { if (mark) a.removeChild(mark); return; }
      if (!mark) { mark = el('span', 'section-list__mark'); a.appendChild(mark); }
      mark.textContent = marks.join(' · ');
    });
  }

  function initSectionList(lessonKey) {
    var list = document.querySelector('[data-section-list]');
    if (!list) return;
    var details = list.querySelector('details');
    // Open on wide screens; on a phone it starts as one tap-to-open line.
    if (details && window.matchMedia && window.matchMedia('(min-width: 900px)').matches) details.open = true;
    var links = Array.prototype.slice.call(list.querySelectorAll('[data-section-link]'));
    var targets = links.map(function (a) { return document.getElementById(a.getAttribute('data-section-link')); });

    var ticking = false;
    function highlight() {
      ticking = false;
      var current = -1;
      for (var i = 0; i < targets.length; i++) {
        if (targets[i] && !isHidden(targets[i]) && targets[i].getBoundingClientRect().top <= 120) current = i;
      }
      links.forEach(function (a, i) {
        if (i === current) a.setAttribute('aria-current', 'location');
        else a.removeAttribute('aria-current');
      });
    }
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; window.requestAnimationFrame(highlight); }
    }, { passive: true });
    highlight();
    renderSectionMarks(lessonKey);
  }

  // The sections marked known on this page. Kept here as well as in the
  // store so quick taps in a row each send the whole list, not a stale one.
  var pageKnown = null;
  function knownSections(lessonKey) {
    return pageKnown || checkpointOf(currentCourse, lessonKey).known || [];
  }

  // "I know this" on each section: collapses it to its heading (Open shows
  // it again), moves on to the next section and saves the anchor in the
  // module's checkpoint data as known. Pressing it again undoes all that.
  function initKnown(lessonKey) {
    var sections = Array.prototype.slice.call(document.querySelectorAll('.lesson section[data-pin]'));
    sections.forEach(function (section, i) {
      var anchor = section.id;
      if (!anchor) return;
      var heading = section.querySelector('h2, h3');
      var title = heading ? heading.textContent.trim() : anchor;
      if (heading) heading.classList.add('section-head');

      var tools = el('div', 'section-tools');
      var know = el('button', 'btn btn--small btn--ghost', 'I know this');
      know.type = 'button';
      know.setAttribute('aria-pressed', 'false');
      know.setAttribute('aria-label', 'I know “' + title + '”');
      var open = el('button', 'btn btn--small btn--quiet', 'Open');
      open.type = 'button';
      open.setAttribute('aria-expanded', 'false');
      open.hidden = true;
      tools.appendChild(know);
      tools.appendChild(open);
      if (heading) heading.insertAdjacentElement('afterend', tools);
      else section.insertBefore(tools, section.firstChild);

      function show(isKnown, collapsed) {
        know.setAttribute('aria-pressed', isKnown ? 'true' : 'false');
        open.hidden = !isKnown;
        section.classList.toggle('is-collapsed', isKnown && collapsed);
        open.setAttribute('aria-expanded', isKnown && !collapsed ? 'true' : 'false');
        open.textContent = isKnown && !collapsed ? 'Close' : 'Open';
      }

      var initiallyKnown = knownSections(lessonKey).indexOf(anchor) !== -1;
      show(initiallyKnown, true);

      open.addEventListener('click', function () {
        show(true, !section.classList.contains('is-collapsed'));
      });

      know.addEventListener('click', function () {
        var isKnown = know.getAttribute('aria-pressed') !== 'true';
        pageKnown = core().setKnown(knownSections(lessonKey), anchor, isKnown);
        show(isKnown, true);
        renderSectionMarks(lessonKey);
        saveProgress(lessonKey, undefined, { known: pageKnown }).then(null, function () {
          pageKnown = core().setKnown(pageKnown, anchor, !isKnown);
          show(!isKnown, true);
          renderSectionMarks(lessonKey);
          toast('Could not save that. Try again.');
        });
        if (isKnown) {
          var next = null;
          for (var j = i + 1; j < sections.length && !next; j++) if (!isHidden(sections[j])) next = sections[j];
          scrollToNode(next || document.getElementById('checkpoint'));
        }
      });
    });
  }

  // ----------------------------------------------------------------- video --
  // Saved once as watched at 90 percent or the end. If the file will not
  // play, the player goes and the transcript stays.

  function initVideo(lessonKey) {
    var box = document.querySelector('[data-video]');
    if (!box) return;
    var video = box.querySelector('video');
    if (!video) return;
    var saved = !!checkpointOf(currentCourse, lessonKey).video;
    function watched() {
      if (saved) return;
      saved = true;
      saveProgress(lessonKey, undefined, { video: { watched_at: new Date().toISOString() } })
        .catch(function () { saved = false; });
    }
    function broken() {
      video.hidden = true;
      box.classList.add('is-unavailable');
    }
    video.addEventListener('ended', watched);
    video.addEventListener('timeupdate', function () {
      if (video.duration && video.currentTime / video.duration >= 0.9) watched();
    });
    video.addEventListener('error', broken);
    if (video.error) broken();
  }

  // ------------------------------------------------------------- baseline --
  // The "Start here" check on a course home: one short form, scored on this
  // device (core.scoreBaseline), saved to the account or to this device. It
  // suggests; it never marks anything skipped or complete.

  // The saved result: signed in, a write still queued, else the server's;
  // signed out, what is kept on this device.
  function baselineFor(courseKey) {
    if (signedIn()) {
      for (var i = 0; i < store.outbox.length; i++) {
        var e = store.outbox[i];
        if (e.action === 'baseline' && e.learner_id === store.learner.id && e.data && e.data.course === courseKey) {
          return e.data;
        }
      }
      var enr = store.enrollments && store.enrollments[courseKey];
      if (enr && enr.baseline) return enr.baseline;
    }
    var local = store.local[courseKey];
    return local && local.baseline ? local.baseline : null;
  }

  function renderBaseline() {
    var box = document.querySelector('[data-baseline]');
    var course = courseByKey(currentCourse);
    if (!box || !course || !course.baselineDef) return;
    var startBtn = box.querySelector('[data-baseline-start]');
    var form = box.querySelector('[data-baseline-form]');
    var result = box.querySelector('[data-baseline-result]');
    var saved = baselineFor(currentCourse);
    if (!saved) {
      result.hidden = true;
      if (form.hidden) startBtn.hidden = false;
      return;
    }
    startBtn.hidden = true;
    form.hidden = true;
    result.hidden = false;
    result.innerHTML = '';

    // The lead and the list come from one plan, so they always agree.
    var plan = core().baselinePlan(lessonKeys(currentCourse), saved);
    var start = lessonFor(currentCourse, plan.start);
    var intro = lessonFor(currentCourse, core().START_HERE_KEY);
    result.appendChild(el('h3', null, 'Here is where to start'));
    var lead = el('p', 'baseline__lead');
    if (start) {
      var go = el('a', 'btn btn--primary', 'Start with Module ' + start.num + ' · ' + start.title + ' →');
      go.href = start.url;
      lead.appendChild(go);
    } else if (plan.lead === 'intro' && intro) {
      lead.appendChild(el('span', null, 'You likely know every module after Module ' + intro.num +
        '. Give it a quick read for how the course works, then use each checkpoint to be sure. '));
      var open = el('a', null, 'Open Module ' + intro.num + ' →');
      open.href = intro.url;
      lead.appendChild(open);
    } else {
      lead.appendChild(el('span', null, 'You likely know every module. Each checkpoint is a quick way to be sure. '));
      var map = el('a', null, 'See the modules →');
      map.href = '#modules';
      lead.appendChild(map);
    }
    result.appendChild(lead);

    var CHIPS = {
      known: ['chip--known', 'You likely know this'],
      start: ['chip--start', 'Start here'],
      intro: ['chip--learn', 'Quick read'],
      learn: ['chip--learn', 'Learn this']
    };
    var list = el('ul', 'baseline__list');
    plan.rows.forEach(function (row) {
      var lesson = lessonFor(currentCourse, row.key);
      if (!lesson) return;
      var li = el('li');
      var name = el('a', null, 'Module ' + lesson.num + ' · ' + lesson.title);
      name.href = row.chip === 'known' && lesson.testOut ? lesson.url + '#checkpoint' : lesson.url;
      li.appendChild(name);
      li.appendChild(el('span', 'chip ' + CHIPS[row.chip][0], CHIPS[row.chip][1]));
      list.appendChild(li);
    });
    result.appendChild(list);
    result.appendChild(el('p', 'baseline__note', 'This only suggests a path. Every module stays open, and you can redo the check any time.'));

    var redo = el('button', 'btn btn--ghost btn--small', 'Redo the check');
    redo.type = 'button';
    redo.addEventListener('click', function () {
      var answers = saved.answers || {};
      Object.keys(answers).forEach(function (id) {
        form.querySelectorAll('input[type=radio]').forEach(function (input) {
          if (input.name === id) input.checked = String(input.value) === String(answers[id]);
        });
      });
      result.hidden = true;
      form.hidden = false;
      var first = form.querySelector('input');
      if (first) first.focus();
    });
    result.appendChild(redo);
  }

  function initBaseline() {
    var box = document.querySelector('[data-baseline]');
    var course = courseByKey(currentCourse);
    if (!box || !course || !course.baselineDef) return;
    var def = course.baselineDef;
    var startBtn = box.querySelector('[data-baseline-start]');
    var form = box.querySelector('[data-baseline-form]');
    var result = box.querySelector('[data-baseline-result]');
    if (!startBtn || !form || !result) return;

    startBtn.addEventListener('click', function () {
      startBtn.hidden = true;
      startBtn.setAttribute('aria-expanded', 'true');
      form.hidden = false;
      var first = form.querySelector('input');
      if (first) first.focus();
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var answers = {};
      var door = currentDoor();
      var questions = def.questions.filter(function (q) { return core().doorVisible(q.door, door); });
      questions.forEach(function (q) {
        var chosen = null;
        form.querySelectorAll('input[type=radio]').forEach(function (input) {
          if (input.name === q.id && input.checked) chosen = input.value;
        });
        if (chosen !== null) answers[q.id] = chosen;
      });
      var score = core().scoreBaseline({ modules: lessonKeys(currentCourse), questions: questions }, answers);
      var submit = form.querySelector('button[type=submit]');
      if (submit) submit.disabled = true;
      saveBaseline(currentCourse, { answers: answers, known: score.known, start: score.start })
        .then(function () {
          renderBaseline();
          renderModuleMap();
          result.focus();
        }, function (err) {
          toast(err.message || 'Could not save that. Try again.');
        })
        .then(function () { if (submit) submit.disabled = false; });
    });

    renderBaseline();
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
  // The Start here check calls saveBaseline; doors (enroll) come with the
  // door picker. Signed out, the choice is kept on this device and sent
  // after sign-in (syncLocalChoices). Signed in, a write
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
      var local = core().localCourse(store.local, courseKey);
      local.baseline = baseline;
      // Sent after sign-up or sign-in when the account has none, or an older one.
      local.baseline_at = new Date().toISOString();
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

  // ---------------------------------------------------- do it for real --
  // A module's achievements (achievements.json): things done for real on the
  // learner's own computer, checked off by their coding agent. They sit
  // beside the checkpoint and never complete a module.

  function realDoneKeys(courseKey) {
    var course = courseByKey(courseKey);
    var door = currentDoor();
    return core().achievementTally(course ? course.modules : [], store.achievements, courseKey, door).doneKeys;
  }

  function renderDoReal(lessonKey) {
    var lesson = lessonFor(currentCourse, lessonKey);
    var list = lesson && Array.isArray(lesson.achievements) ? lesson.achievements : [];
    var article = document.querySelector('article.lesson');
    if (!list.length || !article || !article.querySelector) return;
    var box = article.querySelector('[data-do-real]');
    if (!box) {
      box = el('section', 'do-real');
      box.setAttribute('data-do-real', '');
      box.setAttribute('aria-labelledby', 'do-real-title');
      var nav = article.querySelector('.lesson-nav');
      if (nav && nav.parentNode === article) article.insertBefore(box, nav);
      else article.appendChild(box);
    }
    var done = signedIn() ? realDoneKeys(currentCourse) : null;
    var doors = doorKeysOf(currentCourse).length > 0;
    box.innerHTML =
      '<h2 id="do-real-title">Do it for real</h2>' +
      '<p class="do-real__lead">Things to do on your own computer. If you take the course in your coding agent, ' +
      'it checks each one off once it sees it done.</p>' +
      '<ul class="do-real__list">' + list.map(function (a) {
        var isDone = !!(done && done[a.key]);
        return '<li class="do-real__item' + (isDone ? ' is-done' : '') + '"' +
          (a.door ? ' data-door="' + esc(a.door) + '"' : '') + '>' +
          (doors && a.door ? '<span class="door-tag">' + esc(doorTag(a.door)) + '</span>' : '') +
          '<span class="do-real__title">' + esc(a.title) + '</span>' +
          '<span class="do-real__how">' + esc(a.how) + '</span>' +
          (done ? '<span class="do-real__state">' + (isDone ? 'Done for real ✓' : 'Not yet') + '</span>' : '') +
          '</li>';
      }).join('') + '</ul>';
  }

  // "2 of 3 done for real" under the course progress bar, signed in only.
  function renderRealCount(wrap) {
    if (!wrap || !wrap.querySelector) return;
    var course = courseByKey(currentCourse);
    var tally = core().achievementTally(course ? course.modules : [], store.achievements, currentCourse, currentDoor());
    var node = wrap.querySelector('[data-real-count]');
    if (!tally.total || !signedIn()) {
      if (node) node.textContent = '';
      return;
    }
    if (!node) {
      node = el('span', 'course-progress__real');
      node.setAttribute('data-real-count', '');
      wrap.appendChild(node);
    }
    node.textContent = tally.done + ' of ' + tally.total + ' done for real';
  }

  // ------------------------------------------------- connect a coding agent --
  // On each course home, signed in: make a code (learn-api agent_link), show
  // it once with the setup for each agent (agent-setup.json via registry.js),
  // and list the connected agents with a Revoke button. The code is kept in
  // memory only, never on the device.

  var agentTokens = null; // [{ id, label, created_at, last_used_at }] once loaded
  var agentNew = null;    // the code just made, while this page is open
  var agentTab = 0;

  function agentEndpoint() {
    var agent = registry() && registry().agent;
    var origin = window.location && window.location.origin ? window.location.origin : 'https://handprotocol.org';
    return origin + (agent ? agent.endpointPath : '/.netlify/functions/learn-mcp');
  }

  function copyText(btn, text) {
    var done = function () {
      btn.textContent = 'Copied ✓';
      setTimeout(function () { btn.textContent = 'Copy'; }, 1800);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, done);
    else done();
  }

  function agentConnectBox() {
    var box = document.querySelector('[data-agent-connect]');
    if (box) return box;
    var join = document.getElementById('join');
    if (!join || !join.parentNode || !document.createElement) return null;
    box = el('section', 'agent-connect container');
    box.setAttribute('data-agent-connect', '');
    box.setAttribute('aria-labelledby', 'agent-connect-title');
    join.parentNode.insertBefore(box, join.nextSibling);
    return box;
  }

  function renderAgentConnect() {
    if (document.body.getAttribute('data-page') !== 'home') return;
    var box = document.querySelector('[data-agent-connect]');
    if (!signedIn()) {
      if (box) box.hidden = true;
      agentTokens = null;
      agentNew = null;
      return;
    }
    box = agentConnectBox();
    if (!box) return;
    box.hidden = false;
    if (agentTokens === null) {
      agentTokens = [];
      api('agent_tokens').then(function (json) {
        agentTokens = json.tokens || [];
        renderAgentConnect();
      }, function (err) {
        // A server from before this card: hide it rather than show an error.
        if (err && err.status === 400) box.hidden = true;
      });
    }
    var setup = (registry() && registry().agent && registry().agent.setup) || [];
    var html = '<div class="agent-card">' +
      '<p class="eyebrow eyebrow--accent">Coding agent</p>' +
      '<h2 id="agent-connect-title">Take this course in your coding agent</h2>' +
      '<p class="agent-card__lead">Your coding agent can read you the lessons, check off what you do for real, ' +
      'and save your checkpoints here.</p>';
    if (!agentNew) {
      html += '<button class="btn btn--primary agent-card__go" type="button" data-agent-link>Connect your coding agent</button>' +
        '<p class="form-error" role="alert" data-agent-error></p>';
    } else {
      var values = { endpoint: agentEndpoint(), token: agentNew };
      html += '<p class="agent-card__once"><strong>Your code.</strong> It shows only this once, so copy it now.</p>' +
        '<div class="agent-copy"><code>' + esc(agentNew) + '</code>' +
        '<button class="btn btn--small" type="button" data-agent-copy="' + esc(agentNew) + '">Copy</button></div>';
      if (setup.length) {
        html += '<div class="agent-tabs" role="tablist" aria-label="Your coding agent">' + setup.map(function (a, i) {
          return '<button class="agent-tab' + (i === agentTab ? ' is-active' : '') + '" type="button" role="tab" ' +
            'aria-selected="' + (i === agentTab ? 'true' : 'false') + '" data-agent-tab="' + i + '">' + esc(a.name) + '</button>';
        }).join('') + '</div>';
        var agent = setup[agentTab] || setup[0];
        html += '<ol class="agent-steps" role="tabpanel">' + agent.steps.map(function (st) {
          var copy = st.copy ? core().fillAgentStep(st.copy, values) : '';
          return '<li><p>' + esc(core().fillAgentStep(st.text, values)) + '</p>' + (copy
            ? '<div class="agent-copy"><code>' + esc(copy) + '</code>' +
              '<button class="btn btn--small" type="button" data-agent-copy="' + esc(copy) + '">Copy</button></div>'
            : '') + '</li>';
        }).join('') + '</ol>';
      }
    }
    var list = agentTokens || [];
    html += '<h3 class="agent-card__sub">Connected agents</h3>';
    html += list.length
      ? '<ul class="agent-list">' + list.map(function (tk) {
          return '<li class="agent-list__item"><span><span class="agent-list__name">' + esc(tk.label || 'Coding agent') + '</span>' +
            '<span class="agent-list__meta">Connected ' + esc(relTime(tk.created_at)) + ' · Last used ' + esc(relTime(tk.last_used_at)) + '</span></span>' +
            '<button class="btn btn--quiet agent-list__revoke" type="button" data-agent-revoke="' + esc(tk.id) + '">Revoke</button></li>';
        }).join('') + '</ul>'
      : '<p class="agent-card__none">None yet.</p>';
    html += '</div>';
    box.innerHTML = html;

    var go = box.querySelector('[data-agent-link]');
    if (go) {
      go.addEventListener('click', function () {
        go.disabled = true;
        api('agent_link', {}).then(function (json) {
          agentNew = json.token;
          agentTokens = json.tokens || agentTokens;
          renderAgentConnect();
        }, function (err) {
          go.disabled = false;
          var note = box.querySelector('[data-agent-error]');
          if (note) note.textContent = (err && err.message) || 'That did not work. Try again in a minute.';
        });
      });
    }
    box.querySelectorAll('[data-agent-copy]').forEach(function (btn) {
      btn.addEventListener('click', function () { copyText(btn, btn.getAttribute('data-agent-copy')); });
    });
    box.querySelectorAll('[data-agent-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        agentTab = Number(btn.getAttribute('data-agent-tab')) || 0;
        renderAgentConnect();
      });
    });
    box.querySelectorAll('[data-agent-revoke]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        api('agent_revoke', { id: btn.getAttribute('data-agent-revoke') }).then(function (json) {
          agentTokens = json.tokens || [];
          toast('Revoked. That agent can no longer reach your course.');
          renderAgentConnect();
        }, function (err) {
          btn.disabled = false;
          toast((err && err.message) || 'That did not work. Try again in a minute.');
        });
      });
    });
  }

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

    // The page keeps a short-lived coach token the server signs, never the
    // password. The view comes in pages of learners; every page is fetched,
    // then drawn once.
    var TOKEN_KEY = 'hand_learn_coach_token';
    sessionStorage.removeItem && sessionStorage.removeItem('hand_learn_coach'); // the raw password, from before
    var LISTS = ['learners', 'enrollments', 'progress', 'pins', 'events', 'achievements'];

    function fetchAll(auth) {
      var all = null;
      function next(page) {
        return api('coach', Object.assign({ course: coachCourse, page: page }, auth)).then(function (json) {
          if (json.coach_token) {
            sessionStorage.setItem(TOKEN_KEY, json.coach_token);
            auth = { coach_token: json.coach_token };
          }
          if (!all) all = json;
          else LISTS.forEach(function (k) { if (Array.isArray(json[k])) all[k] = (all[k] || []).concat(json[k]); });
          return json.more && page < 50 ? next(page + 1) : all;
        });
      }
      return next(0);
    }

    function load(auth) {
      fetchAll(auth)
        .then(function (json) {
          form.style.display = 'none';
          dash.style.display = '';
          renderDash(json);
        })
        .catch(function (err) {
          if (auth.coach_token) sessionStorage.removeItem(TOKEN_KEY);
          form.style.display = '';
          var box = form.querySelector('.form-error');
          box.textContent = auth.coach_token && err.status === 401 ? 'Please enter the password again.' : err.message;
          box.classList.add('is-visible');
        });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      load({ password: form.password.value });
    });

    var cached = sessionStorage.getItem(TOKEN_KEY);
    if (cached) load({ coach_token: cached });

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
        var cachedToken = sessionStorage.getItem(TOKEN_KEY);
        if (cachedToken) load({ coach_token: cachedToken });
      });
    }

    // Module dots: one per module, by core.progressState.
    var DOT = {
      complete: 'mod-dot--complete', testout: 'mod-dot--testout', active: 'mod-dot--active',
      skipped: 'mod-dot--skipped', stuck: 'mod-dot--stuck',
    };
    var DOT_LABEL = {
      complete: 'complete', testout: 'tested out', active: 'in progress', skipped: 'skipped for now',
      stuck: 'stuck', none: 'not started',
    };

    function renderLegend(cardsNode) {
      if (!cardsNode.parentNode || page.querySelector('[data-coach-legend]')) return;
      var legend = el('p', 'dot-legend');
      legend.setAttribute('data-coach-legend', '');
      legend.innerHTML = ['complete', 'testout', 'active', 'skipped', 'stuck', 'none'].map(function (k) {
        return '<span><span class="mod-dot' + (DOT[k] ? ' ' + DOT[k] : '') +
          '" aria-hidden="true"></span>' + DOT_LABEL[k] + '</span>';
      }).join('');
      cardsNode.parentNode.insertBefore(legend, cardsNode);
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

      var courseDoors = doorKeysOf(coachCourse);
      var course = courseByKey(coachCourse);
      var scDef = course && course.scorecardDef;
      var scLesson = null;
      lessonsOf(coachCourse).forEach(function (m) { if (m.scorecard) scLesson = m; });

      // The learner's audit scorecard, when they have one in this course.
      function scorecardDetails(prog) {
        var row = scDef && scLesson ? prog[scLesson.key] : null;
        var saved = row && row.checkpoint && row.checkpoint.scorecard;
        if (!saved) return '';
        var sc = core().normalizeScorecard(saved, scDef);
        var r = core().scoreScorecard(scDef, sc.a);
        return '<details class="learner-card__scorecard"><summary>📋 Audit scorecard: <strong>' + r.total +
          ' of 100</strong> · ' + r.answered + ' of ' + r.of + ' answered</summary>' +
          '<p>Business: ' + esc(sc.biz || 'not given') + ' · Date: ' + esc(sc.date || 'not given') +
          (r.unsure ? ' · To find out: ' + r.unsure : '') + '</p><ul>' +
          scDef.areas.map(function (area, i) {
            var a = r.areas[i];
            return '<li>' + esc(area.title) + ': ' + a.score + ' of 100 (' + a.yes + ' yes, ' + a.no + ' no, ' +
              a.unsure + ' not sure, of ' + a.of + ')</li>';
          }).join('') + '</ul></details>';
      }

      // What the learner's coding agent checked off in this course.
      var realByLearner = {};
      (Array.isArray(data.achievements) ? data.achievements : []).forEach(function (a) {
        if (a.course_key === coachCourse) (realByLearner[a.learner_id] = realByLearner[a.learner_id] || []).push(a);
      });
      function realDetails(learnerId, door) {
        var rows = realByLearner[learnerId] || [];
        var tally = core().achievementTally(course ? course.modules : [], rows, coachCourse, door || null);
        if (!tally.total) return '';
        var titles = {};
        (course ? course.modules : []).forEach(function (m) {
          (m.achievements || []).forEach(function (a) { titles[a.key] = a.title; });
        });
        if (!rows.length) return '<br>🛠 Done for real: 0 of ' + tally.total;
        return '<details class="learner-card__real"><summary>🛠 Done for real: <strong>' + tally.done + ' of ' +
          tally.total + '</strong>, reported by the learner\u2019s coding agent</summary><ul>' +
          rows.map(function (a) {
            return '<li><strong>' + esc(titles[a.achievement_key] || a.achievement_key) + '</strong> (' +
              esc(relTime(a.created_at)) + ')' + (a.note ? ': “' + esc(a.note) + '”' : '') + '</li>';
          }).join('') + '</ul></details>';
      }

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
      renderLegend(cardsNode);
      if (!learners.length) {
        cardsNode.innerHTML = '<div class="empty-note">No learners yet. Share https://handprotocol.org/learn/ to get the first one in.</div>';
      }

      learners.forEach(function (l) {
        var prog = progByLearner[l.id] || {};
        var stuck = stuckLessons(l);
        var card = el('div', 'learner-card' + (stuck.length ? ' is-stuck' : ''));

        var badges = '';
        if (l.mode === 'guided') badges += '<span class="badge badge--guided">Guided</span>';
        var enrolledHere = enrolled && enrolled[l.id];
        if (courseDoors.length) {
          badges += enrolledHere && courseDoors.indexOf(enrolledHere.door) !== -1
            ? '<span class="badge badge--door">' + esc(doorTag(enrolledHere.door)) + '</span>'
            : '<span class="badge badge--no-door">No door yet</span>';
        }
        if (l.graduated_at) badges += '<span class="badge badge--done">Graduated 🎓</span>';
        if (stuck.length) badges += '<span class="badge badge--stuck">Stuck</span>';
        else if (isQuiet(l)) badges += '<span class="badge badge--quiet">Quiet ' + relTime(l.last_seen_at) + '</span>';

        var dots = lessonsOf(coachCourse).map(function (lesson) {
          var shown = core().progressState(prog[lesson.key]);
          var cls = 'mod-dot' + (DOT[shown] ? ' ' + DOT[shown] : '');
          return '<span class="' + cls + '" title="' + esc(lesson.title) + ': ' +
            DOT_LABEL[shown] + '">' + lesson.num + '</span>';
        }).join('');

        var detail = 'Joined ' + relTime(l.created_at) + ' · Last seen <strong>' +
          relTime(l.last_seen_at) + '</strong>';
        // Where the Start here check put them, to read later scores against.
        var enr = enrolled && enrolled[l.id];
        if (enr && enr.baseline) {
          var b = core().baselineSummary(enr.baseline, lessonsOf(coachCourse).map(function (x) { return x.key; }));
          detail += '<br>🧭 Baseline: knows ' + b.known + ' of ' + b.total + ', suggested start: <strong>' +
            esc(b.start ? lessonTitle(coachCourse, b.start) : 'none') + '</strong>' +
            (enr.baseline_at ? ' (' + esc(new Date(enr.baseline_at).toLocaleDateString()) + ')' : '');
        }
        stuck.forEach(function (k) {
          var note = prog[k].checkpoint && prog[k].checkpoint.stuck_note;
          detail += '<br>🆘 Stuck on <strong>' + esc(lessonTitle(coachCourse, k)) + '</strong>' +
            (note ? ': “' + esc(note) + '”' : '');
        });
        detail += scorecardDetails(prog);
        detail += realDetails(l.id, enrolledHere && enrolledHere.door);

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
    if (hopIfMoved()) return;
    initStore();
    foldRetiredCourses();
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
    if (lessonKey || document.body.getAttribute('data-page') === 'home') initDoors();
    if (lessonKey) {
      initPins(lessonKey);
      initKnown(lessonKey);
      initSectionList(lessonKey);
      initSkipBar(lessonKey);
      initVideo(lessonKey);
      initScorecard(lessonKey);
      initCheckpoint(lessonKey);
      initStuck(lessonKey);
      renderLessonStatus(lessonKey);
      renderDoReal(lessonKey);
      // Arriving at #checkpoint (from the map's "You likely know this") is
      // the same as pressing "Jump to the checkpoint".
      if (window.location && window.location.hash === '#checkpoint') armTestOut(lessonKey);

      if (signedIn()) {
        api('view', { lesson: lessonKey }).catch(function () {});
        syncThenFlush(api('me').then(function (json) {
          setSession(json);
          renderDoor();
          renderLessonStatus(lessonKey);
          renderSectionMarks(lessonKey);
          renderDoReal(lessonKey);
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
      initBaseline();
      renderModuleMap();
      renderAgentConnect();
      if (signedIn()) {
        syncThenFlush(api('me').then(function (json) {
          setSession(json);
          renderDoor();
          renderAuthState();
          renderModuleMap();
          renderBaseline();
        }), renderModuleMap);
      }
    } else if (!lessonKey && signedIn()) {
      flushOutbox();
    }

    if (document.body.getAttribute('data-page') === 'review') initReview();
    if (document.body.getAttribute('data-page') === 'coach') initCoach();
  }
})();
