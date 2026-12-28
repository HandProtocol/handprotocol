// The private store for search data. This repo is public, so nothing here may
// be written inside a git work tree unless git ignores the path:
//   data         HAND_SEO_DATA_DIR    or ~/.local/share/hand-seo
//   credentials  HAND_SEO_CONFIG_DIR  or ~/.config/hand-seo
// Every write goes through assertPrivate(). Files are 0600, folders 0700.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { hostOf, readJson, tryUrl } from '../util.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function dataRoot({ dataDir, env = process.env } = {}) {
  return resolve(dataDir || env.HAND_SEO_DATA_DIR || join(homedir(), '.local', 'share', 'hand-seo'));
}

export function configDir({ configDir: dir, env = process.env } = {}) {
  return resolve(dir || env.HAND_SEO_CONFIG_DIR || join(homedir(), '.config', 'hand-seo'));
}

// Google's days are Pacific days, so ours are too.
export function pacificDate(when = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(when));
}

// The path with every symlink in its existing part resolved: a link must not
// carry private data into a repo unseen.
function realPath(path) {
  let head = resolve(path);
  const tail = [];
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head));
    head = dirname(head);
  }
  return join(realpathSync(head), ...tail);
}

function workTreeOf(path) {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir; // a folder, or a file in a linked worktree
    if (dirname(dir) === dir) return null;
  }
}

// Throws when a file at this path could be committed. → the path
export function assertPrivate(path) {
  const real = realPath(path);
  const root = workTreeOf(real);
  if (!root) return path;
  // A git hook sets GIT_DIR and friends; they would point git at another repo.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const r = spawnSync('git', ['-C', root, 'check-ignore', '-q', '--', real], { env, stdio: 'ignore' });
  if (r.status === 0) return path;
  throw new Error(`refusing to write private search data to ${path}: it is inside the git work tree ${root} and not ignored. Set HAND_SEO_DATA_DIR (or HAND_SEO_CONFIG_DIR) to a folder outside any repo`);
}

// mkdir sets a mode only on folders it makes; this closes one that was there.
export function closeFolder(dir) {
  if (!existsSync(dir) || !(statSync(dir).mode & 0o077)) return;
  try {
    chmodSync(dir, 0o700);
  } catch (err) {
    if (err.code !== 'EPERM') throw err; // someone else's folder, like /tmp: the ones we make in it are closed
  }
}

// `top` is the highest folder that is ours: it and all below it are closed.
export function writePrivate(path, text, top = dirname(path)) {
  assertPrivate(path);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  for (let dir = dirname(path); dir.length >= top.length; dir = dirname(dir)) {
    closeFolder(dir);
    if (dir === top) break;
  }
  const tmp = `${path}.${process.pid}.tmp`;
  assertPrivate(tmp);
  try {
    writeFileSync(tmp, text, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path); // never leaves a half-written file behind
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  return path;
}

// A client's slug, else the host, with the path for a site in a folder.
export function clientKey(target) {
  const folder = (tryUrl(target.url)?.pathname || '').replace(/\/index\.html?$/i, '').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '__');
  const raw = String(target.slug || [target.host || hostOf(target.url), folder].filter(Boolean).join('_')).toLowerCase();
  const key = raw.replace(/[^a-z0-9.-]/g, '_').replace(/^\.+/, '');
  if (!key) throw new Error('this target has no client slug or host to file its search data under');
  return key;
}

function clientDir(key, opts) {
  return join(dataRoot(opts), 'gsc', clientKey({ slug: key }));
}

export function snapshotDir(key, date, opts = {}) {
  if (!DATE.test(date || '')) throw new Error(`"${date}" is not a date (use YYYY-MM-DD)`);
  return join(clientDir(key, opts), date);
}

// The folder a snapshot lives in: the Pacific day it was pulled.
export function snapshotDate(snapshot) {
  return pacificDate(snapshot.pulledAt);
}

export function saveSnapshot(snapshot, opts = {}) {
  const path = join(snapshotDir(snapshot.client, snapshotDate(snapshot), opts), 'snapshot.json');
  return writePrivate(path, `${JSON.stringify(snapshot, null, 2)}\n`, dataRoot(opts));
}

// → the dates that have a snapshot, oldest first
export function listSnapshots(key, opts = {}) {
  const dir = clientDir(key, opts);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((d) => DATE.test(d) && existsSync(join(dir, d, 'snapshot.json'))).sort();
}

// → the snapshot, or null when there is none
export function loadSnapshot(key, date = null, opts = {}) {
  const day = date || listSnapshots(key, opts).at(-1);
  return day ? readJson(join(snapshotDir(key, day, opts), 'snapshot.json')) : null;
}

export function saveText(key, date, name, text, opts = {}) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new Error(`"${name}" is not a plain file name`);
  return writePrivate(join(snapshotDir(key, date, opts), name), text, dataRoot(opts));
}
