// Shared chrome for the HAND Learn pages, as template-literal functions.
// The build passes in registry entries, parsed fragments and asset stamps;
// nothing here reads files. Registry strings are plain text and escaped here.

import { moduleNum, moduleUrl } from './registry.mjs';

export const DEFAULT_STUCK_INTRO =
  "Tell us what's happening in your own words: what you tried, what you expected, " +
  'what you saw instead. A real person at HAND gets this immediately and will reach out.';
export const DEFAULT_STUCK_DONE =
  '💛 Got it. A real person has been pinged with your note and where you are in the ' +
  "course. They'll reach out soon.";

const NUMBER_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve'];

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

const asset = (stamps, name) => `/learn/${name}?v=${stamps[name]}`;

function head({ title, description, stamps, extra = '' }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <meta name="robots" content="noindex">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700&family=Source+Serif+4:ital,wght@1,600&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="${asset(stamps, 'style.css')}">
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <meta name="theme-color" content="#D97706">${extra}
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
    <section class="door-picker container${docWidth ? ' container--doc' : ''}" data-door-picker hidden aria-labelledby="door-picker-title">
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
      <p class="door-picker__status" role="status" data-door-status></p>
    </div>
`;
}

// HOME is replaced by the page's course home (/learn/ while only one course is live).
const NAV_LINKS = {
  lesson: [
    '<a class="nav__link" href="HOME">Course home</a>',
    '<a class="nav__link" href="/learn/review/">My review list</a>',
    '<span class="nav__account" data-account-chip></span>',
  ],
  home: [
    '<a class="nav__link" href="/learn/review/">My review list</a>',
    '<a class="nav__link" href="/" title="HAND Protocol main site">handprotocol.org</a>',
    '<span class="nav__account" data-account-chip></span>',
  ],
  review: [
    '<a class="nav__link" href="/learn/">Course home</a>',
    '<span class="nav__account" data-account-chip></span>',
  ],
  coach: ['<a class="nav__link" href="/learn/">Course home</a>'],
};

function nav(kind, homeUrl = '/learn/') {
  return `  <a class="skip-link" href="#main">Skip to content</a>

  <nav class="nav">
    <div class="nav__inner container">
      <a href="/learn/" class="nav__logo">
        <img src="/assets/logo.png" alt="" width="30" height="30" decoding="async">
        <span>HAND<span class="nav__logo-suffix">·learn</span></span>
      </a>
      <div class="nav__right">
${NAV_LINKS[kind].map((l) => `        ${l.replace('href="HOME"', `href="${homeUrl}"`)}`).join('\n')}
      </div>
    </div>
  </nav>`;
}

const FOOTER_RIGHT = {
  lesson: '<a href="/learn/review/">My review list</a>',
  home: '<a href="/learn/review/">My review list</a> · <a href="/learn/coach/">Coach view</a>',
  review: '<a href="/learn/">Course home</a>',
  coach: 'Internal: do not share this page',
};

function footer(kind, stamps) {
  return `  <footer class="footer">
    <div class="footer__inner container">
      <span>HAND Protocol · Austin, TX · <a href="/">handprotocol.org</a></span>
      <span>${FOOTER_RIGHT[kind]}</span>
    </div>
  </footer>

  <script src="${asset(stamps, 'registry.js')}" defer></script>
  <script src="${asset(stamps, 'learn-core.js')}" defer></script>
  <script src="${asset(stamps, 'learn.js')}" defer></script>
</body>
</html>
`;
}

function crumbs(label) {
  return `      <div class="lesson-header__crumbs">
        <a href="/learn/">HAND Learn</a> <span>/</span> <span>${label}</span>
      </div>`;
}

function lessonHeader(course, index) {
  const mod = course.modules[index];
  const last = course.modules.length - 1;
  const label = `Module ${moduleNum(index)} of ${moduleNum(last)}${mod.key === course.final ? ' · Final module' : ''}`;
  return `    <header class="lesson-header container container--doc">
${crumbs(label)}
      <h1>${esc(mod.title)}</h1>
      <div class="lesson-header__meta">
        <span>⏱ ${esc(mod.minutesLabel)}</span>
        <span>${esc(mod.tagline)}</span>
        <span class="lesson-status" data-lesson-status></span>${course.doors && course.doors.length ? `
        <button class="door-chip" type="button" data-door-chip aria-expanded="false" aria-controls="door-switch" hidden>Pick your door</button>` : ''}
      </div>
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
  const label = (i) => `Module ${moduleNum(i)} · ${esc(course.modules[i].title)}`;
  return `      <nav class="lesson-nav">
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

  <div class="modal-backdrop" data-stuck-modal>
    <div class="modal" role="dialog" aria-modal="true" aria-label="I'm stuck">
      <h3>Stuck? That's normal. Let's fix it.</h3>
      <p data-stuck-intro>
${wrap(mod.stuckIntro || DEFAULT_STUCK_INTRO, 8)}
      </p>
      <div class="field">
        <textarea maxlength="2000" placeholder="What's going on? Plain words are perfect."></textarea>
      </div>
      <p data-stuck-done style="display:none">
${wrap(mod.stuckDone || DEFAULT_STUCK_DONE, 8)}
      </p>
      <div class="modal__actions">
        <button class="btn btn--quiet" data-stuck-cancel type="button">Close</button>
        <button class="btn btn--primary" data-stuck-send type="button">Send to a human</button>
      </div>
    </div>
  </div>`;
}

