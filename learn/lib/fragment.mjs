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

// Returns { sections: [{id, title}], checkpoint: {quizzes, checks}, errors }.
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
    sections.push({ id, title: h ? textOf(h[2]) : id });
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
    quizzes.push({ name, correct, options });
  });

  const checks = (html.match(/<input\b[^>]*type="checkbox"/g) || []).length;
  return { sections, checkpoint: { quizzes, checks }, errors };
}

// The fragment with id="checkpoint" on its checkpoint element, so the
// section list and "Jump to the checkpoint" can link to #checkpoint.
// Call on a fragment parseFragment found no errors in.
export function markCheckpoint(html) {
  return html.replace(/<([a-z][a-z0-9]*)\b([^>]*\sdata-checkpoint(?=[\s>=/])[^>]*)>/i,
    (m, tag, attrs) => `<${tag} id="checkpoint"${attrs}>`);
}
