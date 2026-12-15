// The coach instructions for the coding-agent wrappers come from one file,
// learn/plugin/coach.md. This writes the three copies the agents read:
//
//   Claude Code  learn/plugin/claude/skills/hand-learn/SKILL.md  (skill frontmatter + text)
//   Codex        learn/plugin/codex/AGENTS.md
//   Gemini CLI   learn/plugin/gemini/GEMINI.md
//
// {{connection_help}} in the source becomes each agent's own way to fix a
// missing connection. Run `node learn/scripts/build-coach.mjs` after editing
// coach.md; `--check` fails if a copy is out of date (a test runs the same check).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const COACH_SOURCE = 'learn/plugin/coach.md';

const NOTICE = '<!-- Made from learn/plugin/coach.md by learn/scripts/build-coach.mjs. Edit that file, not this one. -->';

export const COACH_TARGETS = [
  {
    agent: 'claude-code',
    rel: 'learn/plugin/claude/skills/hand-learn/SKILL.md',
    head: [
      '---',
      'name: hand-learn',
      'description: Coach for the Learn with HAND course. Reads the learner\'s progress, teaches the next lesson one section at a time, has them do it for real in this session, checks off real work and runs checkpoints. Use when the learner mentions Learn with HAND, their course, a lesson, module or checkpoint, or the local business audit.',
      '---',
      '',
    ].join('\n'),
    connectionHelp: 'Ask the learner to type /mcp, choose hand-learn and choose Authenticate, then sign in on the Learn with HAND page that opens in their browser. If that does not work, the "Connect your AI app" card on their course home has a code to use instead.',
  },
  {
    agent: 'codex',
    rel: 'learn/plugin/codex/AGENTS.md',
    head: '',
    connectionHelp: 'Ask the learner to run codex mcp login hand_learn in a terminal and sign in on the Learn with HAND page that opens (the Codex steps on the "Connect your AI app" card on their course home show how, with a code to use instead), then start Codex again in this folder.',
  },
  {
    agent: 'gemini-cli',
    rel: 'learn/plugin/gemini/GEMINI.md',
    head: '',
    connectionHelp: 'Ask the learner to type /mcp auth hand-learn and sign in on the Learn with HAND page that opens (the Gemini CLI steps on the "Connect your AI app" card on their course home show how, with a code to use instead), then start Gemini CLI again in this folder.',
  },
];

export function coachOutputs(root) {
  const source = fs.readFileSync(path.join(root, COACH_SOURCE), 'utf8');
  if (!source.includes('{{connection_help}}')) throw new Error(`${COACH_SOURCE}: {{connection_help}} is missing`);
  const out = new Map();
  for (const t of COACH_TARGETS) {
    const body = source.replace('{{connection_help}}', t.connectionHelp);
    if (/\{\{[^}]*\}\}/.test(body)) throw new Error(`${COACH_SOURCE}: unknown placeholder ${body.match(/\{\{[^}]*\}\}/)[0]}`);
    out.set(t.rel, `${t.head}${NOTICE}\n\n${body}`);
  }
  return out;
}

function main(argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const check = argv.includes('--check');
  const stale = [];
  for (const [rel, text] of coachOutputs(root)) {
    const file = path.join(root, rel);
    const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (now === text) continue;
    if (check) { stale.push(rel); continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    console.log(`wrote ${rel}`);
  }
  if (check && stale.length) {
    console.error(`Out of date (run node learn/scripts/build-coach.mjs): ${stale.join(', ')}`);
    process.exit(1);
  }
  if (check) console.log('coach copies up to date');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
