// learn/content/<course>/achievements.json (optional): small things a learner
// has done in a module, each with a plain way to tell. Checked here and
// merged into registry.js and netlify/functions/_learn-lessons.json by the
// build. A learner's coding agent checks them off (learn-mcp.js); the module
// page lists them under "Do it for real".
//
//   { "<module key>": [ { "key": "made-first-page", "title": "...", "how": "...", "door"?: "rep" } ] }
//
// door (optional, courses with doors only): the achievement is for that door alone.

// Same shape as a course key: an achievement key may be stored one day.
export const ACHIEVEMENT_KEY_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
export const ACHIEVEMENTS_PER_MODULE = [1, 5];
export const ACHIEVEMENT_TITLE_MAX = 60;
export const ACHIEVEMENT_HOW_MAX = 200;

const isText = (v) => typeof v === 'string' && v.trim() !== '';

// Returns a list of problems; empty means the file is usable.
export function validateAchievements(def, course) {
  if (!def || typeof def !== 'object' || Array.isArray(def)) return ['must be a JSON object of module key to a list'];
  const errors = [];
  const moduleKeys = new Set(course.modules.map((m) => m.key));
  const keys = new Set();
  const [min, max] = ACHIEVEMENTS_PER_MODULE;
  for (const [mod, list] of Object.entries(def)) {
    if (!moduleKeys.has(mod)) errors.push(`"${mod}" is not a module of ${course.key}`);
    if (!Array.isArray(list) || list.length < min || list.length > max) {
      errors.push(`${mod}: must be a list of ${min} to ${max} achievements`);
      continue;
    }
    list.forEach((a, i) => {
      const where = `${mod} achievement ${a && isText(a.key) ? a.key : '#' + (i + 1)}`;
      if (!a || typeof a !== 'object' || Array.isArray(a)) { errors.push(`${where}: must be { key, title, how }`); return; }
      if (!isText(a.key) || !ACHIEVEMENT_KEY_RE.test(a.key)) errors.push(`${where}: key must be lowercase letters, digits and hyphens (41 at most)`);
      else if (keys.has(a.key)) errors.push(`${where}: key is used twice in ${course.key}`);
      if (isText(a.key)) keys.add(a.key);
      if (!isText(a.title) || a.title.length > ACHIEVEMENT_TITLE_MAX) errors.push(`${where}: title is required, ${ACHIEVEMENT_TITLE_MAX} characters at most`);
      if (!isText(a.how) || a.how.length > ACHIEVEMENT_HOW_MAX) errors.push(`${where}: how is required, ${ACHIEVEMENT_HOW_MAX} characters at most`);
      if (a.door !== undefined) {
        const doorKeys = (course.doors || []).map((d) => d.key);
        if (!doorKeys.length) errors.push(`${where}: door "${a.door}", but ${course.key} has no doors`);
        else if (!doorKeys.includes(a.door)) errors.push(`${where}: door "${a.door}" is not one of ${course.key}'s doors (${doorKeys.join(', ')})`);
      }
      for (const k of Object.keys(a)) if (!['key', 'title', 'how', 'door'].includes(k)) errors.push(`${where}: unknown field "${k}"`);
    });
  }
  return errors;
}

// Module order, as the course lists them.
export function achievementsForBrowser(def, course) {
  const out = {};
  for (const m of course.modules) {
    if (def[m.key]) out[m.key] = def[m.key].map(({ key, title, how, door }) => ({ key, title, how, ...(door ? { door } : {}) }));
  }
  return out;
}
