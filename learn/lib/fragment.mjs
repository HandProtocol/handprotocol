// Reads a module fragment (the lesson body between the article tag and the
// lesson nav) with plain regular expressions: the fragments are our own,
// hand-shaped HTML, so no parser dependency. Finds the pinnable sections and
// the checkpoint, and reports anything the course client would trip on.

// Same shape the API accepts for a pin anchor (learn-api.js ANCHOR_RE).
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
    const correct = attr(q.attrs, 'data-correct');
    const options = [];
    const qNames = new Set();
    const inputRe = /<input\b([^>]*)>/g;
    let im;
    while ((im = inputRe.exec(body))) {
      if (attr(im[1], 'type') !== 'radio') continue;
      options.push(attr(im[1], 'value'));
      qNames.add(attr(im[1], 'name'));
    }
    const label = `quiz question ${i + 1}`;
    if (correct === null) errors.push(`${label} has no data-correct`);
    else if (!options.includes(correct)) errors.push(`${label}: data-correct="${correct}" matches none of its options (${options.join(', ')})`);
    if (qNames.size !== 1 || qNames.has(null)) {
      errors.push(`${label}: its radio buttons must share one name`);
    }
    const name = [...qNames][0] || null;
    if (name && names.has(name)) errors.push(`${label}: radio name "${name}" is also used by question ${names.get(name)}`);
    if (name) names.set(name, i + 1);
    const quiz = { name, correct, options };
    const door = attr(q.attrs, 'data-door');
    if (door !== null) quiz.door = door;
    quizzes.push(quiz);
  });

  // Each checkbox, with the door of the <label> it sits in (or null).
  const checkDoors = [];
  const checkRe = /(?:<label\b([^>]*)>\s*)?<input\b[^>]*type="checkbox"/g;
  while ((m = checkRe.exec(html))) checkDoors.push(m[1] ? attr(m[1], 'data-door') : null);
  return { sections, checkpoint: { quizzes, checks: checkDoors.length, checkDoors }, doors, errors };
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
