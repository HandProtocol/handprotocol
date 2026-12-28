import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPrivate, clientKey, configDir, dataRoot, listSnapshots, loadSnapshot, pacificDate, saveSnapshot, saveText, snapshotDir } from '../lib/gsc/store.mjs';

let root;
let repo;
before(() => {
  root = mkdtempSync(join(tmpdir(), 'gsc-store-'));
  repo = join(root, 'repo');
  mkdirSync(repo);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  execFileSync('git', ['init', '-q', repo], { env });
  writeFileSync(join(repo, '.gitignore'), 'private/\n');
});
after(() => rmSync(root, { recursive: true, force: true }));

const snap = (pulledAt, more = {}) => ({ version: 1, client: 'example-client', siteUrl: 'sc-domain:example.com', pulledAt, sets: {}, ...more });

test('folders: option first, then the environment, then home', () => {
  assert.equal(dataRoot({ dataDir: '/x', env: { HAND_SEO_DATA_DIR: '/y' } }), '/x');
  assert.equal(dataRoot({ env: { HAND_SEO_DATA_DIR: '/y' } }), '/y');
  assert.equal(dataRoot({ env: {} }), join(homedir(), '.local/share/hand-seo'));
  assert.equal(configDir({ env: {} }), join(homedir(), '.config/hand-seo'));
});

test('assertPrivate refuses a path git could commit, and allows ignored and outside paths', () => {
  assert.throws(() => assertPrivate(join(repo, 'seo', 'deep', 'snapshot.json')), /refusing to write/);
  assert.ok(assertPrivate(join(repo, 'private', 'snapshot.json')));
  assert.ok(assertPrivate(join(root, 'elsewhere', 'snapshot.json')));
  symlinkSync(repo, join(root, 'link'));
  assert.throws(() => assertPrivate(join(root, 'link', 'snapshot.json')), /refusing/, 'a link into the repo');
  // A linked worktree has a .git file, not a folder; a broken one is refused too.
  mkdirSync(join(root, 'tree'));
  writeFileSync(join(root, 'tree', '.git'), 'gitdir: /nowhere\n');
  assert.throws(() => assertPrivate(join(root, 'tree', 'a.json')), /refusing/);
});

test('saving inside a repo writes nothing', () => {
  assert.throws(() => saveSnapshot(snap('2026-12-27T20:00:00Z'), { dataDir: join(repo, 'data') }), /refusing/);
  assert.throws(() => saveText('x', '2026-12-27', 'report.md', 'hi', { dataDir: join(repo, 'data') }), /refusing/);
  assert.equal(existsSync(join(repo, 'data')), false);
});

test('snapshots round-trip with private modes; the latest wins', () => {
  const opts = { dataDir: join(root, 'data') };
  assert.deepEqual(listSnapshots('example-client', opts), []);
  assert.equal(loadSnapshot('example-client', null, opts), null);
  const path = saveSnapshot(snap('2026-12-27T20:00:00Z', { n: 2 }), opts);
  saveSnapshot(snap('2026-11-27T20:00:00Z', { n: 1 }), opts);
  assert.equal(path, join(root, 'data/gsc/example-client/2026-12-27/snapshot.json'));
  assert.deepEqual(listSnapshots('example-client', opts), ['2026-11-27', '2026-12-27']);
  assert.equal(loadSnapshot('example-client', null, opts).n, 2);
  assert.equal(loadSnapshot('example-client', '2026-11-27', opts).n, 1);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  for (const d of ['data', 'data/gsc', 'data/gsc/example-client/2026-12-27']) assert.equal(statSync(join(root, d)).mode & 0o777, 0o700, d);
  const text = saveText('example-client', '2026-12-27', 'report.html', '<p>', opts);
  assert.equal(readFileSync(text, 'utf8'), '<p>');
  assert.equal(statSync(text).mode & 0o777, 0o600);
});

test('names cannot climb out of the data folder', () => {
  const opts = { dataDir: join(root, 'data') };
  assert.throws(() => snapshotDir('x', '../../etc', opts), /not a date/);
  assert.throws(() => saveText('x', '2026-12-27', '../a', '', opts), /plain file name/);
  assert.equal(clientKey({ slug: 'my-client', host: 'example.com' }), 'my-client');
  assert.equal(clientKey({ host: 'Example.com:8080' }), 'example.com_8080');
  assert.ok(!clientKey({ slug: '../../up' }).includes('/'));
  assert.throws(() => clientKey({}), /no client slug/);
});

test('days are Pacific days', () => {
  assert.equal(pacificDate('2026-12-28T05:00:00Z'), '2026-12-27');
  assert.equal(pacificDate('2026-12-28T09:00:00Z'), '2026-12-28');
});

test('folders that were already there are closed to other users', () => {
  const dataDir = join(root, 'loose');
  mkdirSync(join(dataDir, 'gsc'), { recursive: true });
  for (const d of [dataDir, join(dataDir, 'gsc')]) chmodSync(d, 0o755);
  saveSnapshot(snap('2026-12-27T20:00:00Z'), { dataDir });
  for (const d of [dataDir, join(dataDir, 'gsc')]) assert.equal(statSync(d).mode & 0o777, 0o700, d);
  assert.notEqual(statSync(root).mode & 0o777, 0, 'nothing above the data folder is touched');
});

test('two sites on one host get two keys; a client slug is used as it is', () => {
  const key = (url) => clientKey({ url, host: new URL(url).host });
  assert.equal(key('https://example.com/'), 'example.com');
  assert.equal(key('https://example.com/a/'), 'example.com_a');
  assert.equal(key('https://example.com/a'), key('https://example.com/a/index.html'));
  assert.notEqual(key('https://example.com/a/'), key('https://example.com/b/'));
  assert.notEqual(key('https://example.com/a/b/'), key('https://example.com/a_b/'));
  assert.equal(clientKey({ slug: key('https://example.com/a/b/') }), key('https://example.com/a/b/'), 'a key is its own key');
  assert.equal(clientKey({ slug: 'my-client', url: 'https://example.com/a/' }), 'my-client');
});
