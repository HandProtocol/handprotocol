/* HAND Learn: shared pure rules for the browser, the learn-api function and
   the tests. No DOM, no network, no storage.

   Source of truth is learn/lib/core.js. web/learn/learn-core.js is a
   byte-identical copy served to the browser (a test fails if they differ).
   UMD: require() gets module.exports; a plain <script> sets window.HandLearnCore. */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HandLearnCore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Values the course_progress.status check allows (migration 064; a test
  // keeps this list and the SQL in step).
  var STATUSES = ['in_progress', 'complete', 'stuck', 'skipped'];

  // Keys a checkpoint write may set. Anything else in a write is dropped.
  var CHECKPOINT_KEYS = [
    'quiz', 'tasks', 'tasks_done', 'known', 'video', 'scorecard', 'via',
    'skipped', 'stuck_note', 'stuck_at', 'manual'
  ];
  var CHECKPOINT_MAX_BYTES = 8192;

  function isStatus(value) {
    return STATUSES.indexOf(value) !== -1;
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  // The status a lesson should hold after a write.
  //   prev       the stored status, or null/undefined when there is no row
  //   requested  the status asked for, or null/undefined/'' when omitted
  // Rules: complete is terminal; an omitted status keeps the previous one
  // (a new row starts in_progress); in_progress clears stuck; skipped can
  // move on to in_progress or complete.
  // Returns null when `requested` is not an allowed status.
  function nextStatus(prev, requested) {
    var omitted = requested === undefined || requested === null || requested === '';
    if (!omitted && !isStatus(requested)) return null;
    if (prev === 'complete') return 'complete';
    if (omitted) return isStatus(prev) ? prev : 'in_progress';
    return requested;
  }

  // UTF-8 byte length of a string, without TextEncoder or Buffer.
  function utf8Bytes(str) {
    var bytes = 0;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) bytes += 1;
      else if (c < 0x800) bytes += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        var d = str.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) { bytes += 4; i++; } else { bytes += 3; }
      } else bytes += 3;
    }
    return bytes;
  }

  function checkpointBytes(checkpoint) {
    return checkpoint == null ? 0 : utf8Bytes(JSON.stringify(checkpoint));
  }

  // Postgres prints jsonb with a space after every ':' and ',' between
  // members, so octet_length(value::text) is larger than JSON.stringify.
  // A size check in SQL (course_enrollments.baseline) is measured this way.
  function jsonbText(value) {
    if (Array.isArray(value)) {
      var items = [];
      for (var i = 0; i < value.length; i++) items.push(jsonbText(value[i] === undefined ? null : value[i]));
      return '[' + items.join(', ') + ']';
    }
    if (isPlainObject(value)) {
      var parts = [];
      for (var k in value) {
        if (Object.prototype.hasOwnProperty.call(value, k) && value[k] !== undefined) {
          parts.push(JSON.stringify(k) + ': ' + jsonbText(value[k]));
        }
      }
      return '{' + parts.join(', ') + '}';
    }
    return JSON.stringify(value === undefined ? null : value);
  }

  function jsonbBytes(value) {
    return value == null ? 0 : utf8Bytes(jsonbText(value));
  }

  // Shallow merge of a checkpoint write into the stored checkpoint.
  // Only CHECKPOINT_KEYS are taken from `patch`; keys already stored are
  // kept. A patch that is not a plain object adds nothing.
  // Returns { ok: true, checkpoint, bytes } or, when the merged result is
  // over CHECKPOINT_MAX_BYTES serialized, { ok: false, error: 'too_large', bytes }.
  function mergeCheckpoint(prev, patch) {
    var out = {};
    var k;
    if (isPlainObject(prev)) {
      for (k in prev) {
        if (Object.prototype.hasOwnProperty.call(prev, k)) out[k] = prev[k];
      }
    }
    if (isPlainObject(patch)) {
      for (var i = 0; i < CHECKPOINT_KEYS.length; i++) {
        k = CHECKPOINT_KEYS[i];
        if (Object.prototype.hasOwnProperty.call(patch, k) && patch[k] !== undefined) {
          out[k] = patch[k];
        }
      }
    }
    var bytes = checkpointBytes(out);
    if (bytes > CHECKPOINT_MAX_BYTES) return { ok: false, error: 'too_large', bytes: bytes };
    return { ok: true, checkpoint: out, bytes: bytes };
  }

  // Grades a lesson checkpoint from plain data (what initCheckpoint reads
  // off the page):
  //   questions  [{ name, correct, chosen }]  chosen is null when unanswered
  //   checks     [true, false, ...]           one per checklist box
  // Returns per-question marks, the outcome, and the checkpoint to save:
  //   outcome 'pass'         every answer right and every box ticked
  //           'retry_tasks'  answers right, a box unticked
  //           'retry_answers' a wrong or missing answer
  function gradeCheckpoint(input) {
    var questions = (input && input.questions) || [];
    var checks = (input && input.checks) || [];
    var allRight = true;
    var marks = [];
    var answers = {};

    for (var i = 0; i < questions.length; i++) {
      var q = questions[i];
      var answered = q.chosen != null && q.chosen !== '';
      var right = answered && q.correct != null && String(q.chosen) === String(q.correct);
      if (!right) allRight = false;
      if (answered) answers[q.name] = q.chosen;
      marks.push({ name: q.name, answered: answered, right: right });
    }

    var allChecked = true;
    for (var j = 0; j < checks.length; j++) {
      if (!checks[j]) allChecked = false;
    }

    var outcome = allRight && allChecked ? 'pass' : allRight ? 'retry_tasks' : 'retry_answers';
    return {
      outcome: outcome,
      passed: outcome === 'pass',
      allRight: allRight,
      allChecked: allChecked,
      questions: marks,
      checkpoint: { quiz: answers, tasks_done: checks.length }
    };
  }

  // Adds a failed progress write to the on-device outbox (an array), one
  // entry per learner + lesson. A newer write for the same lesson folds into
  // the queued one by the same rules the server applies. Returns a new array.
  //   item  { learner_id, lesson, status, checkpoint, queued_at }
  function queueProgress(outbox, item) {
    var list = Array.isArray(outbox) ? outbox.slice() : [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e.learner_id === item.learner_id && e.lesson === item.lesson) {
        var status = nextStatus(e.status, item.status) || e.status;
        var merged = item.checkpoint === undefined
          ? { ok: true, checkpoint: e.checkpoint }
          : mergeCheckpoint(e.checkpoint, item.checkpoint);
        list[i] = {
          learner_id: e.learner_id,
          lesson: e.lesson,
          status: status,
          checkpoint: merged.ok ? merged.checkpoint : e.checkpoint,
          queued_at: item.queued_at || e.queued_at
        };
        return list;
      }
    }
    list.push({
      learner_id: item.learner_id,
      lesson: item.lesson,
      status: item.status,
      checkpoint: item.checkpoint,
      queued_at: item.queued_at
    });
    return list;
  }

  // ---------------------------------------------------------------- store --
  // The browser keeps one object in localStorage['hand_learn_v2']:
  //   { v: 2, token, learner,
  //     enrollments: { <course>: { door, baseline, baseline_at, graduated_at, ... } },
  //     progress: [{ course_key, lesson_key, status, checkpoint, updated_at }],
  //     pins: [{ course_key, lesson_key, anchor, title, note, created_at, resolved_at }],
  //     local: { <course>: { door, baseline, lessons: { <key>: { status, checkpoint, at } } } },
  //     outbox: [{ action, learner_id, data: { course, lesson, ... }, at }],
  //     lastCourse }
  // progress, pins and enrollments mirror the server; local is what was done
  // signed out on this device; outbox holds signed-in writes not yet confirmed.

  var STORE_VERSION = 2;

  function emptyStore() {
    return {
      v: STORE_VERSION, token: null, learner: null, enrollments: {}, progress: [], pins: [],
      local: {}, outbox: [], lastCourse: null
    };
  }

  // Copies rows, giving course_key to any row without one (rows from a
  // server or a store that only knew one course).
  function stampCourse(rows, courseKey) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var i = 0; i < rows.length; i++) {
      if (!isPlainObject(rows[i])) continue;
      var row = {};
      for (var k in rows[i]) {
        if (Object.prototype.hasOwnProperty.call(rows[i], k)) row[k] = rows[i][k];
      }
      if (!row.course_key) row.course_key = courseKey;
      out.push(row);
    }
    return out;
  }

  function localCourse(local, courseKey) {
    if (!isPlainObject(local[courseKey])) local[courseKey] = { door: null, baseline: null, lessons: {} };
    if (!isPlainObject(local[courseKey].lessons)) local[courseKey].lessons = {};
    return local[courseKey];
  }

  // The v1 store (hand_learn_v1, one course) as a v2 store. Pure: v1 is not
  // changed, and the caller leaves hand_learn_v1 in place so a rollback to
  // the old client still finds it.
  //   v1  { token, learner, progress, pins, localProgress: { <key>: 'complete' },
  //         outbox: [{ learner_id, lesson, status, checkpoint, queued_at }] }
  function migrateStoreV1(v1, legacyCourse) {
    var out = emptyStore();
    if (!isPlainObject(v1)) return out;
    if (typeof v1.token === 'string' && v1.token) out.token = v1.token;
    if (isPlainObject(v1.learner)) out.learner = v1.learner;
    out.progress = stampCourse(v1.progress, legacyCourse);
    out.pins = stampCourse(v1.pins, legacyCourse);

    var done = isPlainObject(v1.localProgress) ? v1.localProgress : {};
    for (var key in done) {
      if (Object.prototype.hasOwnProperty.call(done, key) && done[key] === 'complete') {
        localCourse(out.local, legacyCourse).lessons[key] = { status: 'complete', checkpoint: null, at: null };
      }
    }

    var queued = Array.isArray(v1.outbox) ? v1.outbox : [];
    for (var i = 0; i < queued.length; i++) {
      var e = queued[i];
      if (!isPlainObject(e) || !e.lesson) continue;
      var data = { course: legacyCourse, lesson: e.lesson };
      if (e.status !== undefined && e.status !== null) data.status = e.status;
      if (e.checkpoint !== undefined && e.checkpoint !== null) data.checkpoint = e.checkpoint;
      out.outbox.push({ action: 'progress', learner_id: e.learner_id, data: data, at: e.queued_at || null });
    }

    if (out.token || out.progress.length || out.pins.length || out.outbox.length ||
        Object.keys(out.local).length) {
      out.lastCourse = legacyCourse;
    }
    return out;
  }

  // A store read back from localStorage, with every field the right type.
  function normalizeStore(s) {
    var out = emptyStore();
    if (!isPlainObject(s)) return out;
    if (typeof s.token === 'string' && s.token) out.token = s.token;
    if (isPlainObject(s.learner)) out.learner = s.learner;
    if (isPlainObject(s.enrollments)) out.enrollments = s.enrollments;
    if (Array.isArray(s.progress)) out.progress = s.progress;
    if (Array.isArray(s.pins)) out.pins = s.pins;
    if (isPlainObject(s.local)) out.local = s.local;
    if (Array.isArray(s.outbox)) out.outbox = s.outbox;
    if (typeof s.lastCourse === 'string' && s.lastCourse) out.lastCourse = s.lastCourse;
    return out;
  }

  function sameTarget(a, b) {
    return a.learner_id === b.learner_id && a.action === b.action &&
      a.data.course === b.data.course &&
      (a.action !== 'progress' || a.data.lesson === b.data.lesson);
  }

  // Adds a write to the v2 outbox (an array); returns a new array. One entry
  // per learner + action + course (+ lesson for progress): a newer progress
  // write folds into the queued one by the server's rules, a newer enroll or
  // baseline replaces it (an enroll without a door keeps the queued door).
  //   entry  { action, learner_id, data: { course, lesson?, ... }, at }
  function queueAction(outbox, entry) {
    var list = Array.isArray(outbox) ? outbox.slice() : [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!isPlainObject(e) || !isPlainObject(e.data) || !sameTarget(e, entry)) continue;
      var data = {};
      var k;
      for (k in e.data) if (Object.prototype.hasOwnProperty.call(e.data, k)) data[k] = e.data[k];
      if (entry.action === 'progress') {
        var status = nextStatus(e.data.status, entry.data.status) || e.data.status;
        if (status !== undefined) data.status = status;
        if (entry.data.checkpoint !== undefined) {
          var merged = mergeCheckpoint(e.data.checkpoint, entry.data.checkpoint);
          if (merged.ok) data.checkpoint = merged.checkpoint;
        }
      } else {
        for (k in entry.data) {
          if (Object.prototype.hasOwnProperty.call(entry.data, k) && entry.data[k] !== undefined) data[k] = entry.data[k];
        }
      }
      list[i] = { action: e.action, learner_id: e.learner_id, data: data, at: entry.at || e.at };
      return list;
    }
    list.push({ action: entry.action, learner_id: entry.learner_id, data: entry.data, at: entry.at });
    return list;
  }

  return {
    STATUSES: STATUSES,
    CHECKPOINT_KEYS: CHECKPOINT_KEYS,
    CHECKPOINT_MAX_BYTES: CHECKPOINT_MAX_BYTES,
    isStatus: isStatus,
    nextStatus: nextStatus,
    checkpointBytes: checkpointBytes,
    jsonbBytes: jsonbBytes,
    mergeCheckpoint: mergeCheckpoint,
    gradeCheckpoint: gradeCheckpoint,
    queueProgress: queueProgress,
    STORE_VERSION: STORE_VERSION,
    emptyStore: emptyStore,
    stampCourse: stampCourse,
    localCourse: localCourse,
    migrateStoreV1: migrateStoreV1,
    normalizeStore: normalizeStore,
    queueAction: queueAction
  };
});
