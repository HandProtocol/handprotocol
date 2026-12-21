// learn/content/<course>/baseline.json: the "Start here" check of a course
// with baseline: true. Checked here, merged into registry.js by the build,
// scored in the browser by core.scoreBaseline.
//
//   { "intro": "...",
//     "questions": [ { "id": "b1", "module": "<module key>", "text": "...",
//                      "options": [ { "value": "a", "label": "..." } ], "knows": "a",
//                      "door": "<door key>" (optional: asked of that door only) } ] }

import core from './core-esm.mjs';

// Same shape learn-api.js accepts for a baseline answer key (ANSWER_KEY_RE).
export const QUESTION_ID_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/i;
export const BASELINE_MAX_QUESTIONS = 20;

const isText = (v) => typeof v === 'string' && v.trim() !== '';

// Returns a list of problems; empty means the check is usable.
export function validateBaseline(def, course) {
  const errors = [];
  if (!def || typeof def !== 'object' || Array.isArray(def)) return ['must be a JSON object'];
  if (!isText(def.intro)) errors.push('intro is required');
  // The intro says how many questions with {{question_count}}, so adding
  // one never leaves "Nine quick questions" over ten.
  else if (COUNTED_QUESTIONS_RE.test(def.intro)) {
    errors.push(`intro: "${COUNTED_QUESTIONS_RE.exec(def.intro)[0]}" types the count; write {{question_count}} (or {{Question_count}} to start a sentence)`);
  } else if (/\{\{\s*[Qq]uestion_count\s*\}\}/.test(def.intro) && Array.isArray(def.questions) && def.questions.some((q) => q && q.door !== undefined)) {
    errors.push('intro: {{question_count}} cannot count questions asked of one door only; say it without a number');
  }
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
  // Round 4: machine readiness (asked, never graded; an option may suggest a
  // door) and intent (the fixed "plan to finish / looking around / one part").
  if (def.intent !== undefined && typeof def.intent !== 'boolean') errors.push('intent must be true or false');
  if (def.readiness !== undefined) {
    if (!Array.isArray(def.readiness)) errors.push('readiness must be a list');
    else {
      if (def.questions.length + def.readiness.length + (def.intent ? 1 : 0) > BASELINE_MAX_QUESTIONS + 4) errors.push('too many questions with readiness');
      const doorKeys = (course.doors || []).map((d) => d.key);
      def.readiness.forEach((q, i) => {
        const where = `readiness ${q && isText(q.id) ? q.id : '#' + (i + 1)}`;
        if (!q || typeof q !== 'object') { errors.push(`${where}: must be an object`); return; }
        if (!isText(q.id) || !QUESTION_ID_RE.test(q.id)) errors.push(`${where}: id must be letters, digits, "_" or "-" (41 at most)`);
        else if (ids.has(q.id) || q.id === 'intent') errors.push(`${where}: id is used twice (or is "intent", kept)`);
        if (isText(q.id)) ids.add(q.id);
        if (!isText(q.text)) errors.push(`${where}: text is required`);
        if (q.module !== undefined || q.knows !== undefined) errors.push(`${where}: readiness is never graded; no module or knows`);
        if (!Array.isArray(q.options) || q.options.length < 2) { errors.push(`${where}: needs at least two options`); return; }
        q.options.forEach((o, oi) => {
          if (!o || !isText(o.value) || !isText(o.label)) errors.push(`${where}: option ${oi + 1} needs a value and a label`);
          else if (o.door !== undefined && !doorKeys.includes(o.door)) errors.push(`${where}: option ${o.value} suggests door "${o.door}", not one of ${course.key}'s doors`);
        });
      });
    }
  }
  return errors;
}

// The intent question's fixed choices (core.INTENTS order).
export const INTENT_OPTIONS = [
  { value: 'finish', label: 'I plan to finish' },
  { value: 'looking', label: 'I’m looking around' },
  { value: 'one_part', label: 'I need one part' },
];

const COUNT_WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty';
const COUNTED_QUESTIONS_RE = new RegExp(`\\b(?:\\d+|${COUNT_WORDS})\\s+(?:\\w+\\s+)?questions\\b`, 'i');

// The intro with {{question_count}} ("ten") and {{Question_count}} ("Ten")
// filled in from the number of questions.
export function withQuestionCount(def) {
  if (!def || typeof def.intro !== 'string' || !Array.isArray(def.questions)) return def;
  const word = core.numberWord(def.questions.length);
  const intro = def.intro
    .replace(/\{\{\s*question_count\s*\}\}/g, word)
    .replace(/\{\{\s*Question_count\s*\}\}/g, word.charAt(0).toUpperCase() + word.slice(1));
  return { ...def, intro };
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
    ...(def.readiness ? { readiness: def.readiness.map((q) => ({ id: q.id, text: q.text, options: q.options.map((o) => ({ value: o.value, label: o.label, ...(o.door ? { door: o.door } : {}) })) })) } : {}),
    ...(def.intent ? { intent: true } : {}),
  };
}
