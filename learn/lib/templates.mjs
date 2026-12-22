// Shared chrome for the HAND Academy pages, as template-literal functions.
// The build passes in registry entries, parsed fragments and asset stamps;
// nothing here reads files. Registry strings are plain text and escaped here.

import { moduleNumber, moduleLabel, moduleName, numberedCount, courseSize, moduleUrl } from './registry.mjs';
import { helpSpans } from './help-switch.mjs';
import core from './core-esm.mjs';
import { longDate, FRESH_MONTHS, HISTORY_BASE } from './versions.mjs';

// The "I'm stuck" form says one of two things, by the help switch (M2b):
// open (a module may say it its own way: stuckIntro, stuckDone) or paused
// (one text for every module). No reply time is ever promised.
export const DEFAULT_STUCK_INTRO =
  "Tell us what's happening in your own words: what you tried, what you expected, " +
  'what you saw instead. A person at HAND will read it and get back to you.';
export const DEFAULT_STUCK_DONE =
  'Got it. A person at HAND has your note and where you are in the course, ' +
  'and will get back to you.';
export const PAUSED_STUCK_INTRO =
  "Tell us what's happening in your own words: what you tried, what you expected, " +
  'what you saw instead. Help is paused right now, so your note is saved and a person ' +
  "at HAND reads it when help reopens. Meanwhile, try the lesson's own fixes first.";
export const PAUSED_STUCK_DONE =
  'Got it. Your note is saved with where you are in the course, and this lesson is ' +
  'marked stuck. Help is paused right now: a person at HAND reads it when help ' +
  "reopens. Meanwhile, try the lesson's own fixes first.";


