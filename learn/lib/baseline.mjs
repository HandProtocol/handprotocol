// learn/content/<course>/baseline.json: the "Start here" check of a course
// with baseline: true. Checked here, merged into registry.js by the build,
// scored in the browser by core.scoreBaseline.
//
//   { "intro": "...",
//     "questions": [ { "id": "b1", "module": "<module key>", "text": "...",
//                      "options": [ { "value": "a", "label": "..." } ], "knows": "a",
//                      "door": "<door key>" (optional: asked of that door only) } ] }

// Same shape learn-api.js accepts for a baseline answer key (ANSWER_KEY_RE).
export const QUESTION_ID_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/i;
export const BASELINE_MAX_QUESTIONS = 20;

const isText = (v) => typeof v === 'string' && v.trim() !== '';

// Returns a list of problems; empty means the check is usable.
export function validateBaseline(def, course) {
  const errors = [];
  if (!def || typeof def !== 'object' || Array.isArray(def)) return ['must be a JSON object'];
  if (!isText(def.intro)) errors.push('intro is required');
  if (!Array.isArray(def.questions) || !def.questions.length) {
    errors.push('questions must be a non-empty list');
    return errors;
  }
  if (def.questions.length > BASELINE_MAX_QUESTIONS) {
    errors.push(`at most ${BASELINE_MAX_QUESTIONS} questions (found ${def.questions.length})`);
  }
  const moduleKeys = new Set(course.modules.map((m) => m.key));
  const ids = new Set();
  def.questions.forEach((q, i) => {
    const where = `question ${q && isText(q.id) ? q.id : '#' + (i + 1)}`;
    if (!q || typeof q !== 'object') { errors.push(`${where}: must be an object`); return; }
    if (!isText(q.id) || !QUESTION_ID_RE.test(q.id)) errors.push(`${where}: id must be letters, digits, "_" or "-" (41 at most)`);
    else if (ids.has(q.id)) errors.push(`${where}: id is used twice`);
    if (isText(q.id)) ids.add(q.id);
    if (!moduleKeys.has(q.module)) errors.push(`${where}: module "${q.module}" is not a module of ${course.key}`);
    if (q.door !== undefined) {
      const doorKeys = (course.doors || []).map((d) => d.key);
      if (!doorKeys.length) errors.push(`${where}: has a door, but ${course.key} has no doors`);
      else if (!doorKeys.includes(q.door)) errors.push(`${where}: door "${q.door}" is not one of ${course.key}'s doors (${doorKeys.join(', ')})`);
    }
    if (!isText(q.text)) errors.push(`${where}: text is required`);
    if (!Array.isArray(q.options) || q.options.length < 2) {
      errors.push(`${where}: needs at least two options`);
      return;
    }
    const values = new Set();
    q.options.forEach((o, oi) => {
      if (!o || !isText(o.value) || !isText(o.label)) { errors.push(`${where}: option ${oi + 1} needs a value and a label`); return; }
      if (values.has(o.value)) errors.push(`${where}: option value "${o.value}" is used twice`);
      values.add(o.value);
    });
    if (!values.has(q.knows)) errors.push(`${where}: knows "${q.knows}" is not one of its option values`);
  });
  return errors;
}

// What the browser needs (registry.js): no extra keys from the file.
export function baselineForBrowser(def) {
  return {
    intro: def.intro,
    questions: def.questions.map((q) => {
      const out = {
        id: q.id,
        module: q.module,
        text: q.text,
        options: q.options.map((o) => ({ value: o.value, label: o.label })),
        knows: q.knows,
      };
      if (q.door !== undefined) out.door = q.door;
      return out;
    }),
  };
}
