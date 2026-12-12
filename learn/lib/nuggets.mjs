// Bite-size nuggets (koH 2026-12-11). A course with nuggets: true is written
// as one markdown file per nugget, one idea each, 2 to 3 minutes:
//
//   learn/content/<course>/<module>/<n>-<slug>.md
//
//   ---
//   slug: what-it-is
//   title: What an AI chat assistant is, and is not
//   minutes: 2
//   checked: 2026-12-11
//   ---
//   ::: body             the Standard text (required)
//   ::: body simple      plainer and shorter, phone-only steps (optional)
//   ::: body advanced    more depth, why it works (optional)
//   ::: try              one "Try it", same three modes (standard required)
//   ::: takeaway         one line to remember, plain words, every mode (optional)
//   ::: check            Q: ..., then "- (x) right" / "- ( ) wrong" (3 or 4), then Why: ...
//   ::: sources          "- [Title](https://...)", at least one
//   each block ends with a line ":::".
//
// The build turns a module's nuggets into its chapter fragment (Standard
// text; committed beside them as <module>.html so every page check reads
// it) and into <course home>/nuggets.json, which the app and Kohsi read.
// A missing Simple or Advanced text is null there: the reader shows Standard.
// A takeaway, when written, is a "takeaway" string on the nugget (still "v": 1;
// a nugget without one has no such key, and a reader shows nothing).
//
// The answer key is checked across a module (answerKeyProblems): the right
// answer sits in one position in no more than half the checks, and it is the
// strictly longest choice in no more than a third of them, so tapping the
// same spot or the longest option is not a way to pass.

import { MODEL_NAMES } from './about.mjs';

export const NUGGETS_FILE = 'nuggets.json';
export const MODES = ['standard', 'simple', 'advanced'];
export const WORD_MAX = { standard: 250, simple: 150 };
export const MINUTES = { min: 1, max: 4 };
export const NUGGETS_PER_MODULE = { min: 5, max: 8 };
export const TAKEAWAY_MAX_WORDS = 25;
export const ANSWER_SPREAD = { samePosition: 1 / 2, longest: 1 / 3 };

const FILE_RE = /^(\d+)-([a-z0-9][a-z0-9-]*)\.md$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HTTPS_RE = /^https:\/\/[^\s()<>]+$/;
const MODEL_RE = new RegExp(`\\b(?:${MODEL_NAMES.join('|')})\\b`, 'gi');
// Learn copy never says these (koH 2026-12-06), and no em dashes.
const BANNED_RE = /\b(?:refer|referral|referrals|reward|rewards|earn|earns|earned|earning|bonus|bonuses)\b|\u2014/gi;

// ------------------------------------------------------------ markdown --

// The markdown a nugget may use: paragraphs, **bold**, *italic*, - and 1.
// lists, [links](https://...) and `inline code`. No HTML, headings or images.
export function markdownProblems(md) {
  const out = [];
  if (/<\/?[a-z!][^>]*>/i.test(md)) out.push('has HTML; write markdown only');
  if (/^\s{0,3}#/m.test(md)) out.push('has a heading; a nugget has no headings inside');
  if (/!\[/.test(md)) out.push('has an image; nuggets are words only');
  for (const m of md.matchAll(/\]\(([^)]*)\)/g)) if (!HTTPS_RE.test(m[1])) out.push(`link "${m[1]}" is not an https URL`);
  if (/^\s*(?:[-*]|\d+\.)\s*$/m.test(md)) out.push('has an empty list item');
  return out;
}

