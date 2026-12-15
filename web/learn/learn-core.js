/* Learn with HAND: shared pure rules for the browser, the learn-api function and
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
    'skipped', 'stuck_note', 'stuck_at', 'manual', 'skipped_sections'
  ];
  var CHECKPOINT_MAX_BYTES = 8192;
  // How a module was passed, when it says: the agent endpoint, a test-out on
  // the page, or the site. Any other value in a write is dropped: it is
  // shown back to the learner's coding agent, so it must never carry text.
  var VIA_VALUES = ['agent', 'testout', 'site'];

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
          if (k === 'via' && VIA_VALUES.indexOf(patch[k]) === -1) continue;
          out[k] = patch[k];
        }
      }
    }
    var bytes = checkpointBytes(out);
    if (bytes > CHECKPOINT_MAX_BYTES) return { ok: false, error: 'too_large', bytes: bytes };
    return { ok: true, checkpoint: out, bytes: bytes };
  }

  // ----------------------------------------------------------------- doors --
  // A course with doors (say rep and owner) has a few blocks, quiz questions
  // and checklist boxes for one door only. With no door chosen every one
  // shows and every one counts.

  function doorVisible(itemDoor, activeDoor) {
    return !activeDoor || !itemDoor || itemDoor === activeDoor;
  }

  // The door this device shows for a course, from the stored state (store v2):
  // signed in, a queued enroll first, then the account's enrollment; then the
  // door kept on this device. doorKeys are the course's doors; any other
  // value is ignored. Returns a door key or null.
  // The tiny script in the <head> of door pages repeats this rule before
  // first paint (templates.mjs doorHeadScript; a test keeps them equal).
  function doorOf(s, courseKey, doorKeys) {
    if (!isPlainObject(s) || !courseKey || !Array.isArray(doorKeys)) return null;
    var door = null;
    var i;
    if (s.token && isPlainObject(s.learner)) {
      var outbox = Array.isArray(s.outbox) ? s.outbox : [];
      for (i = 0; i < outbox.length; i++) {
        var e = outbox[i];
        if (e && e.action === 'enroll' && e.learner_id === s.learner.id && e.data &&
            e.data.course === courseKey && e.data.door) door = e.data.door;
      }
      var enr = isPlainObject(s.enrollments) ? s.enrollments[courseKey] : null;
      if (!door && isPlainObject(enr)) door = enr.door;
    }
    var local = isPlainObject(s.local) ? s.local[courseKey] : null;
    if (!door && isPlainObject(local)) door = local.door;
    return doorKeys.indexOf(door) !== -1 ? door : null;
  }

  // Lesson text for a coding agent (learn/lib/lesson-text.mjs) shown to one
  // door: a block fenced ":::door <key>" ... ":::" for another door is
  // dropped and the learner's own loses its fence lines. With no door every
  // block stays, under a bold "<Key> door" line (the site's door tag).
  function lessonTextForDoor(text, door) {
    var lines = String(text == null ? '' : text).split('\n');
    var out = [];
    var inDoor = null;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (inDoor === null && line.indexOf(':::door ') === 0) {
        inDoor = line.slice(8).trim();
        if (!door) out.push('**' + inDoor.charAt(0).toUpperCase() + inDoor.slice(1).replace(/-/g, ' ') + ' door**');
        continue;
      }
      if (inDoor !== null && line === ':::') { inDoor = null; continue; }
      if (inDoor !== null && !doorVisible(inDoor, door)) continue;
      out.push(line);
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // ---------------------------------------------------------- achievements --
  // Things done for real (learn/content/<course>/achievements.json), checked
  // off by the learner's coding agent (command.course_achievements rows).
  //   modules   the course's registry modules ([{ key, achievements? }])
  //   rows      the learner's achievement rows ([{ course_key, achievement_key }])
  //   door      the learner's door or null (an achievement for another door
  //             is left out)
  // Returns { total, done, doneKeys: { <key>: row } }.
  function achievementTally(modules, rows, courseKey, door) {
    var doneKeys = {};
    var list = Array.isArray(rows) ? rows : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].course_key === courseKey) doneKeys[list[i].achievement_key] = list[i];
    }
    var total = 0;
    var done = 0;
    var mods = Array.isArray(modules) ? modules : [];
    for (var m = 0; m < mods.length; m++) {
      var achs = Array.isArray(mods[m].achievements) ? mods[m].achievements : [];
      for (var j = 0; j < achs.length; j++) {
        if (!doorVisible(achs[j].door || null, door)) continue;
        total++;
        if (doneKeys[achs[j].key]) done++;
      }
    }
    return { total: total, done: done, doneKeys: doneKeys };
  }

  // A step of learn/content/agent-setup.json with {endpoint} and {token} filled in.
  function fillAgentStep(text, values) {
    var v = isPlainObject(values) ? values : {};
    return String(text == null ? '' : text).replace(/\{(endpoint|token)\}/g, function (m, name) {
      return v[name] == null ? m : String(v[name]);
    });
  }

  // Grades a lesson checkpoint from plain data (what initCheckpoint reads
  // off the page):
  //   questions  [{ name, correct, chosen, door }]  chosen is null when
  //              unanswered; door is null or the one door it is for
  //   checks     [true, false, ...] or [{ checked, door }]  one per box
  //   door       the active door, or null (then every item counts)
  // Items for another door are left out: not graded, not counted.
  // Returns per-question marks, the outcome, and the checkpoint to save:
  //   outcome 'pass'         every answer right and every box ticked
  //           'retry_tasks'  answers right, a box unticked
  //           'retry_answers' a wrong or missing answer
  function gradeCheckpoint(input) {
    var questions = (input && input.questions) || [];
    var checks = (input && input.checks) || [];
    var door = (input && input.door) || null;
    var allRight = true;
    var marks = [];
    var answers = {};

    for (var i = 0; i < questions.length; i++) {
      var q = questions[i];
      if (!doorVisible(q.door, door)) {
        marks.push({ name: q.name, answered: false, right: false, hidden: true });
        continue;
      }
      var answered = q.chosen != null && q.chosen !== '';
      var right = gradeAnswer(q, q.chosen);
      if (!right) allRight = false;
      // "I'm not sure" is a miss and is never saved as an answer.
      if (answered && q.chosen !== UNSURE) answers[q.name] = q.type === 'text' ? String(q.chosen).slice(0, TYPED_MAX) : q.chosen;
      var mark = { name: q.name, answered: answered, right: right };
      if (q.chosen === UNSURE) mark.unsure = true;
      marks.push(mark);
    }

    var allChecked = true;
    var counted = 0;
    for (var j = 0; j < checks.length; j++) {
      var c = checks[j];
      var box = isPlainObject(c) ? c : { checked: c, door: null };
      if (!doorVisible(box.door, door)) continue;
      counted++;
      if (!box.checked) allChecked = false;
    }

    var outcome = allRight && allChecked ? 'pass' : allRight ? 'retry_tasks' : 'retry_answers';
    return {
      outcome: outcome,
      passed: outcome === 'pass',
      allRight: allRight,
      allChecked: allChecked,
      questions: marks,
      checkpoint: { quiz: answers, tasks_done: counted }
    };
  }

  // ------------------------------------------------- answers (every item) --
  // One rule for a checkpoint, review or "Check me" item, used by the page,
  // the server (graduation) and the agent endpoint alike.
  //   radio item  { correct: 'b' }                    right when chosen === correct
  //   typed item  { type: 'text', accept: [...] }     right when the typed words
  //               match one accepted answer (case, spaces, quotes and a final
  //               full stop ignored) or one /pattern/ (whole answer, any case)
  // "I'm not sure" (UNSURE) is an answer that is always a miss, never more.

  var UNSURE = 'unsure';
  var TYPED_MAX = 200;

  function normalizeTyped(s) {
    return String(s == null ? '' : s)
      .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
      .toLowerCase().replace(/\s+/g, ' ')
      .replace(/^[\s"'`]+/, '').replace(/[\s"'`.!]+$/, '');
  }

  // data-accept="claude.md; the claude.md file; /\/?init/": entries split on
  // ";", one in slashes is a pattern. Returns the trimmed entries.
  function parseAccept(spec) {
    if (Array.isArray(spec)) return spec.filter(function (e) { return typeof e === 'string' && e.trim(); });
    if (typeof spec !== 'string') return [];
    return spec.split(';').map(function (e) { return e.trim(); }).filter(Boolean);
  }

  function isPattern(entry) { return entry.length > 2 && entry.charAt(0) === '/' && entry.charAt(entry.length - 1) === '/'; }

  // A RegExp for a /pattern/ entry, or null when it does not compile.
  function acceptPattern(entry) {
    try { return new RegExp('^(?:' + entry.slice(1, -1) + ')$', 'i'); } catch (e) { return null; }
  }

  function acceptMatches(spec, given) {
    if (typeof given !== 'string' || given.length > TYPED_MAX) return false;
    var answer = normalizeTyped(given);
    if (!answer) return false;
    var list = parseAccept(spec);
    for (var i = 0; i < list.length; i++) {
      if (isPattern(list[i])) {
        var re = acceptPattern(list[i]);
        if (re && re.test(answer)) return true;
      } else if (normalizeTyped(list[i]) === answer) return true;
    }
    return false;
  }

  function gradeAnswer(q, given) {
    if (!q || given == null || given === '' || given === UNSURE) return false;
    if (q.type === 'text') return acceptMatches(q.accept, given);
    return q.correct != null && String(given) === String(q.correct);
  }

  // A copy of `list` in a new order. rand() is Math.random by default.
  function shuffled(list, rand) {
    var out = (list || []).slice();
    var r = typeof rand === 'function' ? rand : Math.random;
    for (var i = out.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return out;
  }

  // "Check me" on a section: the items tagged to it, graded. Passed when
  // every one is right; otherwise `step` is where the first miss points
  // (its data-step, or null for the top of the section).
  //   items  [{ step }]   marks  [{ right }] in the same order
  function checkMeOutcome(items, marks) {
    var list = items || [];
    if (!list.length) return { passed: false, step: null, missed: 0 };
    var missed = 0;
    var step;
    for (var i = 0; i < list.length; i++) {
      if (marks && marks[i] && marks[i].right) continue;
      missed++;
      if (step === undefined) step = list[i].step || null;
    }
    return { passed: missed === 0, step: step === undefined ? null : step, missed: missed };
  }

  // ---------------------------------------------------------------- review --
  // Spaced review, saved per course as { m: { <module>: { d, s, at, r, t } } }:
  //   d   when the module was finished (complete or skipped) as this learner
  //       first had it here; s  review rounds done (0..3); at  the last round;
  //   r/t right and total in the last round.
  // A round is due about 1 day, 1 week and 1 month after d. No streaks, no
  // reminders: the course home shows a quiet card while one is due.

  var REVIEW_DAYS = [1, 7, 30];
  var DAY_MS = 24 * 60 * 60 * 1000;
  var REVIEW_MAX_MODULES = 60;
  var REVIEW_KEY_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;

  function isoOk(v) { return typeof v === 'string' && v.length <= 40 && !isNaN(Date.parse(v)); }
  function smallInt(v, max) { return typeof v === 'number' && v >= 0 && v <= max && Math.floor(v) === v; }

  // A saved review cleaned to its known shape (anything else dropped).
  function normalizeReview(v) {
    var out = { m: {} };
    var m = isPlainObject(v) && isPlainObject(v.m) ? v.m : {};
    var n = 0;
    for (var k in m) {
      if (!Object.prototype.hasOwnProperty.call(m, k) || !REVIEW_KEY_RE.test(k) || !isPlainObject(m[k])) continue;
      if (n >= REVIEW_MAX_MODULES) break;
      var e = m[k];
      if (!isoOk(e.d)) continue;
      var clean = { d: e.d, s: smallInt(e.s, REVIEW_DAYS.length) ? e.s : 0 };
      if (isoOk(e.at)) clean.at = e.at;
      if (smallInt(e.r, 50) && smallInt(e.t, 50) && e.r <= e.t) { clean.r = e.r; clean.t = e.t; }
      out.m[k] = clean;
      n++;
    }
    return out;
  }

  // Rounds whose time has come at `now` for a module finished at d.
  function roundsElapsed(d, now) {
    var since = now - Date.parse(d);
    var n = 0;
    for (var i = 0; i < REVIEW_DAYS.length; i++) if (since >= REVIEW_DAYS[i] * DAY_MS) n = i + 1;
    return n;
  }

  // The review with an entry for each finished module that has none yet.
  //   done  { <module>: iso when finished (or null: now) }
  function reviewSeed(review, done, now) {
    var out = normalizeReview(review);
    var t = now == null ? Date.now() : now;
    for (var k in done) {
      if (!Object.prototype.hasOwnProperty.call(done, k) || out.m[k] || !REVIEW_KEY_RE.test(k)) continue;
      out.m[k] = { d: isoOk(done[k]) && Date.parse(done[k]) <= t ? done[k] : new Date(t).toISOString(), s: 0 };
    }
    return out;
  }

  // Modules with a round due at `now`, oldest finish first.
  function reviewDue(review, now) {
    var r = normalizeReview(review);
    var t = now == null ? Date.now() : now;
    var due = [];
    for (var k in r.m) {
      var e = r.m[k];
      if (e.s < REVIEW_DAYS.length && roundsElapsed(e.d, t) > e.s) due.push(k);
    }
    return due.sort(function (a, b) { return Date.parse(r.m[a].d) - Date.parse(r.m[b].d); });
  }

  // The review after a round over `modules`: each moves to the last round
  // whose time has come (a learner back after two months does one round,
  // not three), with the round's right and total.
  function recordReview(review, modules, right, total, now) {
    var r = normalizeReview(review);
    var t = now == null ? Date.now() : now;
    var at = new Date(t).toISOString();
    for (var i = 0; i < (modules || []).length; i++) {
      var e = r.m[modules[i]];
      if (!e) continue;
      e.s = Math.min(REVIEW_DAYS.length, Math.max(e.s + 1, roundsElapsed(e.d, t)));
      e.at = at;
      if (smallInt(right, 50) && smallInt(total, 50) && right <= total) { e.r = right; e.t = total; }
    }
    return r;
  }

  // The newer of two saved reviews, module by module (more rounds wins).
  function mergeReview(a, b) {
    var x = normalizeReview(a);
    var y = normalizeReview(b);
    for (var k in y.m) {
      if (!x.m[k] || y.m[k].s > x.m[k].s) x.m[k] = y.m[k];
    }
    return normalizeReview(x);
  }

  // Review items for a round: items tagged data-review from `modules`, and
  // any item tagged to a skipped section (`sections`). Spread over the
  // modules (one from each in turn), at most `count`.
  //   bank  [{ id, module, section, review }]
  function reviewPool(bank, modules, sections) {
    var mods = modules || [];
    var secs = sections || [];
    return (bank || []).filter(function (it) {
      return it && ((it.review && mods.indexOf(it.module) !== -1) || (it.section && secs.indexOf(it.section) !== -1));
    });
  }

  function pickSpread(pool, count, rand) {
    var groups = {};
    var order = [];
    var list = shuffled(pool, rand);
    for (var i = 0; i < list.length; i++) {
      var m = list[i].module || '';
      if (!groups[m]) { groups[m] = []; order.push(m); }
      groups[m].push(list[i]);
    }
    var out = [];
    while (out.length < count) {
      var took = false;
      for (var j = 0; j < order.length && out.length < count; j++) {
        var g = groups[order[j]];
        if (g.length) { out.push(g.shift()); took = true; }
      }
      if (!took) break;
    }
    return out;
  }

  // Items tagged to any of the pinned sections ("Quiz me on my pins").
  function pinItems(bank, pins) {
    var anchors = (pins || []).map(function (p) { return p && p.anchor; });
    return (bank || []).filter(function (it) { return it && it.section && anchors.indexOf(it.section) !== -1; });
  }

  // ------------------------------------------------------- the help switch --
  // HAND offers human help only in the windows its funds allow (koH,
  // 2026-12-06). One switch on the coach page says open or paused
  // (command.course_help, migration 069). Only a state the server says is
  // 'open' counts as open: no answer, an error or no table yet reads as
  // paused, the wording that never over-promises.

  var HELP_STATES = ['open', 'paused'];
  var HELP_NOTE_MAX = 200;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  function helpState(help) {
    return help && help.state === 'open' ? 'open' : 'paused';
  }

  // A back-on date as 'January 5', or '' when it is not a real YYYY-MM-DD date.
  function helpBackOnText(backOn) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(backOn == null ? '' : backOn));
    if (!m) return '';
    var y = Number(m[1]), mo = Number(m[2]) - 1, d = Number(m[3]);
    var date = new Date(Date.UTC(y, mo, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo || date.getUTCDate() !== d) return '';
    return MONTHS[mo] + ' ' + d;
  }

  // What a stuck note gets, said once by the form and the server. Open: a
  // person reads it and answers (no time promised). Paused: it is saved for
  // when help reopens, with the date when the coach set one.
  var HELP_OPEN_TEXT = 'A person at HAND will read your note and get back to you.';
  function helpPausedText(help) {
    var date = help ? helpBackOnText(help.back_on) : '';
    return 'Help is paused right now. Your note is saved, and a person at HAND reads it when help reopens' +
      (date ? ' on ' + date : '') + '. Meanwhile, try the fixes in the lesson first.';
  }
  function helpResponseText(help) {
    return helpState(help) === 'open' ? HELP_OPEN_TEXT : helpPausedText(help);
  }

  // The signed-in line under the learner's name: guided help runs only while
  // help is open.
  function helpModeText(mode, help) {
    var open = helpState(help) === 'open';
    if (mode === 'guided') {
      return open
        ? 'Guided: you\u2019re working through this with a HAND guide.'
        : 'Guided: help is paused right now, so carry on at your own pace. Your guide picks up when help reopens.';
    }
    return open
      ? 'Self-serve: go at your own pace. A person at HAND is one button away.'
      : 'Self-serve: go at your own pace. Help is paused right now; a stuck note is saved for when it reopens.';
  }

  // ----------------------------------------------------- stuck and follow-up --

  var STUCK_REASONS = ['setup', 'account', 'lesson', 'agent', 'other'];
  var STUCK_TRIED_NOTHING = 'nothing';
  var INTENTS = ['finish', 'looking', 'one_part'];
  var PLAN_MAX = 80;
  var QUIET_STUCK_DAYS = 2;
  var QUIET_MID_DAYS = 5;

  // Why a learner is on the coach's "Gone quiet" list, or null.
  //   l  { stuckOpenAt, lastActivity, midModule, graduated }
  // 'stuck'   asked for help, still open, no activity for 2 days
  // 'paused'  part way through a module, no activity for 5 days
  function quietReason(l, now) {
    if (!l || l.graduated) return null;
    var t = now == null ? Date.now() : now;
    var last = isoOk(l.lastActivity) ? Date.parse(l.lastActivity) : null;
    if (last === null) return null;
    var idle = t - last;
    if (isoOk(l.stuckOpenAt) && idle >= QUIET_STUCK_DAYS * DAY_MS) return 'stuck';
    if (l.midModule && idle >= QUIET_MID_DAYS * DAY_MS) return 'paused';
    return null;
  }

  // The middle value of a list of numbers (null for none).
  function median(list) {
    var xs = (list || []).filter(function (x) { return typeof x === 'number' && isFinite(x); }).sort(function (a, b) { return a - b; });
    if (!xs.length) return null;
    var mid = Math.floor(xs.length / 2);
    return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  }

  // ------------------------------------------------------------- scorecard --
  // The audit scorecard (learn/content/<course>/scorecard.json): yes / no /
  // not sure questions in weighted areas. Saved compactly in the module's
  // checkpoint as scorecard: { a: { <item id>: 'y' | 'n' | 'u' }, biz, date, at }.

  var SCORECARD_VALUES = ['y', 'n', 'u'];
  var SCORECARD_BIZ_MAX = 120;

  // The areas in weight order, heaviest first (ties keep file order).
  function areasByWeight(areas) {
    return areas.map(function (a, i) { return { a: a, i: i }; })
      .sort(function (x, y) { return (Number(y.a.weight) || 0) - (Number(x.a.weight) || 0) || x.i - y.i; })
      .map(function (x) { return x.a; });
  }

  // Urgency levels when a scorecard names none: what can lose a caller
  // today, then trust, then reach, then polish.
  var SCORECARD_URGENCY = ['now', 'trust', 'reach', 'polish'];

  function scorecardUrgencyKeys(def) {
    var list = def && Array.isArray(def.urgency) ? def.urgency : null;
    if (!list || !list.length) return SCORECARD_URGENCY;
    return list.map(function (u) { return isPlainObject(u) ? u.key : u; });
  }

  // Whether each item counts for this set of answers. An item may carry
  //   if: { id, is: 'y' | 'n', otherwise: 'skip' | 'zero' }  (or a list of them)
  // When the item named by `id` is answered the other way (a definite yes or
  // no, never "not sure" or nothing), the item is
  //   skip  not applicable: no score, no fix, no answer needed;
  //   zero  waiting on that item: it counts as No in the score, but is not
  //         listed as a fix (the item it waits on is) and needs no answer.
  // A skip wins over a zero. Returns { <item id>: 'skip' | 'zero' } for the
  // items that do not count normally; every other item applies.
  function scorecardApplies(def, answers) {
    var areas = def && Array.isArray(def.areas) ? def.areas : [];
    var given = isPlainObject(answers) ? answers : {};
    var out = {};
    for (var i = 0; i < areas.length; i++) {
      var items = Array.isArray(areas[i].items) ? areas[i].items : [];
      for (var j = 0; j < items.length; j++) {
        var conds = items[j]['if'];
        if (!conds) continue;
        if (!Array.isArray(conds)) conds = [conds];
        var state = null;
        for (var k = 0; k < conds.length; k++) {
          var c = conds[k];
          if (!isPlainObject(c) || typeof c.id !== 'string') continue;
          var want = c.is === 'n' ? 'n' : 'y';
          var got = given[c.id];
          if ((got !== 'y' && got !== 'n') || got === want) continue;
          if (c.otherwise === 'zero') { if (!state) state = 'zero'; } else state = 'skip';
        }
        if (state) out[items[j].id] = state;
      }
    }
    return out;
  }

  // def      { urgency?: [{ key, title }], areas: [{ key, title, weight,
  //            items: [{ id, text, how, fix, module, urgency?, scored?, if? }] }] }
  // answers  { <item id>: 'y' | 'n' | 'u' }  (anything else is unanswered)
  // An area's score is its yes answers over the items that count in it, 0 to
  // 100 (no, not sure and unanswered score zero; an item waiting on another
  // counts as no; a skipped item does not count at all). An area with nothing
  // that counts (say, the website areas of a business with no website) is
  // left out of the total, which is the weighted mean of the others, 0 to
  // 100, rounded. An item with scored: false is a fact that decides which
  // items apply: it needs an answer but never scores and is never a fix.
  // "No" items become fixes, most urgent first (the urgency order, then the
  // heavier area, then file order); "not sure" items are counted apart and
  // listed, in the same order, as things to find out. `best` is the total if
  // every "not sure" turned out yes; `urgent` counts the fixes of the first
  // urgency level (the ones that can lose a caller today), `unknownUrgent`
  // the items of that level answered "not sure" (leaving out items marked
  // unsureCaps: false). With def.urgentCap set, the
  // total stays at or below it while any urgent item is No or counted not sure, and
  // best stays at or below it while any urgent item is No (`capped` says the
  // cap lowered a number): a business cannot look nearly perfect while a
  // caller can be lost today, or while nobody has checked whether one can.
  function scoreScorecard(def, answers) {
    var areas = def && Array.isArray(def.areas) ? def.areas : [];
    var given = isPlainObject(answers) ? answers : {};
    var applies = scorecardApplies(def, given);
    var levels = scorecardUrgencyKeys(def);
    var out = [];
    var weightSum = 0;
    var weighted = 0;
    var weightedBest = 0;
    var unsure = 0;
    var answered = 0;
    var of = 0;
    var skipped = [];
    for (var i = 0; i < areas.length; i++) {
      var area = areas[i];
      var items = Array.isArray(area.items) ? area.items : [];
      var yes = 0;
      var no = 0;
      var u = 0;
      var counted = 0;
      var skip = 0;
      for (var j = 0; j < items.length; j++) {
        var item = items[j];
        var state = applies[item.id];
        if (state === 'skip') { skip++; skipped.push(item.id); continue; }
        var v = state === 'zero' ? 'n' : given[item.id];
        if (state !== 'zero') {
          of++;
          if (v === 'y' || v === 'n' || v === 'u') answered++;
          if (v === 'u') unsure++;
        }
        if (item.scored === false) continue;
        counted++;
        if (v === 'y') yes++;
        else if (v === 'n') no++;
        else if (v === 'u') u++;
      }
      var weight = Number(area.weight) || 0;
      var share = counted ? yes / counted : 0;
      if (counted) {
        weightSum += weight;
        weighted += weight * share;
        weightedBest += weight * ((yes + u) / counted);
      }
      out.push({ key: area.key, score: Math.round(share * 100), yes: yes, no: no, unsure: u, of: counted, skipped: skip, applies: counted > 0 });
    }
    function rank(item) {
      var r = levels.indexOf(item.urgency);
      return r === -1 ? levels.length : r;
    }
    var ordered = [];
    areasByWeight(areas).forEach(function (area) {
      (Array.isArray(area.items) ? area.items : []).forEach(function (item) {
        if (!applies[item.id]) ordered.push(item);
      });
    });
    // A stable sort by urgency: the heavier area, then file order, break ties.
    ordered = ordered.map(function (item, n) { return { item: item, n: n }; })
      .sort(function (x, y) { return rank(x.item) - rank(y.item) || x.n - y.n; })
      .map(function (x) { return x.item; });
    var fixes = [];
    var toFindOut = [];
    var urgent = 0;
    var unknownUrgent = 0;
    ordered.forEach(function (item) {
      var isUrgent = levels.length > 0 && item.urgency === levels[0];
      if (given[item.id] === 'n' && item.scored !== false) {
        var f = { id: item.id, text: item.text, fix: item.fix, module: item.module };
        if (item.urgency) f.urgency = item.urgency;
        if (isUrgent) urgent++;
        fixes.push(f);
      } else if (given[item.id] === 'u') {
        var t = { id: item.id, text: item.text, how: item.how, module: item.module };
        if (item.urgency) t.urgency = item.urgency;
        // unsureCaps: false (the Bing and Apple Maps phone checks, which an
        // owner without the right phone cannot make): "not sure" there is
        // still something to find out, but it does not hold the score.
        if (isUrgent && item.scored !== false && item.unsureCaps !== false) unknownUrgent++;
        toFindOut.push(t);
      }
    });
    var total = weightSum ? Math.round((weighted / weightSum) * 100) : 0;
    var best = weightSum ? Math.round((weightedBest / weightSum) * 100) : 0;
    var cap = def && typeof def.urgentCap === 'number' ? def.urgentCap : null;
    var capped = false;
    if (cap !== null && (urgent > 0 || unknownUrgent > 0)) {
      if (total > cap || (urgent > 0 && best > cap)) capped = true;
      total = Math.min(total, cap);
      if (urgent > 0) best = Math.min(best, cap);
    }
    return {
      total: total,
      best: best,
      capped: capped,
      unknownUrgent: unknownUrgent,
      areas: out,
      unsure: unsure,
      answered: answered,
      of: of,
      complete: of > 0 && answered === of,
      fixes: fixes,
      urgent: urgent,
      toFindOut: toFindOut,
      skipped: skipped
    };
  }

  // A saved scorecard cleaned against the definition: only its item ids with
  // y / n / u, a business name of at most SCORECARD_BIZ_MAX characters, a
  // YYYY-MM-DD date and the time it was saved. Returns { a, biz, date, at }.
  function normalizeScorecard(saved, def) {
    var ids = {};
    var areas = def && Array.isArray(def.areas) ? def.areas : [];
    for (var i = 0; i < areas.length; i++) {
      var items = Array.isArray(areas[i].items) ? areas[i].items : [];
      for (var j = 0; j < items.length; j++) ids[items[j].id] = true;
    }
    var s = isPlainObject(saved) ? saved : {};
    var given = isPlainObject(s.a) ? s.a : {};
    var a = {};
    for (var id in given) {
      if (Object.prototype.hasOwnProperty.call(given, id) && ids[id] === true &&
          SCORECARD_VALUES.indexOf(given[id]) !== -1) a[id] = given[id];
    }
    return {
      a: a,
      biz: typeof s.biz === 'string' ? s.biz.trim().slice(0, SCORECARD_BIZ_MAX) : '',
      date: typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date) ? s.date : '',
      at: typeof s.at === 'string' ? s.at : null
    };
  }

  // True when scorecard `a` was saved later than `b` (or `b` has none).
  function scorecardNewer(a, b) {
    if (!isPlainObject(a)) return false;
    if (!isPlainObject(b)) return true;
    var ta = Date.parse(a.at);
    var tb = Date.parse(b.at);
    if (isNaN(ta)) return false;
    return isNaN(tb) || ta > tb;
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
  //     lastCourse,
  //     remapped?: { <retired course>: <course it was folded into> } }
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
    if (isPlainObject(s.remapped)) out.remapped = s.remapped;
    if (Array.isArray(s.achievements)) out.achievements = s.achievements;
    // Live clearances (migration 069), for courseAccess on the page.
    if (Array.isArray(s.clearances)) out.clearances = s.clearances;
    // The account this device's progress was synced into (learn.js).
    if (typeof s.localOwner === 'string' && s.localOwner) out.localOwner = s.localOwner;
    // The account's "share how long I spend on each part" choice (learn.js).
    if (isPlainObject(s.shareTime) && typeof s.shareTime.learner === 'string' && s.shareTime.learner) {
      out.shareTime = { learner: s.shareTime.learner, on: s.shareTime.on === true };
    }
    return out;
  }

  // Pin and unpin of one section share a target (the newer one wins whole);
  // a stuck flag is one per lesson, like progress.
  function isPinAction(action) { return action === 'pin' || action === 'unpin'; }
  function sameTarget(a, b) {
    if (a.learner_id !== b.learner_id || a.data.course !== b.data.course) return false;
    if (isPinAction(a.action) && isPinAction(b.action)) {
      return a.data.lesson === b.data.lesson && a.data.anchor === b.data.anchor;
    }
    return a.action === b.action &&
      ((a.action !== 'progress' && a.action !== 'stuck') || a.data.lesson === b.data.lesson);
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
      if (isPinAction(entry.action)) {
        list[i] = { action: entry.action, learner_id: entry.learner_id, data: entry.data, at: entry.at || e.at };
        return list;
      }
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

  // ------------------------------------------------------- module states --
  // Skipped is "come back later": it is never counted as complete and the
  // "up next" suggestion passes over it while anything else is open.

  // keys      module keys in course order
  // statusOf  function (key) -> stored status or null
  // Returns the first module neither complete nor skipped; when only skipped
  // ones are left, the first skipped one; null when every module is complete.
  function nextUp(keys, statusOf) {
    var firstSkipped = null;
    for (var i = 0; i < keys.length; i++) {
      var s = statusOf(keys[i]);
      if (s === 'complete') continue;
      if (s === 'skipped') { if (firstSkipped === null) firstSkipped = keys[i]; continue; }
      return keys[i];
    }
    return firstSkipped;
  }

  function courseCounts(keys, statusOf) {
    var out = { total: keys.length, complete: 0, skipped: 0 };
    for (var i = 0; i < keys.length; i++) {
      var s = statusOf(keys[i]);
      if (s === 'complete') out.complete++;
      else if (s === 'skipped') out.skipped++;
    }
    return out;
  }

  // How a progress row shows on the map and in the coach view:
  // 'testout' (complete through "Jump to the checkpoint"), 'complete',
  // 'stuck', 'skipped', 'active' (any other row) or 'none' (no row).
  function progressState(row) {
    if (!row || !row.status) return 'none';
    if (row.status === 'complete') {
      return isPlainObject(row.checkpoint) && row.checkpoint.via === 'testout' ? 'testout' : 'complete';
    }
    if (row.status === 'stuck' || row.status === 'skipped') return row.status;
    return 'active';
  }

  // ------------------------------------------------- "I know this" sections --

  function anchorList(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      if (typeof list[i] === 'string' && list[i] && out.indexOf(list[i]) === -1) out.push(list[i]);
    }
    return out;
  }

  // The known-section list with `anchor` added (on) or removed (off).
  // Returns a new array: order kept, no repeats, non-strings dropped.
  function setKnown(list, anchor, on) {
    var out = anchorList(list);
    var at = out.indexOf(anchor);
    if (on && at === -1) out.push(anchor);
    if (!on && at !== -1) out.splice(at, 1);
    return out;
  }

  // Both lists in one: a's order first, then what only b has.
  function mergeKnown(a, b) {
    var out = anchorList(a);
    var more = anchorList(b);
    for (var i = 0; i < more.length; i++) if (out.indexOf(more[i]) === -1) out.push(more[i]);
    return out;
  }

  // What to send for a lesson done signed out on this device, once signed
  // in, given the server's row (or null). Returns { status?, checkpoint? }
  // or null when the server already has it all.
  //   entry  { status, checkpoint }   from store.local[course].lessons[key]
  function localProgressWrite(entry, row) {
    if (!isPlainObject(entry)) return null;
    var serverStatus = row ? row.status : null;
    var serverCp = row && isPlainObject(row.checkpoint) ? row.checkpoint : {};
    var cp = isPlainObject(entry.checkpoint) ? entry.checkpoint : null;
    var data = {};
    if (entry.status === 'complete' && serverStatus !== 'complete') data.status = 'complete';
    else if (entry.status === 'skipped' && serverStatus !== 'complete' && serverStatus !== 'skipped') {
      data.status = 'skipped';
    }
    var known = cp && cp.known ? mergeKnown(serverCp.known, cp.known) : null;
    // A scorecard filled in on this device is sent unless the account holds
    // a newer one.
    var newerScorecard = !!(cp && cp.scorecard && scorecardNewer(cp.scorecard, serverCp.scorecard));
    if (data.status) {
      if (cp) {
        var patch = {};
        for (var k in cp) if (Object.prototype.hasOwnProperty.call(cp, k)) patch[k] = cp[k];
        if (known) patch.known = known;
        if (!newerScorecard) delete patch.scorecard;
        data.checkpoint = patch;
      }
      return data;
    }
    var extra = {};
    var any = false;
    if (known && known.length > anchorList(serverCp.known).length) { extra.known = known; any = true; }
    if (cp && cp.video && !serverCp.video) { extra.video = cp.video; any = true; }
    if (newerScorecard) { extra.scorecard = cp.scorecard; any = true; }
    return any ? { checkpoint: extra } : null;
  }

  // ------------------------------------------------------------ numbering --
  // The first module of every course is its welcome: it has no number. The
  // rest are Module 1, Module 2 and so on, by their place in the registry, so
  // inserting a module renumbers everything after it. Counts of "modules"
  // count the numbered ones only. Keys, URLs and saved progress never change.

  // 1, 2, 3 ... by place in the course; null for the welcome (index 0).
  function moduleNumber(index) {
    return index > 0 ? index : null;
  }

  // "Welcome" or "Module 3".
  function moduleLabel(index) {
    return index > 0 ? 'Module ' + index : 'Welcome';
  }

  // "Module 3 · Context", or the welcome by its title ("Welcome · Start here";
  // a title that already starts with Welcome is not said twice).
  function moduleName(index, title) {
    if (index > 0) return 'Module ' + index + ' · ' + title;
    return /^welcome\b/i.test(String(title)) ? String(title) : 'Welcome · ' + title;
  }

  // How many numbered modules a course of `total` modules has.
  function numberedCount(total) {
    return total > 1 ? total - 1 : 0;
  }

  var NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
    'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
    'nineteen', 'twenty'];

  // "eight"; past twenty, the digits.
  function numberWord(n) {
    return NUMBER_WORDS[n] || String(n);
  }

  // What a course of `total` modules holds, in words: "A welcome and 8
  // modules", "A welcome and 1 module", or "One lesson" when the course is a
  // single page (there is no welcome apart from it). words: "eight", not "8".
  function courseSizeText(total, words) {
    if (total <= 1) return 'One lesson';
    var n = numberedCount(total);
    return 'A welcome and ' + (words ? numberWord(n) : n) + ' module' + (n === 1 ? '' : 's');
  }

  // The progress line under a course's module map. numberedDone: numbered
  // modules complete; completed: every module complete, the welcome too.
  function progressText(total, numberedDone, completed, skipped) {
    var n = numberedCount(total);
    var skip = skipped ? ', ' + skipped + ' skipped for now' : '';
    if (total <= 1) return completed >= total ? 'Lesson complete. You did it!' : '0 of 1 lesson complete' + skip;
    if (completed === total) {
      return n === 1 ? 'The welcome and the module complete. You did it!'
        : 'The welcome and all ' + n + ' modules complete. You did it!';
    }
    return numberedDone + ' of ' + n + ' module' + (n === 1 ? '' : 's') + ' complete' +
      (numberedDone === n ? ', the welcome still open' : '') + skip;
  }

  // ------------------------------------------------------------- baseline --
  // The "Start here" check: one or two questions per module, scored here.

  // Never the suggested start: the module that explains how the course works.
  var START_HERE_KEY = 'start-here';

  function moduleKeyOf(m) {
    return typeof m === 'string' ? m : m && m.key;
  }

  // def      { modules: [key or { key }] in course order,
  //            questions: [{ id, module, knows }] }
  // answers  { <question id>: <chosen option value> }
  // A module is known when every question mapped to it has its `knows`
  // answer. `start` is the first module not known (a module with no
  // question is not known; start-here is never the start), or null.
  function scoreBaseline(def, answers) {
    var modules = [];
    var list = (def && def.modules) || [];
    for (var i = 0; i < list.length; i++) if (moduleKeyOf(list[i])) modules.push(moduleKeyOf(list[i]));
    var questions = (def && def.questions) || [];
    var given = isPlainObject(answers) ? answers : {};
    var asked = {};
    var right = {};
    for (var j = 0; j < questions.length; j++) {
      var q = questions[j];
      if (!q || modules.indexOf(q.module) === -1) continue;
      asked[q.module] = true;
      var a = given[q.id];
      var ok = a !== undefined && a !== null && a !== '' && String(a) === String(q.knows);
      right[q.module] = (right[q.module] !== false) && ok;
    }
    var known = [];
    var start = null;
    for (var m = 0; m < modules.length; m++) {
      var key = modules[m];
      if (asked[key] && right[key]) known.push(key);
      else if (start === null && key !== START_HERE_KEY) start = key;
    }
    return { known: known, start: start };
  }

  // What the "Start here" result shows, so its lead sentence and its module
  // list always agree.
  //   moduleKeys  the course's modules in order
  //   saved       { known: [module key] } (a saved baseline)
  // Returns { lead, start, rows: [{ key, chip }] }:
  //   lead   'start' go to `start`; 'intro' every module is known but
  //          start-here; 'all' every module is known
  //   chip   'known', 'start', 'intro' (start-here, not known) or 'learn'
  // `start` is worked out again from `known` (as scoreBaseline does), so an
  // old saved start can never point somewhere the list does not.
  function baselinePlan(moduleKeys, saved) {
    var keys = moduleKeys || [];
    var known = isPlainObject(saved) ? anchorList(saved.known) : [];
    var start = null;
    var unknown = 0;
    var rows = [];
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var chip;
      if (known.indexOf(key) !== -1) chip = 'known';
      else {
        unknown++;
        if (key === START_HERE_KEY) chip = 'intro';
        else if (start === null) { start = key; chip = 'start'; }
        else chip = 'learn';
      }
      rows.push({ key: key, chip: chip });
    }
    return { lead: start ? 'start' : unknown ? 'intro' : 'all', start: start, rows: rows };
  }

  // For the coach view: how many of the course's modules a saved baseline
  // marks known, out of how many, and the suggested start.
  function baselineSummary(baseline, moduleKeys) {
    var keys = moduleKeys || [];
    var known = isPlainObject(baseline) ? anchorList(baseline.known) : [];
    var n = 0;
    for (var i = 0; i < known.length; i++) if (keys.indexOf(known[i]) !== -1) n++;
    var start = isPlainObject(baseline) && keys.indexOf(baseline.start) !== -1 ? baseline.start : null;
    return { known: n, total: keys.length, start: start };
  }

  // A door or baseline chosen signed out (store.local) that the server does
  // not have yet, as writes to send after sign-up or sign-in.
  //   local        store.local: { <course>: { door, baseline, baseline_at } }
  //   enrollments  store.enrollments from the server
  //   courseKeys   courses that still exist (others are left alone)
  // Returns [{ action: 'enroll' | 'baseline', data }]. A baseline is sent
  // when the server has none, or an older one than this device's.
  function pendingChoices(local, enrollments, courseKeys) {
    var out = [];
    var mine = isPlainObject(local) ? local : {};
    var server = isPlainObject(enrollments) ? enrollments : {};
    for (var course in mine) {
      if (!Object.prototype.hasOwnProperty.call(mine, course)) continue;
      if (courseKeys && courseKeys.indexOf(course) === -1) continue;
      var c = mine[course];
      if (!isPlainObject(c)) continue;
      var e = isPlainObject(server[course]) ? server[course] : null;
      if (typeof c.door === 'string' && c.door && (!e || e.door !== c.door)) {
        out.push({ action: 'enroll', data: { course: course, door: c.door } });
      }
      var b = c.baseline;
      if (isPlainObject(b)) {
        var newer = !e || !e.baseline ||
          (c.baseline_at && e.baseline_at && Date.parse(c.baseline_at) > Date.parse(e.baseline_at));
        if (newer) {
          out.push({
            action: 'baseline',
            data: { course: course, answers: b.answers || {}, known: anchorList(b.known), start: b.start || null }
          });
        }
      }
    }
    return out;
  }

  // ------------------------------------------------------- legacy course --
  // A rebuilt course can replace an older one (registry `legacy` block:
  // { course, lessons: { <old lesson>: <module> }, anchors: { <section id>: <module> } }).
  // Several old lessons may fold into one module. Migration 065 applies the
  // same rule in SQL; learn/tests/legacy-remap.test.mjs keeps the two equal.

  // How many old lessons fold into each module: { <module>: n }.
  function legacySourceCounts(legacy) {
    var out = {};
    var lessons = legacy && isPlainObject(legacy.lessons) ? legacy.lessons : {};
    for (var k in lessons) {
      if (Object.prototype.hasOwnProperty.call(lessons, k)) out[lessons[k]] = (out[lessons[k]] || 0) + 1;
    }
    return out;
  }

  // One module's status from the statuses of the old rows that fold into it
  // (one per old lesson that has a row).
  //   statuses     list of stored statuses
  //   sourceCount  how many old lessons fold into the module
  // stuck if any is stuck; else complete only when every old lesson is
  // complete; else skipped when every old lesson has a row and each is
  // complete or skipped; else in_progress. No rows: null (no row is made).
  function mergeLegacyStatuses(statuses, sourceCount) {
    var list = [];
    for (var i = 0; i < (Array.isArray(statuses) ? statuses.length : 0); i++) {
      if (isStatus(statuses[i])) list.push(statuses[i]);
    }
    if (!list.length) return null;
    var complete = 0;
    var settled = 0;
    for (var j = 0; j < list.length; j++) {
      if (list[j] === 'stuck') return 'stuck';
      if (list[j] === 'complete') complete++;
      if (list[j] === 'complete' || list[j] === 'skipped') settled++;
    }
    if (complete === sourceCount) return 'complete';
    if (list.length === sourceCount && settled === list.length) return 'skipped';
    return 'in_progress';
  }

  // On-device progress of the old course, folded into the course that
  // replaced it. Pure: returns a new `local`; the old course's entry is kept
  // (a rollback still finds it) and nothing already saved for the new
  // course is overwritten. Known sections follow the anchor map, but only
  // into a module this fold makes an entry for: a moved section alone never
  // starts a module.
  //   local         store.local
  //   legacy        the replacing course's legacy block
  //   sourceCounts  legacySourceCounts(legacy)
  //   courseKey     the replacing course
  function remapLocal(local, legacy, sourceCounts, courseKey) {
    var out = {};
    var k;
    var src = isPlainObject(local) ? local : {};
    for (k in src) if (Object.prototype.hasOwnProperty.call(src, k)) out[k] = src[k];
    if (!legacy || !isPlainObject(legacy.lessons) || !courseKey) return out;
    var old = isPlainObject(src[legacy.course]) && isPlainObject(src[legacy.course].lessons)
      ? src[legacy.course].lessons : null;
    if (!old) return out;
    var anchors = isPlainObject(legacy.anchors) ? legacy.anchors : {};
    var groups = {};
    var known = {};
    for (k in old) {
      if (!Object.prototype.hasOwnProperty.call(old, k)) continue;
      var mod = legacy.lessons[k];
      var entry = old[k];
      if (!mod || !isPlainObject(entry) || !isStatus(entry.status)) continue;
      var g = groups[mod] || (groups[mod] = { statuses: [], at: null });
      g.statuses.push(entry.status);
      if (typeof entry.at === 'string' && (!g.at || entry.at > g.at)) g.at = entry.at;
      var list = isPlainObject(entry.checkpoint) ? anchorList(entry.checkpoint.known) : [];
      for (var i = 0; i < list.length; i++) {
        var to = Object.prototype.hasOwnProperty.call(anchors, list[i]) ? anchors[list[i]] : mod;
        known[to] = mergeKnown(known[to], [list[i]]);
      }
    }
    var prev = isPlainObject(src[courseKey]) ? src[courseKey] : null;
    var next = { door: prev ? prev.door || null : null, baseline: prev ? prev.baseline || null : null, lessons: {} };
    if (prev) for (k in prev) if (Object.prototype.hasOwnProperty.call(prev, k) && k !== 'lessons') next[k] = prev[k];
    var have = prev && isPlainObject(prev.lessons) ? prev.lessons : {};
    for (k in have) if (Object.prototype.hasOwnProperty.call(have, k)) next.lessons[k] = have[k];
    var added = false;
    for (var m in groups) {
      if (!Object.prototype.hasOwnProperty.call(groups, m) || next.lessons[m]) continue;
      var status = mergeLegacyStatuses(groups[m].statuses, sourceCounts && sourceCounts[m] || 0);
      if (!status) continue;
      next.lessons[m] = { status: status, checkpoint: known[m] && known[m].length ? { known: known[m] } : null, at: groups[m].at };
      added = true;
    }
    if (added) out[courseKey] = next;
    return out;
  }

  // Where a lesson page should send the browser instead, or null to stay.
  //   reg   window.HAND_LEARN (courses with modules[].url and sections, legacy, retired)
  //   page  { course: data-course or null, lesson: data-lesson, hash: location.hash
  //           without '#', onPage: function (id) -> true when the id is on this page }
  // A page of a retired course (a cached old page) goes to the module its
  // lesson (or its section) moved to. On a live course's page, a hash that
  // names a section of another module of the same course goes there.
  function legacyHop(reg, page) {
    if (!reg || !Array.isArray(reg.courses) || !page || !page.lesson) return null;
    var hash = typeof page.hash === 'string' ? page.hash.replace(/^#/, '') : '';
    var courses = reg.courses;
    var retired = Array.isArray(reg.retired) ? reg.retired : [];
    function find(key) {
      for (var i = 0; i < courses.length; i++) if (courses[i].key === key) return courses[i];
      return null;
    }
    function moduleOf(course, key) {
      for (var i = 0; i < course.modules.length; i++) if (course.modules[i].key === key) return course.modules[i];
      return null;
    }
    function urlFor(course, key) {
      var m = moduleOf(course, key);
      return m ? m.url + (hash ? '#' + hash : '') : null;
    }
    var here = page.course ? find(page.course) : null;
    if (!here || retired.indexOf(page.course) !== -1) {
      // An old page: data-course names a retired course, or there is no
      // data-course and the lesson is an old lesson key.
      for (var c = 0; c < courses.length; c++) {
        var L = courses[c].legacy;
        if (!L || retired.indexOf(L.course) === -1 || !isPlainObject(L.lessons)) continue;
        if (page.course && page.course !== L.course) continue;
        if (!Object.prototype.hasOwnProperty.call(L.lessons, page.lesson)) continue;
        var anchors = isPlainObject(L.anchors) ? L.anchors : {};
        var to = hash && Object.prototype.hasOwnProperty.call(anchors, hash) ? anchors[hash] : L.lessons[page.lesson];
        return urlFor(courses[c], to);
      }
      return null;
    }
    if (!hash || (page.onPage && page.onPage(hash))) return null;
    var mine = moduleOf(here, page.lesson);
    if (!mine) return null;
    for (var s = 0; s < (mine.sections || []).length; s++) if (mine.sections[s].id === hash) return null;
    for (var j = 0; j < here.modules.length; j++) {
      var other = here.modules[j];
      if (other.key === page.lesson) continue;
      for (var t = 0; t < (other.sections || []).length; t++) {
        if (other.sections[t].id === hash) return other.url + '#' + hash;
      }
    }
    return null;
  }

  // The certification-track gate (migration 069). Reading never locks: this
  // decides only whether a learner may enroll, save progress, take the
  // baseline and the graded quiz, and graduate in a course.
  //   course       { key, requires? }  (requires: the course key to finish first)
  //   enrollments  the loadState shape { <course key>: { graduated_at } }, or
  //                a list of rows with course_key
  //   clearances   [{ course_key, revoked_at? }]
  //   now          ms (a clearance taken back later than now still holds)
  // Returns { open, why: 'no_requirement' | 'graduated' | 'cleared' | 'locked', requires }.
  var ACCESS_WHY = ['no_requirement', 'graduated', 'cleared', 'locked'];
  function courseAccess(input) {
    var course = input && input.course;
    var requires = course && typeof course.requires === 'string' && course.requires ? course.requires : null;
    if (!requires) return { open: true, why: 'no_requirement', requires: null };
    var enrollments = input.enrollments;
    var done = null;
    if (Array.isArray(enrollments)) {
      for (var i = 0; i < enrollments.length; i++) {
        if (enrollments[i] && enrollments[i].course_key === requires) { done = enrollments[i]; break; }
      }
    } else if (isPlainObject(enrollments) && Object.prototype.hasOwnProperty.call(enrollments, requires)) {
      done = enrollments[requires];
    }
    if (done && done.graduated_at) return { open: true, why: 'graduated', requires: requires };
    var now = typeof input.now === 'number' ? input.now : Date.now();
    var list = Array.isArray(input.clearances) ? input.clearances : [];
    for (var j = 0; j < list.length; j++) {
      var c = list[j];
      if (!c || c.course_key !== course.key) continue;
      if (!c.revoked_at || Date.parse(c.revoked_at) > now) return { open: true, why: 'cleared', requires: requires };
    }
    return { open: false, why: 'locked', requires: requires };
  }

  return {
    ACCESS_WHY: ACCESS_WHY,
    courseAccess: courseAccess,
    STATUSES: STATUSES,
    CHECKPOINT_KEYS: CHECKPOINT_KEYS,
    CHECKPOINT_MAX_BYTES: CHECKPOINT_MAX_BYTES,
    isStatus: isStatus,
    nextStatus: nextStatus,
    checkpointBytes: checkpointBytes,
    jsonbBytes: jsonbBytes,
    mergeCheckpoint: mergeCheckpoint,
    VIA_VALUES: VIA_VALUES,
    doorVisible: doorVisible,
    doorOf: doorOf,
    lessonTextForDoor: lessonTextForDoor,
    achievementTally: achievementTally,
    fillAgentStep: fillAgentStep,
    gradeCheckpoint: gradeCheckpoint,
    UNSURE: UNSURE,
    TYPED_MAX: TYPED_MAX,
    normalizeTyped: normalizeTyped,
    parseAccept: parseAccept,
    acceptPattern: acceptPattern,
    acceptMatches: acceptMatches,
    gradeAnswer: gradeAnswer,
    shuffled: shuffled,
    checkMeOutcome: checkMeOutcome,
    REVIEW_DAYS: REVIEW_DAYS,
    normalizeReview: normalizeReview,
    reviewSeed: reviewSeed,
    reviewDue: reviewDue,
    recordReview: recordReview,
    mergeReview: mergeReview,
    reviewPool: reviewPool,
    pickSpread: pickSpread,
    pinItems: pinItems,
    HELP_STATES: HELP_STATES,
    HELP_NOTE_MAX: HELP_NOTE_MAX,
    HELP_OPEN_TEXT: HELP_OPEN_TEXT,
    helpState: helpState,
    helpBackOnText: helpBackOnText,
    helpPausedText: helpPausedText,
    helpResponseText: helpResponseText,
    helpModeText: helpModeText,
    STUCK_REASONS: STUCK_REASONS,
    STUCK_TRIED_NOTHING: STUCK_TRIED_NOTHING,
    INTENTS: INTENTS,
    PLAN_MAX: PLAN_MAX,
    quietReason: quietReason,
    median: median,
    SCORECARD_BIZ_MAX: SCORECARD_BIZ_MAX,
    SCORECARD_URGENCY: SCORECARD_URGENCY,
    scorecardApplies: scorecardApplies,
    scoreScorecard: scoreScorecard,
    normalizeScorecard: normalizeScorecard,
    scorecardNewer: scorecardNewer,
    queueProgress: queueProgress,
    STORE_VERSION: STORE_VERSION,
    emptyStore: emptyStore,
    stampCourse: stampCourse,
    localCourse: localCourse,
    migrateStoreV1: migrateStoreV1,
    normalizeStore: normalizeStore,
    queueAction: queueAction,
    nextUp: nextUp,
    courseCounts: courseCounts,
    progressState: progressState,
    setKnown: setKnown,
    mergeKnown: mergeKnown,
    localProgressWrite: localProgressWrite,
    moduleNumber: moduleNumber,
    moduleLabel: moduleLabel,
    moduleName: moduleName,
    numberedCount: numberedCount,
    numberWord: numberWord,
    courseSizeText: courseSizeText,
    progressText: progressText,
    START_HERE_KEY: START_HERE_KEY,
    scoreBaseline: scoreBaseline,
    baselinePlan: baselinePlan,
    baselineSummary: baselineSummary,
    pendingChoices: pendingChoices,
    legacySourceCounts: legacySourceCounts,
    mergeLegacyStatuses: mergeLegacyStatuses,
    remapLocal: remapLocal,
    legacyHop: legacyHop
  };
});
