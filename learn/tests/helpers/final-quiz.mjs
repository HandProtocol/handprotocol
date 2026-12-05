// A checkpoint whose quiz answers every question of a module right, read
// from the built lesson content (netlify/functions/_learn-shared.js grades a
// final module's quiz before it graduates anyone). A question for one door
// only is answered too.
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './fake-backend.mjs';

const LESSONS = JSON.parse(fs.readFileSync(path.join(REPO, 'netlify/functions/_learn-lessons.json'), 'utf8'));

export function passingCheckpoint(course, module) {
  const mod = LESSONS.courses[course].modules.find((m) => m.key === module);
  const quiz = {};
  for (const q of mod.checkpoint.quiz) quiz[q.id] = q.correct;
  return { quiz, tasks_done: 0 };
}