// Words a reader reads: link targets and markup do not count.
export function wordCount(md) {
  if (!md) return 0;
  const text = md.replace(/\]\([^)]*\)/g, ']').replace(/[*`[\]_]/g, ' ').replace(/^\s*(?:[-*]|\d+\.)\s+/gm, ' ');
  return (text.match(/[A-Za-z0-9\u00C0-\u024F'’]+/g) || []).length;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => esc(s).replace(/"/g, '&quot;');

export function inlineHtml(md) {
  const codes = [];
  let s = esc(md).replace(/`([^`]+)`/g, (m, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, (m, t, u) => `<a href="${u.replace(/"/g, '&quot;')}">${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${codes[Number(i)]}</code>`);
}

// Blocks of markdown as HTML lines, each indented by pad.
export function blocksHtml(md, pad) {
  const out = [];
  for (const block of md.trim().split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const kind = /^\s*\d+\.\s/.test(lines[0]) ? 'ol' : /^\s*[-*]\s/.test(lines[0]) ? 'ul' : 'p';
    if (kind === 'p') { out.push(`${pad}<p>${inlineHtml(lines.map((l) => l.trim()).join(' '))}</p>`); continue; }
    const items = [];
    for (const l of lines) {
      const m = /^\s*(?:\d+\.|[-*])\s+(.*)$/.exec(l);
      if (m) items.push(m[1].trim());
      else if (items.length) items[items.length - 1] += ` ${l.trim()}`;
    }
    out.push(`${pad}<${kind}>`, ...items.map((i) => `${pad}  <li>${inlineHtml(i)}</li>`), `${pad}</${kind}>`);
  }
  return out.join('\n');
}

// --------------------------------------------------------------- parsing --

function parseCheck(text, problems) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const check = { q: '', choices: [], answer: -1, why: '' };
  for (const l of lines) {
    let m;
    if ((m = /^Q:\s*(.+)$/i.exec(l))) check.q = m[1];
    else if ((m = /^Why:\s*(.+)$/i.exec(l))) check.why = m[1];
    else if ((m = /^-\s*\(([ xX])\)\s*(.+)$/.exec(l))) {
      if (m[1] !== ' ') {
        if (check.answer !== -1) problems.push('check: more than one choice is marked (x)');
        check.answer = check.choices.length;
      }
      check.choices.push(m[2]);
    } else problems.push(`check: line "${l.slice(0, 40)}" is not Q:, a "- ( )" choice or Why:`);
  }
  if (!check.q) problems.push('check: needs a Q: line');
  if (check.choices.length < 3 || check.choices.length > 4) problems.push(`check: needs 3 or 4 choices, found ${check.choices.length}`);
  if (check.answer === -1) problems.push('check: mark the right choice with (x)');
  if (!check.why) problems.push('check: needs a Why: line');
  else if ((check.why.match(/[.!?](\s|$)/g) || []).length > 2) problems.push('check: Why is one or two sentences');
  return check;
}

function parseSources(text, problems) {
  const sources = [];
  for (const l of text.split('\n').map((x) => x.trim()).filter(Boolean)) {
    const m = /^-\s*\[([^\]]+)\]\(([^)\s]+)\)$/.exec(l);
    if (!m) { problems.push(`sources: line "${l.slice(0, 40)}" is not "- [Title](https://...)"`); continue; }
    if (!HTTPS_RE.test(m[2])) problems.push(`sources: "${m[2]}" is not an https URL`);
    sources.push({ title: m[1], url: m[2] });
  }
  if (!sources.length) problems.push('sources: needs at least one');
  return sources;
}

// One nugget file. Returns { nugget, checked, problems }.
export function parseNugget(source, fileSlug) {
  const problems = [];
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(source);
  if (!fm) return { nugget: null, checked: null, problems: ['must start with a --- front matter block ---'] };
  const meta = {};
  for (const l of fm[1].split('\n')) {
    const m = /^([a-z]+):\s*(.*)$/.exec(l.trim());
    if (m) meta[m[1]] = m[2].trim();
    else if (l.trim()) problems.push(`front matter line "${l.trim()}" is not key: value`);
  }
  if (!SLUG_RE.test(meta.slug || '')) problems.push('slug: lowercase letters, digits and hyphens');
  else if (fileSlug && meta.slug !== fileSlug) problems.push(`slug "${meta.slug}" must match the file name (${fileSlug})`);
  if (!meta.title) problems.push('title is required');
  const minutes = Number(meta.minutes);
  if (!Number.isInteger(minutes) || minutes < MINUTES.min || minutes > MINUTES.max) problems.push(`minutes must be a whole number from ${MINUTES.min} to ${MINUTES.max}`);
  if (!DATE_RE.test(meta.checked || '')) problems.push('checked: YYYY-MM-DD, the day it was read against its sources');

  const blocks = {};
  const rest = source.slice(fm[0].length);
  const re = /^:::\s*([a-z]+)(?:\s+([a-z]+))?\s*\n([\s\S]*?)^:::\s*$/gm;
  let m;
  let used = 0;
  while ((m = re.exec(rest))) {
    const key = m[2] ? `${m[1]}.${m[2]}` : m[1];
    if (blocks[key] !== undefined) problems.push(`block "${key}" is written twice`);
    blocks[key] = m[3].trim();
    used += m[0].length;
  }
  const leftover = rest.replace(re, '').trim();
  if (leftover) problems.push(`text outside a ::: block: "${leftover.slice(0, 40)}"`);
  const known = new Set(['body', 'body.simple', 'body.advanced', 'try', 'try.simple', 'try.advanced', 'takeaway', 'check', 'sources']);
  for (const k of Object.keys(blocks)) if (!known.has(k)) problems.push(`block "${k}" is not known (${[...known].join(', ')})`);

  const modes = (name) => {
    const v = { standard: blocks[name] || null, simple: blocks[`${name}.simple`] || null, advanced: blocks[`${name}.advanced`] || null };
    if (!v.standard) problems.push(`${name}: the Standard text (::: ${name}) is required`);
    for (const mode of MODES) {
      if (!v[mode]) continue;
      for (const p of markdownProblems(v[mode])) problems.push(`${name} ${mode}: ${p}`);
    }
    return v;
  };
  const body = modes('body');
  const tryIt = modes('try');
  for (const [mode, max] of Object.entries(WORD_MAX)) {
    const n = wordCount(body[mode]);
    if (n > max) problems.push(`body ${mode}: ${n} words, more than ${max}`);
  }
  const takeaway = blocks.takeaway === undefined ? null : blocks.takeaway;
  if (takeaway !== null) {
    if (!takeaway) problems.push('takeaway: empty; write one line or leave the block out');
    else if (/\n/.test(takeaway)) problems.push('takeaway: one line only');
    else if (wordCount(takeaway) > TAKEAWAY_MAX_WORDS) problems.push(`takeaway: ${wordCount(takeaway)} words, more than ${TAKEAWAY_MAX_WORDS}`);
    for (const p of markdownProblems(takeaway || '')) problems.push(`takeaway: ${p}`);
  }
  const check = parseCheck(blocks.check || '', problems);
  const sources = parseSources(blocks.sources || '', problems);
  const nugget = { slug: meta.slug, title: meta.title, minutes, body, tryIt, takeaway, check, sources };
  for (const p of copyProblems(nugget)) problems.push(p);
  return { nugget, checked: meta.checked || null, problems };
}

