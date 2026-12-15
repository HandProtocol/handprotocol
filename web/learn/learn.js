/* Learn with HAND — course client.
   The welcome is readable logged out; every later lesson asks for a free
   account first (koH 2026-12-12; the lessons stay open source on GitHub).
   An account adds synced progress, pins, and the human-in-the-loop features
   (stuck alerts, coach visibility). Anonymous progress is kept on-device and
   synced up on signup. */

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

  // "Module 3 · Context", or "Welcome · Start here" for the first module,
  // which has no number (registry.js carries it; core.js holds the rule).
  function lessonName(lesson) {
    return lesson.name || (lesson.label ? lesson.label + ' · ' + lesson.title : lesson.title);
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
    if (Array.isArray(data.clearances)) store.clearances = data.clearances;
    saveStore(store);
  }

  // ---------------------------------------------------------------- access --
  // A course with requires (the registry) opens its certification track
  // (saved progress, the Start here check, the graded quiz, graduation) once
  // the learner finished the required course or holds a clearance; the same
  // rule as the server (core.courseAccess). Reading never locks. A signed-in
  // learner without access saves on this device only, like a signed-out
  // reader, so the page never sends what the server would refuse.
  function accessOf(courseKey) {
    var course = courseByKey(courseKey);
    if (!course || !course.requires) return { open: true, why: 'no_requirement', requires: null };
    if (!signedIn()) return { open: false, why: 'locked', requires: course.requires };
    return core().courseAccess({ course: course, enrollments: store.enrollments, clearances: store.clearances || [] });
  }
  function lockedHere(courseKey) { return signedIn() && !accessOf(courseKey).open; }

  // The short note on a gated course's pages and picker card
  // ([data-access-note="<course key>"]), hidden once the course is open to them.
  function renderAccessNotes() {
    var notes = document.querySelectorAll('[data-access-note]');
    for (var i = 0; i < notes.length; i++) {
      var key = notes[i].getAttribute('data-access-note') || currentCourse;
      notes[i].hidden = accessOf(key).open;
    }
  }

  // Signing out keeps the last course, and what was done on this device
  // signed out and never synced. Progress already synced into the account
  // (store.localOwner) is dropped: it is in the account, and the next person
  // on a shared computer must not see it or carry it into theirs. forget
  // (the Sign out button): that learner's queued saves (stuck notes, pins)
  // go too; returns how many. A session the server ended keeps them: they
  // go out when that learner signs in again, and only for them.
  function clearSession(forget) {
    var who = store.learner && store.learner.id;
    var outbox = store.outbox;
    if (forget && who) outbox = outbox.filter(function (e) { return !e || e.learner_id !== who; });
    var dropped = store.outbox.length - outbox.length;
    var keep = { local: store.localOwner ? {} : store.local, outbox: outbox, lastCourse: store.lastCourse };
    if (store.remapped) keep.remapped = store.remapped;
    store = Object.assign(core().emptyStore(), keep);
    saveStore(store);
    return dropped;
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
    if (signedIn() && !lockedHere(courseKey)) {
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

  // Pins made signed out live on this device in local[course].pins, keyed
  // "lesson#anchor", like the door and Start here choices, and go to the
  // server after sign-in (syncLocalPins).
  function localPins(courseKey) {
    var c = store.local[courseKey];
    return c && c.pins && typeof c.pins === 'object' && !Array.isArray(c.pins) ? c.pins : {};
  }
  function setLocalPin(courseKey, lesson, anchor, fields) {
    var c = core().localCourse(store.local, courseKey);
    if (!c.pins || typeof c.pins !== 'object' || Array.isArray(c.pins)) c.pins = {};
    var key = lesson + '#' + anchor;
    var prev = c.pins[key] || {};
    c.pins[key] = {
      lesson: lesson, anchor: anchor,
      title: fields.title || prev.title || anchor,
      note: fields.note !== undefined ? fields.note : prev.note || '',
      at: prev.at || new Date().toISOString(),
    };
    saveStore(store);
  }
  function removeLocalPin(courseKey, lesson, anchor) {
    delete localPins(courseKey)[lesson + '#' + anchor];
    saveStore(store);
  }
  // Pins as the review page shows them: the account's, or this device's
  // when signed out (same row shape, marked local).
  function shownPins() {
    if (signedIn()) return store.pins;
    var rows = [];
    Object.keys(store.local || {}).forEach(function (courseKey) {
      var pins = localPins(courseKey);
      Object.keys(pins).forEach(function (k) {
        var p = pins[k];
        if (p && p.lesson && p.anchor) {
          rows.push({ course_key: courseKey, lesson_key: p.lesson, anchor: p.anchor, title: p.title, note: p.note, local: true });
        }
      });
    });
    return rows;
  }

  // The open pin for a section: a pin or unpin still queued (made while
  // Learn with HAND could not be reached) wins over what the server last said,
  // so a reload before it is sent shows the section as the learner left it.
  function openPinFor(courseKey, lesson, anchor) {
    if (!signedIn()) {
      var mine = localPins(courseKey)[lesson + '#' + anchor];
      return mine ? { course_key: courseKey, lesson_key: lesson, anchor: anchor, note: mine.note || '', local: true } : null;
    }
    if (signedIn()) {
      for (var q = store.outbox.length - 1; q >= 0; q--) {
        var e = store.outbox[q];
        if ((e.action === 'pin' || e.action === 'unpin') && e.learner_id === store.learner.id && e.data &&
            e.data.course === courseKey && e.data.lesson === lesson && e.data.anchor === anchor) {
          return e.action === 'pin'
            ? { course_key: courseKey, lesson_key: lesson, anchor: anchor, title: e.data.title || null, note: e.data.note || null, queued: true }
            : null;
        }
      }
    }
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
    if (store.token && action !== 'signup' && action !== 'login' && action.indexOf('coach') !== 0 && action.indexOf('invite_') !== 0 && action !== 'numbers') {
      body.token = store.token;
    }
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        if (res.status === 401 && action !== 'login' && action !== 'coach') {
          // Signed out by the server (a sign-out on every device, an expired
          // session): the page stops looking signed in, not only the chip.
          clearSession();
          renderAccountChip();
          renderAuthState();
          if (document.documentElement && document.documentElement.classList) {
            document.documentElement.classList.remove('signed-in');
          }
        }
        if (!res.ok) {
          // The server's own words when it sent some; otherwise say what
          // happened and what to do, never "Request failed".
          var err = new Error(json.error || (res.status >= 500 || !json.error ? UNREACHABLE : 'Something went wrong. Try again.'));
          err.status = res.status;
          throw err;
        }
        if (json && json.help && typeof json.help === 'object') applyHelp(json.help);
        return json;
      });
    }, function () {
      var err = new Error(UNREACHABLE);
      err.status = 0;
      throw err;
    });
  }
  var UNREACHABLE = 'Could not reach Learn with HAND just now. Check your connection and try again in a minute. Nothing you typed is lost.';

  // ------------------------------------------------------- the help switch --
  // HAND offers human help only in the windows its funds allow. Every
  // promise of it is in the page twice: data-help="open" (hidden as built)
  // and data-help="paused". Only a state the server says is open shows the
  // open one; until it answers, and on any error, the paused one stays.
  var currentHelp = null;
  function applyHelp(help) {
    currentHelp = help && typeof help === 'object' ? help : null;
    var state = core().helpState(currentHelp);
    var root = document.documentElement;
    if (root && root.setAttribute) root.setAttribute('data-help-state', state);
    var i;
    var nodes = document.querySelectorAll('[data-help]');
    for (i = 0; i < nodes.length; i++) nodes[i].hidden = nodes[i].getAttribute('data-help') !== state;
    var date = state === 'paused' && currentHelp ? core().helpBackOnText(currentHelp.back_on) : '';
    var dates = document.querySelectorAll('[data-help-back-on]');
    for (i = 0; i < dates.length; i++) {
      dates[i].textContent = date ? ' Help is due back on ' + date + '.' : '';
      dates[i].hidden = !date;
    }
    var note = currentHelp && currentHelp.note ? String(currentHelp.note) : '';
    var notes = document.querySelectorAll('[data-help-note]');
    for (i = 0; i < notes.length; i++) {
      notes[i].textContent = note ? 'A note from HAND: ' + note : '';
      notes[i].hidden = !note;
    }
    renderModeLine();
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
    // 403: this course's certification track is not open to them (locked).
    return s === 400 || s === 403 || s === 404 || s === 409 || s === 413;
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
            console.warn('Learn with HAND: the server refused a queued save; dropping it.', err.message);
            dropQueued(entry);
          }
          // Anything else stays queued for the next page load or sign-in.
        });
      });
    });
    flushing = chain.then(function () { flushing = null; }, function (err) {
      flushing = null;
      console.error('Learn with HAND: syncing saved progress failed.', err);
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

  // Bars fill by scaling (transform), never by animating their width.
  function setScale(node, fraction) {
    if (node && node.style) node.style.transform = 'scaleX(' + Math.max(0, Math.min(1, fraction)) + ')';
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var toastNode = null;
  var toastTimer = null;
  function ensureToast() {
    if (!toastNode && document.body) {
      toastNode = el('div', 'toast');
      toastNode.setAttribute('role', 'status');
      document.body.appendChild(toastNode);
    }
  }
  function toast(message) {
    ensureToast();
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
        '<span class="nav__account-dot" aria-hidden="true"></span><span class="nav__account-name">' +
        esc(store.learner.name) + '</span>';
      chip.setAttribute('title', store.learner.name);
      var joinLink = document.querySelector('[data-join-link]');
      if (joinLink) joinLink.style.display = 'none';
    } else {
      chip.classList.remove('is-visible');
      if (chip.removeAttribute) chip.removeAttribute('title');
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
      // Kept on this device until the course is open to them.
      if (lockedHere(courseKey)) return;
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
    var writes = core().pendingChoices(store.local, store.enrollments, keys)
      .filter(function (w) { return !lockedHere(w.data.course); });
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
          console.warn('Learn with HAND: the server refused a choice saved on this device; dropping it.', err.message);
          clear();
        });
      });
    });
    return chain;
  }

  // Pins made signed out, sent once there is an account. Each is cleared
  // once the server has it or it is queued (the outbox sends it later), or
  // when the server refuses it (it would be refused again).
  function syncLocalPins() {
    if (!signedIn()) return Promise.resolve();
    var chain = Promise.resolve();
    Object.keys(store.local || {}).forEach(function (courseKey) {
      var pins = localPins(courseKey);
      Object.keys(pins).forEach(function (key) {
        chain = chain.then(function () {
          if (!signedIn()) return null;
          var p = localPins(courseKey)[key];
          function clear() { delete localPins(courseKey)[key]; saveStore(store); }
          if (!p || !p.anchor || !lessonFor(courseKey, p.lesson)) { clear(); return null; }
          var data = { course: courseKey, lesson: p.lesson, anchor: p.anchor, title: p.title || p.anchor };
          if (p.note) data.note = p.note;
          return sendOrQueue('pin', data).then(clear, function (err) {
            console.warn('Learn with HAND: the server refused a pin saved on this device; dropping it.', err.message);
            clear();
          });
        });
      });
    });
    return chain;
  }

  // A lesson's account wall sends the reader to the course home to sign up
  // or sign in, then back to that lesson. Only a same-site /learn/ path is
  // kept, for 30 minutes, and it is read once.
  var WALL_KEY = 'hand_learn_return';
  function initLessonWall() {
    var links = document.querySelectorAll('[data-wall-link]');
    Array.prototype.forEach.call(links, function (a) {
      a.addEventListener('click', function () {
        try {
          sessionStorage.setItem(WALL_KEY, JSON.stringify({ path: window.location.pathname, at: Date.now() }));
        } catch (_) {}
      });
    });
  }
  function wallReturn(take) {
    try {
      var v = JSON.parse(sessionStorage.getItem(WALL_KEY) || 'null');
      if (take) sessionStorage.removeItem(WALL_KEY);
      if (!v || typeof v.path !== 'string' || !/^\/learn\/[a-z0-9\-\/]+$/.test(v.path)) return null;
      if (!(Date.now() - v.at < 30 * 60 * 1000)) return null;
      return v.path === window.location.pathname ? null : v.path;
    } catch (_) { return null; }
  }

  // A page that shows the account wall while this browser has since signed in
  // (in another tab, or before a Back to a page the browser kept in memory)
  // loads again, so the lesson opens with the account's progress. Only that
  // direction: a sign-out somewhere else is caught by the next save (401).
  function initWallWatch() {
    if (signedIn() || !window.addEventListener || !document.querySelector('[data-lesson-wall]')) return;
    function check() {
      var s = readJson(STORE_KEY);
      if (s && s.token && s.learner && window.location && window.location.reload) window.location.reload();
    }
    window.addEventListener('pageshow', function (e) { if (e && e.persisted) check(); });
    window.addEventListener('storage', function (e) { if (!e || e.key === STORE_KEY || e.key === null) check(); });
  }

  // The welcome said after sign-up or sign-in, carried over the hop back to
  // the lesson the reader came from. Our own words, read once.
  var TOAST_KEY = 'hand_learn_toast';
  function carryToast(message) {
    try { sessionStorage.setItem(TOAST_KEY, message); } catch (_) {}
  }
  function showCarriedToast() {
    try {
      var m = sessionStorage.getItem(TOAST_KEY);
      if (!m) return;
      sessionStorage.removeItem(TOAST_KEY);
      if (signedIn()) toast(String(m).slice(0, 300));
    } catch (_) {}
  }

  function initAuthCard() {
    var card = document.querySelector('[data-auth-card]');
    if (!card) return;

    // The standard tabs pattern: one Tab stop for the pair (the selected
    // tab), arrow keys, Home and End move between them, and Tab goes on into
    // the open form.
    var tabs = Array.prototype.slice.call(card.querySelectorAll('.auth-card__tab'));
    var panels = card.querySelectorAll('[data-auth-panel]');
    function selectTab(tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.classList.toggle('is-active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
      });
      panels.forEach(function (p) {
        var on = p.getAttribute('data-auth-panel') === tab.getAttribute('data-auth-tab');
        p.hidden = !on;
        p.style.display = '';
      });
      if (focus) tab.focus();
    }
    // Arriving on #sign-in (a lesson's "Sign in" link) or #join (every
    // "Create a free account" link): that form open and in view, its first
    // field focused. #join alone would land on the top of the section, which
    // on a phone is the course notes, a screen or more above the form.
    // True when a form was opened (signed out, and the card has that tab).
    function arrive(name) {
      var tab = card.querySelector('[data-auth-tab="' + name + '"]');
      if (!tab || signedIn()) return false;
      selectTab(tab, false);
      setTimeout(function () {
        if (card.scrollIntoView) card.scrollIntoView({ block: name === 'login' ? 'center' : 'start' });
        var panel = card.querySelector('[data-auth-panel="' + name + '"]');
        var field = panel && panel.querySelector('input');
        if (!field || !field.focus) return;
        field.focus({ preventScroll: true });
        keepFocus(field);
      }, 0);
      return true;
    }
    // A browser still settling the address's #fragment (Chromium, while a
    // font is on its way) clears the focus a moment after the field takes
    // it. Give it back once, unless the visitor has touched the page since.
    function keepFocus(field) {
      if (!field.addEventListener || !field.removeEventListener || !window.addEventListener || !window.removeEventListener) return;
      var touched = false;
      var kinds = ['pointerdown', 'mousedown', 'touchstart', 'keydown'];
      function touch() { touched = true; }
      function stop() {
        field.removeEventListener('blur', lost);
        kinds.forEach(function (k) { window.removeEventListener(k, touch, true); });
      }
      function lost() {
        stop();
        setTimeout(function () {
          var at = document.activeElement;
          if (!touched && (!at || at === document.body)) field.focus({ preventScroll: true });
        }, 0);
      }
      field.addEventListener('blur', lost);
      kinds.forEach(function (k) { window.addEventListener(k, touch, true); });
      setTimeout(stop, 3000);
    }
    function arriveFromHash() {
      var hash = window.location && window.location.hash;
      if (hash === '#sign-in') return arrive('login');
      if (hash === '#join' || hash === '#sign-up') return arrive('signup');
      return false;
    }
    // A second press of a link whose #hash the address already ends in
    // changes nothing, so no hashchange comes and the browser would land on
    // the top of the section again: arrive by hand instead.
    function arriveOnPress(e) {
      var link = e && e.target && e.target.closest ? e.target.closest('a[href]') : null;
      var loc = window.location;
      if (!link || !loc || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (link.target && link.target !== '_self') return;
      if (!link.hash || link.hash !== loc.hash) return;
      if (String(link.href).split('#')[0] !== String(loc.href).split('#')[0]) return;
      if (arriveFromHash()) e.preventDefault();
    }
    arriveFromHash();
    if (window.addEventListener) {
      window.addEventListener('hashchange', arriveFromHash);
      window.addEventListener('click', arriveOnPress);
    }
    tabs.forEach(function (tab, i) {
      tab.addEventListener('click', function () { selectTab(tab, false); });
      tab.addEventListener('keydown', function (e) {
        var to = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = tabs[(i + 1) % tabs.length];
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') to = tabs[(i - 1 + tabs.length) % tabs.length];
        else if (e.key === 'Home') to = tabs[0];
        else if (e.key === 'End') to = tabs[tabs.length - 1];
        if (!to) return;
        e.preventDefault();
        selectTab(to, true);
      });
    });

    // Every error the panel shows is said (role=alert) and scrolled into
    // view: on a phone the box can sit above the screen or under the bar.
    function showError(form, message) {
      var box = form.querySelector('.form-error');
      if (!box) return;
      box.textContent = message;
      box.classList.add('is-visible');
      if (box.scrollIntoView) box.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    function clearError(form) {
      var box = form && form.querySelector('.form-error');
      if (box) { box.textContent = ''; box.classList.remove('is-visible'); }
    }

    function afterAuth(json, isNew) {
      setSession(json);
      // Progress on this device synced into another account (whose session
      // ended without a sign-out) is theirs: never poured into this one.
      if (store.localOwner && store.localOwner !== store.learner.id) {
        store.local = {};
        store.localOwner = null;
        saveStore(store);
      }
      syncLocalProgress().then(syncLocalChoices).then(syncLocalPins).then(function () {
        // From here this device's progress belongs to this account.
        if (signedIn()) { store.localOwner = store.learner.id; saveStore(store); }
      }).then(flushOutbox).then(function () {
        var welcome = isNew
          ? 'Welcome aboard, ' + store.learner.name + '! Your progress now saves automatically.' +
            (json && json.welcome_email === 'none'
              ? ' No welcome email is coming today, but you are signed in and nothing is lost.'
              : '')
          : 'Welcome back, ' + store.learner.name + '.';
        // Came here from a lesson's account wall: back to that lesson, and
        // the welcome is said there.
        var back = wallReturn(true);
        if (back) { carryToast(welcome); window.location.href = back; return; }
        renderAccountChip();
        renderAuthState();
        renderModuleMap();
        renderBaseline();
        renderDoor();
        toast(welcome);
      });
    }

    var signupForm = card.querySelector('[data-signup-form]');
    if (signupForm) {
      signupForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = signupForm.querySelector('button[type=submit]');
        btn.disabled = true;
        clearError(signupForm);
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
          shareFromForm(signupForm);
        }).catch(function (err) {
          // The email already has an account: take them to Sign in with it
          // filled in, rather than leave them stuck on Create account.
          var loginTab = card.querySelector('[data-auth-tab="login"]');
          var lf = card.querySelector('[data-login-form]');
          if (err.status === 409 && loginTab && lf) {
            loginTab.click();
            if (lf.email) lf.email.value = signupForm.email.value;
            if (lf.passcode) lf.passcode.focus({ preventScroll: true });
            showError(lf, 'That email already has an account. Sign in with your passcode. Forgot it? See below.');
            return;
          }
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
        clearError(loginForm);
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

    function signedOut(message, forget) {
      var dropped = clearSession(forget);
      if (dropped) message += ' ' + (dropped === 1 ? 'One save' : dropped + ' saves') +
        ' that could not reach Learn with HAND ' + (dropped === 1 ? 'was' : 'were') + ' removed from this computer.';
      renderAccountChip();
      renderAuthState();
      renderModuleMap();
      renderBaseline();
      toast(message);
    }

    // Queued saves get one more try, then the server is told (best effort;
    // the page forgets the token, and that learner's queue, either way).
    var signout = card.querySelector('[data-signout]');
    if (signout) {
      signout.addEventListener('click', function () {
        if (!signedIn()) return signedOut('Signed out. Your account and progress are safe.', true);
        signout.disabled = true;
        flushOutbox().catch(function () {}).then(function () {
          if (signedIn()) api('signout').catch(function () {});
          signout.disabled = false;
          signedOut('Signed out. Your account and progress are safe.', true);
        });
      });
    }

    // Sign out on every device: every session made before stops working.
    var signoutAll = card.querySelector('[data-signout-all]');
    if (signoutAll) {
      signoutAll.addEventListener('click', function () {
        if (!signedIn()) return;
        api('signout', { everywhere: true }).then(function (json) {
          var agents = json && json.agents_disconnected;
          signedOut('Signed out on every device. Your account and progress are safe.' +
            (agents ? ' Your coding ' + (agents === 1 ? 'agent was' : 'agents were') +
              ' disconnected too: make a new code on your course home to connect again.' : ''), true);
        }, function (err) {
          toast(err.status === 401 ? 'Signed out.' : 'Could not sign out everywhere. Try again in a minute.');
        });
      });
    }

    renderAuthState();
  }

  // The head script guessed from storage before first paint; now it is known.
  // On every page: a lesson's account wall goes by this class too.
  function syncSignedClass() {
    var root = document.documentElement;
    if (root && root.classList) root.classList.toggle('signed-in', signedIn());
  }

  function renderAuthState() {
    syncSignedClass();
    var card = document.querySelector('[data-auth-card]');
    if (!card) return;
    card.classList.toggle('is-signed-in', signedIn());
    if (signedIn()) {
      var nameNode = card.querySelector('[data-signed-name]');
      if (nameNode) nameNode.textContent = store.learner.name;
      renderModeLine();
    }
    renderShareToggles();
    renderAgentConnect();
  }

  // Guided help runs only while help is open: the line says which is true now.
  function renderModeLine() {
    var card = document.querySelector('[data-auth-card]');
    if (!card || !signedIn()) return;
    var modeNode = card.querySelector('[data-signed-mode]');
    if (modeNode) modeNode.textContent = core().helpModeText(store.learner.mode, currentHelp);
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
    // The label counts the numbered modules; the welcome (the first) is
    // named only while it is still open after all the others.
    var numbered = core().courseCounts(keys.slice(1), function (k) { return statusOf(currentCourse, k); });
    var wrap = document.querySelector('[data-course-progress]');
    if (wrap && total) {
      var pct = Math.round((completed / total) * 100);
      wrap.classList.toggle('is-visible', completed > 0 || counts.skipped > 0 || signedIn());
      var fill = wrap.querySelector('.course-progress__fill');
      if (fill) setScale(fill, pct / 100);
      var label = wrap.querySelector('[data-progress-label]');
      if (label) {
        // Skipped is never counted as complete; it is named beside the count.
        label.textContent = core().progressText(total, numbered.complete, completed, counts.skipped);
      }
    }

    renderRealCount(wrap);

    // The signed-in card's button and the hero's (signed in, the hero leads
    // to where the learner left off instead of to the sign-up form).
    if (total) {
      var resumeHref = nextKey ? lessonUrl(currentCourse, nextKey) : lessonUrl(currentCourse, courseByKey(currentCourse).final);
      var resumeText = !nextKey ? 'Revisit the final module →'
        : completed > 0 ? 'Continue: ' + lessonTitle(currentCourse, nextKey) + ' →'
          : 'Start the course →';
      Array.prototype.forEach.call(document.querySelectorAll('[data-resume-link]'), function (resume) {
        resume.href = resumeHref;
        resume.textContent = resumeText;
      });
    }
  }

  // ------------------------------------------------------------- pins ------

  var PIN_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/></svg>';

  // Every pin button on the page, so the state that arrives after load (the
  // server's answer, a queued pin sent) can be drawn on them.
  var pinButtons = [];
  function refreshPinButtons() {
    pinButtons.forEach(function (b) { b.setPinned(!!openPinFor(currentCourse, b.lesson, b.anchor)); });
  }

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
      // Its name is all words (the icon shows none) and says which section;
      // pressed says pinned, for those who cannot see the fill.
      btn.setAttribute('aria-label', 'Pin “' + title + '” for review later');
      btn.setAttribute('aria-pressed', 'false');
      btn.title = 'Pin for review later';
      // Right after the heading it sits beside, so Tab reaches it before
      // the section's own controls (the order you see).
      if (heading && heading.parentNode === section) heading.insertAdjacentElement('afterend', btn);
      else section.appendChild(btn);

      var noteWrap = el('div', 'pin-note');
      var noteInput = el('input');
      noteInput.type = 'text';
      noteInput.maxLength = 500;
      noteInput.placeholder = 'Optional: what feels fuzzy about this? (saves to your review list)';
      noteInput.setAttribute('aria-label', 'Note on “' + title + '” for your review list');
      var noteSave = el('button', 'btn btn--small btn--ghost', 'Save note');
      noteSave.type = 'button';
      noteWrap.appendChild(noteInput);
      noteWrap.appendChild(noteSave);
      if (btn.previousElementSibling === heading) btn.insertAdjacentElement('afterend', noteWrap);
      else if (heading) heading.insertAdjacentElement('afterend', noteWrap);

      function setPinned(pinned) {
        btn.classList.toggle('is-pinned', pinned);
        btn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
        btn.title = pinned ? 'Pinned. Click to mark reviewed' : 'Pin for review later';
      }

      pinButtons.push({ lesson: lessonKey, anchor: anchor, setPinned: setPinned });
      var existing = openPinFor(currentCourse, lessonKey, anchor);
      if (existing) {
        setPinned(true);
        if (existing.note) noteInput.value = existing.note;
      }

      btn.addEventListener('click', function () {
        var pinned = btn.classList.contains('is-pinned');
        if (!signedIn()) {
          // Kept on this device; sent to the account at sign-in.
          if (!pinned) {
            setLocalPin(currentCourse, lessonKey, anchor, { title: title });
            setPinned(true);
            noteWrap.classList.add('is-visible');
            noteInput.focus();
            toast('Pinned on this device. It is on “My review list”, and joins your account when you sign in.');
          } else {
            removeLocalPin(currentCourse, lessonKey, anchor);
            setPinned(false);
            noteWrap.classList.remove('is-visible');
            toast('Marked as reviewed. Nice.');
          }
          renderSectionMarks(lessonKey);
          return;
        }
        if (!pinned) {
          setPinned(true);
          noteWrap.classList.add('is-visible');
          noteInput.focus();
          sendOrQueue('pin', { course: currentCourse, lesson: lessonKey, anchor: anchor, title: title })
            .then(function (json) {
              renderSectionMarks(lessonKey);
              toast(json && json.queued
                ? 'Pinned on this page. It reaches your review list once Learn with HAND is back.'
                : 'Pinned for review. Find it under “My review list.”');
            }, function (err) { setPinned(false); toast(err.message || 'Could not save that pin. Try again.'); });
        } else {
          setPinned(false);
          noteWrap.classList.remove('is-visible');
          sendOrQueue('unpin', { course: currentCourse, lesson: lessonKey, anchor: anchor })
            .then(function (json) {
              renderSectionMarks(lessonKey);
              toast(json && json.queued ? 'Marked as reviewed. It syncs once Learn with HAND is back.' : 'Marked as reviewed. Nice.');
            }, function (err) { setPinned(true); toast(err.message || 'Could not update that pin. Try again.'); });
        }
      });

      function saveNote() {
        if (!signedIn()) {
          if (!openPinFor(currentCourse, lessonKey, anchor)) return;
          setLocalPin(currentCourse, lessonKey, anchor, { title: title, note: noteInput.value });
          noteWrap.classList.remove('is-visible');
          toast('Note kept with your pin on this device.');
          return;
        }
        sendOrQueue('pin', { course: currentCourse, lesson: lessonKey, anchor: anchor, title: title, note: noteInput.value })
          .then(function (json) {
            noteWrap.classList.remove('is-visible');
            toast(json && json.queued ? 'Note kept. It reaches your review list once Learn with HAND is back.' : 'Note saved with your pin.');
          }, function (err) { toast(err.message || 'Could not save the note. Try again.'); });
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
    renderCheckButton(!!(p && p.status === 'complete'));
    renderSectionMarks(lessonKey);
    renderSkipBar(lessonKey);
  }

  // The checkpoint's main button. Until the module is complete it is the
  // page's primary ("Complete Module 3", or "Finish the welcome"); once
  // complete it is done: teal, a tick and the words ("Module 3 complete",
  // "Welcome finished"), still pressable to check the answers again.
  var checkLabel = null;
  function renderCheckButton(complete) {
    var button = document.querySelector('[data-checkpoint] [data-check]');
    if (!button) return;
    if (checkLabel === null) checkLabel = button.textContent;
    if (complete === button.classList.contains('btn--done')) return;
    button.classList.toggle('btn--done', complete);
    button.classList.toggle('btn--primary', !complete);
    if (!complete) { button.textContent = checkLabel; return; }
    var m = /Module (\d+)/.exec(checkLabel);
    button.innerHTML = TICK_SVG;
    button.appendChild(el('span', null, m ? 'Module ' + m[1] + ' complete'
      : /welcome/i.test(checkLabel) ? 'Welcome finished' : 'Module complete'));
  }

  // A save from the skip bar, "I know this" or the video: signed in it goes
  // to the server (queued when that fails for a reason worth retrying);
  // signed out it stays on this device until there is an account.
  // status: 'skipped', 'in_progress' or undefined (keep the current one).
  function saveProgress(lessonKey, status, checkpoint) {
    if (!signedIn() || lockedHere(currentCourse)) {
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

  // Resolves with where the save went: 'server', 'queued', 'device' or
  // 'refused' (the server said no; its words are in .message).
  function saveLessonComplete(lessonKey, checkpoint) {
    track.event('goal_done');
    if (signedIn() && !lockedHere(currentCourse)) {
      var learnerId = store.learner.id;
      return api('progress', { lesson: lessonKey, status: 'complete', checkpoint: checkpoint })
        .then(function (json) {
          setSession(json);
          renderLessonStatus(lessonKey);
          return { where: 'server' };
        })
        .catch(function (err) {
          if (isPermanentFailure(err)) return { where: 'refused', message: err.message };
          markLocal(currentCourse, lessonKey, 'complete', checkpoint);
          queueProgress(learnerId, currentCourse, lessonKey, 'complete', checkpoint);
          renderLessonStatus(lessonKey);
          return { where: 'queued' };
        });
    }
    markLocal(currentCourse, lessonKey, 'complete', checkpoint);
    renderLessonStatus(lessonKey);
    return Promise.resolve({ where: lockedHere(currentCourse) ? 'locked' : 'device' });
  }

  // The one completion moment: the box says where it saved and the next
  // step is its button. Focus moves to it so it is read out once.
  var TICK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  function showLessonDone(lessonKey, saved) {
    var done = document.querySelector('[data-lesson-done]');
    if (!done) return;
    var here = lessonFor(currentCourse, lessonKey);
    var what = here && here.num === null ? 'Welcome finished' : 'Module complete';
    var words = {
      server: what + '. Saved to your progress.',
      queued: what + '. Saved on this device; it syncs once Learn with HAND is back.',
      device: what + ' on this device.',
      locked: what + ' on this device. Saved progress opens once this course is open to you.',
    }[saved.where] || what + '.';
    var next = nextLessonAfter(lessonKey);
    var course = courseByKey(currentCourse);
    done.innerHTML = '';
    var line = el('p', 'lesson-done__line');
    var tick = el('span', 'lesson-done__tick');
    tick.innerHTML = TICK_SVG;
    line.appendChild(tick);
    line.appendChild(el('span', null, words));
    done.appendChild(line);
    var actions = el('div', 'lesson-done__actions');
    var go = el('a', 'btn btn--primary', next ? 'Next: ' + lessonName(next) + ' ' : 'Back to the course home ');
    go.appendChild(el('span', 'btn__arrow', '→'));
    go.href = next ? next.url : (course ? course.home : '/learn/');
    actions.appendChild(go);
    if (saved.where === 'device') {
      var join = el('a', 'btn btn--quiet', 'Save it with a free account');
      join.href = (course ? course.home : '/learn/') + '#join';
      actions.appendChild(join);
    }
    done.appendChild(actions);
    done.setAttribute('role', 'status');
    done.setAttribute('tabindex', '-1');
    done.classList.add('is-visible', 'is-new');
    if (done.focus) done.focus({ preventScroll: true });
    if (done.scrollIntoView) done.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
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
  var refreshScorecard = function () {}; // set by initScorecard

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

  // The result leads with this many fixes (audit-to-action: "a list of three").
  var SCORECARD_FIRST = 3;
  var SCORECARD_FIRST_HEADS = ['', 'Start with this one', 'Start with these two', 'Start with these three'];
  // Below this, a finished scorecard adds one warm line about starting low.
  var SCORECARD_LOW = 50;

  // With "no website" answered (scorecard.json site-exists), how many website
  // detail questions that skips; 0 otherwise.
  var SCORECARD_SITE_ID = 'site-exists';
  function scorecardNoSite(def, r) {
    if (scorecard.a[SCORECARD_SITE_ID] !== 'n') return 0;
    var n = 0;
    def.areas.forEach(function (area) {
      area.items.forEach(function (item) {
        var waits = [].concat(item['if'] || []).some(function (c) { return c && c.id === SCORECARD_SITE_ID; });
        if (waits && r.skipped.indexOf(item.id) !== -1) n++;
      });
    });
    return n;
  }

  function renderScorecardResult(box) {
    var def = scorecardDef();
    var r = core().scoreScorecard(def, scorecard.a);
    var total = box.querySelector('[data-scorecard-total]');
    if (total) {
      var line = '';
      var notes = [];
      if (!r.answered) line = 'Answer a question to see the score.';
      else {
        line = 'Score: ' + r.total + ' out of 100' + (r.complete ? '' : ' so far');
        if (!r.complete) notes.push(r.answered + ' of ' + r.of + ' questions answered.');
        // A low score, warmly: where many start, and the next step.
        if (r.complete && r.total < SCORECARD_LOW) {
          notes.push('A low score is a starting point, not a grade, and a new business often starts here. ' +
            (r.fixes.length ? 'Start with the first fix below: each one you finish moves the score up.'
              : 'Start with the things to find out below.'));
        }
        if (r.urgent) {
          notes.push((r.urgent === 1 ? 'One thing' : r.urgent + ' things') +
            ' can lose a caller today: fix ' + (r.urgent === 1 ? 'it' : 'them') + ' first.');
        }
        // "Not sure" on something that can lose a caller is not a pass.
        if (r.unknownUrgent) {
          notes.push((r.unknownUrgent === 1 ? 'One thing that can lose a caller today is'
            : r.unknownUrgent + ' things that can lose a caller today are') +
            ' not known yet: find ' + (r.unknownUrgent === 1 ? 'this out first. It comes' : 'these out first. They come') +
            ' first in the things to find out.');
        }
        if (r.capped && typeof def.urgentCap === 'number') {
          notes.push('Until then the score cannot go above ' + def.urgentCap + '.');
        }
        if (r.best > r.total) {
          notes.push('It could be up to ' + r.best + ' once you find out the ' +
            (r.unsure === 1 ? 'one not-sure answer.' : r.unsure + ' not-sure answers.'));
        }
        var noSite = scorecardNoSite(def, r);
        if (noSite) {
          notes.push('Having no website does cost points, since a website is one of the places people look, but none of the ' +
            noSite + ' website detail questions count.');
        }
      }
      total.textContent = line;
      var note = box.querySelector('[data-scorecard-total-note]');
      if (!note && total.parentNode) {
        note = el('p', 'scorecard__total-note');
        note.setAttribute('data-scorecard-total-note', '');
        total.parentNode.insertBefore(note, total.nextSibling);
      }
      if (note) note.textContent = notes.join(' ');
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
          // A quiet bar: the words carry the judgement, the bar the shape.
          var meter = el('span', 'scorecard__meter');
          meter.setAttribute('aria-hidden', 'true');
          var fillNode = el('i');
          setScale(fillNode, a.score / 100);
          meter.appendChild(fillNode);
          li.appendChild(meter);
        }
        areas.appendChild(li);
      });
    }
    // The fixes, most urgent first: the first three lead ("Start with these
    // three"), the rest wait in a closed "After that" list. The first fix of
    // each urgency level in each list carries the level's heading
    // (scorecard.json urgency titles).
    var fixWrap = box.querySelector('[data-scorecard-fixes]');
    if (fixWrap) {
      fixWrap.hidden = !r.fixes.length;
      var titles = {};
      scorecardLevels(def).forEach(function (lv) { titles[lv.key] = lv.title; });
      var urgentKey = (scorecardLevels(def)[0] || {}).key;
      var fillFixes = function (list, fixes) {
        if (!list) return;
        list.innerHTML = '';
        var lastLevel = null;
        fixes.forEach(function (f) {
          var li = el('li');
          if (f.urgency && f.urgency !== lastLevel && titles[f.urgency]) {
            li.appendChild(el('h5', 'scorecard__level' + (f.urgency === urgentKey ? ' scorecard__level--now' : ''), titles[f.urgency]));
          }
          lastLevel = f.urgency;
          li.appendChild(el('strong', null, f.text));
          li.appendChild(el('p', null, f.fix));
          var lesson = lessonFor(currentCourse, f.module);
          if (lesson) {
            var a = el('a', null, 'Learn how: ' + lessonName(lesson) + ' →');
            a.href = lesson.url;
            li.appendChild(a);
          }
          list.appendChild(li);
        });
      };
      var first = r.fixes.slice(0, SCORECARD_FIRST);
      var later = r.fixes.slice(SCORECARD_FIRST);
      var firstHead = fixWrap.querySelector('[data-scorecard-first-head]');
      if (firstHead) firstHead.textContent = SCORECARD_FIRST_HEADS[first.length] || SCORECARD_FIRST_HEADS[SCORECARD_FIRST];
      fillFixes(fixWrap.querySelector('[data-scorecard-first]'), first);
      var laterBox = fixWrap.querySelector('[data-scorecard-later]');
      if (laterBox) {
        laterBox.hidden = !later.length;
        var laterHead = laterBox.querySelector('[data-scorecard-later-head]');
        if (laterHead) {
          laterHead.textContent = 'After that: ' + (later.length === 1 ? 'one more fix' : later.length + ' more fixes') +
            ', most urgent first';
        }
        fillFixes(laterBox.querySelector('[data-scorecard-later-list]'), later);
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

    var touched = false;
    function changed() {
      touched = true;
      renderScorecardApplies(box);
      renderScorecardResult(box);
      renderScorecardGate(lessonKey);
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, 800);
    }

    // The answers drawn on the inputs (at load, and again when a newer saved
    // card arrives from the server before anything was changed here).
    function drawInputs() {
      box.querySelectorAll('input[type=radio]').forEach(function (input) {
        input.checked = scorecard.a[input.name.replace(/^sc-/, '')] === input.value;
      });
      var bizIn = box.querySelector('[data-scorecard-biz]');
      if (bizIn) bizIn.value = scorecard.biz;
      var dateIn = box.querySelector('[data-scorecard-date]');
      if (dateIn) dateIn.value = scorecard.date;
    }
    // After sign-in state arrives (me): this device may hold an older copy
    // than the account (filled in on another device, or before this tab
    // last synced). Untouched, the page takes the newer saved card, so a
    // first answer here never saves over the answers made elsewhere.
    refreshScorecard = function () {
      if (touched) return;
      var saved = core().normalizeScorecard(checkpointOf(currentCourse, lessonKey).scorecard, def);
      if (!core().scorecardNewer(saved, scorecard)) return;
      scorecard = saved;
      drawInputs();
      renderScorecardApplies(box);
      renderScorecardResult(box);
      renderScorecardGate(lessonKey);
    };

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
        // Paper starts with what this is, whose it is and when.
        var headLine = box.querySelector('.scorecard__print-head');
        if (!headLine) {
          headLine = el('p', 'scorecard__print-head');
          if (box.insertBefore) box.insertBefore(headLine, box.firstChild);
        }
        headLine.textContent = ['Audit scorecard', scorecard && scorecard.biz, scorecard && scorecard.date]
          .filter(Boolean).join(' · ');
        var path = [];
        for (var n = box.parentNode; n && n !== document.body; n = n.parentNode) {
          n.classList.add('print-path');
          path.push(n);
        }
        document.body.classList.add('print-path');
        path.push(document.body);
        root.classList.add('is-printing-scorecard');
        // Paper keeps the order of the screen, the first three first, and
        // carries the rest too: "After that" prints open.
        var later = box.querySelector('[data-scorecard-later]');
        var laterWasOpen = !!(later && later.open);
        if (later) later.open = true;
        var cleared = false;
        var clear = function () {
          if (cleared) return;
          cleared = true;
          if (window.removeEventListener) window.removeEventListener('afterprint', clear);
          if (later) later.open = laterWasOpen;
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
    if (result) result.setAttribute('role', 'status');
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
        q.querySelectorAll('.quiz-q__mark').forEach(function (m) { if (m.parentNode) m.parentNode.removeChild(m); });
        q.classList.add(grade.questions[i].right ? 'is-right' : 'is-wrong');
        // Right and wrong in words as well as colour.
        if (chosen) {
          var label = chosen.closest('label');
          label.classList.add('is-chosen');
          label.appendChild(el('span', 'quiz-q__mark', grade.questions[i].right ? 'Right' : 'Not this one'));
        }
      });

      if (grade.outcome === 'pass') {
        // Came here through "Jump to the checkpoint": the module is complete
        // by test-out, and the coach sees it that way.
        var viaTestOut = testOutArmed && canTestOut(lessonKey) && statusOf(currentCourse, lessonKey) !== 'complete';
        if (viaTestOut) grade.checkpoint.via = 'testout';
        result.textContent = viaTestOut ? 'Checkpoint passed. You tested out of this module.' : 'Checkpoint passed.';
        result.className = 'checkpoint__result is-pass';
        button.disabled = true;
        saveLessonComplete(lessonKey, grade.checkpoint).then(function (saved) {
          button.disabled = false;
          if (saved.where === 'refused') {
            result.textContent = saved.message;
            result.className = 'checkpoint__result is-retry';
            return;
          }
          // One primary per view: the next step takes it over, and this
          // button shows the module done.
          renderCheckButton(true);
          showLessonDone(lessonKey, saved);
        });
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
            ? { href: next.url, label: 'Next: ' + lessonName(next) + ' →' }
            : { href: course ? course.home : '/learn/', label: 'Back to the course home →' });
        }, function (err) {
          toast(err.message || 'Could not save that. Try again.');
        }).then(function () { btn.disabled = false; });
      });
    }
    renderSkipBar(lessonKey);
  }

  // Marks on the "On this page" list: sections known or pinned.
  // On the rail the same state draws a column of marks (style.css): a tick
  // for a section you know (and the checkpoint once the module is
  // complete), an amber dot for one you pinned, so progress shows in the
  // layout. The words stay in the link for screen readers.
  function renderSectionMarks(lessonKey) {
    var known = knownSections(lessonKey);
    var p = progressFor(currentCourse, lessonKey);
    var complete = !!(p && p.status === 'complete');
    document.querySelectorAll('[data-section-list] [data-section-link]').forEach(function (a) {
      var id = a.getAttribute('data-section-link');
      var marks = [];
      var isKnown = known.indexOf(id) !== -1;
      var isDone = id === 'checkpoint' && complete;
      var isPinned = !!openPinFor(currentCourse, lessonKey, id);
      if (isKnown) marks.push('known');
      if (isDone) marks.push('done');
      if (isPinned) marks.push('pinned');
      a.classList.toggle('is-known', isKnown || isDone);
      a.classList.toggle('is-pinned', isPinned);
      var mark = a.querySelector('.section-list__mark');
      if (!marks.length) { if (mark) a.removeChild(mark); return; }
      if (!mark) { mark = el('span', 'section-list__mark'); a.appendChild(mark); }
      mark.textContent = marks.join(' · ');
    });
  }

  // Two copies of the list: folded above the lesson, and a rail beside it
  // on wide screens (CSS shows one). Both are built into the page, closed;
  // the script only marks where you are.
  function initSectionList(lessonKey) {
    var links = Array.prototype.slice.call(document.querySelectorAll('[data-section-list] [data-section-link]'));
    if (!links.length) return;
    var ids = [];
    links.forEach(function (a) {
      var id = a.getAttribute('data-section-link');
      if (ids.indexOf(id) === -1) ids.push(id);
    });
    var targets = ids.map(function (id) { return document.getElementById(id); });

    var ticking = false;
    function highlight() {
      ticking = false;
      var current = null;
      for (var i = 0; i < targets.length; i++) {
        if (targets[i] && !isHidden(targets[i]) && targets[i].getBoundingClientRect().top <= 120) current = ids[i];
      }
      links.forEach(function (a) {
        if (a.getAttribute('data-section-link') === current) a.setAttribute('aria-current', 'location');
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

      var tools = section.querySelector('[data-section-tools]');
      var know = tools && tools.querySelector('[data-know]');
      var open = tools && tools.querySelector('[data-know-open]');
      if (!know || !open) {
        tools = el('div', 'section-tools');
        know = el('button', 'btn btn--small btn--quiet', 'I know this');
        know.type = 'button';
        know.setAttribute('aria-pressed', 'false');
        know.appendChild(el('span', 'sr-only', ': ' + title));
        open = el('button', 'btn btn--small btn--quiet', 'Open');
        open.type = 'button';
        open.setAttribute('aria-expanded', 'false');
        open.hidden = true;
        tools.appendChild(know);
        tools.appendChild(open);
        if (heading) heading.insertAdjacentElement('afterend', tools);
        else section.insertBefore(tools, section.firstChild);
      }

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
      var go = el('a', 'btn btn--primary', 'Start with ' + lessonName(start) + ' →');
      go.href = start.url;
      lead.appendChild(go);
    } else if (plan.lead === 'intro' && intro) {
      lead.appendChild(el('span', null, 'You likely know every module after the welcome' +
        '. Give it a quick read for how the course works, then use each checkpoint to be sure. '));
      var open = el('a', null, 'Open the welcome →');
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
      var name = el('a', null, lessonName(lesson));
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

    var dialog = backdrop;
    var textarea = backdrop.querySelector('textarea');
    var send = backdrop.querySelector('[data-stuck-send]');
    var cancel = backdrop.querySelector('[data-stuck-cancel]');
    var intro = backdrop.querySelector('[data-stuck-intro]');
    var doneMsg = backdrop.querySelector('[data-stuck-done]');
    // Both help versions as built, put back after a signed-out visit.
    var introHtml = intro ? intro.innerHTML : '';
    var doneHtml = doneMsg ? doneMsg.innerHTML : '';

    // A <dialog> opened with showModal() keeps focus inside, makes the page
    // behind it inert, closes on Escape and gives focus back to the button.
    var join = null;
    function show(node, on) { if (node) { node.hidden = !on; node.style.display = ''; } }
    function open() {
      if (signedIn()) {
        if (intro.getAttribute('data-signed-out') !== null) {
          intro.innerHTML = introHtml;
          intro.removeAttribute('data-signed-out');
          applyHelp(currentHelp);
        }
        show(intro, true); show(textarea, true); show(send, true); show(doneMsg, false);
        if (join) show(join, false);
      } else {
        intro.setAttribute('data-signed-out', '');
        intro.textContent =
          'To send a note to HAND, create a free account first: it’s how we know who it is from. It takes a minute, and you come straight back here. Have an account but lost the passcode? Write to hand@handprotocol.org from that address.';
        show(textarea, false); show(send, false);
        if (!join) {
          var course = courseByKey(currentCourse);
          join = el('a', 'btn btn--primary', 'Create a free account');
          join.href = (course ? course.home : '/learn/') + '#join';
          send.parentNode.appendChild(join);
        }
        show(join, true);
      }
      if (dialog.showModal && !dialog.open) dialog.showModal();
      else dialog.setAttribute('open', '');
      if (signedIn()) textarea.focus();
    }
    function close() {
      if (dialog.close && dialog.open) dialog.close();
      else dialog.removeAttribute('open');
    }

    fab.addEventListener('click', open);
    cancel.addEventListener('click', close);
    // A click on the backdrop (outside the box) closes it.
    dialog.addEventListener('click', function (e) {
      if (e.target !== dialog) return;
      var r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
    });

    function sent() {
      track.event('stuck');
      show(intro, false); show(textarea, false); show(send, false); show(doneMsg, true);
      renderLessonStatus(lessonKey);
      cancel.focus();
    }
    send.addEventListener('click', function () {
      send.disabled = true;
      sendOrQueue('stuck', { course: currentCourse, lesson: lessonKey, note: textarea.value })
        .then(function (json) {
          if (json && json.queued) {
            doneMsg.textContent = 'Kept on this device: Learn with HAND could not be reached just now. ' +
              'It is sent the moment it can be, and you can also email hand@handprotocol.org.';
          } else if (doneHtml && doneMsg.innerHTML !== doneHtml) {
            doneMsg.innerHTML = doneHtml;
            applyHelp(currentHelp);
          }
          sent();
        }, function (err) {
          toast(err.message || 'Could not send that. Check your connection and try again.');
        })
        .then(function () { send.disabled = false; });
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
    if (!signedIn() || lockedHere(courseKey)) {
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
    if (!signedIn() || lockedHere(courseKey)) {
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
      '<p class="do-real__lead">Things to do for real, on your phone or computer. If you take the course in your coding agent, ' +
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
  //
  // Once an app can sign in by itself (agent_tokens answers signin: true) the
  // same box is "Connect your AI app": a tab per app with its sign-in steps,
  // and the code as "Use a code instead" where the app takes one.

  var agentTokens = null; // [{ id, label, created_at, last_used_at }] once loaded
  var agentNew = null;    // the code just made, while this page is open
  var agentTab = 0;
  var agentOs = null;        // 'unix' or 'windows', for steps that differ; guessed once
  var agentSignin = false;   // the server said apps can sign in
  var agentCodeOpen = false; // "Use a code instead" is unfolded

  function agentEndpoint() {
    var agent = registry() && registry().agent;
    return siteOrigin() + (agent ? agent.endpointPath : '/.netlify/functions/learn-mcp');
  }

  function siteOrigin() {
    return window.location && window.location.origin ? window.location.origin : 'https://handprotocol.org';
  }

  function agentCopyRow(text) {
    // A long command scrolls in its own box, so the next step stays in sight.
    var long = text.length > 200;
    return '<div class="agent-copy' + (long ? ' agent-copy--long' : '') + '"><code' +
      (long ? ' tabindex="0" role="group" aria-label="The whole command"' : '') + '>' + esc(text) + '</code>' +
      '<button class="btn btn--small" type="button" data-agent-copy="' + esc(text) + '">Copy</button></div>';
  }

  function agentOsNow() {
    if (!agentOs) {
      var nav = window.navigator || {};
      agentOs = /win/i.test(String(nav.platform || nav.userAgent || '')) ? 'windows' : 'unix';
    }
    return agentOs;
  }

  // Two buttons over steps that differ by computer, so a learner sees only
  // the ones for theirs.
  function agentOsHtml(steps) {
    if (!steps.some(function (st) { return st.os; })) return '';
    return '<div class="agent-os" role="group" aria-label="Your computer">' +
      [['unix', 'Mac or Linux'], ['windows', 'Windows']].map(function (o) {
        var on = agentOsNow() === o[0];
        return '<button class="agent-tab' + (on ? ' is-active' : '') + '" type="button" aria-pressed="' + on +
          '" data-agent-os="' + o[0] + '">' + o[1] + '</button>';
      }).join('') + '</div>';
  }

  function agentStepsHtml(all, values) {
    var steps = all.filter(function (st) { return !st.os || st.os === agentOsNow(); });
    return agentOsHtml(all) + '<ol class="agent-steps">' + steps.map(function (st) {
      var link = st.link ? core().fillAgentStep(st.link, { endpoint: encodeURIComponent(values.endpoint) }) : '';
      return '<li><p>' + esc(core().fillAgentStep(st.text, values)) + '</p>' +
        (link ? '<p class="agent-steps__go"><a class="btn btn--primary" href="' + esc(link) +
          '" target="_blank" rel="noopener noreferrer">' + esc(st.label) + '</a></p>' : '') +
        (!st.copy ? '' : !values.token && st.copy.indexOf('{token}') !== -1
          ? '<p class="agent-steps__wait">Make your code above and it shows here, ready to copy.</p>'
          : agentCopyRow(core().fillAgentStep(st.copy, values))) + '</li>';
    }).join('') + '</ol>';
  }

  function agentOnceHtml() {
    return '<p class="agent-card__once"><strong>Your code.</strong> It shows only this once, so copy it now.</p>' +
      agentCopyRow(agentNew);
  }

  function agentListHtml(title, noName, button) {
    var list = agentTokens || [];
    return '<h3 class="agent-card__sub">' + title + '</h3>' + (list.length
      ? '<ul class="agent-list">' + list.map(function (tk) {
          return '<li class="agent-list__item"><span><span class="agent-list__name">' + esc(tk.label || noName) + '</span>' +
            '<span class="agent-list__meta">Connected ' + esc(relTime(tk.created_at)) + ' · Last used ' + esc(relTime(tk.last_used_at)) + '</span></span>' +
            '<button class="btn btn--quiet agent-list__revoke" type="button" data-agent-revoke="' + esc(tk.id) + '">' + button + '</button></li>';
        }).join('') + '</ul>'
      : '<p class="agent-card__none">None yet.</p>');
  }

  // The card while an app connects with a pasted code only: pick the agent,
  // make the code, follow the steps. The steps show with or without a code, so
  // a learner who comes back later still has them.
  function agentCodeCard() {
    var setup = (registry() && registry().agent && registry().agent.setup) || [];
    var agent = setup[agentTab] || setup[0];
    var name = agent ? agent.name : 'your coding agent';
    var setupLesson = agent && agent.key === 'claude-code' ? lessonFor('claude-code', 'setup') : null;
    var html = '<div class="agent-card">' +
      '<p class="eyebrow eyebrow--accent">Connect your coding agent</p>' +
      '<h2 id="agent-connect-title">Take this course in your coding agent</h2>' +
      '<p class="agent-card__lead">Your coding agent can read you the lessons, check off what you do for real, ' +
      'and save your checkpoints here. Do this on the computer where you use it.</p>';
    if (setup.length) {
      html += '<h3 class="agent-card__sub">1. Pick your coding agent</h3>' +
        '<div class="agent-tabs" role="group" aria-label="Your coding agent">' + setup.map(function (a, i) {
          return '<button class="agent-tab' + (i === agentTab ? ' is-active' : '') + '" type="button" ' +
            'aria-pressed="' + (i === agentTab) + '" data-agent-tab="' + i + '">' + esc(a.name) + '</button>';
        }).join('') + '</div>' +
        '<p class="agent-card__note">' + (setupLesson
          ? 'No ' + esc(name) + ' yet? <a href="' + esc(setupLesson.url) + '">The setup lesson</a> walks you through it.'
          : 'You need ' + esc(name) + ' on your computer first.') + '</p>';
    }
    html += '<h3 class="agent-card__sub">2. Make your code</h3>' +
      '<p class="agent-card__note">The code lets ' + esc(name) + ' open your course and save your progress. Treat it like a password. ' +
      'You can turn it off below at any time.</p>' +
      (agentNew
        ? agentOnceHtml() + (agent ? '<p class="agent-card__note">' + esc(name) + ' needs it in the next part. If you lose it, reload this page and make a new one.</p>' : '')
        : '<button class="btn btn--primary agent-card__go" type="button" data-agent-link>Make my code</button>' +
          '<p class="form-error" role="alert" data-agent-error></p>');
    if (agent) {
      html += '<h3 class="agent-card__sub">3. Connect ' + esc(name) + '</h3>' +
        agentStepsHtml(agent.steps, { endpoint: agentEndpoint(), token: agentNew }) +
        '<p class="agent-card__done"><strong>It worked</strong> when ' + esc(name) + ' tells you where you are in the course. ' +
        'Reload this page and your agent below no longer says \u201cLast used never\u201d.</p>';
    }
    return html + agentListHtml('Connected agents', 'Coding agent', 'Revoke') + '</div>';
  }

  // The card once an app can sign in by itself.
  function agentSigninCard(apps) {
    var agent = registry().agent;
    var app = apps[agentTab] || apps[0];
    var codeEntry = app.code ? (agent.setup || []).filter(function (a) { return a.key === app.code; })[0] : null;
    var html = '<div class="agent-card">' +
      '<p class="eyebrow eyebrow--accent">Your AI app</p>' +
      '<h2 id="agent-connect-title">Connect your AI app</h2>' +
      '<p class="agent-card__lead">Take this course inside the AI app you already use. It signs in here once, then reads you ' +
      'the lessons, checks off what you do for real and saves your checkpoints.</p>' +
      '<p class="agent-card__note">What your app checks off is on your word. HAND does not watch your computer.</p>' +
      '<div class="agent-tabs" role="tablist" aria-label="Your AI app">' + apps.map(function (a, i) {
        return '<button class="agent-tab' + (i === agentTab ? ' is-active' : '') + '" type="button" role="tab" id="agent-tab-' + i + '" ' +
          'aria-controls="agent-panel" aria-selected="' + (i === agentTab ? 'true' : 'false') + '" data-agent-tab="' + i + '">' + esc(a.name) + '</button>';
      }).join('') + '</div>' +
      '<div id="agent-panel" role="tabpanel" aria-labelledby="agent-tab-' + agentTab + '">' +
      agentStepsHtml(app.steps, { endpoint: siteOrigin() + agent.signin.endpointPath });
    if (codeEntry) {
      html += '<details class="agent-code"' + (agentCodeOpen ? ' open' : '') + ' data-agent-code><summary>Use a code instead</summary>' +
        '<p class="agent-card__note">If signing in does not work for you, make a code here and paste it into ' + esc(app.name) + '.</p>' +
        (agentNew
          ? agentOnceHtml() + agentStepsHtml(codeEntry.steps, { endpoint: agentEndpoint(), token: agentNew })
          : '<button class="btn btn--primary agent-card__go" type="button" data-agent-link>Make a code</button>' +
            '<p class="form-error" role="alert" data-agent-error></p>') +
        '</details>';
    }
    return html + '</div>' + agentListHtml('Connected apps', 'An app with a code', 'Disconnect') + '</div>';
  }

  function copyText(btn, text) {
    var label = btn.getAttribute('data-label') || btn.textContent;
    btn.setAttribute('data-label', label);
    var done = function () {
      btn.textContent = 'Copied ✓';
      setTimeout(function () { btn.textContent = label; }, 1800);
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
        if ((json.signin === true) !== agentSignin) { agentSignin = json.signin === true; agentTab = 0; }
        renderAgentConnect();
      }, function (err) {
        // A server from before this card: hide it rather than show an error.
        if (err && err.status === 400) box.hidden = true;
      });
    }
    var apps = (registry() && registry().agent && registry().agent.signin && registry().agent.signin.apps) || [];
    var signin = agentSignin && apps.length > 0;
    box.innerHTML = signin ? agentSigninCard(apps) : agentCodeCard();

    var codeBox = box.querySelector('[data-agent-code]');
    if (codeBox) codeBox.addEventListener('toggle', function () { agentCodeOpen = codeBox.open; });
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
        // The card was drawn again: keep the keyboard on the tab just chosen.
        var now = box.querySelector('[data-agent-tab="' + agentTab + '"]');
        if (now && now.focus) now.focus({ preventScroll: true });
      });
    });
    box.querySelectorAll('[data-agent-os]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        agentOs = btn.getAttribute('data-agent-os') === 'windows' ? 'windows' : 'unix';
        renderAgentConnect();
        var now = box.querySelector('[data-agent-os="' + agentOs + '"]');
        if (now && now.focus) now.focus({ preventScroll: true });
      });
    });
    box.querySelectorAll('[data-agent-revoke]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        api('agent_revoke', { id: btn.getAttribute('data-agent-revoke') }).then(function (json) {
          agentTokens = json.tokens || [];
          toast(signin ? 'Disconnected. That app can no longer reach your course.' : 'Revoked. That agent can no longer reach your course.');
          renderAgentConnect();
        }, function (err) {
          btn.disabled = false;
          toast((err && err.message) || 'That did not work. Try again in a minute.');
        });
      });
    });
  }

  // ----------------------------------------------------------- review page --

  // The review list with nothing in it yet: what the page is for, what
  // will land here, and the one next step, in the card the coach sign-in
  // uses. title and lead are plain text; action is trusted markup.
  function emptyReviewCard(title, lead, action) {
    return '<div class="empty-card">' +
      '<p class="eyebrow eyebrow--accent">Your review list</p>' +
      '<h2 class="empty-card__title">' + esc(title) + '</h2>' +
      '<p class="empty-card__lead">' + esc(lead) + '</p>' +
      '<p class="eyebrow">What lands here</p>' +
      '<ol class="empty-key">' +
      '<li>Each section you pin, under its module, one tap from the lesson</li>' +
      '<li>Your note on what felt fuzzy, if you wrote one</li>' +
      '<li>“Reviewed it”, to clear a pin once it clicks</li>' +
      '</ol>' +
      '<div class="empty-card__actions">' + action + '</div></div>';
  }

  function initReview() {
    var listNode = document.querySelector('[data-pin-list]');
    if (!listNode) return;

    function render() {
      listNode.innerHTML = '';
      var course = courseByKey(currentCourse);
      var home = course ? course.home : '/learn/';
      var allPins = shownPins();
      if (!signedIn() && !allPins.length) {
        listNode.innerHTML = emptyReviewCard('Sign in to see your pins',
          'Pins are saved with your account, so they are here on any device. Pins you make before signing in stay on this device and show here too.',
          '<a class="btn btn--primary" href="' + esc(home) + '#join">Sign in or create an account</a>');
        return;
      }
      if (!signedIn()) {
        var onDevice = el('div', 'pin-device-note');
        onDevice.innerHTML = '<p>These pins are on this device only. Create a free account and they join it, so they are on every device and your HAND guide can see them.</p>' +
          '<a class="btn btn--small btn--ghost" href="' + esc(home) + '#join">Create a free account</a>';
        listNode.appendChild(onDevice);
      }
      if (!allPins.length) {
        var first = firstOpenLesson();
        var lesson = first ? lessonFor(currentCourse, first) : null;
        listNode.innerHTML = emptyReviewCard('No pins yet',
          'On any lesson, press the pin beside a section heading. That section lands here, ready to revisit alone or with your HAND guide.',
          '<a class="btn btn--primary" href="' + esc(lesson ? lesson.url : home) + '">' +
          esc(lesson ? 'Go to ' + lessonName(lesson) : 'Go to the course') + '</a>');
        return;
      }

      function row(p) {
        var item = el('div', 'pin-item' + (p.resolved_at ? ' is-resolved' : ''));
        var lesson = lessonFor(p.course_key, p.lesson_key);
        var html =
          '<div class="pin-item__row"><div>' +
          '<div class="pin-item__module">' +
          esc(lesson ? lessonName(lesson) : lessonTitle(p.course_key, p.lesson_key)) + '</div>' +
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
            if (p.local) {
              removeLocalPin(p.course_key, p.lesson_key, p.anchor);
              render();
              toast('Nice, marked as reviewed.');
              return;
            }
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
      allPins.forEach(function (p) {
        if (order.indexOf(p.course_key) === -1) order.push(p.course_key);
      });
      var groups = order.map(function (key) {
        return allPins.filter(function (p) { return p.course_key === key; });
      }).filter(function (pins) { return pins.length; });

      groups.forEach(function (pins, gi) {
        if (groups.length > 1) {
          var c = courseByKey(pins[0].course_key);
          var title = el('h2', 'eyebrow eyebrow--accent pin-group-title', c ? c.title : pins[0].course_key);
          listNode.appendChild(title);
        }
        var open = pins.filter(function (p) { return !p.resolved_at; });
        var resolved = pins.filter(function (p) { return p.resolved_at; });
        open.forEach(function (p) { listNode.appendChild(row(p)); });
        if (resolved.length) {
          listNode.appendChild(el('h2', 'eyebrow pin-group-title', 'Already reviewed'));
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
          form.hidden = true;
          dash.hidden = false;
          renderDash(json);
          initInvitePanel();
          loadInvites();
        })
        .catch(function (err) {
          if (auth.coach_token) sessionStorage.removeItem(TOKEN_KEY);
          form.hidden = false;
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

    // Sign out ([data-coach-signout], anywhere on the page): the server ends
    // every token from this password sign-in, the page forgets its token and
    // clears what it drew, so the next person at this computer sees nothing.
    page.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-coach-signout]') : null;
      if (!btn) return;
      e.preventDefault();
      var token = sessionStorage.getItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
      if (token) api('coach_signout', { coach_token: token }).catch(function () {});
      ['[data-coach-help]', '[data-coach-learners]', '[data-coach-events]', '[data-coach-summary]', '[data-coach-invites]', '[data-invite-result]'].forEach(function (sel) {
        var node = page.querySelector(sel);
        if (node) node.innerHTML = '';
      });
      dash.hidden = true;
      form.hidden = false;
      if (form.password) form.password.value = '';
    });

    // ------------------------------------------------- the Invite panel (069)
    var INVITE_STATUS = {
      not_sent: 'Not sent yet', sent: 'Sent', joined: 'Joined', expired: 'Expired', revoked: 'Taken back',
    };
    var INVITE_REASON = {
      daily_cap: 'today\'s invite limit is reached; send again tomorrow',
      recent: 'this address had an invite email in the last 30 days',
      email_unconfigured: 'email is not set up on this site',
      send_failed: 'the email did not go out',
    };
    function coachTokenNow() { return sessionStorage.getItem(TOKEN_KEY); }
    function keepToken(json) { if (json && json.coach_token) sessionStorage.setItem(TOKEN_KEY, json.coach_token); }

    // ------------------------------------------------- the help switch (069)
    // Open: stuck notes alert the team and the pages say a person will get
    // back to learners. Paused: notes are saved with no alert, and the pages
    // say a person reads them when help reopens. One button flips it.
    function renderHelpPanel(help) {
      var box = page.querySelector('[data-coach-help]');
      if (!box) return;
      var h = help && typeof help === 'object' ? help : { state: 'unknown' };
      var open = h.state === 'open';
      var next = open ? 'paused' : 'open';
      var title = open ? 'Help is open' : h.state === 'paused' ? 'Help is paused' : 'Help is not set yet';
      var lead = open
        ? 'Stuck notes go to the alerts topic, and the pages say a person at HAND will get back to learners.'
        : h.state === 'paused'
          ? 'Stuck notes are saved with no alert, and the pages say a person reads them when help reopens.'
          : 'The pages say help is paused until you choose. Stuck notes still alert the team.';
      var facts = [];
      var date = core().helpBackOnText(h.back_on);
      if (!open && date) facts.push('Back on ' + date);
      if (h.note) facts.push('Note: ' + h.note);
      if (h.changed_at) facts.push('Changed ' + relTime(h.changed_at));
      box.className = 'coach-help' + (open ? ' is-open' : ' is-paused');
      box.innerHTML =
        '<h2 class="coach-help__title" id="coach-help-title">' + esc(title) + '</h2>' +
        '<p class="coach-help__lead">' + esc(lead) + '</p>' +
        (facts.length ? '<p class="coach-help__facts">' + esc(facts.join(' · ')) + '</p>' : '') +
        '<form class="coach-help__form" data-coach-help-form novalidate>' +
        '<div class="form-error" role="alert"></div>' +
        (next === 'paused'
          ? '<div class="field"><label for="help-back-on">Back on (optional)</label>' +
            '<input id="help-back-on" name="back_on" type="date" aria-label="Back on (optional)"></div>'
          : '') +
        '<div class="field"><label for="help-note">Note for learners (optional)</label>' +
        '<input id="help-note" name="note" type="text" maxlength="200" aria-label="Note for learners (optional)" value="' + esc(h.note || '') + '"></div>' +
        '<button class="btn btn--primary" type="submit">' + (next === 'open' ? 'Open help' : 'Pause help') + '</button>' +
        '<p class="coach-help__result" data-coach-help-result role="status"></p>' +
        '</form>';
      var f = box.querySelector('[data-coach-help-form]');
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var ask = next === 'open'
          ? 'Open help? The pages will say a person at HAND will get back to learners, and stuck notes will alert the team.'
          : 'Pause help? The pages will say notes are read when help reopens, and stuck notes will not alert anyone.';
        if (window.confirm && !window.confirm(ask)) return;
        var btn = f.querySelector('button[type="submit"]');
        btn.disabled = true;
        var errBox = f.querySelector('.form-error');
        api('coach_help', {
          coach_token: coachTokenNow(), state: next,
          back_on: f.back_on ? f.back_on.value : null,
          note: f.note ? f.note.value : null,
        }).then(function (json) {
          keepToken(json);
          renderHelpPanel(Object.assign({}, json.help, { changed_at: json.changed_at }));
          var n = json.asked_while_paused || 0;
          var out = page.querySelector('[data-coach-help-result]');
          if (out) {
            out.textContent = next === 'open'
              ? (n ? 'Help is open. ' + n + ' learner' + (n === 1 ? '' : 's') + ' asked while it was paused: they are first in the list below.' : 'Help is open.')
              : 'Help is paused.';
          }
        }, function (err) {
          btn.disabled = false;
          errBox.textContent = err.message;
          errBox.classList.add('is-visible');
        });
      });
    }
    var invitePanelReady = false;
    function initInvitePanel() {
      var f = page.querySelector('[data-coach-invite]');
      if (!f) return;
      var courses = registry() ? registry().courses : [];
      var select = f.querySelector('[data-invite-course]');
      select.innerHTML = courses.map(function (c) {
        return '<option value="' + esc(c.key) + '"' + (c.key === coachCourse ? ' selected' : '') + '>' +
          esc(c.title) + (c.status === 'draft' ? ' (draft)' : '') + '</option>';
      }).join('');
      // One tick per course that needs another first. Every tick starts unticked.
      var clears = f.querySelector('[data-invite-clears]');
      var gatedCourses = courses.filter(function (c) { return !!c.requires; });
      clears.hidden = !gatedCourses.length;
      clears.innerHTML = gatedCourses.map(function (c) {
        return '<label><input type="checkbox" name="clears" value="' + esc(c.key) + '"> Also give clearance for ' + esc(c.title) + '</label>';
      }).join('');
      if (invitePanelReady) return;
      invitePanelReady = true;
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var box = f.querySelector('.form-error');
        var out = f.querySelector('[data-invite-result]');
        box.classList.remove('is-visible');
        out.textContent = '';
        var invites = String(f.emails.value || '').split(/\n+/).map(function (line) {
          var parts = line.split(',');
          var item = { email: parts[0].trim() };
          if (parts[1] && parts[1].trim()) item.name = parts[1].trim();
          return item;
        }).filter(function (x) { return x.email; });
        if (!invites.length) { box.textContent = 'Add at least one email address.'; box.classList.add('is-visible'); return; }
        if (invites.length > 20) { box.textContent = 'At most 20 addresses at a time.'; box.classList.add('is-visible'); return; }
        var picked = Array.prototype.filter.call(f.querySelectorAll('input[name="clears"]'), function (x) { return x.checked; })
          .map(function (x) { return x.value; });
        var btn = f.querySelector('button[type="submit"]');
        btn.disabled = true;
        api('coach_invite', { coach_token: coachTokenNow(), course: select.value, invites: invites, clears: picked })
          .then(function (json) {
            keepToken(json);
            btn.disabled = false;
            var lines = [];
            if (json.sent) lines.push(json.sent + ' sent.');
            if (json.already_learner) lines.push(json.already_learner + ' already ' + (json.already_learner === 1 ? 'has' : 'have') + ' an account' + (picked.length ? ', and now ' + (json.already_learner === 1 ? 'has' : 'have') + ' clearance.' : '.'));
            if (json.not_sent) lines.push(json.not_sent + ' not sent yet. Use Send again below.');
            if (json.invalid) lines.push(json.invalid + ' did not look like an email address.');
            out.textContent = lines.join(' ');
            json.results.forEach(function (r) {
              if (r.status === 'not_sent') out.textContent += ' ' + r.email + ': ' + (INVITE_REASON[r.reason] || 'not sent') + '.';
            });
            f.emails.value = '';
            loadInvites();
          }, function (err) {
            btn.disabled = false;
            box.textContent = err.message;
            box.classList.add('is-visible');
          });
      });
    }

    function loadInvites() {
      var list = page.querySelector('[data-coach-invites]');
      if (!list || !coachTokenNow()) return;
      api('coach_invites', { coach_token: coachTokenNow() }).then(function (json) {
        keepToken(json);
        if (!json.invites.length) {
          list.innerHTML = '<div class="empty-note"><p>No invites yet.</p></div>';
          return;
        }
        list.innerHTML = '<ul class="invite-list">' + json.invites.map(function (r) {
          var open = r.status === 'not_sent' || r.status === 'sent' || r.status === 'expired';
          var again = r.status === 'not_sent' || r.status === 'expired';
          return '<li class="invite-row"><span class="invite-row__who">' + esc(r.email) +
            (r.invitee_name ? ' (' + esc(r.invitee_name) + ')' : '') + '</span>' +
            '<span class="invite-row__what">' + esc(lessonsCourseTitle(r.course_key)) +
            ((r.clears || []).length ? ', with clearance' : '') + '</span>' +
            '<span class="badge">' + esc(INVITE_STATUS[r.status] || r.status) + '</span>' +
            (again ? '<button class="btn btn--quiet" type="button" data-invite-resend="' + esc(r.id) + '">Send again</button>' : '') +
            (open ? '<button class="btn btn--quiet" type="button" data-invite-revoke="' + esc(r.id) + '">Take back</button>' : '') +
            '</li>';
        }).join('') + '</ul>';
      }, function (err) {
        list.innerHTML = '';
        list.appendChild(el('p', 'field__hint', err.message));
      });
    }
    function lessonsCourseTitle(key) {
      var c = courseByKey(key);
      return c ? c.title : key;
    }

    page.addEventListener('click', function (e) {
      var resend = e.target && e.target.closest ? e.target.closest('[data-invite-resend]') : null;
      var revoke = e.target && e.target.closest ? e.target.closest('[data-invite-revoke]') : null;
      var btn = resend || revoke;
      if (!btn || !coachTokenNow()) return;
      e.preventDefault();
      btn.disabled = true;
      var action = resend ? 'coach_invite_resend' : 'coach_invite_revoke';
      api(action, { coach_token: coachTokenNow(), id: btn.getAttribute(resend ? 'data-invite-resend' : 'data-invite-revoke') })
        .then(function (json) {
          keepToken(json);
          var r = json.result;
          toast(resend
            ? (r && r.status === 'sent' ? 'Sent again.' : r && r.status === 'already_learner' ? 'They already have an account.' : 'Not sent: ' + (INVITE_REASON[r && r.reason] || 'not sent') + '.')
            : 'Invite taken back.');
          loadInvites();
        }, function (err) {
          btn.disabled = false;
          toast(err.message);
        });
    });

    // "Give clearance" / "Take back clearance" beside a learner (069).
    page.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-coach-clear]') : null;
      if (!btn) return;
      e.preventDefault();
      var token = sessionStorage.getItem(TOKEN_KEY);
      if (!token) return;
      btn.disabled = true;
      api('coach_clear', {
        coach_token: token, learner_id: btn.getAttribute('data-learner'),
        clear_course: btn.getAttribute('data-coach-clear'), give: btn.getAttribute('data-give') === 'true',
      }).then(function (json) {
        if (json.coach_token) sessionStorage.setItem(TOKEN_KEY, json.coach_token);
        toast(json.cleared ? 'Clearance given.' : 'Clearance taken back.');
        load({ coach_token: sessionStorage.getItem(TOKEN_KEY) });
      }, function (err) {
        btn.disabled = false;
        toast(err.message);
      });
    });

    // A course switcher, only when the registry has more than one course.
    function renderSwitcher() {
      var courses = registry() ? registry().courses : [];
      var summary = page.querySelector('[data-coach-summary]');
      if (courses.length < 2 || !summary || !summary.parentNode) return;
      var wrap = page.querySelector('[data-coach-course]');
      if (!wrap) {
        wrap = el('div', 'field coach-course');
        wrap.setAttribute('data-coach-course', '');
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
      renderHelpPanel(data.help);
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
        return '<details class="learner-card__scorecard"><summary>Audit scorecard: <strong>' + r.total +
          ' of 100</strong> · ' + r.answered + ' of ' + r.of + ' answered</summary>' +
          '<p>Business: ' + esc(sc.biz || 'not given') + ' · Date: ' + esc(sc.date || 'not given') +
          (r.unsure ? ' · To find out: ' + r.unsure : '') + '</p><ul>' +
          scDef.areas.map(function (area, i) {
            var a = r.areas[i];
            if (a.applies === false) return '<li>' + esc(area.title) + ': does not apply</li>';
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
        if (!rows.length) return '<br>Done for real: 0 of ' + tally.total;
        return '<details class="learner-card__real"><summary>Done for real: <strong>' + tally.done + ' of ' +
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

      // Learner cards: who asked while help was paused first, then stuck,
      // then quiet, then recent activity.
      var askedPaused = Array.isArray(data.asked_while_paused) ? data.asked_while_paused : [];
      var learners = inCourse.slice().sort(function (a, b) {
        var sa = askedPaused.indexOf(a.id) !== -1 ? -1 : stuckLessons(a).length ? 0 : isQuiet(a) ? 1 : 2;
        var sb = askedPaused.indexOf(b.id) !== -1 ? -1 : stuckLessons(b).length ? 0 : isQuiet(b) ? 1 : 2;
        if (sa !== sb) return sa - sb;
        return new Date(b.last_seen_at) - new Date(a.last_seen_at);
      });

      var cardsNode = page.querySelector('[data-coach-learners]');
      cardsNode.innerHTML = '';
      var gated = (registry() ? registry().courses : []).filter(function (c) { return !!c.requires; });
      renderLegend(cardsNode);
      if (!learners.length) {
        var courseHome = 'https://handprotocol.org' + (course ? course.home : '/learn/');
        cardsNode.innerHTML = '<div class="empty-note"><p class="empty-note__title">No learners in this course yet</p>' +
          '<p>Send someone the course link. They show up here the moment they create an account.</p>' +
          '<div class="empty-note__actions"><button class="btn btn--primary" type="button" data-copy-course>Copy the course link</button></div></div>';
        var copyCourse = cardsNode.querySelector('[data-copy-course]');
        copyCourse.addEventListener('click', function () { copyText(copyCourse, courseHome); });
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
        if (l.graduated_at) badges += '<span class="badge badge--done">Graduated</span>';
        if (askedPaused.indexOf(l.id) !== -1) badges += '<span class="badge badge--stuck">Asked while help was paused</span>';
        if (stuck.length) badges += '<span class="badge badge--stuck">Stuck</span>';
        else if (isQuiet(l)) badges += '<span class="badge badge--quiet">Quiet ' + relTime(l.last_seen_at) + '</span>';

        var dots = lessonsOf(coachCourse).map(function (lesson) {
          var shown = core().progressState(prog[lesson.key]);
          var cls = 'mod-dot' + (DOT[shown] ? ' ' + DOT[shown] : '');
          // The welcome's dot has no number: W.
          return '<span class="' + cls + '" title="' + esc(lessonName(lesson)) + ': ' +
            DOT_LABEL[shown] + '">' + (lesson.num === null || lesson.num === undefined ? 'W' : esc(String(lesson.num))) + '</span>';
        }).join('');

        var detail = 'Joined ' + relTime(l.created_at) + ' · Last seen <strong>' +
          relTime(l.last_seen_at) + '</strong>';
        // Where the Start here check put them, to read later scores against.
        var enr = enrolled && enrolled[l.id];
        if (enr && enr.baseline) {
          var b = core().baselineSummary(enr.baseline, lessonsOf(coachCourse).map(function (x) { return x.key; }));
          detail += '<br>Baseline: knows ' + b.known + ' of ' + b.total + ', suggested start: <strong>' +
            esc(b.start ? lessonTitle(coachCourse, b.start) : 'none') + '</strong>' +
            (enr.baseline_at ? ' (' + esc(new Date(enr.baseline_at).toLocaleDateString()) + ')' : '');
        }
        stuck.forEach(function (k) {
          var note = prog[k].checkpoint && prog[k].checkpoint.stuck_note;
          detail += '<br>Stuck on <strong>' + esc(lessonTitle(coachCourse, k)) + '</strong>' +
            (note ? ': “' + esc(note) + '”' : '');
        });
        detail += scorecardDetails(prog);
        detail += realDetails(l.id, enrolledHere && enrolledHere.door);

        var openPins = (pinsByLearner[l.id] || []).filter(function (p) { return !p.resolved_at; });
        var pinsHtml = openPins.length
          ? '<ul class="learner-card__pins">' + openPins.map(function (p) {
              return '<li>Pinned: ' + esc(p.title || p.anchor) + ' <em>(' +
                esc(lessonTitle(coachCourse, p.lesson_key)) + ')</em>' +
                (p.note ? ': “' + esc(p.note) + '”' : '') + '</li>';
            }).join('') + '</ul>'
          : '';

        // Clearances (069): one button per course with a requirement.
        var clearHtml = '';
        if (Array.isArray(data.clearances)) {
          gated.forEach(function (g) {
            var live = data.clearances.some(function (c) { return c.learner_id === l.id && c.course_key === g.key && !c.revoked_at; });
            if (live) badges += '<span class="badge badge--done">Cleared for ' + esc(g.short || g.title) + '</span>';
            clearHtml += '<button class="btn btn--quiet" type="button" data-coach-clear="' + esc(g.key) + '" data-learner="' +
              esc(l.id) + '" data-give="' + (live ? 'false' : 'true') + '">' +
              (live ? 'Take back clearance for ' : 'Give clearance for ') + esc(g.short || g.title) + '</button>';
          });
        }

        card.innerHTML =
          '<div class="learner-card__head"><div>' +
          '<div class="learner-card__name">' + esc(l.name) + '</div>' +
          '<div class="learner-card__email">' + esc(l.email) + '</div></div>' +
          '<div class="learner-card__badges">' + badges + '</div></div>' +
          '<div class="learner-card__modules">' + dots + '</div>' +
          '<div class="learner-card__detail">' + detail + '</div>' + pinsHtml +
          (clearHtml ? '<div class="learner-card__actions">' + clearHtml + '</div>' : '');
        cardsNode.appendChild(card);
      });

      // Event feed
      var feed = page.querySelector('[data-coach-events]');
      feed.innerHTML = '';

      data.events.slice(0, 60).forEach(function (ev) {
        var who = byId[ev.learner_id] ? byId[ev.learner_id].name : 'Someone';
        var row = el('div', 'event-row');
        var what = ev.kind.replace(/_/g, ' ');
        var lesson = ev.lesson_key ? ' · ' + lessonTitle(ev.course_key || coachCourse, ev.lesson_key) : '';
        var note = ev.detail && ev.detail.note ? ': “' + ev.detail.note + '”' : '';
        row.innerHTML = '<time>' + esc(relTime(ev.created_at)) + '</time><span>' +
          '<strong>' + esc(who) + '</strong> ' +
          esc(what + lesson + note) + '</span>';
        feed.appendChild(row);
      });
    }
  }

  // ------------------------------------------------------------------ boot --

  // A page cached from before learn-core.js or registry.js existed won't
  // load them: fetch what is missing here so an old page with this script
  // still works.
  // ------------------------------------------------------------------ join --
  // /learn/join/?i=<token>: an invite (069). The page asks invite_info, says
  // who invited them and to what, and shows the sign-up form with the invited
  // address fixed. A link that cannot be used says so, with the way on.
  function inviteToken() {
    var m = /[?&]i=([A-Za-z0-9_-]{1,80})/.exec((window.location && window.location.search) || '');
    return m ? m[1] : '';
  }

  function initJoin() {
    var page = document.querySelector('[data-join]');
    if (!page) return;
    var lede = page.querySelector('[data-join-lede]');
    var closed = page.querySelector('[data-join-closed]');
    var card = page.querySelector('[data-join-card]');
    var form = page.querySelector('[data-join-form]');
    var token = inviteToken();
    // A link that cannot be used says only that, and what to do next: the
    // heading changes, the lede steps out of sight, the note under it says
    // the rest. The lede is the page's live region, so it still says the
    // news to a screen reader (a heading's new words are not read out).
    function shut() {
      var title = page.querySelector('[data-join-title]');
      if (title) title.textContent = 'This invite link cannot be used';
      lede.textContent = 'This invite link cannot be used.';
      lede.classList.add('sr-only');
      closed.hidden = false;
      card.hidden = true;
    }
    if (!token) { shut(); return; }
    api('invite_info', { invite: token }).then(function (info) {
      if (!info.open || !info.course) { shut(); return; }
      var also = (info.clears || []).filter(function (c) { return c.key !== info.course.key; });
      lede.textContent = info.inviter + ' invited you to "' + info.course.title + '", a free course.' +
        (also.length ? ' It also opens "' + also.map(function (c) { return c.title; }).join('", "') + '" for you.' : '');
      form.email.value = info.email;
      if (info.name && !form.name.value) form.name.value = info.name;
      card.hidden = false;
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var box = form.querySelector('.form-error');
        var btn = form.querySelector('button[type="submit"]');
        box.classList.remove('is-visible');
        btn.disabled = true;
        api('signup', {
          course: info.course.key, invite: token, name: form.name.value, email: info.email,
          passcode: form.passcode.value, mode: form.mode.value, website: form.website.value,
        }).then(function (json) {
          setSession(json);
          store.lastCourse = info.course.key;
          saveStore(store);
          shareFromForm(form).then(function () { window.location.href = info.course.home; });
        }, function (err) {
          btn.disabled = false;
          box.textContent = err.message;
          box.classList.add('is-visible');
        });
      });
    }, function (err) {
      lede.textContent = err.message;
    });
  }

  // /learn/join/stop/?i=<token>: "do not email me again". Only the button
  // changes anything; a bare visit (a mail scanner) does not.
  function initJoinStop() {
    var page = document.querySelector('[data-join-stop]');
    if (!page) return;
    var btn = page.querySelector('[data-stop-confirm]');
    var done = page.querySelector('[data-stop-done]');
    var error = page.querySelector('[data-stop-error]');
    var token = inviteToken();
    btn.addEventListener('click', function () {
      if (!token) {
        error.textContent = 'This link is missing its code. Write to hand@handprotocol.org and we will stop the emails by hand.';
        error.classList.add('is-visible');
        return;
      }
      btn.disabled = true;
      api('invite_block', { invite: token }).then(function (json) {
        btn.hidden = true;
        done.textContent = json.message || 'Done. HAND will not send invites to this address again.';
        done.hidden = false;
        if (done.focus) done.focus();
      }, function (err) {
        btn.disabled = false;
        error.textContent = err.message;
        error.classList.add('is-visible');
      });
    });
  }

  // The open numbers page: counts only, filled in from the API. A count the
  // server could not read, or no answer at all, reads "not available".
  function initNumbers() {
    var page = document.querySelector('[data-numbers]');
    if (!page) return;
    var note = page.querySelector('[data-numbers-note]');
    function fill(json) {
      var cells = page.querySelectorAll('[data-count]');
      for (var i = 0; i < cells.length; i++) {
        var cell = cells[i];
        var name = cell.getAttribute('data-count');
        var key = cell.getAttribute('data-course');
        var n = key ? ((json && json.courses && json.courses[key]) || {})[name] : json && json[name];
        cell.textContent = typeof n === 'number' && isFinite(n) ? n.toLocaleString('en-US') : 'not available';
      }
    }
    api('numbers', {}).then(function (json) {
      fill(json);
      var at = json && json.as_of ? new Date(json.as_of) : null;
      note.textContent = at && !isNaN(at.getTime())
        ? 'Counted at ' + at.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) + '. The counts refresh every few minutes.'
        : 'The counts refresh every few minutes.';
    }, function () {
      fill(null);
      note.textContent = 'The counts could not be loaded just now. Try again in a minute.';
    });
  }

  // ---------------------------------------------------------- time beacon --
  // How long each part of a lesson is on screen, so HAND can make the
  // lessons better (koH 2026-12-11). Kohsi keeps the numbers; the page posts
  // them to our own function (netlify/functions/learn-beacon.js) when it is
  // hidden or left. No cookie, no id, nothing stored for it on this device:
  // a reader is an anonymous count. Only a signed-in learner who ticked
  // "Share how long I spend on each part" sends their session token, so
  // their time is linked to them. The choice is kept per account in the
  // store (store.shareTime) and sent to Kohsi when it changes.
  var BEACON = '/.netlify/functions/learn-beacon';
  var BEACON_MAX_EVENTS = 40;
  var SECTION_MIN_MS = 1000;
  var SECTION_MAX_MS = 60 * 60 * 1000;

  function sharingTime() {
    return signedIn() && !!store.shareTime && store.shareTime.on === true &&
      store.shareTime.learner === store.learner.id;
  }

  function beaconBody(extra) {
    var body = Object.assign({ events: [] }, extra || {});
    // A change of choice says only the new choice (optIn); a plain batch
    // from a learner who said yes says share.
    if (typeof body.optIn === 'boolean') body.token = store.token;
    else if (sharingTime()) { body.token = store.token; body.share = true; }
    return JSON.stringify(body);
  }

  var track = (function () {
    var queue = [];
    var times = {};
    var visible = {};
    var since = null;
    var started = false;

    function lang() {
      var l = document.documentElement && document.documentElement.getAttribute('lang');
      return l && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(l) ? l : undefined;
    }
    function event(kind, extra) {
      if (!started) return;
      var e = Object.assign({ kind: kind, page: window.location.pathname, at: new Date().toISOString() }, extra || {});
      var l = lang();
      if (l) e.lang = l;
      queue.push(e);
      if (queue.length >= BEACON_MAX_EVENTS) flush();
    }
    function anyVisible() {
      for (var k in visible) if (visible[k]) return true;
      return false;
    }
    function isHidden() { return document.visibilityState === 'hidden'; }
    // Adds the time since the last look to every section in the reading band.
    function commit() {
      if (since === null) return;
      var t = Date.now();
      var d = t - since;
      since = t;
      for (var k in visible) if (visible[k]) times[k] = (times[k] || 0) + d;
    }
    function resume() { since = !isHidden() && anyVisible() ? Date.now() : null; }

    function send(json) {
      try {
        if (navigator.sendBeacon && navigator.sendBeacon(BEACON, new Blob([json], { type: 'application/json' }))) return;
      } catch (_) { /* a browser that refuses a JSON beacon: fetch below */ }
      if (window.fetch) {
        fetch(BEACON, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json, keepalive: true })
          .catch(function () {});
      }
    }
    function flush() {
      commit();
      for (var k in times) {
        var ms = Math.min(Math.round(times[k]), SECTION_MAX_MS);
        if (ms >= SECTION_MIN_MS) queue.push({ kind: 'section_time', page: window.location.pathname, section: k, ms: ms, at: new Date().toISOString() });
      }
      times = {};
      var l = lang();
      while (queue.length) {
        var batch = queue.splice(0, BEACON_MAX_EVENTS);
        if (l) batch.forEach(function (e) { if (!e.lang) e.lang = l; });
        send(beaconBody({ events: batch }));
      }
    }

    // A lesson's sections are timed while they cross a band in the middle of
    // the screen, so one part counts at a time; a hidden tab counts nothing.
    function start(lessonKey) {
      // Never in the way of the page: a browser (or test page) without these
      // simply sends nothing.
      if (started || !document.addEventListener || !window.addEventListener ||
          !window.location || typeof window.location.pathname !== 'string') return;
      started = true;
      event('view');
      if (lessonKey && 'IntersectionObserver' in window) {
        var nodes = document.querySelectorAll('.lesson section[data-pin][id]');
        var io = new IntersectionObserver(function (entries) {
          commit();
          entries.forEach(function (en) { visible[en.target.id] = en.isIntersecting; });
          resume();
        }, { rootMargin: '-45% 0px -45% 0px' });
        Array.prototype.forEach.call(nodes, function (n) { if (/^[a-z0-9][a-z0-9-]{0,79}$/.test(n.id)) io.observe(n); });
      }
      document.addEventListener('visibilitychange', function () {
        if (isHidden()) { flush(); since = null; } else resume();
      });
      window.addEventListener('pagehide', flush);
    }

    return { start: start, event: event, flush: flush };
  })();

  // The share-time boxes on the learner's own pages (data-share-toggle).
  function renderShareToggles() {
    var on = sharingTime();
    Array.prototype.forEach.call(document.querySelectorAll('[data-share-toggle]'), function (box) { box.checked = on; });
  }

  // Saves the learner's choice on this device and tells Kohsi. Turning it
  // off holds on this device whatever the answer; turning it on holds only
  // once it is saved. Resolves true when saved.
  function setShareChoice(on) {
    if (!signedIn()) return Promise.resolve(false);
    var prev = store.shareTime || null;
    var body = beaconBody({ events: [], optIn: !!on });
    store.shareTime = { learner: store.learner.id, on: !!on };
    saveStore(store);
    renderShareToggles();
    function failed() {
      if (on) { store.shareTime = prev; saveStore(store); renderShareToggles(); }
      toast(on
        ? 'Could not save your choice just now. Try again in a minute.'
        : 'Turned off on this device. HAND could not be told just now; try again in a minute.');
      return false;
    }
    return fetch(BEACON, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true })
      .then(function (res) { return res.status === 204 || res.status === 200 ? true : failed(); }, failed);
  }

  function initShareToggles() {
    renderShareToggles();
    Array.prototype.forEach.call(document.querySelectorAll('[data-share-toggle]'), function (box) {
      box.addEventListener('change', function () {
        var want = box.checked;
        setShareChoice(want).then(function (saved) {
          if (saved) toast(want ? 'Thank you. Your time on each part is now shared with HAND.' : 'Turned off. Your time is no longer linked to you.');
        });
      });
    });
  }

  // A sign-up form's box (name="share_time"): ticked means yes, sent once
  // the account exists. Never ticked as built.
  function shareFromForm(form) {
    var box = form && form.querySelector('input[name="share_time"]');
    return box && box.checked ? setShareChoice(true) : Promise.resolve(false);
  }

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
        console.error('Learn with HAND: could not load ' + src + '; some features will not work.');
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

  // Smooth scrolling only for a jump the learner asks for: a link to a
  // place on this page (On this page, Jump to the checkpoint). It goes on
  // as the link is pressed and off once the page has arrived, so a landing
  // from another page on #a-section, the browser's own scrolls and any
  // script's scrollIntoView stay instant (a long glide left buttons moving
  // under the pointer). style.css sets it only when motion is welcome.
  function armSmoothScroll() {
    var root = document.documentElement;
    if (!document.addEventListener || !window.addEventListener) return;
    var timer = null;
    function off() { root.classList.remove('is-gliding'); timer = null; }
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
      if (!a || a.getAttribute('href').length < 2 || e.defaultPrevented) return;
      root.classList.add('is-gliding');
      if (timer) clearTimeout(timer);
      // scrollend where the browser has it; the timer covers the rest.
      timer = setTimeout(off, 1500);
    }, true);
    window.addEventListener('scrollend', function () { if (timer) { clearTimeout(timer); off(); } });
  }

  // On a course's first module, the first pin, "I know this", the
  // checkpoint and "I'm stuck" wear the numbers the picture on the course
  // home gives them (1 to 4), so the two read as the same thing.
  // Each number sits in the flow beside its control, never on top of text,
  // and never inside a named button (its name must hold what it shows).
  // Shown until the learner has had them on screen once; this device
  // remembers that (TOUR_SEEN_KEY) and the numbers do not come back.
  var TOUR_SEEN_KEY = 'hand_learn_tour_seen';
  function tourSeen() {
    try { return window.localStorage.getItem(TOUR_SEEN_KEY) === '1'; } catch (_) { return false; }
  }
  function markTourSeen() {
    try { window.localStorage.setItem(TOUR_SEEN_KEY, '1'); } catch (_) { /* private mode: shows again */ }
  }

  function initMarkerTour(lessonKey) {
    var course = courseByKey(currentCourse);
    if (!course || !course.modules.length || course.modules[0].key !== lessonKey) return;
    if (tourSeen()) return;
    var first = document.querySelector('.lesson section[data-pin]');
    var pin = first && first.querySelector('.pin-btn');
    var know = first && first.querySelector('[data-know]');
    var checkEyebrow = document.querySelector('.checkpoint__head .eyebrow');
    var fab = document.querySelector('[data-stuck-fab]');
    var badges = [];
    function badge(num, place) {
      var n = el('i', 'tour-n', String(num));
      n.setAttribute('aria-hidden', 'true');
      place(n);
      badges.push(n);
    }
    if (pin) badge(1, function (n) { first.classList.add('has-tour-pin'); pin.insertAdjacentElement('afterend', n); });
    if (know) badge(2, function (n) { know.insertAdjacentElement('afterend', n); });
    if (checkEyebrow) badge(3, function (n) { checkEyebrow.appendChild(n); });
    // The pill has no aria-label: its name comes from its words, and an
    // aria-hidden number adds nothing to it.
    if (fab) badge(4, function (n) { fab.appendChild(n); });
    if (!badges.length) return;
    if (!('IntersectionObserver' in window)) { markTourSeen(); return; }
    var io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) { markTourSeen(); io.disconnect(); return; }
      }
    }, { threshold: 1 });
    badges.forEach(function (n) { io.observe(n); });
  }

  // The bar at the top is opaque; its hairline shows once the page has
  // scrolled under it. A passive listener that writes only when that flips.
  function initNavEdge() {
    var nav = document.querySelector('.nav');
    if (!nav || !window.addEventListener) return;
    var on = null;
    function check() {
      var now = (window.pageYOffset || (document.documentElement && document.documentElement.scrollTop) || 0) > 4;
      if (now === on) return;
      on = now;
      nav.classList.toggle('is-scrolled', now);
    }
    window.addEventListener('scroll', check, { passive: true });
    check();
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
    syncSignedClass();
    renderAccessNotes();
    ensureToast();
    showCarriedToast();
    initNavEdge();
    armSmoothScroll();
    initCopyButtons(document);
    // Paused wording until the server says otherwise. A signed-in lesson or
    // home page hears the state from me; any other page with a help promise asks.
    applyHelp(null);

    var lessonKey = document.body.getAttribute('data-lesson');
    var meTellsHelp = signedIn() && (lessonKey || document.body.getAttribute('data-page') === 'home');
    if (!meTellsHelp && document.querySelector('[data-help]')) {
      api('help').then(applyHelp, function () { applyHelp(null); });
    }
    if (lessonKey || document.body.getAttribute('data-page') === 'home') initDoors();
    if (lessonKey) {
      initLessonWall();
      initWallWatch();
      initPins(lessonKey);
      initKnown(lessonKey);
      initSectionList(lessonKey);
      initSkipBar(lessonKey);
      initVideo(lessonKey);
      initScorecard(lessonKey);
      initCheckpoint(lessonKey);
      initStuck(lessonKey);
      initMarkerTour(lessonKey);
      renderLessonStatus(lessonKey);
      renderDoReal(lessonKey);
      // Arriving at #checkpoint (from the map's "You likely know this") is
      // the same as pressing "Jump to the checkpoint".
      if (window.location && window.location.hash === '#checkpoint') armTestOut(lessonKey);

      if (signedIn()) {
        if (!lockedHere(currentCourse)) api('view', { lesson: lessonKey }).catch(function () {});
        syncThenFlush(api('me').then(function (json) {
          setSession(json);
          renderAccessNotes();
          renderDoor();
          renderLessonStatus(lessonKey);
          renderSectionMarks(lessonKey);
          refreshPinButtons();
          refreshScorecard();
          renderDoReal(lessonKey);
        }), function () { renderLessonStatus(lessonKey); renderSectionMarks(lessonKey); refreshPinButtons(); });
      }

      var completeBtn = document.querySelector('[data-mark-complete]');
      if (completeBtn) {
        completeBtn.addEventListener('click', function () {
          // A page from before checkpoints: the toast says where it saved.
          saveLessonComplete(lessonKey, { manual: true }).then(function (saved) {
            toast({
              server: 'Progress saved. Module complete.',
              queued: 'Saved on this device; syncing failed. It will retry next visit.',
              device: 'Marked complete on this device. Create a free account to keep it on every device.',
              locked: 'Marked complete on this device. Saved progress opens once this course is open to you.',
            }[saved.where] || saved.message || 'Could not save that. Try again.');
          });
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
          renderAccessNotes();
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
    if (document.body.getAttribute('data-page') === 'join') initJoin();
    if (document.body.getAttribute('data-page') === 'join-stop') initJoinStop();
    if (document.body.getAttribute('data-page') === 'numbers') initNumbers();
    initShareToggles();
    // The coach page is HAND's own: not counted.
    if (document.body.getAttribute('data-page') !== 'coach') track.start(lessonKey);
  }
})();
