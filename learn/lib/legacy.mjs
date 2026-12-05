// The last commit on main whose web/learn pages were written by hand. The
// extractor reads from it and the round-trip test compares against it.

import { execFileSync } from 'node:child_process';

export const LEGACY_REF = '0f31205f7f8edecd914b100ed603ae314d8de346';

export function gitShow(root, ref, file) {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 16 << 20 });
  } catch (err) {
    throw new Error(
      `git show ${ref.slice(0, 9)}:${file} failed. A shallow clone lacks the legacy commit: ` +
      `fetch full history (actions/checkout fetch-depth: 0). ${err.message.split('\n')[0]}`
    );
  }
}