// Every word a learner reads in a nugget, in any mode (link targets left out).
export function nuggetText(n) {
  const parts = [n.title, ...MODES.map((k) => n.body[k]), ...MODES.map((k) => n.tryIt[k]), n.takeaway, n.check.q, ...n.check.choices, n.check.why, ...n.sources.map((s) => s.title)];
  return parts.filter(Boolean).join('\n').replace(/\]\([^)]*\)/g, ']');
}

// The core course is tool-agnostic: no AI product or model is named in any
// mode, nor in a source's title (koH 2026-12-11; the deny list in about.mjs).
export const modelNamesInText = (text) => [...new Set((String(text).match(MODEL_RE) || []).map((x) => x.trim()))];

export function copyProblems(n) {
  const out = [];
  const text = nuggetText(n);
  const names = modelNamesInText(text);
  if (names.length) out.push(`names an AI product or model (${names.join(', ')}); the core course is tool-agnostic`);
  const banned = [...new Set(text.match(BANNED_RE) || [])];
  if (banned.length) out.push(`uses ${banned.map((b) => (b === '\u2014' ? 'an em dash' : `"${b}"`)).join(', ')}; Learn copy never does`);
  return out;
}

// ---------------------------------------------------------- the module --

// files: [{ name, source }] of one module's folder. Returns { nuggets,
// checked (the oldest nugget date), problems (each prefixed with the file) }.
export function readModule(files) {
  const problems = [];
  const entries = [];
  for (const f of files) {
    const fm = FILE_RE.exec(f.name);
    if (!fm) { problems.push(`${f.name}: name must be <n>-<slug>.md`); continue; }
    const r = parseNugget(f.source, fm[2]);
    r.problems.forEach((p) => problems.push(`${f.name}: ${p}`));
    if (r.nugget) entries.push({ order: Number(fm[1]), name: f.name, ...r });
  }
  entries.sort((a, b) => a.order - b.order);
  entries.forEach((e, i) => { if (e.order !== i + 1) problems.push(`${e.name}: numbers run 1, 2, 3 with no gaps (expected ${i + 1})`); });
  const n = entries.length;
  if (n < NUGGETS_PER_MODULE.min || n > NUGGETS_PER_MODULE.max) problems.push(`a module has ${NUGGETS_PER_MODULE.min} to ${NUGGETS_PER_MODULE.max} nuggets, found ${n}`);
  for (const p of answerKeyProblems(entries.map((e) => e.nugget))) problems.push(p);
  const dates = entries.map((e) => e.checked).filter(Boolean).sort();
  return { nuggets: entries.map((e) => e.nugget), checked: dates[0] || null, problems };
}

// Across a module's checks: no answer position holds more than half the right
// answers, and the right choice is the strictly longest (in characters) in no
// more than a third. Otherwise a learner passes by tapping the same spot, or
// the longest option, without reading.
export function answerKeyProblems(nuggets) {
  const out = [];
  const list = nuggets.filter((n) => n && n.check && n.check.answer >= 0 && n.check.choices.length);
  const total = list.length;
  if (!total) return out;
  const at = new Map();
  for (const n of list) at.set(n.check.answer, [...(at.get(n.check.answer) || []), n.slug]);
  for (const [pos, slugs] of [...at].sort((a, b) => a[0] - b[0])) {
    if (slugs.length > total * ANSWER_SPREAD.samePosition) {
      out.push(`answer key: the right answer is choice ${pos + 1} in ${slugs.length} of ${total} checks (${slugs.join(', ')}); no position may hold more than half. Move some right answers to other positions`);
    }
  }
  const longest = list.filter((n) => {
    const len = n.check.choices.map((c) => [...c].length);
    return len.every((l, i) => i === n.check.answer || l < len[n.check.answer]);
  }).map((n) => n.slug);
  if (longest.length > total * ANSWER_SPREAD.longest) {
    out.push(`answer key: the right choice is the longest in ${longest.length} of ${total} checks (${longest.join(', ')}); at most a third may be. Bring the choices closer in length`);
  }
  return out;
}

