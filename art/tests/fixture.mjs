// Small git repos with commits at chosen moments, for the engine tests. Not a test file itself.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const scratch = (name = 'hand-art-test-') => mkdtempSync(join(tmpdir(), name));

// commits: [{ at: ISO time, files: { path: text | null }, msg, author }]
export function makeRepo(dir, commits){
  mkdirSync(dir, { recursive: true });
  const git = (args, env = {}) => execFileSync('git', args, { cwd: dir, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '-q', '-b', 'main']);
  for (const c of commits){
    for (const [p, text] of Object.entries(c.files)){
      if (text === null){ git(['rm', '-q', p]); continue; }
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), text);
      git(['add', p]);
    }
    const who = c.author || 'Test Author';
    git(['-c', `user.name=${who}`, '-c', `user.email=${who.toLowerCase().replace(/\W+/g, '.')}@example.test`, 'commit', '-q', '--allow-empty', '-m', c.msg || 'change'],
      { GIT_AUTHOR_DATE: c.at, GIT_COMMITTER_DATE: c.at });
  }
  return dir;
}

// A code file of n distinct lines that survive the scrub.
export const code = (tag, n) => Array.from({ length: n }, (_, i) => `const ${tag}Value${i} = compute(${tag}Input, ${i});`).join('\n') + '\n';

export const cleanup = dir => rmSync(dir, { recursive: true, force: true });