// Skip ahead, above the lesson body: skip for now, jump to the checkpoint
// (modules with testOut only), then the "On this page" list of sections.
// sections: [{ id, title }] from the fragment.
function lessonTools(mod, sections) {
  const jump = mod.testOut
    ? '\n          <a class="btn btn--small btn--ghost" href="#checkpoint" data-jump-checkpoint>Jump to the checkpoint</a>'
    : '';
  const items = [...sections, { id: 'checkpoint', title: 'Checkpoint' }].map((s) =>
    `            <li${s.door ? ` data-door="${esc(s.door)}"` : ''}><a href="#${esc(s.id)}" data-section-link="${esc(s.id)}">${escText(s.title)}</a></li>`).join('\n');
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

// homeUrl: the course home (registry.courseHomeUrl).
// sections: the fragment's pinnable sections; video: see videoSlot.
export function renderModulePage({ course, index, fragment, stamps, homeUrl = '/learn/', sections = [], video = null }) {
  const mod = course.modules[index];
  return `${head({
    title: `Module ${moduleNum(index)} · ${mod.title} · HAND Learn`,
    description: mod.summary,
    stamps,
    extra: doorExtra(course),
  })}
<body${hasDoors(course) && index === 0 ? ' class="has-door-picker"' : ''} data-lesson="${esc(mod.key)}" data-course="${esc(course.key)}">
${nav('lesson', homeUrl)}

  <main id="main">
${lessonHeader(course, index)}${hasDoors(course) ? doorSwitch(course) : ''}${hasDoors(course) && index === 0 ? doorPicker(course, true) : ''}
${lessonTools(mod, sections)}${videoSlot(video)}
    <article class="lesson container container--doc">${fragment}${lessonNav(course, index, homeUrl)}
    </article>
  </main>

${stuckModal(mod)}

${footer('lesson', stamps)}`;
}

function authCard(course) {
  return `      <div class="auth-card" data-auth-card>
        <div class="auth-card__forms">
          <div class="auth-card__tabs" role="tablist">
            <button class="auth-card__tab is-active" data-auth-tab="signup" type="button">Create account</button>
            <button class="auth-card__tab" data-auth-tab="login" type="button">Sign in</button>
          </div>

          <form data-auth-panel="signup" data-signup-form novalidate>
            <div class="form-error" role="alert"></div>
            <div class="field">
              <label for="su-name">Your name</label>
              <input id="su-name" name="name" type="text" autocomplete="name" required maxlength="80" placeholder="What should we call you?">
            </div>
            <div class="field">
              <label for="su-email">Email</label>
              <input id="su-email" name="email" type="email" autocomplete="email" required maxlength="160" placeholder="you@example.com">
            </div>
            <div class="field">
              <label for="su-pass">Choose a passcode</label>
              <input id="su-pass" name="passcode" type="password" autocomplete="new-password" required minlength="6" placeholder="At least 6 characters">
              <p class="field__hint">Just for this course. Don't reuse an important password.</p>
            </div>
            <div class="field">
              <label for="su-mode">How are you taking the course?</label>
              <select id="su-mode" name="mode">
                <option value="guided">With a HAND guide (someone is helping me)</option>
                <option value="solo">On my own, at my own pace</option>
              </select>
            </div>
            <div class="hp" aria-hidden="true">
              <label>Website<input name="website" type="text" tabindex="-1" autocomplete="off"></label>
            </div>
            <button class="btn btn--primary" type="submit" style="width:100%">Start learning, it's free</button>
            <p class="field__hint" style="margin-top:10px">
              We use this to save your progress and to know when you need a hand.
              No spam, ever.
            </p>
          </form>

          <form data-auth-panel="login" data-login-form style="display:none" novalidate>
            <div class="form-error" role="alert"></div>
            <div class="field">
              <label for="li-email">Email</label>
              <input id="li-email" name="email" type="email" autocomplete="email" required placeholder="you@example.com">
            </div>
            <div class="field">
              <label for="li-pass">Passcode</label>
              <input id="li-pass" name="passcode" type="password" autocomplete="current-password" required>
            </div>
            <button class="btn btn--primary" type="submit" style="width:100%">Sign in</button>
            <p class="field__hint" style="margin-top:10px">
              Forgot your passcode? Press "I'm stuck" on any lesson or email
              <a href="mailto:team@handprotocol.org">team@handprotocol.org</a>. A human will sort you out.
            </p>
          </form>
        </div>

        <div class="auth-card__signed">
          <p class="eyebrow eyebrow--accent">Signed in</p>
          <h3 style="margin:8px 0 6px">Welcome back, <span data-signed-name>friend</span> 👋</h3>
          <p style="font-size:0.9063rem; color:var(--color-text-secondary); margin-bottom:18px" data-signed-mode></p>
          <a class="btn btn--primary" data-resume-link href="${moduleUrl(course, course.modules[0])}" style="width:100%">Start the course →</a>
          <button class="btn btn--quiet" data-signout type="button" style="width:100%; margin-top:8px">Sign out</button>
        </div>
      </div>`;
}

function moduleMap(course) {
  const n = course.modules.length;
  const cards = course.modules.map((m, i) => `        <a class="module-card" data-lesson="${esc(m.key)}" href="${moduleUrl(course, m)}">
          <span class="module-card__num">${moduleNum(i)}</span>
          <span>
            <span class="module-card__title">${esc(m.title)}</span>
            <span class="module-card__desc">${esc(m.desc)}</span>
          </span>
          <span class="module-card__state"></span>
        </a>`).join('\n');
  return `    <section class="modules container" id="modules">
      <div class="modules__head">
        <p class="eyebrow">The course</p>
        <h2>${NUMBER_WORDS[n] || n} modules, ${esc(course.mapTagline)}</h2>
        <div class="course-progress" data-course-progress>
          <div class="course-progress__bar"><div class="course-progress__fill"></div></div>
          <span data-progress-label>0 of ${n} modules complete</span>
        </div>
      </div>

      <div class="module-list">
${cards}
      </div>
    </section>`;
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
        <p class="eyebrow eyebrow--accent">Start here · About 3 minutes</p>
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
export function renderHomePage({ course, home, stamps, baseline = null }) {
  const chips = [`📚 ${course.modules.length} modules`, ...(course.homeChips || [])];
  return `${head({
    title: `HAND Learn: ${course.title}`,
    description: course.summary,
    stamps,
    extra: doorExtra(course),
  })}
<body data-page="home" data-course="${esc(course.key)}">
${nav('home')}

  <main id="main">
    <header class="hero container">
${home.hero}      <div class="hero__meta">
${chips.map((c) => `        <span>${esc(c)}</span>`).join('\n')}
      </div>
    </header>
${hasDoors(course) ? doorPicker(course, false) : ''}
    <section class="container auth-wrap" id="join">
      <div>
${home.about}      </div>

${authCard(course)}
    </section>
${baseline ? baselineCard(baseline) : ''}
${moduleMap(course)}
  </main>

${footer('home', stamps)}`;
}

// /learn/ once two or more courses are live: one card per live course.
// courses: [{ course, homeUrl }]
export function renderPickerPage({ courses, stamps }) {
  const cards = courses.map(({ course, homeUrl }, i) => `        <a class="module-card" data-course-card="${esc(course.key)}" href="${homeUrl}">
          <span class="module-card__num">${moduleNum(i + 1)}</span>
          <span>
            <span class="module-card__title">${esc(course.title)}</span>
            <span class="module-card__desc">${esc(course.summary)}</span>
          </span>
          <span class="module-card__state">${course.modules.length} modules</span>
        </a>`).join('\n');
  return `${head({
    title: 'HAND Learn: free courses with a human behind them',
    description: 'Free HAND Protocol courses. Pick one to start: your progress saves, and a real person at HAND has your back.',
    stamps,
  })}
<body data-page="picker">
${nav('home')}

  <main id="main">
    <header class="hero container">
      <p class="eyebrow eyebrow--accent">HAND Protocol courses · Free</p>
      <h1 class="hero__title" style="margin-top:14px">Pick a course</h1>
      <p class="hero__lede">
        Each course is free, saves your progress, and comes with a real person at HAND
        one button away. One account works for every course.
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

export function renderReviewPage({ stamps }) {
  return `${head({
    title: 'My review list · HAND Learn',
    description: "Everything you've pinned for review across the course, in one place.",
    stamps,
  })}
<body data-page="review">
${nav('review')}

  <main id="main">
    <header class="lesson-header container container--doc">
${crumbs('My review list')}
      <h1>My review list</h1>
      <div class="lesson-header__meta">
        <span>📌 Everything you pinned, in one place</span>
      </div>
    </header>

    <div class="container container--doc">
      <p style="color:var(--color-text-secondary); font-size:1.0313rem; line-height:1.75; margin-top:10px">
        These are the sections you pinned while learning: the "I sort of get it" list.
        Revisit them on your own, or bring this page to your HAND guide and work through
        it together. Click any title to jump straight back to that section. When one
        finally clicks, hit <strong>Reviewed it ✓</strong> and enjoy the tiny victory.
      </p>
      <div class="pin-list" data-pin-list></div>
    </div>
  </main>

${footer('review', stamps)}`;
}

export function renderCoachPage({ stamps }) {
  return `${head({
    title: 'Coach view · HAND Learn',
    description: "HAND-side view of course learners: where they are, who's stuck, and what they've pinned.",
    stamps,
  })}
<body data-page="coach">
${nav('coach')}

  <main id="main" data-coach>
    <header class="lesson-header container">
${crumbs('Coach view')}
      <h1>Coach view</h1>
      <div class="lesson-header__meta">
        <span>🧑‍🏫 Who's where, who's stuck, who needs a nudge</span>
      </div>
    </header>

    <div class="container">
      <form data-coach-form style="max-width:380px; margin:20px 0 60px">
        <div class="form-error" role="alert"></div>
        <div class="field">
          <label for="coach-pass">Coach password</label>
          <input id="coach-pass" name="password" type="password" autocomplete="current-password" required>
        </div>
        <button class="btn btn--primary" type="submit">Open dashboard</button>
      </form>

      <div data-coach-dash style="display:none">
        <dl class="key-value" data-coach-summary></dl>

        <p class="eyebrow" style="margin:26px 0 12px">Learners</p>
        <div data-coach-learners></div>

        <p class="eyebrow" style="margin:34px 0 4px">Recent activity</p>
        <div class="event-feed" data-coach-events></div>
      </div>
    </div>
  </main>

${footer('coach', stamps)}`;
}

// window.HAND_LEARN for the browser: courses, module order, URLs and the
// pinnable sections of each module.
// homeUrls: { <course key>: course home URL }.
// baselines: { <course key>: baseline.json for the browser } (baseline: true only).
// scorecards: { <course key>: scorecard.json for the browser } (a module with scorecard: true).
// achievements: { <course key>: { <module key>: [{ key, title, how, door? }] } } (courses with achievements.json).
// agent: { endpointPath, setup } for the "Connect your coding agent" card (learn/content/agent-setup.json).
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
      baseline: c.baseline,
      baselineDef: baselines[c.key] || null,
      ...(scorecards[c.key] ? { scorecardDef: scorecards[c.key] } : {}),
      final: c.final,
      modules: c.modules.map((m, i) => ({
        key: m.key,
        num: moduleNum(i),
        title: m.title,
        url: moduleUrl(c, m),
        testOut: m.testOut === true,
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
