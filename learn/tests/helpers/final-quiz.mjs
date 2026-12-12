// A checkpoint whose quiz answers every question of a module right, read
// from the built lesson content (netlify/functions/_learn-shared.js grades a
// final module's quiz before it graduates anyone). A question for one door
// only is answered too.
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './fake-backend.mjs';

const LESSONS = JSON.parse(fs.readFileSync(path.join(REPO, 'netlify/functions/_learn-lessons.json'), 'utf8'));

export function passingCheckpoint(course, module) {
  // A retired course (a switched copy) has no lesson content: the server
  // grades nothing for it (an old tab), so any quiz will do.
  const mod = LESSONS.courses[course] && LESSONS.courses[course].modules.find((m) => m.key === module);
  if (!mod) return { quiz: {}, tasks_done: 0 };
  const quiz = {};
  for (const q of mod.checkpoint.quiz) quiz[q.id] = q.type === 'text' ? q.accept.find((a) => !/^\/.*\/$/.test(a)) : q.correct;
  return { quiz, tasks_done: 0 };
}