// The chapter fragment the engine builds its page from: Standard text.
export function moduleFragment(mod, nuggets, checked) {
  const P = '      ';
  const out = [`<!-- checked: ${checked} -->`, `${P}<p>${esc(mod.summary)}</p>`, ''];
  for (const n of nuggets) {
    out.push(`${P}<section data-pin id="${n.slug}">`, `${P}  <h2>${esc(n.title)}</h2>`,
      `${P}  <p class="eyebrow">About ${n.minutes} minute${n.minutes === 1 ? '' : 's'}</p>`,
      blocksHtml(n.body.standard, `${P}  `),
      `${P}  <div class="callout callout--teal">`, `${P}    <span class="callout__label">Try it</span>`,
      blocksHtml(n.tryIt.standard, `${P}    `), `${P}  </div>`,
      ...(n.takeaway ? [`${P}  <p><strong>To remember:</strong> ${inlineHtml(n.takeaway)}</p>`] : []),
      `${P}</section>`, '');
  }
  const seen = new Set();
  const sources = nuggets.flatMap((n) => n.sources).filter((s) => !seen.has(s.url) && seen.add(s.url));
  out.push(`${P}<section data-pin id="sources-${mod.key}">`, `${P}  <h2>Sources</h2>`, `${P}  <ul>`,
    // The title is the link's words: a provider's host name would name a product.
    ...sources.map((s) => `${P}    <li><a href="${escAttr(s.url)}">${esc(s.title)}</a></li>`),
    `${P}  </ul>`, `${P}</section>`, '');
  out.push(`${P}<div class="checkpoint" data-checkpoint>`, `${P}  <div class="checkpoint__head">`,
    `${P}    <p class="eyebrow eyebrow--accent">Checkpoint</p>`, `${P}    <h2>${esc(mod.title)}</h2>`, `${P}  </div>`,
    `${P}  <div class="checkpoint__body">`);
  nuggets.forEach((n, i) => {
    const letter = (k) => String.fromCharCode(97 + k);
    out.push(`${P}    <div class="quiz-q" data-correct="${letter(n.check.answer)}" data-section="${n.slug}" data-review>`,
      `${P}      <p class="quiz-q__text">${i + 1} · ${esc(n.check.q)}</p>`,
      ...n.check.choices.map((c, k) => `${P}      <label><input type="radio" name="q${i + 1}" value="${letter(k)}"> ${esc(c)}</label>`),
      `${P}      <p class="quiz-q__why">${esc(n.check.why)}</p>`, `${P}    </div>`);
  });
  out.push(`${P}    <div class="checkpoint__actions">`,
    `${P}      <button class="btn btn--primary" data-check type="button">Complete this module</button>`,
    `${P}      <span class="checkpoint__result"></span>`, `${P}    </div>`,
    `${P}    <div class="lesson-done" data-lesson-done>Module complete. Your progress is saved.</div>`,
    `${P}  </div>`, `${P}</div>`, '');
  return out.join('\n');
}

// <course home>/nuggets.json. version: each module's chapter version (M8),
// "<module> v<n>" joined by ", "; checked: the oldest module's checked date.
export function nuggetsJson(course, modules, versions) {
  const v = versions || {};
  const dates = course.modules.map((m) => (v[m.key] || {}).checked).filter(Boolean).sort();
  return {
    v: 1,
    course: course.key,
    title: course.title,
    lang: course.lang || 'en',
    version: course.modules.map((m) => `${m.key} v${(v[m.key] || {}).version || 1}`).join(', '),
    checked: dates[0] || null,
    modules: course.modules.map((m) => ({
      slug: m.key,
      title: m.title,
      nuggets: (modules[m.key] || []).map((n) => ({
        slug: n.slug, title: n.title, minutes: n.minutes,
        body: { ...n.body }, tryIt: { ...n.tryIt },
        check: { q: n.check.q, choices: n.check.choices.slice(), answer: n.check.answer, why: n.check.why },
        sources: n.sources.map((s) => ({ title: s.title, url: s.url })),
        ...(n.takeaway ? { takeaway: n.takeaway } : {}),
      })),
    })),
  };
}
