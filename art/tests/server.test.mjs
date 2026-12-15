import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { offsetMinutes, utcFor, localFor, cronLine, nightDays } from '../server/schedule.mjs';

const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'server');
const read = f => readFileSync(join(SERVER, f), 'utf8');

test('Austin is UTC-6 in winter and UTC-5 in summer', () => {
  assert.equal(offsetMinutes(new Date('2026-01-15T12:00:00Z')), -360);
  assert.equal(offsetMinutes(new Date('2026-07-15T12:00:00Z')), -300);
  assert.equal(offsetMinutes(new Date('2026-07-15T12:00:00Z'), 'UTC'), 0);
});

test('00:20 in Austin is 06:20 UTC in winter and 05:20 UTC in summer', () => {
  assert.deepEqual(utcFor({ h: 0, m: 20 }, new Date('2026-01-15T12:00:00Z')), { h: 6, m: 20 });
  assert.deepEqual(utcFor({ h: 0, m: 20 }, new Date('2026-07-15T12:00:00Z')), { h: 5, m: 20 });
});

test('the fixed 06:20 UTC run is always just after midnight in Austin', () => {
  assert.deepEqual(localFor({ h: 6, m: 20 }, new Date('2026-01-15T06:20:00Z')), { h: 0, m: 20 });
  assert.deepEqual(localFor({ h: 6, m: 20 }, new Date('2026-07-15T06:20:00Z')), { h: 1, m: 20 });
});

test('a run at 06:20 UTC keeps the Austin day that just ended', () => {
  assert.deepEqual(nightDays(new Date('2026-12-13T06:20:00Z')), { today: '2026-12-13', yesterday: '2026-12-12' });
  assert.deepEqual(nightDays(new Date('2026-07-01T06:20:00Z')), { today: '2026-07-01', yesterday: '2026-06-30' });
  assert.deepEqual(nightDays(new Date('2027-01-01T06:20:00Z')), { today: '2027-01-01', yesterday: '2026-12-31' });
  assert.deepEqual(nightDays(new Date('2028-03-01T06:20:00Z')), { today: '2028-03-01', yesterday: '2028-02-29' });
});

test('the cron sample is the line schedule.mjs computes', () => {
  const line = cronLine('/opt/hand-art/bin/hand-art-nightly');
  assert.equal(line, '20 6 * * * root /opt/hand-art/bin/hand-art-nightly');
  const cron = read('hand-art.cron').split('\n').filter(l => l && !l.startsWith('#') && !l.includes('='));
  assert.deepEqual(cron, [line + ' >> /opt/hand-art/logs/cron.log 2>&1']);
});

test('the three steps each get only what they need', () => {
  const install = read('install.sh');
  const step = name => install.slice(install.indexOf(`--name hand-art-${name}`), install.indexOf('"\\$image" ' + name));
  const fetch = step('fetch'), paint = step('paint'), deploy = step('deploy');
  assert.ok(fetch && paint && deploy, 'three docker runs');
  // Only fetch sees the keys; it gets no env file and no app folder.
  assert.match(fetch, /\/keys ro\)/);
  assert.doesNotMatch(fetch, /env-file|\/work|\/site/);
  for (const s of [paint, deploy]) assert.doesNotMatch(s, /\/keys/, 'no keys outside the fetch step');
  // Paint: not root, private clones read-only (only the public monorepo clone is writable), no token.
  assert.match(paint, /--user "\\\$uid:\\\$uid"/);
  assert.match(paint, /\/repos ro\)/);
  assert.match(paint, /\/sources\/kohsi ro\)/);
  assert.match(paint, /--env-file "\\\$base\/\.env"/);
  assert.doesNotMatch(paint, /deploy\.env/);
  // Deploy: the token file, the built site read-only, no repos.
  assert.match(deploy, /--env-file "\\\$base\/deploy\.env"/);
  assert.match(deploy, /\/site ro\)/);
  assert.doesNotMatch(deploy, /\/repos|\/sources/);
  assert.match(install, /--mount=type=bind/, 'a missing mount source is an error, not a new folder');
  assert.match(install, /flock -n 9/, 'an overlapping run is skipped on the host');
  assert.match(install, /--cpus 2 --memory 3g/);
  assert.doesNotMatch(install, /echo[^\n]*NETLIFY_AUTH_TOKEN=\$|cat "\$base\/(deploy)?\.env"/, 'the token is never printed');
  const docker = read('Dockerfile');
  assert.match(docker, /^FROM mcr\.microsoft\.com\/playwright:v1\.58\.2-noble@sha256:[0-9a-f]{64}$/m, 'the base image is pinned by digest');
  assert.match(docker, /ffmpeg git openssh-client wamerican/);
  assert.match(docker, /npm ci/, 'netlify-cli comes from the lockfile at build time');
  const run = read('run-nightly.sh');
  assert.match(run, /fetch-sources\.mjs/, 'the fetch step runs the baked-in script, not app code');
  assert.match(run, /\^\[0-9a-f\]\{40\}\$/, 'ART_REF must be a full SHA');
  assert.match(run, /--no-build/);
  assert.match(run, /! -type f ! -type d/, 'the deploy refuses links');
  assert.match(run, /set -euo pipefail/);
  assert.doesNotMatch(run, /npx/, 'nothing is downloaded at deploy time');
});

test('the fetch step fetches only bare clones under /repos, with keys under /keys, and nothing runs from their config', async () => {
  const { plan, gitArgs } = await import('../server/fetch-sources.mjs');
  const { fetch, refused } = plan({ sources: [
    { id: 'a', kind: 'git', path: '/repos/a.git', fetch: { sshKey: '/keys/a' } },
    { id: 'pub', kind: 'git', path: '/repos/pub.git', fetch: {} },
    { id: 'mono', kind: 'git', path: '/repos/handprotocol', fetch: {} },
    { id: 'out', kind: 'git', path: '/repos/../etc/x.git', fetch: {} },
    { id: 'key', kind: 'git', path: '/repos/k.git', fetch: { sshKey: '/home/x/.ssh/id' } },
    { id: 'ro', kind: 'git', path: '/sources/kohsi' },
    { id: 'st', kind: 'static', path: '/static/x.json' },
  ] });
  assert.deepEqual(fetch.map(s => s.id), ['a', 'pub']);
  assert.deepEqual(refused, ['mono', 'out', 'key']);
  const args = gitArgs(fetch[0]);
  for (const c of ['core.hooksPath=/dev/null', 'core.fsmonitor=false', 'credential.helper=', 'core.sshCommand=']) assert.ok(args.includes(c), c);
});

// That nothing in server/ names a private repo is checked by tests/leak.test.mjs, which scans every
// committed file of art/ against the private sources config (this file must not list them either).
