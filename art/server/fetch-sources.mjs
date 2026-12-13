#!/usr/bin/env node
// The fetch step of the nightly job. It runs in its own container, the only one that sees the
// deploy keys, and it is baked into the image at build time (Dockerfile), so no code from the
// public repo's app branch ever runs next to the keys.
//
// It reads the private sources config's own "sources" list (not what it extends) and fetches every
// git source that has a "fetch" setting: a bare clone under /repos, with its own key when
// fetch.sshKey is set, over https when not. It never touches the public monorepo clone (the paint
// step, which runs the app, can write there), and it refuses any path that is not a bare clone
// directly under the repos folder. Git runs with hooks and every config-driven helper it could
// reach switched off.
//
// Prints one line: "fetch: <n> sources fetched, <m> failed". Failures are reported by source id
// only (the id is in the private config, never shipped); git's own messages go to stderr.
//   node fetch-sources.mjs [config]     default $ART_SOURCES, then /config/sources.json
//   ART_REPOS  the folder the bare clones live in (default /repos)
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Which sources this step fetches, and the git command for each. Pure, so the tests can drive it.
export function plan(config, { repos = '/repos' } = {}){
  const out = [], refused = [];
  for (const s of Array.isArray(config?.sources) ? config.sources : []){
    if (s?.kind !== 'git' || !s.fetch || typeof s.path !== 'string') continue;
    const dir = resolve(s.path);
    if (dirname(dir) !== resolve(repos) || !/^[\w.-]+\.git$/.test(basename(dir))){ refused.push(s.id); continue; }
    const key = s.fetch.sshKey;
    if (key !== undefined && (typeof key !== 'string' || !/^\/keys\/[\w.-]+$/.test(key))){ refused.push(s.id); continue; }
    const refspec = typeof s.fetch.refspec === 'string' && /^\+?refs\/[\w/*.-]+:refs\/[\w/*.-]+$/.test(s.fetch.refspec) ? s.fetch.refspec : '+refs/heads/*:refs/heads/*';
    out.push({ id: s.id, dir, key, refspec });
  }
  return { fetch: out, refused };
}

// Git with nothing in the repo's own config able to run a program: no hooks, no fsmonitor, no
// credential helper, no custom ssh or upload-pack.
export function gitArgs({ dir, refspec }){
  return ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'credential.helper=', '-c', 'core.sshCommand=',
    '-c', 'protocol.file.allow=never', '-c', 'safe.directory=' + dir,
    '--git-dir', dir, 'fetch', '--prune', '--quiet', '--no-recurse-submodules', 'origin', refspec];
}

function main(){
  const file = process.argv[2] || process.env.ART_SOURCES || '/config/sources.json';
  const repos = process.env.ART_REPOS || '/repos';
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new Error(`no sources config at ${file}`);
  const { fetch, refused } = plan(JSON.parse(readFileSync(file, 'utf8')), { repos });
  let ok = 0;
  const failed = [...refused];
  for (const id of refused) console.error(`fetch: refused source ${id} (only bare clones directly under ${repos}, keys under /keys)`);
  for (const s of fetch){
    try {
      if (realpathSync(s.dir) !== s.dir) throw new Error('the path is a link');
      const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
      env.GIT_SSH_COMMAND = s.key ? `ssh -i ${s.key} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes` : 'false';
      execFileSync('git', gitArgs(s), { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000 });
      ok++;
    } catch (err) {
      failed.push(s.id);
      console.error(`fetch: source ${s.id} failed: ${String(err.stderr || err.message).trim().split('\n')[0]}`);
    }
  }
  console.log(`fetch: ${ok} sources fetched, ${failed.length} failed`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  try { main(); } catch (err) { console.error('fetch: FAILED: ' + err.message); process.exit(1); }
}
