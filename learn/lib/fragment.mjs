// Reads a module fragment (the lesson body between the article tag and the
// lesson nav) with plain regular expressions: the fragments are our own,
// hand-shaped HTML, so no parser dependency. Finds the pinnable sections and
// the checkpoint, and reports anything the course client would trip on.

// Same shape the API accepts for a pin anchor (learn-api.js ANCHOR_RE).
import core from './core-esm.mjs';

export const ANCHOR_RE = /^[a-z0-9][a-z0-9-]{0,120}$/;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(s) {
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, name) => {
    if (ENTITIES[name] !== undefined) return ENTITIES[name];
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return String.fromCodePoint(code);
    }
    return m;
  });
}

export function textOf(html) {
  return decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

function attr(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return m ? m[1] : null;
}
const hasAttr = (attrs, name) => new RegExp(`(?:^|\\s)${name}(?=[\\s=>/]|$)`).test(attrs);
const hasClass = (attrs, cls) => (attr(attrs, 'class') || '').split(/\s+/).includes(cls);

// Elements a data-door may sit on: a pinnable section, a block (div,
// including a .quiz-q) and a checklist label.
export const DOOR_TAGS = ['section', 'div', 'label'];

// Returns { sections: [{id, title, door?}], checkpoint: {quizzes, checks,
// checkDoors}, doors: [{tag, value}], errors }. door is set only where the
// fragment gives one (data-door="<key>"); the build checks the keys against
// the course's doors.
export function parseFragment(html) {
  const errors = [];
  const sections = [];
  const seen = new Set();

  const sectionRe = /<section\b([^>]*)>/g;
  let m;
  while ((m = sectionRe.exec(html))) {
    const attrs = m[1];
    if (!hasAttr(attrs, 'data-pin')) continue;
    const id = attr(attrs, 'id');
    if (!id) { errors.push('a section[data-pin] has no id'); continue; }
    if (!ANCHOR_RE.test(id)) errors.push(`section id "${id}" is not safe as an anchor (lowercase letters, digits, hyphens)`);
    if (seen.has(id)) errors.push(`section id "${id}" is used twice`);
    seen.add(id);
    const rest = html.slice(sectionRe.lastIndex);
    const end = rest.search(/<\/section>/);
    const body = end === -1 ? rest : rest.slice(0, end);
    const h = /<(h2|h3)\b[^>]*>([\s\S]*?)<\/\1>/.exec(body);
    const section = { id, title: h ? textOf(h[2]) : id };
    const door = attr(attrs, 'data-door');
    if (door !== null) section.door = door;
    sections.push(section);
  }

  const doors = [];
  const doorRe = /<([a-z][a-z0-9]*)\b([^>]*)>/gi;
  while ((m = doorRe.exec(html))) {
    if (!hasAttr(m[2], 'data-door')) continue;
    const tag = m[1].toLowerCase();
    const value = attr(m[2], 'data-door');
    doors.push({ tag, value });
    if (!DOOR_TAGS.includes(tag)) errors.push(`data-door sits on a <${tag}>; put it on a section, a div block, a .quiz-q or a checklist label`);
    if (!value) errors.push(`a <${tag} data-door> has no door key`);
    if (hasAttr(m[2], 'data-checkpoint')) errors.push('the checkpoint itself cannot be for one door; put data-door on its questions or boxes');
  }

  const cpTags = [];
  const tagRe = /<([a-z][a-z0-9]*)\b([^>]*)>/gi;
  while ((m = tagRe.exec(html))) {
    if (hasAttr(m[2], 'data-checkpoint')) cpTags.push(m);
  }
  if (cpTags.length !== 1) {
    errors.push(`expected exactly one .checkpoint[data-checkpoint], found ${cpTags.length}`);
  } else if (!hasClass(cpTags[0][2], 'checkpoint')) {
    errors.push('the [data-checkpoint] element must have class "checkpoint"');
  } else if (attr(cpTags[0][2], 'id') !== null) {
    errors.push('the [data-checkpoint] element must not have an id: the build gives it id="checkpoint"');
  }
  if (/\sid="checkpoint"/.test(html)) errors.push('id "checkpoint" is kept for the checkpoint (the build adds it)');

  const quizzes = [];
  const quizRe = /<div\b([^>]*)>/g;
  const starts = [];
  while ((m = quizRe.exec(html))) {
    if (hasClass(m[1], 'quiz-q')) starts.push({ index: m.index, attrs: m[1], bodyStart: quizRe.lastIndex });
  }
  const names = new Map();
  starts.forEach((q, i) => {
    const stop = i + 1 < starts.length ? starts[i + 1].index : html.length;
    let body = html.slice(q.bodyStart, stop);
    const actions = body.search(/class="checkpoint__actions"/);
    if (actions !== -1) body = body.slice(0, actions);
    const label = `quiz question ${i + 1}`;
    const typed = attr(q.attrs, 'data-type');
    const correct = attr(q.attrs, 'data-correct');
    const options = [];
    const qNames = new Set();
    const inputRe = /<input\b([^>]*)>/g;
    let im;
    let name = null;
    if (typed !== null && typed !== 'text') errors.push(`${label}: data-type="${typed}" is not known (the one type is "text")`);
    if (typed === 'text') {
      // A typed answer: one labelled text box, data-accept, no options.
      const boxes = [];
      while ((im = inputRe.exec(body))) boxes.push(im[1]);
      const texts = boxes.filter((a) => attr(a, 'type') === 'text');
      if (texts.length !== 1 || boxes.length !== 1) errors.push(`${label}: a typed answer has exactly one <input type="text"> and nothing else to choose`);
      name = texts[0] ? attr(texts[0], 'name') : null;
      if (!name) errors.push(`${label}: its text box needs a name`);
      if (texts[0] && !/<label\b[^>]*>[\s\S]*?<input\b[^>]*type="text"/.test(body)) errors.push(`${label}: put its text box inside a <label> that says what to type`);
      if (correct !== null) errors.push(`${label}: a typed answer takes data-accept, not data-correct`);
      const accept = attr(q.attrs, 'data-accept');
      const entries = core.parseAccept(accept === null ? '' : decodeEntities(accept));
      if (!entries.length) errors.push(`${label}: a typed answer needs data-accept (answers split by ";", a /pattern/ allowed)`);
      for (const e of entries) {
        if (e.length > 2 && e[0] === '/' && e[e.length - 1] === '/' && !core.acceptPattern(e)) errors.push(`${label}: data-accept pattern ${e} does not compile`);
      }
      if (/\sdata-why=/.test(body)) errors.push(`${label}: data-why goes on the options of a choice question; a typed answer explains itself in .quiz-q__why`);
    } else {
      const whys = [];
      const labelRe = /<label\b([^>]*)>\s*<input\b([^>]*)>/g;
      while ((im = labelRe.exec(body))) {
        if (attr(im[2], 'type') !== 'radio') continue;
        whys.push(attr(im[1], 'data-why'));
      }
      while ((im = inputRe.exec(body))) {
        if (attr(im[1], 'type') !== 'radio') continue;
        options.push(attr(im[1], 'value'));
        qNames.add(attr(im[1], 'name'));
      }
      if (correct === null) errors.push(`${label} has no data-correct`);
      else if (!options.includes(correct)) errors.push(`${label}: data-correct="${correct}" matches none of its options (${options.join(', ')})`);
      if (options.includes(core.UNSURE)) errors.push(`${label}: the option value "${core.UNSURE}" is kept for the "I'm not sure" choice the build adds`);
      if (qNames.size !== 1 || qNames.has(null)) {
        errors.push(`${label}: its radio buttons must share one name`);
      }
      const some = whys.filter((w) => w !== null);
      if (some.length && (some.length !== options.length || some.some((w) => !w.trim()))) {
        errors.push(`${label}: data-why on ${some.length} of ${options.length} options; give every option its own explanation, or none`);
      }
      name = [...qNames][0] || null;
    }
    if (name && names.has(name)) errors.push(`${label}: name "${name}" is also used by question ${names.get(name)}`);
    if (name) names.set(name, i + 1);
    const quiz = typed === 'text'
      ? { name, correct: null, options, type: 'text', accept: core.parseAccept(decodeEntities(attr(q.attrs, 'data-accept') || '')) }
      : { name, correct, options };
    const door = attr(q.attrs, 'data-door');
    if (door !== null) quiz.door = door;
    const section = attr(q.attrs, 'data-section');
    if (section !== null) quiz.section = section;
    const step = attr(q.attrs, 'data-step');
    if (step !== null) quiz.step = step;
    if (hasAttr(q.attrs, 'data-review')) quiz.review = true;
    quizzes.push(quiz);
  });
  // data-section names a pinnable section of this page; data-step an id
  // inside that section (where "Check me" opens on a miss).
  const sectionIds = new Set(sections.map((sec) => sec.id));
  quizzes.forEach((q, i) => {
    const label = `quiz question ${i + 1}`;
    if (q.section !== undefined && !sectionIds.has(q.section)) errors.push(`${label}: data-section="${q.section}" is not a section[data-pin] id on this page`);
    if (q.step !== undefined) {
      if (q.section === undefined) errors.push(`${label}: data-step needs data-section`);
      else if (!stepInSection(html, q.section, q.step)) errors.push(`${label}: data-step="${q.step}" is not an id inside section "${q.section}"`);
    }
  });

  // Each checkbox, with the door of the <label> it sits in (or null).
  // Each checkbox, with the achievement that ticks it (data-verify) or null.
  const checkDoors = [];
  const verifies = [];
  const checkRe = /(?:<label\b([^>]*)>\s*)?<input\b[^>]*type="checkbox"/g;
  while ((m = checkRe.exec(html))) {
    checkDoors.push(m[1] ? attr(m[1], 'data-door') : null);
    verifies.push(m[1] ? attr(m[1], 'data-verify') : null);
  }
  if (/<(?!label\b)[a-z][a-z0-9]*\b[^>]*\sdata-verify=/i.test(html)) errors.push('data-verify goes on a checklist <label>');
  return { sections, checkpoint: { quizzes, checks: checkDoors.length, checkDoors, verifies }, doors, errors };
}

// Quiz questions that show to each door: [{ door, count }], or one entry
// with door null for a course without doors.
export function quizCountsByDoor(quizzes, doorKeys) {
  if (!doorKeys || !doorKeys.length) return [{ door: null, count: quizzes.length }];
  return doorKeys.map((door) => ({ door, count: quizzes.filter((q) => !q.door || q.door === door).length }));
}

// A short eyebrow naming a door ("Rep door"), shown on its blocks while no
// door is chosen.
export const doorTagText = (key) => `${key.charAt(0).toUpperCase()}${key.slice(1).replace(/-/g, ' ')} door`;

// The fragment with a door-tag label inside every door block: first in a
// section or div, after the checkbox in a label. Call on a fragment
// parseFragment found no errors in.
export function tagDoors(html) {
  return html
    .replace(/(<(?:section|div)\b[^>]*\sdata-door="([a-z][a-z0-9-]*)"[^>]*>)/g,
      (m, open, key) => `${open}<span class="door-tag">${doorTagText(key)}</span>`)
    .replace(/(<label\b[^>]*\sdata-door="([a-z][a-z0-9-]*)"[^>]*>\s*<input\b[^>]*>)/g,
      (m, open, key) => `${open} <span class="door-tag">${doorTagText(key)}</span>`);
}

// The fragment with id="checkpoint" on its checkpoint element, so the
// section list and "Jump to the checkpoint" can link to #checkpoint.
// Call on a fragment parseFragment found no errors in.
export function markCheckpoint(html) {
  return html.replace(/<([a-z][a-z0-9]*)\b([^>]*\sdata-checkpoint(?=[\s>=/])[^>]*)>/i,
    (m, tag, attrs) => `<${tag} id="checkpoint"${attrs}>`);
}

// Whether `step` is the id of an element inside section `section`.
function stepInSection(html, section, step) {
  const open = new RegExp(`<section\\b[^>]*\\sid="${section}"[^>]*>`).exec(html);
  if (!open) return false;
  const rest = html.slice(open.index + open[0].length);
  const end = rest.search(/<\/section>/);
  return new RegExp(`\\sid="${step.replace(/[^a-z0-9-]/gi, '')}"`).test(end === -1 ? rest : rest.slice(0, end));
}

// The end of the element that opens at `start` (a <tag ...>), counting
// nested tags of the same name. Returns the index after its closing tag.
function closeOf(html, start, tag) {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = start;
  let depth = 0;
  let m;
  while ((m = re.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return { inner: m.index, end: re.lastIndex };
  }
  return null;
}

export const UNSURE_LABEL = 'I’m not sure';

// The page form of every quiz item (accessibility floor): a <fieldset> whose
// <legend> is the question, and on a choice question one more native radio,
// "I'm not sure" (value "unsure", always a miss, never more). Call on a
// fragment parseFragment found no errors in.
export function shapeQuizzes(html) {
  let out = '';
  let at = 0;
  const re = /<div\b([^>]*)>/g;
  let m;
  while ((m = re.exec(html))) {
    if (!hasClass(m[1], 'quiz-q')) continue;
    const close = closeOf(html, m.index, 'div');
    if (!close) break;
    let body = html.slice(m.index + m[0].length, close.inner);
    body = body.replace(/<p\b([^>]*class="quiz-q__text"[^>]*)>([\s\S]*?)<\/p>/, '<legend$1>$2</legend>');
    if (attr(m[1], 'data-type') !== 'text') {
      const name = (/<input\b[^>]*type="radio"[^>]*\sname="([^"]+)"/.exec(body) || /<input\b[^>]*\sname="([^"]+)"[^>]*type="radio"/.exec(body) || [])[1];
      const indent = (/\n([ \t]*)<label/.exec(body) || [, '  '])[1];
      const unsure = `<label class="quiz-q__unsure"><input type="radio" name="${name}" value="${core.UNSURE}"> ${UNSURE_LABEL}</label>`;
      const why = body.search(/<p\b[^>]*class="quiz-q__why"/);
      body = why === -1
        ? body.replace(/(\s*)$/, `\n${indent}${unsure}$1`)
        : `${body.slice(0, why)}${unsure}\n${indent}${body.slice(why)}`;
    }
    out += `${html.slice(at, m.index)}<fieldset${m[1]}>${body}</fieldset>`;
    at = close.end;
    re.lastIndex = close.end;
  }
  return out + html.slice(at);
}

// Every item tagged for review (data-review) or to a section (data-section),
// as the browser's review bank: { id, module, section?, step?, review?,
// type?, text (HTML), options: [{ value, html, why? }], correct?, accept?, why? }.
export function reviewItems(html, moduleKey) {
  const parsed = parseFragment(html);
  const items = [];
  const re = /<div\b([^>]*)>/g;
  let m;
  let n = 0;
  while ((m = re.exec(html))) {
    if (!hasClass(m[1], 'quiz-q')) continue;
    const q = parsed.checkpoint.quizzes[n++];
    if (!q || (!q.review && q.section === undefined)) continue;
    const close = closeOf(html, m.index, 'div');
    const body = html.slice(m.index + m[0].length, close ? close.inner : html.length);
    const text = (/<p\b[^>]*class="quiz-q__text"[^>]*>([\s\S]*?)<\/p>/.exec(body) || [, ''])[1].trim().replace(/^\d+\s*[·.)]\s*/, '');
    const why = /<p\b[^>]*class="quiz-q__why"[^>]*>([\s\S]*?)<\/p>/.exec(body);
    const item = { id: `${moduleKey}/${q.name}`, module: moduleKey };
    if (q.section !== undefined) item.section = q.section;
    if (q.step !== undefined) item.step = q.step;
    if (q.review) item.review = true;
    if (q.door !== undefined) item.door = q.door;
    item.text = text;
    if (q.type === 'text') {
      item.type = 'text';
      item.accept = q.accept;
      item.prompt = textOf((/<label\b[^>]*>([\s\S]*?)<input/.exec(body) || [, ''])[1]) || 'Your answer';
      item.options = [];
    } else {
      item.correct = q.correct;
      item.options = [];
      const lr = /<label\b([^>]*)>\s*<input\b([^>]*)>([\s\S]*?)<\/label>/g;
      let lm;
      while ((lm = lr.exec(body))) {
        if (attr(lm[2], 'type') !== 'radio') continue;
        const opt = { value: attr(lm[2], 'value'), html: lm[3].trim() };
        const w = attr(lm[1], 'data-why');
        if (w !== null) opt.why = decodeEntities(w);
        item.options.push(opt);
      }
    }
    if (why) item.why = why[1].trim();
    items.push(item);
  }
  return items;
}
