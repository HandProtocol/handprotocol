#!/usr/bin/env node
// Record that a person has read a chapter from start to finish:
//
//   node learn/scripts/record-review.mjs <course> <module | all> --by <name>
//   node learn/build.mjs
//
// The name and date show in public on the chapter. Run it only after that
// person has said they read the chapter as it is now; an agent never records
// a reading for someone, and never counts its own.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry } from '../lib/registry.mjs';
import { REVIEWS_FILE, chapterPrints, validateReviews } from '../lib/reviews.mjs';
import { todayIso } from '../lib/versions.mjs';

export function recordReview(root, { courseKey, moduleKey, by, date = todayIso() }) {
  const course = loadRegistry(root).courses.find((c) => c.key === courseKey);
  if (!course || course.status === 'retired') throw new Error(`no course "${courseKey}"`);
  const mods = moduleKey === 'all' ? course.modules : course.modules.filter((m) => m.key === moduleKey);
  if (!mods.length) throw new Error(`no module "${moduleKey}" in ${courseKey}`);
  const file = path.join(root, 'learn/content', courseKey, REVIEWS_FILE);
  const def = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const prints = chapterPrints(root, course);
  for (const m of mods) (def[m.key] ||= []).push({ by, date, text: prints[m.key] });
  const errors = validateReviews(def, course, date);
  if (errors.length) throw new Error(errors.join('\n'));
  fs.writeFileSync(file, `${JSON.stringify(def, null, 2)}\n`);
  return mods.map((m) => m.key);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--by');
  const by = at >= 0 ? args[at + 1] : '';
  const [courseKey, moduleKey] = at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args;
  if (!courseKey || !moduleKey || !by) {
    console.error('Usage: node learn/scripts/record-review.mjs <course> <module | all> --by <name>');
    process.exit(2);
  }
  try {
    const done = recordReview(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), { courseKey, moduleKey, by });
    console.log(`Recorded: ${by} read ${done.join(', ')} (${courseKey}). Now run: node learn/build.mjs`);
  } catch (err) { console.error(err.message); process.exit(1); }
}