// Text nodes keep their quotes as typed; attribute values escape them too.
const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const esc = (s) => escText(s).replace(/"/g, '&quot;');

// Wraps plain text to ~80 columns at the given indent, like the hand-written pages.
function wrap(text, indent) {
  const pad = ' '.repeat(indent);
  const lines = [];
  let line = '';
  for (const word of escText(text).split(/\s+/)) {
    if (line && pad.length + line.length + 1 + word.length > 88) { lines.push(pad + line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(pad + line);
  return lines.join('\n');
}

const asset = (stamps, name) => `/academy/${name}?v=${stamps[name]}`;

const SITE = 'https://handprotocol.org';
// The one face the first screen's largest text is set in (every weight of
// it: the file is variable). The others load when the page asks for them.
export const INTER_WOFF2 = '/academy/fonts/inter/inter-latin-var.woff2';
const OG_IMAGE = `${SITE}/assets/og.png`;

// Search and share text: a description of 50 to 160 characters (whole
// sentences when they fit, else cut at a word), a title under 60.
export function fitDescription(text, fallback = 'A free HAND Academy course from HAND Protocol. Your progress saves as you go.') {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length > 160) {
    const sentences = t.match(/[^.!?]+[.!?]+/g) || [];
    let out = '';
    for (const s of sentences) {
      if ((out + s).trim().length > 160) break;
      out += s;
    }
    out = out.trim();
    if (out.length < 50) {
      out = t.slice(0, 157);
      out = `${out.slice(0, out.lastIndexOf(' ')).replace(/[,;:]$/, '')}...`;
    }
    t = out;
  }
  if (t.length < 50) t = `${t} ${fallback}`.trim().slice(0, 160);
  return t;
}

// The page's own name comes first and is the last thing dropped: the middle
// parts go first, then the site name, and only then is the name cut at a word.
export function fitTitle(parts) {
  const list = parts.filter(Boolean);
  while (list.length > 2 && list.join(' · ').length >= 60) list.splice(list.length - 2, 1);
  if (list.length > 1 && list.join(' · ').length >= 60) list.pop();
  const t = list.join(' · ');
  return t.length < 60 ? t : `${t.slice(0, 56).replace(/\s+\S*$/, '').replace(/[\s·:,;]+$/, '')}...`;
}

// The no-js class comes off before first paint, and html.signed-in goes on
// when this browser holds a session, so neither the script-only controls
// nor the signed-in card arrive late and push the page about.
// It also quiets the page-to-page view transition (style.css @view-transition):
// a transition the browser skips (a quick back or forward, a slow page)
// rejects its promises, which shows as an uncaught error in the console.
// The browser can reject them before either event hands them over (a back
// or forward into the page cache), so that one rejection is also marked
// handled. Nothing else is. The listeners must be in place before the first
// paint, so they live here.
// The look: playful is the default and needs no attribute. A link hands out
// the other one: ?look=hand (the earlier HAND look) or ?look=playful (back).
// The choice is kept in localStorage under LOOK_KEY and set as
// html[data-theme] before first paint; where storage is closed the link
// still sets that one page. The phone's bar colour (the theme-color meta,
// which sits above this script in the head) follows the look. There is no
// picker on the page. All of it sits in one try, so nothing here can stop
// the listeners below.
export const LOOK_KEY = 'hand_academy_look';
export const LOOK_BAR = Object.freeze({ playful: '#F3F6FF', hand: '#D97706' });
const BOOT_SCRIPT = '(function(d,w){d.className=d.className.replace(/\\bno-js\\b/,"js");try{var s=JSON.parse(localStorage.getItem("hand_learn_v2"));' +
  'if(s&&s.token&&s.learner)d.className+=" signed-in"}catch(_){}' +
  'try{var m=/[?&]look=(hand|playful)(?:&|$)/.exec(w.location.search),t=m&&m[1];' +
  `try{if(t)localStorage.setItem("${LOOK_KEY}",t);else t=localStorage.getItem("${LOOK_KEY}")}catch(_){}` +
  `if(t==="hand"||t==="playful"){d.setAttribute("data-theme",t);if(t==="hand"){var c=d.querySelector('meta[name="theme-color"]');if(c)c.setAttribute("content","${LOOK_BAR.hand}")}}}catch(_){}` +
  'function q(e){var v=e&&e.viewTransition;if(v)[v.ready,v.finished,v.updateCallbackDone].forEach(function(p){if(p&&p.catch)p.catch(function(){})})}' +
  'if(w.addEventListener){w.addEventListener("pagereveal",q);w.addEventListener("pageswap",q);' +
  'w.addEventListener("unhandledrejection",function(e){var r=e.reason;if(r&&r.name==="AbortError"&&/Transition was skipped/.test(r.message))e.preventDefault()})}' +
  '})(document.documentElement,window);';

// path: the page's URL path (canonical and og:url).
function head({ title, description, stamps, path = '/academy/', extra = '' }) {
  const desc = fitDescription(description);
  const url = `${SITE}${path}`;
  return `<!DOCTYPE html>
<html lang="en" class="no-js">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="${LOOK_BAR.playful}">
  <script>${BOOT_SCRIPT}</script>
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <meta name="robots" content="noindex">
  <meta name="color-scheme" content="only light">
  <link rel="canonical" href="${esc(url)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HAND Academy">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:image" content="${OG_IMAGE}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="preload" href="${INTER_WOFF2}" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${asset(stamps, 'style.css')}">
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">${extra}
</head>`;
}

// Pages of a course with doors: before first paint, set html[data-door]
// from the saved choice (the same rule as core.doorOf, which a test holds it
// to), and hide every other door's blocks once a door is set.
export function doorHeadScript(course) {
  const keys = course.doors.map((d) => d.key);
  const script = '(function(c,k){try{var s=JSON.parse(localStorage.getItem("hand_learn_v2"))||{},d=null,i,e,o;' +
    'if(s.token&&s.learner&&typeof s.learner==="object"){o=Array.isArray(s.outbox)?s.outbox:[];for(i=0;i<o.length;i++){e=o[i];' +
    'if(e&&e.action==="enroll"&&e.learner_id===s.learner.id&&e.data&&e.data.course===c&&e.data.door)d=e.data.door}' +
    'if(!d&&s.enrollments&&s.enrollments[c])d=s.enrollments[c].door}' +
    'if(!d&&s.local&&s.local[c])d=s.local[c].door;' +
    'if(k.indexOf(d)!==-1)document.documentElement.setAttribute("data-door",d)}catch(_){}})(' +
    `${JSON.stringify(course.key)},${JSON.stringify(keys)});`;
  const hide = keys.map((k) => `html[data-door="${k}"] [data-door]:not([data-door="${k}"])`).join(',\n    ');
  return `
  <script>${script}</script>
  <style>
    ${hide} { display: none !important; }
  </style>`;
}

const doorExtra = (course) => (course.doors && course.doors.length ? doorHeadScript(course) : '');

// Two large buttons, one per door. learn.js shows the picker and saves the
// choice; with JavaScript off both doors' blocks simply show.
function doorOptions(course, indent) {
  const pad = ' '.repeat(indent);
  return `${pad}<div class="door-picker__options">
${course.doors.map((d) => `${pad}  <button class="door-picker__option" type="button" data-door-choice="${esc(d.key)}" aria-pressed="false">${escText(d.label)}</button>`).join('\n')}
${pad}</div>`;
}

function doorPicker(course, docWidth) {
  return `
    <section class="door-picker container${docWidth ? ' container--doc' : ''}" data-door-picker aria-labelledby="door-picker-title">
      <div class="door-picker__card">
        <p class="eyebrow eyebrow--accent">Pick your door</p>
        <h2 id="door-picker-title">Which of these is you?</h2>
        <p class="door-picker__lead">The lessons are the same for everyone. A few boxes change with your door, and you can switch any time.</p>
${doorOptions(course, 8)}
        <p class="door-picker__status" role="status" data-door-status></p>
      </div>
    </section>
`;
}

// The switch on every lesson page, opened from the door chip in the header.
function doorSwitch(course) {
  return `
    <div class="door-switch container container--doc" id="door-switch" data-door-switch hidden>
      <p class="door-switch__lead">Pick the door that fits you. A few boxes change; the lessons stay the same.</p>
${doorOptions(course, 6)}
      <p class="door-picker__status" data-door-status></p>
    </div>
`;
}

// HOME is replaced by the page's course home (/academy/ while only one course is live).
const NAV_LINKS = {
  lesson: [
    '<a class="nav__link" href="HOME">Course home</a>',
    '<a class="nav__link" href="/academy/review/">My review list</a>',
    '<span class="nav__account" data-account-chip></span>',
  ],
  home: [
    '<a class="nav__link" href="/academy/review/">My review list</a>',
    '<a class="nav__link" href="/" title="HAND Protocol main site">handprotocol.org</a>',
    '<span class="nav__account" data-account-chip></span>',
  ],
  review: [
    '<a class="nav__link" href="HOME">Course home</a>',
    '<span class="nav__account" data-account-chip></span>',
  ],
  coach: ['<a class="nav__link" href="HOME">Course home</a>'],
};

// The mark is drawn at 30px: copies of /assets/logo.png (512px, 221 KB)
// resized to 60 and 90px (2x and 3x screens), a few KB each, so it never
// competes with the stylesheet for a slow phone's first bytes.
export const LOGO_SRC = '/academy/img/logo-60.webp';
const LOGO_SRCSET = '/academy/img/logo-60.webp 2x, /academy/img/logo-90.webp 3x';

function nav(kind, homeUrl = '/academy/') {
  return `  <a class="skip-link" href="#main">Skip to content</a>

  <nav class="nav" aria-label="Site">
    <div class="nav__inner container">
      <a href="/academy/" class="nav__logo">
        <img src="${LOGO_SRC}" srcset="${LOGO_SRCSET}" alt="" width="30" height="30" decoding="async" fetchpriority="low">
        <span>HAND Academy</span>
      </a>
      <div class="nav__right">
${NAV_LINKS[kind].map((l) => `        ${l.replace('href="HOME"', `href="${homeUrl}"`)}`).join('\n')}
      </div>
    </div>
  </nav>`;
}

// The dots between footer links: on a phone, where a line may break after
// any of them, they step aside and the links sit apart in rows instead.
const SEP = '<span class="footer__sep" aria-hidden="true"> · </span>';
const FOOTER_RIGHT = {
  lesson: '<a href="/academy/review/">My review list</a>',
  home: `<a href="/academy/review/">My review list</a>${SEP}<a href="/academy/numbers/">Open numbers</a>${SEP}<a href="/academy/coach/">Coach view</a>`,
  review: '<a href="/academy/">Course home</a>',
  coach: '<a href="/academy/review/">My review list</a>',
};

// On every Academy page: how the lessons are made, and the terms.
export const FOOTER_ABOUT = `<span class="footer__group"><a href="/academy/about/">How these lessons are made</a>${SEP}<a href="/academy/terms/">Terms and privacy</a></span>`;

// scripts: false for the not-found page, which runs no script (it is served
// at any mistyped address, so it counts no visit and loads no course).
// "Ask HAND" on lesson pages, for a reader with no account: "I'm stuck" needs
// one. style.css hides it while somebody is signed in and docks it below
// 1080px, so it never sits over the lesson or the account card. It opens on
// Feedback (anonymous); "Ask us" is the tab beside it. The file is cached for
// a year, so the number moves with every page of the site that loads it.
export const ASK_HAND = '<script defer src="/assets/feedback-widget.js?v=4" data-source="HAND Academy" data-mode="feedback"></script>';

function footer(kind, stamps, { scripts = true } = {}) {
  return `  <footer class="footer">
    <div class="footer__inner container">
      <span class="footer__group"><span>HAND Protocol</span>${SEP}<span>Austin, TX</span>${SEP}<a href="/">handprotocol.org</a></span>
      ${FOOTER_ABOUT}
      <span class="footer__group">${FOOTER_RIGHT[kind]}</span>
      <span>Building something for your community? <a href="/reciprocates/">Tell us about it</a></span>
    </div>
  </footer>
${scripts ? `
  <script src="${asset(stamps, 'registry.js')}" defer></script>
  <script src="${asset(stamps, 'learn-core.js')}" defer></script>
  <script src="${asset(stamps, 'learn.js')}" defer></script>
  <script defer src="/assets/visit-beacon.js?v=2"></script>
${kind === 'lesson' ? `  ${ASK_HAND}
` : ''}` : ''}</body>
</html>
`;
}

// Per-person time (koH 2026-12-11): only a signed-in learner who ticks
// the box, never ticked as built. Sign-up forms send it with the form
// (name="share_time"); the toggle on the learner's own pages saves at once
// (data-share-toggle). Everyone else is counted only in anonymous totals.
export const SHARE_TIME_TEXT = 'Share how long I spend on each part, so HAND can make the lessons better.';
export function shareTimeBox(id, { toggle = false, indent = '            ' } = {}) {
  const hook = toggle ? ' data-share-toggle' : '';
  return `${indent}<div class="field field--check">
${indent}  <label for="${id}"><input id="${id}" name="share_time" type="checkbox"${hook}> <span>${SHARE_TIME_TEXT}</span></label>
${indent}  <p class="field__hint">Off unless you tick it. You can change it any time. <a href="/academy/terms/#what-we-collect">What HAND collects</a></p>
${indent}</div>`;
}

// course: { short, home } or null. The first crumb goes to the course home
// too, while /academy/ may be another course.
// Each slash rides with the crumb after it (one wrapped item), so a narrow
// screen breaks the line before a slash, never leaving one at a line's end.
const crumbStep = (inner) => `<span class="lesson-header__crumb"><span aria-hidden="true">/</span> ${inner}</span>`;
function crumbs(label, course = null) {
  const home = course ? course.home : '/academy/';
  const mid = course ? ` ${crumbStep(`<a href="${home}">${esc(course.short)}</a>`)}` : '';
  return `      <nav class="lesson-header__crumbs" aria-label="Breadcrumb">
        <a href="${home}">HAND Academy</a>${mid} ${crumbStep(`<span>${label}</span>`)}
      </nav>`;
}

const CLOCK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const PIN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76V6h6v4.76a2 2 0 0 0 1.11 1.79l1.78.9A2 2 0 0 1 19 15.24V17H5v-1.76a2 2 0 0 1 1.11-1.79l1.78-.9A2 2 0 0 0 9 10.76z"/><path d="M8 3h8"/></svg>';

// Emoji stay out of the chrome (DESIGN: icons are inline SVG): a chip from
// the registry loses any leading emoji.
const stripEmoji = (s) => String(s).replace(/^[\p{Extended_Pictographic}\u200d\ufe0f\s]+/u, '');

// Who has read the chapter, in words (lib/reviews.mjs).
// review: { state: 'read' | 'changed' | 'none', by, date }
export function reviewText(review) {
  const when = review.date ? `<time datetime="${esc(review.date)}">${longDate(review.date)}</time>` : '';
  if (review.state === 'read') return `Read in full by ${esc(review.by)} on ${when}`;
  if (review.state === 'changed') return `Changed since ${esc(review.by)} read it on ${when}, not read again yet`;
  return 'Not yet read in full by one of us at HAND';
}

function reviewLine(review) {
  if (!review) return '';
  return `
      <p class="review-mark review-mark--${review.state}">${review.state === 'read' ? CHECK_SVG : CLOCK_SVG}<span>${reviewText(review)}</span></p>`;
}

// The course home's "Reviewed by a person" section: every chapter and where it stands.
function reviewSection(course, reviews) {
  if (!reviews) return '';
  const rows = course.modules.map((m) => `        <li class="review-list__row">
          <a class="review-list__title" href="${moduleUrl(course, m)}">${esc(m.title)}</a>${reviewLine(reviews[m.key])}
        </li>`).join('\n');
  const read = course.modules.filter((m) => reviews[m.key].state === 'read').length;
  return `
    <section class="reviewed container" id="reviewed" aria-labelledby="reviewed-title">
      <h2 id="reviewed-title">Reviewed by a person</h2>
      <p class="reviewed__lede">These lessons are drafted with AI, so we show which ones one of us at HAND has read from start to finish, and when. If the words change later, the mark comes off until they are read again.</p>
      <p class="reviewed__count"><strong>${read} of ${course.modules.length}</strong> ${course.modules.length === 1 ? 'lesson' : 'lessons'} read so far</p>
      <ul class="review-list">
${rows}
      </ul>
      <p class="reviewed__more"><a href="/academy/about/#process">How a chapter is made</a></p>
    </section>`;
}

// A versioned chapter's line under the title: its version, the day it was
// last compared with its sources, and a link down to its change list.
function versionLine(version) {
  if (!version) return '';
  return `
      <p class="lesson-header__version">Version ${version.version} · Checked against its sources on ` +
    `<time datetime="${esc(version.checked)}">${longDate(version.checked)}</time><span class="lesson-header__changes"> · <a href="#chapter-changes">What changed</a></span></p>`;
}

// The change list at the foot of a versioned chapter, newest first.
function changesSection(version) {
  if (!version) return '';
  const items = version.changes.map((c) => `          <li><strong>Version ${c.version}</strong>, <time datetime="${esc(c.date)}">${longDate(c.date)}</time>: ${esc(c.what)}</li>`).join('\n');
  return `
      <section class="chapter-changes" id="chapter-changes" aria-labelledby="chapter-changes-title">
        <h2 id="chapter-changes-title">Changes to this chapter</h2>
        <ol class="chapter-changes__list" reversed>
${items}
        </ol>
        <p class="chapter-changes__note">
          Every chapter is checked against its sources at least every ${FRESH_MONTHS} months.
          Every word that changed, and when: <a href="${esc(version.history)}">this chapter's history on GitHub</a>.
        </p>
      </section>
`;
}

function lessonHeader(course, index, homeUrl, version = null, review = null) {
  const mod = course.modules[index];
  // "Welcome", or "Module 3 of 8": the welcome has no number and is not counted.
  const place = index === 0 ? 'Welcome' : `Module ${moduleNumber(index)} of ${numberedCount(course)}`;
  const label = `${place}${mod.key === course.final ? ' · Final module' : ''}`;
  return `    <header class="lesson-header container container--doc">
${crumbs(label, { short: course.short || course.title, home: homeUrl })}
      <h1>${esc(mod.title)}</h1>
      <div class="lesson-header__meta">
        <span>${CLOCK_SVG}${esc(mod.minutesLabel)}</span>
        <span>${esc(mod.tagline)}</span>
        <span class="lesson-status" data-lesson-status></span>${course.doors && course.doors.length ? `
        <button class="btn btn--small btn--ghost door-chip" type="button" data-door-chip aria-expanded="false" aria-controls="door-switch">Pick your door</button>` : ''}
      </div>${versionLine(version)}${reviewLine(review)}
    </header>`;
}

function navLink(cls, href, dir, title) {
  return `        <a href="${href}" class="${cls}">
          <span class="lesson-nav__dir">${dir}</span>
          <span class="lesson-nav__title">${title}</span>
        </a>`;
}

function lessonNav(course, index, homeUrl) {
  const prev = course.modules[index - 1];
  const next = course.modules[index + 1];
  const label = (i) => esc(moduleName(course, i));
  return `      <nav class="lesson-nav" aria-label="Module pages">
${prev
    ? navLink('lesson-nav--prev', moduleUrl(course, prev), '← Previous', label(index - 1))
    : navLink('lesson-nav--prev', homeUrl, '← Back', 'Course home')}
${next
    ? navLink('lesson-nav--next', moduleUrl(course, next), 'Next →', label(index + 1))
    : navLink('lesson-nav--next', homeUrl, 'Finish →', 'Back to course home')}
      </nav>`;
}

function stuckModal(mod) {
  return `  <button class="stuck-fab" data-stuck-fab type="button">
    <span class="stuck-fab__dot" aria-hidden="true"></span> I'm stuck
  </button>

  <dialog class="modal" data-stuck-modal aria-labelledby="stuck-title">
      <h3 id="stuck-title">Stuck? That's normal. Let's fix it.</h3>
      <p data-stuck-intro>
        <span data-help="open" hidden>
${wrap(mod.stuckIntro || DEFAULT_STUCK_INTRO, 10)}
        </span>
        <span data-help="paused">
${wrap(PAUSED_STUCK_INTRO, 10)}
        </span>
        <span data-help-back-on hidden></span>
      </p>
      <p class="stuck-help-note" data-help-note hidden></p>
      <div class="field">
        <label class="sr-only" for="stuck-note">What's going on?</label>
        <textarea id="stuck-note" aria-label="What's going on?" maxlength="2000" placeholder="What's going on? Plain words are perfect."></textarea>
      </div>
      <p data-stuck-done hidden>
        <span data-help="open" hidden>
${wrap(mod.stuckDone || DEFAULT_STUCK_DONE, 10)}
        </span>
        <span data-help="paused">
${wrap(PAUSED_STUCK_DONE, 10)}
        </span>
        <span data-help-back-on hidden></span>
      </p>
      <div class="modal__actions">
        <button class="btn btn--quiet" data-stuck-cancel type="button">Close</button>
        <button class="btn btn--primary" data-stuck-send type="button">Send my note</button>
      </div>
  </dialog>`;
}

// Skip ahead, above the lesson body: skip for now, jump to the checkpoint
// (modules with testOut only), then the "On this page" list of sections.
// sections: [{ id, title }] from the fragment.
function lessonTools(mod, sections) {
  const jump = mod.testOut
    ? '\n          <a class="btn btn--small btn--ghost" href="#checkpoint" data-jump-checkpoint>Jump to the checkpoint</a>'
    : '';
  const items = sectionItems(sections, 12);
  return `
    <div class="lesson-tools container container--doc">
      <div class="skip-bar" data-skip-bar>
        <p class="skip-bar__lead">Know some of this already, or short on time? Nothing here is locked.</p>
        <div class="skip-bar__actions">
          <button class="btn btn--small btn--ghost" type="button" data-skip-module>Skip for now</button>${jump}
        </div>
        <p class="skip-bar__status" role="status" data-skip-status></p>
      </div>
      <nav class="section-list" aria-label="On this page" data-section-list>
        <details>
          <summary>On this page</summary>
          <ol>
${items}
          </ol>
        </details>
      </nav>
    </div>
`;
}

function sectionItems(sections, indent) {
  const pad = ' '.repeat(indent);
  return [...sections, { id: 'checkpoint', title: 'Checkpoint' }].map((s) =>
    `${pad}<li${s.door ? ` data-door="${esc(s.door)}"` : ''}><a href="#${esc(s.id)}" data-section-link="${esc(s.id)}">${escText(s.title)}</a></li>`).join('\n');
}

// The same list beside the lesson on wide screens (CSS shows one or the other).
// It sits in .lesson-body, after the skip bar (its place in the Tab order),
// so on wide screens it starts level with the first thing under the title.
function sectionRail(sections) {
  return `
    <nav class="section-rail" aria-label="On this page, beside the lesson" data-section-list>
        <div class="section-rail__inner">
          <p class="section-rail__title">On this page</p>
          <ol>
${sectionItems(sections, 12)}
          </ol>
        </div>
      </nav>`;
}

// video: null, or { src, poster, captions, transcript: [paragraph html] }.
function videoSlot(video) {
  if (!video) return '';
  return `
    <div class="lesson-video container container--doc" data-video>
      <video controls preload="none" playsinline poster="${esc(video.poster)}" src="${esc(video.src)}" data-video-player>
        <track kind="captions" src="${esc(video.captions)}" srclang="en" label="English" default>
      </video>
      <details class="lesson-video__transcript">
        <summary>Read the transcript</summary>
${video.transcript.map((p) => `${wrap(p, 8).replace(/^ {8}/, '        <p>')}</p>`).join('\n')}
      </details>
    </div>
`;
}

const hasDoors = (course) => !!(course.doors && course.doors.length);

// A course with requires: one short note above the open lesson. Reading
// never locks; learn.js hides the note once the course is open to them.
// gate: { title, home } of the required course, or null. The bordered note
// sits inside its own .container, so its padding never replaces the gutters.
function accessNote(course, gate, indent = '    ') {
  if (!gate) return '';
  return `${indent}<div class="container container--doc"><p class="access-note" role="note" data-access-note="${esc(course.key)}">` +
    `A free account opens every lesson. Saved progress and the graded quiz open when you finish ` +
    `<a href="${esc(gate.home)}">${esc(gate.title)}</a> or have an invite. The certificate is coming and is not ready yet.</p></div>\n`;
}

// homeUrl: the course home (registry.courseHomeUrl).
// sections: the fragment's pinnable sections; video: see videoSlot.
// version: the chapter's { version, checked, changes, history } (versioned courses), or null.
// review: who has read it, { state, by, date }, or null to say nothing.
export function renderModulePage({ course, index, fragment, stamps, homeUrl = '/academy/', sections = [], video = null, gate = null, version = null, review = null }) {
  const mod = course.modules[index];
  return `${head({
    title: fitTitle([moduleName(course, index), course.short, 'HAND Academy']),
    description: mod.summary,
    stamps,
    path: moduleUrl(course, mod),
    extra: doorExtra(course),
  })}
<body${hasDoors(course) && index === 0 ? ' class="has-door-picker"' : ''} data-lesson="${esc(mod.key)}" data-course="${esc(course.key)}"${index > 0 ? ' data-gated' : ''}>
${nav('lesson', homeUrl)}

  <main id="main">
${lessonHeader(course, index, homeUrl, version, review)}${index > 0 ? lessonWall(course, homeUrl) : ''}${accessNote(course, gate)}${hasDoors(course) ? doorSwitch(course) : ''}
    <div class="lesson-body">${hasDoors(course) && index === 0 ? doorPicker(course, true) : ''}
${lessonTools(mod, sections)}${sectionRail(sections)}${videoSlot(video)}
    <article class="lesson container container--doc">${fragment}${changesSection(version)}${lessonNav(course, index, homeUrl)}
    </article>
    </div>
  </main>

${stuckModal(mod)}

${footer('lesson', stamps)}`;
}

// Every lesson after the welcome needs a free account to read on the site
// (koH 2026-12-12). The lessons stay open source on GitHub, so this is a way
// in, not a lock: shown only when JavaScript runs and nobody is signed in
// (html.js:not(.signed-in), set before first paint by BOOT_SCRIPT).
export const LESSONS_ON_GITHUB = 'https://github.com/HandProtocol/handprotocol/tree/main/learn/content/';
function lessonWall(course, homeUrl) {
  return `
    <section class="lesson-wall container container--doc" data-lesson-wall aria-labelledby="lesson-wall-title">
      <div class="lesson-wall__card">
        <p class="eyebrow eyebrow--accent">Free account</p>
        <h2 class="lesson-wall__title" id="lesson-wall-title">Make a free account to read this lesson</h2>
        <p class="lesson-wall__text">It takes a minute and costs nothing. Your progress saves as you go, and the "I'm stuck" button on every lesson sends your note to HAND.</p>
        <div class="lesson-wall__actions">
          <a class="btn btn--primary" href="${homeUrl}#join" data-wall-link>Create a free account</a>
          <a class="btn btn--quiet" href="${homeUrl}#sign-in" data-wall-link>Sign in</a>
        </div>
        <p class="lesson-wall__open">Rather not make an account? Every lesson is open source: <a href="${LESSONS_ON_GITHUB}${esc(course.key)}">read it on GitHub</a>.</p>
      </div>
    </section>`;
}

function authCard(course) {
  return `      <div class="auth-card" data-auth-card>
        <div class="auth-card__forms">
          <div class="auth-card__tabs" role="tablist" aria-label="Create an account or sign in">
            <button class="auth-card__tab is-active" id="auth-tab-signup" data-auth-tab="signup" type="button" role="tab" aria-selected="true" aria-controls="auth-panel-signup">Create account</button>
            <button class="auth-card__tab" id="auth-tab-login" data-auth-tab="login" type="button" role="tab" aria-selected="false" aria-controls="auth-panel-login" tabindex="-1">Sign in</button>
          </div>

          <form id="auth-panel-signup" role="tabpanel" aria-labelledby="auth-tab-signup" data-auth-panel="signup" data-signup-form novalidate>
            <div class="form-error" role="alert"></div>
            <div class="field">
              <label for="su-name">Your name</label>
              <input id="su-name" aria-label="Your name" name="name" type="text" autocomplete="name" required maxlength="80" placeholder="What should we call you?">
            </div>
            <div class="field">
              <label for="su-email">Email</label>
              <input id="su-email" aria-label="Email" name="email" type="email" autocomplete="email" required maxlength="160" placeholder="you@example.com">
            </div>
            <div class="field">
              <label for="su-pass">Choose a passcode</label>
              <input id="su-pass" aria-label="Choose a passcode" name="passcode" type="password" autocomplete="new-password" required minlength="6" placeholder="At least 6 characters">
              <p class="field__hint">Just for this course. A few words together work well, like river-otter-42. Avoid your name, or one word with numbers added.</p>
            </div>
            <div class="field">
              <label for="su-mode">How are you taking the course?</label>
              <select id="su-mode" aria-label="How are you taking the course?" name="mode">
                <option value="solo">On my own, at my own pace</option>
                <option value="guided">With a HAND guide (someone is helping me)</option>
              </select>
              <p class="field__hint">
                ${helpSpans('A HAND guide works through it with you while help is open, as it is now.', "Guided help runs only while HAND&#39;s help is open. It is paused right now, so the course works on your own until it reopens.")}
              </p>
            </div>
${shareTimeBox('su-share')}
            <div class="hp" aria-hidden="true">
              <label>Website<input name="website" type="text" tabindex="-1" autocomplete="off"></label>
            </div>
            <button class="btn btn--primary btn--block" type="submit">Start learning, it's free</button>
            <p class="field__hint">
              We use this to save your progress and to know when you need a hand.
              No spam, ever.
            </p>
          </form>

          <form id="auth-panel-login" role="tabpanel" aria-labelledby="auth-tab-login" data-auth-panel="login" data-login-form hidden novalidate>
            <div class="form-error" role="alert"></div>
            <div class="field">
              <label for="li-email">Email</label>
              <input id="li-email" aria-label="Email" name="email" type="email" autocomplete="email" required placeholder="you@example.com">
            </div>
            <div class="field">
              <label for="li-pass">Passcode</label>
              <input id="li-pass" aria-label="Passcode" name="passcode" type="password" autocomplete="current-password" required>
            </div>
            <button class="btn btn--primary btn--block" type="submit">Sign in</button>
            <p class="field__hint">
              Forgot your passcode? Write to
              <a href="mailto:hand@handprotocol.org?subject=HAND%20Academy%3A%20forgot%20my%20passcode">hand@handprotocol.org</a>
              from the address you signed up with, and a person at HAND will help you back in.
            </p>
          </form>
        </div>

        <div class="auth-card__signed">
          <p class="eyebrow eyebrow--accent">Signed in</p>
          <h3>Welcome back, <span data-signed-name>friend</span></h3>
          <p class="auth-card__mode" data-signed-mode></p>
          <a class="btn btn--primary btn--block" data-resume-link href="${moduleUrl(course, course.modules[0])}">Start the course →</a>
${shareTimeBox('signed-share', { toggle: true, indent: '          ' })}
          <div class="auth-card__out">
            <button class="btn btn--quiet" data-signout type="button">Sign out</button>
            <button class="btn btn--quiet" data-signout-all type="button">Sign out on every device</button>
          </div>
        </div>
      </div>`;
}

function moduleMap(course) {
  // The welcome's card has no number: a small "Hi" mark in the number's place.
  const cards = course.modules.map((m, i) => `        <a class="module-card${i === 0 ? ' module-card--welcome' : ''}" data-lesson="${esc(m.key)}" href="${moduleUrl(course, m)}">
          <span class="module-card__num"${i === 0 ? ' aria-hidden="true"' : ''}>${i === 0 ? 'Hi' : moduleNumber(i)}</span>
          <span>
            <span class="module-card__title">${esc(m.title)}</span>
            <span class="module-card__desc">${esc(m.desc)}</span>
          </span>
          <span class="module-card__state"></span>
        </a>`).join('\n');
  return `    <section class="modules container" id="modules">
      <div class="modules__head">
        <h2>${esc(courseSize(course, true))}, ${esc(course.mapTagline)}</h2>
        <div class="course-progress" data-course-progress aria-hidden="true">
          <div class="course-progress__bar"><div class="course-progress__fill"></div></div>
          <span data-progress-label>${esc(core.progressText(course.modules.length, 0, 0, 0))}</span>
        </div>
      </div>

      <div class="module-list">
${cards}
      </div>
    </section>`;
}

// "about two minutes" in the intro becomes " · About two minutes" in the eyebrow.
function baselineMinutes(intro) {
  const m = /about (\w+(?: and a half)?) minutes?/i.exec(String(intro || ''));
  return m ? ` · About ${m[1]} minutes` : '';
}

// The "Start here" check on a course home (courses with baseline: true).
// One short form; learn.js scores it, shows the result and saves it.
// def: the course's baseline.json.
function baselineCard(def) {
  const qs = def.questions.map((q, i) => {
    const opts = q.options.map((o) =>
      `            <label><input type="radio" name="${esc(q.id)}" value="${esc(o.value)}"> ${escText(o.label)}</label>`).join('\n');
    return `          <fieldset class="baseline__q"${q.door ? ` data-door="${esc(q.door)}"` : ''}>
            <legend>${i + 1} · ${escText(q.text)}</legend>
${opts}
          </fieldset>`;
  }).join('\n');
  return `
    <section class="baseline container" id="start-here" data-baseline>
      <div class="baseline__card">
        <p class="eyebrow eyebrow--accent">Start here${baselineMinutes(def.intro)}</p>
        <h2>What do you already know?</h2>
${wrap(def.intro, 8).replace(/^ {8}/, '        <p class="baseline__intro">')}</p>
        <p class="baseline__privacy">Your answers are visible to the HAND coach who supports you.</p>
        <button class="btn btn--primary" type="button" data-baseline-start aria-expanded="false" aria-controls="baseline-form">Take the Start here check</button>
        <form class="baseline__form" id="baseline-form" data-baseline-form hidden novalidate>
${qs}
          <button class="btn btn--primary" type="submit">See where to start</button>
        </form>
        <div class="baseline__result" data-baseline-result tabindex="-1" hidden></div>
      </div>
    </section>
`;
}

// home: { hero, about } slots from learn/content/<course>/home.html.
// baseline: the course's baseline.json when it has baseline: true, else null.
// A true, small picture of what a lesson is here, drawn from the lesson's
// own pieces: a real section of the course with its pin and "I know this",
// a checkpoint, and the "I'm stuck" button. Numbers key it to the list.
// sample: { num, title, section } from the course's first module with a section.
function lessonFigure(sample) {
  if (!sample) return '';
  return `
      <figure class="lesson-figure" aria-labelledby="lesson-figure-key">
        <div class="lesson-figure__page" aria-hidden="true">
          <p class="lesson-figure__crumb">${esc(sample.name)}</p>
          <div class="lesson-figure__head">
            <span class="lesson-figure__h">${esc(sample.section)}</span>
            <span class="lesson-figure__pin">${PIN_SVG}<i class="lesson-figure__n">1</i></span>
          </div>
          <span class="lesson-figure__know">${CHECK_SVG} I know this<i class="lesson-figure__n">2</i></span>
          <span class="lesson-figure__line"></span>
          <span class="lesson-figure__line"></span>
          <span class="lesson-figure__line"></span>
          <div class="lesson-figure__check">
            <span class="eyebrow">Checkpoint</span>
            <span class="lesson-figure__answer"></span>
            <span class="lesson-figure__answer is-right">${CHECK_SVG}<i class="lesson-figure__n">3</i></span>
          </div>
          <span class="lesson-figure__stuck"><span class="stuck-fab__dot"></span> I'm stuck<i class="lesson-figure__n">4</i></span>
        </div>
        <figcaption>
          <p class="sr-only">What every lesson gives you:</p>
          <ol class="lesson-figure__key" id="lesson-figure-key">
            <li>Pin a section to come back to</li>
            <li>Mark what you know and move on</li>
            <li>A short checkpoint ends each module</li>
            <li>${helpSpans('A person at HAND, one tap away', 'A note to HAND, read when help is open')}</li>
          </ol>
        </figcaption>
      </figure>`;
}

export function renderHomePage({ course, home, stamps, baseline = null, homeUrl = '/academy/', sample = null, gate = null, reviews = null }) {
  // A chip is plain text, or { open, paused } when it promises human help.
  const chip = (c) => (c && typeof c === 'object' ? helpSpans(esc(stripEmoji(c.open)), esc(stripEmoji(c.paused))) : esc(stripEmoji(c)));
  const chips = [esc(courseSize(course)), ...(course.homeChips || []).map(chip)];
  return `${head({
    title: fitTitle([course.title, 'HAND Academy']),
    description: course.summary,
    stamps,
    path: homeUrl,
    extra: doorExtra(course),
  })}
<body data-page="home" data-course="${esc(course.key)}">
${nav('home')}

  <main id="main">
    <header class="hero container${sample ? ' hero--split' : ''}">
      <div class="hero__text">
${home.hero}      <ul class="hero__meta">
${chips.map((c) => `        <li>${c}</li>`).join('\n')}
      </ul>${gate ? '' : `
      <div class="hero__actions">
        <a class="btn btn--primary" href="#join" data-hero-out>Create a free account</a>
        <a class="btn btn--quiet" href="${moduleUrl(course, course.modules[0])}" data-hero-out>Read the welcome first</a>
        <a class="btn btn--primary" href="${moduleUrl(course, course.modules[0])}" data-hero-in data-resume-link>Start the course →</a>
        <a class="btn btn--quiet" href="#modules" data-hero-in>See the course map</a>
      </div>
      <p class="hero__open-note">A free account opens every lesson, saves your progress and lets you send notes to HAND. Rather not? Every lesson is open source <a href="${LESSONS_ON_GITHUB}${esc(course.key)}">on GitHub</a>.</p>`}
      </div>${lessonFigure(sample)}
    </header>
${accessNote(course, gate)}${hasDoors(course) ? doorPicker(course, false) : ''}
    <section class="container auth-wrap" id="join">
      <div class="about">
${home.about}      </div>

${authCard(course)}
    </section>
${baseline ? baselineCard(baseline) : ''}
${moduleMap(course)}${reviewSection(course, reviews)}
  </main>

${footer('home', stamps)}`;
}

// /academy/ once two or more courses are live: one card per live course.
// courses: [{ course, homeUrl }]
export function renderPickerPage({ courses, stamps }) {
  const cards = courses.map(({ course, homeUrl, gate = null }, i) => `        <a class="module-card" data-course-card="${esc(course.key)}" href="${homeUrl}">
          <span class="module-card__num">${i + 1}</span>
          <span>
            <span class="module-card__title">${esc(course.title)}</span>
            <span class="module-card__desc">${esc(course.summary)}</span>${gate ? `
            <span class="module-card__access" data-access-note="${esc(course.key)}">Free account to read. Saved progress opens after ${esc(gate.title)} or with an invite. The certificate is coming, not ready yet.</span>` : ''}
          </span>
          <span class="module-card__state">${esc(courseSize(course))}</span>
        </a>`).join('\n');
  return `${head({
    title: 'HAND Academy: free courses from HAND Protocol',
    description: 'Free HAND Protocol courses. Pick one to start: your progress saves, and a person at HAND helps while help is open.',
    stamps,
    path: '/academy/',
  })}
<body data-page="picker">
${nav('home')}

  <main id="main">
    <header class="hero container">
      <p class="eyebrow eyebrow--accent">HAND Protocol courses · Free</p>
      <h1 class="hero__title">Pick a course</h1>
      <p class="hero__lede">
        Each course is free and saves your progress.
        ${helpSpans('A real person at HAND is one button away.', 'Human help is paused right now; a note you send is read when it reopens.')}
        One account works for every course.
      </p>
    </header>

    <section class="modules container" id="courses">
      <div class="module-list">
${cards}
      </div>
    </section>
  </main>

${footer('home', stamps)}`;
}

export function renderReviewPage({ stamps, homeUrl = '/academy/' }) {
  return `${head({
    title: 'My review list · HAND Academy',
    description: "Everything you've pinned for review across the course, in one place: come back to it alone or with your HAND guide.",
    stamps,
    path: '/academy/review/',
  })}
<body data-page="review">
${nav('review', homeUrl)}

  <main id="main">
    <header class="lesson-header container container--doc">
${crumbs('My review list')}
      <h1>My review list</h1>
      <div class="lesson-header__meta">
        <span>Everything you pinned, in one place</span>
      </div>
    </header>

    <div class="container container--doc">
      <p class="page-lede">
        These are the sections you pinned while learning: the "I sort of get it" list.
        Revisit them on your own, or bring this page to your HAND guide and work through
        it together. Click any title to jump straight back to that section. When one
        finally clicks, hit <strong>Reviewed it ✓</strong> and enjoy the tiny victory.
      </p>
      <div class="pin-list" data-pin-list>
        <div class="empty-note"><p>Loading your pins.</p></div>
      </div>
      <div class="share-choice" data-share-choice>
        <h2>Your choice</h2>
${shareTimeBox('review-share', { toggle: true, indent: '        ' })}
      </div>
    </div>
  </main>

${footer('review', stamps)}`;
}

export function renderCoachPage({ stamps, homeUrl = '/academy/' }) {
  return `${head({
    title: 'Coach view · HAND Academy',
    description: "HAND-side view of course learners: where they are, who's stuck, and what they've pinned.",
    stamps,
    path: '/academy/coach/',
  })}
<body data-page="coach">
${nav('coach', homeUrl)}

  <main id="main" data-coach>
    <header class="lesson-header container">
${crumbs('Coach view')}
      <h1>Coach view</h1>
      <div class="lesson-header__meta">
        <span>Who's where, who's stuck, who needs a nudge</span>
      </div>
    </header>

    <div class="container">
      <div class="coach-gate">
        <div class="about">
          <p class="about__p">
            The dashboard shows every learner in a course, so a HAND guide can see who
            needs a hand first.
          </p>
          <p class="eyebrow">What you will see</p>
          <ol class="empty-key">
            <li>Which module each learner is on</li>
            <li>Who pressed "I'm stuck", at the top: start with them</li>
            <li>What they pinned to come back to</li>
            <li>How their Start here check and scorecard went</li>
          </ol>
          <p class="about__p">
            Taking the course yourself? Your progress is on the <a href="${homeUrl}">course home</a>.
          </p>
        </div>
        <form class="coach-form" data-coach-form>
          <p class="eyebrow eyebrow--accent">For HAND guides</p>
          <h2 class="coach-form__title">Open the coach dashboard</h2>
          <p class="coach-form__lead">This page is for the HAND guides who support learners.</p>
          <div class="form-error" role="alert"></div>
          <div class="field">
            <label for="coach-pass">Coach password</label>
            <input id="coach-pass" aria-label="Coach password" name="password" type="password" autocomplete="current-password" required>
          </div>
          <button class="btn btn--primary btn--block" type="submit">Open dashboard</button>
        </form>
      </div>

      <div data-coach-dash hidden>
        <div class="coach-dash__bar">
          <button type="button" class="btn btn--ghost coach-signout" data-coach-signout>Sign out</button>
        </div>
        <section class="coach-help" data-coach-help aria-labelledby="coach-help-title"></section>
        <dl class="key-value" data-coach-summary></dl>

        <h2 class="eyebrow coach-section-title">Learners</h2>
        <div data-coach-learners></div>

        <h2 class="eyebrow coach-section-title">Recent activity</h2>
        <div class="event-feed" data-coach-events></div>

        <h2 class="eyebrow coach-section-title" id="invite-title">Invite</h2>
        <form class="coach-invite" data-coach-invite aria-labelledby="invite-title" novalidate>
          <div class="form-error" role="alert"></div>
          <div class="field">
            <label for="invite-emails">Email addresses</label>
            <textarea id="invite-emails" aria-label="Email addresses" name="emails" rows="4" required aria-describedby="invite-emails-hint"></textarea>
            <p class="field__hint" id="invite-emails-hint">Up to 20, one per line. A first name after a comma is optional: name@example.com, Pat</p>
          </div>
          <div class="field">
            <label for="invite-course">Course the link opens</label>
            <select id="invite-course" aria-label="Course the link opens" name="course" data-invite-course></select>
          </div>
          <div class="field" data-invite-clears></div>
          <button class="btn btn--primary" type="submit">Send invites</button>
          <p class="field__hint">
            HAND writes the email: who invited them, what the course is, the join link, and how to stop
            emails. One invite email per address in 30 days, and a few a day in all.
          </p>
          <p class="coach-invite__result" data-invite-result role="status"></p>
        </form>
        <div data-coach-invites></div>
      </div>
    </div>
  </main>

${footer('coach', stamps)}`;
}

// /academy/join/?i=<token>: the page an invite email links to. learn.js asks
// invite_info, says who invited them, and shows the sign-up form with the
// invited address fixed. Same fields, labels and honeypot as the course
// home's sign-up form; no inline script or style.
export function renderJoinPage({ stamps, homeUrl = '/academy/' }) {
  return `${head({
    title: 'Join a course · HAND Academy',
    description: 'You were invited to a free HAND Academy course. Make your account here.',
    stamps,
    path: '/academy/join/',
  })}
<body data-page="join">
${nav('review', homeUrl)}

  <main id="main" data-join>
    <header class="lesson-header container container--doc">
${crumbs('Join')}
      <h1 data-join-title>You are invited</h1>
      <p class="page-lede" data-join-lede aria-live="polite">Checking your invite.</p>
    </header>

    <div class="container container--doc">
      <div class="empty-note" data-join-closed hidden>
        <p>It has expired, was already used, or was taken back. Ask the person who invited you for a new link, or make a free account on the course page.</p>
        <div class="empty-note__actions"><a class="btn btn--primary" href="${homeUrl}#join">Make a free account</a></div>
      </div>

      <div class="auth-card join-card" data-join-card hidden>
        <form data-join-form novalidate>
          <div class="form-error" role="alert"></div>
          <div class="field">
            <label for="join-name">Your name</label>
            <input id="join-name" aria-label="Your name" name="name" type="text" autocomplete="name" required maxlength="80" placeholder="What should we call you?">
          </div>
          <div class="field">
            <label for="join-email">Email</label>
            <input id="join-email" aria-label="Email" name="email" type="email" autocomplete="email" required maxlength="160" readonly aria-describedby="join-email-hint">
            <p class="field__hint" id="join-email-hint">The invite is for this address, so it is fixed.</p>
          </div>
          <div class="field">
            <label for="join-pass">Choose a passcode</label>
            <input id="join-pass" aria-label="Choose a passcode" name="passcode" type="password" autocomplete="new-password" required minlength="6" placeholder="At least 6 characters">
            <p class="field__hint">Just for this course. A few words together work well, like river-otter-42. Avoid your name, or one word with numbers added.</p>
          </div>
          <div class="field">
            <label for="join-mode">How are you taking the course?</label>
            <select id="join-mode" aria-label="How are you taking the course?" name="mode">
              <option value="guided">With a HAND guide (someone is helping me)</option>
              <option value="solo">On my own, at my own pace</option>
            </select>
            <p class="field__hint">
              ${helpSpans('A HAND guide works through it with you while help is open, as it is now.', "Guided help runs only while HAND&#39;s help is open. It is paused right now, so the course works on your own until it reopens.")}
            </p>
          </div>
${shareTimeBox('join-share', { indent: '          ' })}
          <div class="hp" aria-hidden="true">
            <label>Website<input name="website" type="text" tabindex="-1" autocomplete="off"></label>
          </div>
          <button class="btn btn--primary btn--block" type="submit">Join the course</button>
          <p class="field__hint">
            We use this to save your progress and to know when you need a hand.
            No spam, ever.
          </p>
        </form>
      </div>
    </div>
  </main>

${footer('review', stamps)}`;
}

// /academy/404.html: what a mistyped or moved Academy address shows (netlify.toml
// and web/_redirects serve it with a 404 for /academy/*). It is served under
// the Academy's Content-Security-Policy, so it carries only the head script the
// policy allows by hash, its own stylesheet and fonts, and no other script.
export function renderNotFoundPage({ stamps, homeUrl = '/academy/' }) {
  return `${head({
    title: 'Page not found · HAND Academy',
    description: 'This HAND Academy address has no page. The course home has every lesson.',
    stamps,
    path: '/academy/404.html',
  })}
<body data-page="not-found">
${nav('coach', homeUrl)}

  <main id="main">
    <header class="lesson-header container container--doc">
${crumbs('Page not found')}
      <h1>This page is not here</h1>
      <p class="page-lede">The address may be mistyped, or the page has moved. Every lesson starts from the course home.</p>
    </header>

    <div class="container container--doc">
      <div class="empty-note__actions not-found__actions">
        <a class="btn btn--primary" href="${homeUrl}">Go to the course home</a>
        <a class="btn btn--quiet" href="/">handprotocol.org</a>
      </div>
    </div>
  </main>

${footer('review', stamps, { scripts: false })}`;
}

// /academy/join/stop/?i=<token>: "do not email me again". A button confirms;
// a bare visit changes nothing (mail scanners follow links).
export function renderJoinStopPage({ stamps, homeUrl = '/academy/' }) {
  return `${head({
    title: 'Stop invite emails · HAND Academy',
    description: 'Ask HAND not to send invites to your address again.',
    stamps,
    path: '/academy/join/stop/',
  })}
<body data-page="join-stop">
${nav('review', homeUrl)}

  <main id="main" data-join-stop>
    <header class="lesson-header container container--doc">
${crumbs('Stop invite emails')}
      <h1>Stop invite emails</h1>
    </header>

    <div class="container container--doc">
      <p class="page-lede" data-stop-lede>
        Press the button and HAND will not send invites to your address again.
        This cannot be undone from here.
      </p>
      <div class="form-error" role="alert" data-stop-error></div>
      <button class="btn btn--primary" type="button" data-stop-confirm>Stop emails to my address</button>
      <p class="page-lede" data-stop-done role="status" tabindex="-1" hidden></p>
    </div>
  </main>

${footer('review', stamps)}`;
}

// The open numbers (M8): what shows whether HAND Academy works, as plain
// counts with no names. The chapter dates are in the page; the counts come
// from the API (action numbers) and learn.js fills them in.
// courses: [{ course, homeUrl, versions }] of the live courses.
export function renderNumbersPage({ stamps, homeUrl = '/academy/', courses = [] }) {
  const count = (name, key = null) => `<span class="numbers__count" data-count="${name}"${key ? ` data-course="${esc(key)}"` : ''}>…</span>`;
  const people = courses.map(({ course, homeUrl: home }) => `          <tr>
            <th scope="row"><a href="${esc(home)}">${esc(course.title)}</a></th>
            <td data-label="Started">${count('started', course.key)}</td>
            <td data-label="Finished">${count('finished', course.key)}</td>
          </tr>`).join('\n');
  const fresh = courses.filter((c) => c.versions).map(({ course, versions }) => `      <h3>${esc(course.title)}</h3>
      <table class="term-table numbers__table">
        <thead><tr><th scope="col">Chapter</th><th scope="col">Version</th><th scope="col">Last checked</th></tr></thead>
        <tbody>
${course.modules.map((m) => {
    const v = versions[m.key];
    return `          <tr>
            <th scope="row"><a href="${esc(moduleUrl(course, m))}#chapter-changes">${esc(m.title)}</a></th>
            <td data-label="Version">${v.version}</td>
            <td data-label="Last checked"><time datetime="${esc(v.checked)}">${longDate(v.checked)}</time></td>
          </tr>`;
  }).join('\n')}
        </tbody>
      </table>`).join('\n');
  return `${head({
    title: 'Open numbers · HAND Academy',
    description: 'How many people start and finish each HAND Academy course, and how fresh each chapter is. Plain counts, no names.',
    stamps,
    path: '/academy/numbers/',
  })}
<body data-page="numbers">
${nav('review', homeUrl)}

  <main id="main">
    <header class="lesson-header container container--doc">
${crumbs('Open numbers')}
      <h1>Open numbers</h1>
      <div class="lesson-header__meta">
        <span>Plain counts, no names</span>
      </div>
    </header>

    <div class="container container--doc" data-numbers>
      <p class="page-lede">
        HAND Academy is free and open. These numbers show whether it works: how many
        people start and finish each course, and how fresh each chapter is. A page view
        proves nothing, so none are counted here.
      </p>

      <h2>People</h2>
      <p>Accounts made: ${count('learners')}</p>
      <table class="term-table numbers__table">
        <thead><tr><th scope="col">Course</th><th scope="col">Started</th><th scope="col">Finished</th></tr></thead>
        <tbody>
${people}
        </tbody>
      </table>
      <p class="numbers__note" data-numbers-note role="status">Loading the counts.</p>
      <noscript><p class="numbers__note">The counts need JavaScript. The chapter dates below do not.</p></noscript>

      <h2>How fresh each chapter is</h2>
      <p>
        Every chapter is checked against its sources at least every ${FRESH_MONTHS} months,
        and the site will not build with a chapter older than that. Each chapter lists what
        changed at its foot.
      </p>
${fresh || '      <p>No course on this list keeps chapter versions yet.</p>'}
    </div>
  </main>

${footer('review', stamps)}`;
}

// Terms and privacy (/academy/terms/). A draft until a lawyer has read it:
// the HTML comment under <body> says so, and the page itself does not.
export const TERMS_UPDATED = '2026-12-16';
export const TERMS_DRAFT_NOTE = '<!-- Draft, not legal advice. A lawyer should read it before it is final. -->';
export const HAND_EMAIL = 'hand@handprotocol.org';

export function renderTermsPage({ stamps, homeUrl = '/academy/' }) {
  const mail = `<a href="mailto:${HAND_EMAIL}">${HAND_EMAIL}</a>`;
  return `${head({
    title: 'Terms and privacy · HAND Academy',
    description: 'The terms for HAND Academy and what it collects: free lessons, no ads, anonymous counts for visitors, and per-person time only if you opt in. Data is never sold.',
    stamps,
    path: '/academy/terms/',
  })}
<body data-page="terms">
  ${TERMS_DRAFT_NOTE}
${nav('review', homeUrl)}

  <main id="main">
    <header class="lesson-header container container--doc">
${crumbs('Terms and privacy')}
      <h1>Terms and privacy</h1>
      <div class="lesson-header__meta">
        <span>Last updated <time datetime="${TERMS_UPDATED}">${longDate(TERMS_UPDATED)}</time></span>
      </div>
    </header>

    <div class="container container--doc doc-page" data-doc-page>
      <p class="page-lede">
        These are the rules for using HAND Academy, and what HAND does with what you tell it.
        We kept them short and plain. If anything is unclear, email ${mail}.
      </p>

      <h2 id="who">Who we are</h2>
      <p>
        HAND Academy is run by HAND Protocol, a nonprofit in Austin, Texas. HAND Protocol is
        filing for 501(c)(3) status. Until December 2026 HAND Academy was called Learn with HAND:
        it is the same site, with the same accounts. You can reach us at ${mail}.
      </p>

      <h2 id="lessons">What the lessons are</h2>
      <ul>
        <li>The lessons are free information. There is no fee and there are no ads.</li>
        <li>They are not professional, legal or financial advice. For a decision that matters,
          check the rules that apply to you or ask someone qualified.</li>
        <li>You use them at your own risk. We work hard to keep them right, but we cannot
          promise they are complete, current or right for your situation.</li>
      </ul>

      <h2 id="accuracy">How we keep them accurate</h2>
      <ul>
        <li>Each chapter lists its sources and the date it was last checked against them. Once
          one of us at HAND has read it in full, it says who and when.</li>
        <li>Changes are made in the open. Each chapter keeps a list of what changed and when,
          and the full history is public.</li>
        <li>Anyone can report an error. <a href="/academy/about/#fix">How to suggest a fix</a>.</li>
      </ul>

      <h2 id="what-we-collect">What HAND collects</h2>
      <h3>If you just read</h3>
      <p>
        We count visits as anonymous totals: which pages are opened, how long each part of a
        lesson stays on screen, and when a lesson is finished. There is no cookie and no ID,
        and nothing ties these counts to you. If you mark progress without an account, it stays
        in your own browser and is not sent to us.
      </p>
      <p>
        If you write to us with the Ask HAND button, we keep your note, the page you sent it
        from and what kind of browser it was, and your name or email only if you type them.
      </p>
      <h3>If you make an account</h3>
      <p>
        We keep the basics we need to run the course: your name, your email, a scrambled copy
        of your passcode (never the passcode itself), how you are taking the course, your
        progress, what you pin, and any note you send us.
      </p>
      <h3>Time per part, only if you say yes</h3>
      <p>
        Signed-in learners can tick a box: "${SHARE_TIME_TEXT}" It is never ticked for you.
        Only then is the time you spend on each part linked to your account. You can turn it
        off at any time on your review list or the course page.
      </p>
      <h3>What we never do</h3>
      <ul>
        <li>We never sell your data.</li>
        <li>We do not use it for ads, and there are no third-party trackers on these pages.</li>
        <li>We share it only with the services that host the site, store the data and send
          email for us, and only so the course works, or when the law requires it.</li>
      </ul>
      <p>
        Like every website, our host sees your internet address when a page loads. We use it
        only to stop abuse, and we do not keep it with the counts.
      </p>

      <h2 id="your-data">See, export or delete your data</h2>
      <p>
        Email ${mail} from the address on your account and tell us what you want: a copy of
        your data, or your account and its data deleted. We act on each request within 45 days.
      </p>

      <h2 id="use">Using HAND Academy fairly</h2>
      <ul>
        <li>Do not try to break the site, overload it, or get into an account that is not yours.</li>
        <li>Do not use it to send spam or to harm anyone.</li>
        <li>Notes you send us should be your own words and not break anyone's rights.</li>
        <li>HAND may close an account that breaks these rules.</li>
        <li>HAND Academy is for people 13 and older.</li>
      </ul>

      <h2 id="changes">Changes to these terms</h2>
      <p>
        When we change these terms, we change the date at the top of this page. Every change
        is public: <a href="${HISTORY_BASE}web/academy/terms/index.html">the history of this page on GitHub</a>,
        and <a href="${HISTORY_BASE}web/learn/terms/index.html">its history before the new name</a>.
        If you keep using HAND Academy after a change, the new terms apply.
      </p>

      <h2 id="law">Governing law</h2>
      <p>
        These terms are governed by the laws of the State of Texas, USA.
      </p>

      <p class="doc-page__also">
        <a href="/academy/about/">How these lessons are made</a> · <a href="/academy/numbers/">Open numbers</a>
      </p>
    </div>
  </main>

${footer('review', stamps)}`;
}

// How these lessons are made (/academy/about/). The sources, versions and
// change log come from the chapters and changes.json at build time, so the
// page cannot drift from them.
// courses: [{ course, homeUrl, versions, sources: { <module key>: [<li> inner HTML] } }]
// of the live courses that keep chapter versions.
export function renderAboutPage({ stamps, homeUrl = '/academy/', courses = [] }) {
  const mail = `<a href="mailto:${HAND_EMAIL}">${HAND_EMAIL}</a>`;
  const sourceLists = courses.map(({ course, versions, sources, reviews = {} }) => `      <h3>${esc(course.title)}</h3>
${course.modules.map((m) => {
    const v = versions[m.key];
    const list = sources[m.key] || [];
    const body = list.length
      ? `          <ul class="about__sources">
${list.map((item) => `            <li>${item}</li>`).join('\n')}
          </ul>`
      : '          <p>This chapter does not list its sources on its page yet.</p>';
    return `      <details class="about__chapter" id="sources-of-${esc(course.key)}-${esc(m.key)}">
        <summary><span class="about__chapter-title">${esc(m.title)}</span> <span class="about__chapter-meta">Version ${v.version} · checked <time datetime="${esc(v.checked)}">${longDate(v.checked)}</time> · ${list.length} source${list.length === 1 ? '' : 's'}${reviews[m.key] ? ` · ${reviewText(reviews[m.key])}` : ''}</span></summary>
        <div class="about__chapter-body">
          <p><a href="${esc(moduleUrl(course, m))}">Read the chapter</a> · <a href="${esc(moduleUrl(course, m))}#chapter-changes">What changed</a></p>
${body}
        </div>
      </details>`;
  }).join('\n')}`).join('\n');
  const log = courses.flatMap(({ course, versions }) => course.modules.flatMap((m) => versions[m.key].changes.map((c) => ({ course, m, c }))))
    .sort((a, b) => (a.c.date < b.c.date ? 1 : a.c.date > b.c.date ? -1 : 0));
  const logItems = log.map(({ course, m, c }) => `          <li><time datetime="${esc(c.date)}">${longDate(c.date)}</time>: <a href="${esc(moduleUrl(course, m))}#chapter-changes">${esc(m.title)}</a> (${esc(course.short)}), version ${c.version}. ${esc(c.what)}</li>`).join('\n');
  return `${head({
    title: 'How these lessons are made · HAND Academy',
    description: 'Why HAND Academy is free, where its facts come from, how each chapter is checked, every change in the open, and how to suggest a fix.',
    stamps,
    path: '/academy/about/',
  })}
<body data-page="about">
${nav('review', homeUrl)}

  <main id="main">
    <header class="lesson-header container container--doc">
${crumbs('How these lessons are made')}
      <h1>How these lessons are made</h1>
      <div class="lesson-header__meta">
        <span>Free, sourced, and changed in the open</span>
      </div>
    </header>

    <div class="container container--doc doc-page" data-doc-page>
      <p class="page-lede">
        HAND Academy is free. This page says why, where the facts come from, how each chapter
        is checked, and how to tell us when something is wrong.
      </p>

      <h2 id="free">Free, and why</h2>
      <p>
        HAND Protocol is a nonprofit in Austin, Texas, filing for 501(c)(3) status. Its mission
        is a skill-exchange pool: Contributors give what they know and can do, and Reciprocates,
        the people and groups HAND serves, draw on the pool and give back in kind. These lessons
        are part of that pool. That is why they cost nothing and carry no ads.
      </p>

      <h2 id="process">How a chapter is made</h2>
      <ol>
        <li><strong>Built with Claude.</strong> We research with many leading and experimental
          AI models, and most of the drafting and research for these lessons is done with Claude,
          a frontier model. Our stance is bleeding edge and sovereign: the strongest tools where
          they help, and open models we can run ourselves where control matters.</li>
        <li><strong>Fact-checked against sources.</strong> Each claim is checked against the
          sources listed at the foot of the chapter. A claim we cannot check is softened or cut.</li>
        <li><strong>Read by a person.</strong> When one of us at HAND has read a chapter from start to
          finish, it says who and when. If the words change later, the mark comes off until it is
          read again. A chapter nobody has read in full yet says so.</li>
        <li><strong>Checked again.</strong> Each chapter is checked against its sources at
          least every ${FRESH_MONTHS} months. The site will not build with a chapter older than that.</li>
      </ol>

      <h2 id="sources">Where the facts come from</h2>
${courses.length ? `      <p>Every chapter, its sources, its version and the day it was last checked. Open a chapter to see its list.</p>
${sourceLists}` : '      <p>No course on this list keeps chapter sources and versions yet. Each one is listed here the day it goes live.</p>'}

      <h2 id="changes">Changes, in the open</h2>
      <p>
        Every change to a chapter gets a new version number and a line saying what changed.
        The <a href="/academy/numbers/">open numbers page</a> shows each chapter's version and the
        day it was last checked.
      </p>
${log.length ? `      <ol class="about__log" reversed>
${logItems}
      </ol>` : '      <p>No changes are listed yet.</p>'}

      <h2 id="fix">Found a mistake?</h2>
      <p>Tell us what is wrong and where you saw the right answer. Two ways:</p>
      <ul>
        <li>On any lesson, press <strong>I'm stuck</strong> (it needs a free account) and say what
          the lesson gets wrong.</li>
        <li>Or email ${mail} with the page, what it says, what it should say, and a link to
          your source.</li>
      </ul>
      <p>
        If the fix holds up against the source, it lands as a new version of the chapter and
        shows in its list of changes.
      </p>

      <h2 id="terms">Terms and privacy</h2>
      <p>
        <a href="/academy/terms/">Terms and privacy</a>: the rules, and
        <a href="/academy/terms/#what-we-collect">what HAND collects</a>. In short: anonymous counts
        for visitors, the basics for learners, and time per part only if you say yes. Data is
        never sold.
      </p>
    </div>
  </main>

${footer('review', stamps)}`;
}

// window.HAND_LEARN for the browser: courses, module order, URLs and the
// pinnable sections of each module.
// homeUrls: { <course key>: course home URL }.
// baselines: { <course key>: baseline.json for the browser } (baseline: true only).
// scorecards: { <course key>: scorecard.json for the browser } (a module with scorecard: true).
// achievements: { <course key>: { <module key>: [{ key, title, how, door? }] } } (courses with achievements.json).
// agent: { endpointPath, setup, signin: { endpointPath, apps } } for the "Connect your coding agent" card
// (learn/content/agent-setup.json) and the card it becomes once apps can sign in (agent-signin.json).
export function renderRegistryJs(reg, sectionsByModule, homeUrls, baselines = {}, scorecards = {}, achievements = {}, agent = null) {
  const data = {
    defaultCourse: reg.defaultCourse,
    legacyDefaultCourse: reg.legacyDefaultCourse,
    // Courses replaced by another (status retired): not built, not listed.
    retired: reg.courses.filter((c) => c.status === 'retired').map((c) => c.key),
    courses: reg.courses.filter((c) => c.status !== 'retired').map((c) => ({
      key: c.key,
      slug: c.slug,
      title: c.title,
      short: c.short,
      status: c.status,
      home: homeUrls[c.key],
      doors: c.doors || null,
      ...(c.requires ? { requires: c.requires } : {}),
      baseline: c.baseline,
      baselineDef: baselines[c.key] || null,
      ...(scorecards[c.key] ? { scorecardDef: scorecards[c.key] } : {}),
      final: c.final,
      modules: c.modules.map((m, i) => ({
        key: m.key,
        num: moduleNumber(i),
        label: moduleLabel(i),
        name: moduleName(c, i),
        title: m.title,
        url: moduleUrl(c, m),
        testOut: m.testOut === true,
        ...(m.canNow ? { canNow: m.canNow } : {}),
        ...(m.scorecard ? { scorecard: true } : {}),
        video: m.video || null,
        ...(achievements[c.key] && achievements[c.key][m.key] ? { achievements: achievements[c.key][m.key] } : {}),
        sections: sectionsByModule[`${c.key}/${m.key}`] || [],
      })),
      ...(c.legacy ? { legacy: c.legacy } : {}),
    })),
    ...(agent ? { agent } : {}),
  };
  return '/* Generated by learn/build.mjs from learn/courses.json and learn/content. Do not edit by hand. */\n' +
    `window.HAND_LEARN = ${JSON.stringify(data, null, 2)};\n`;
}
