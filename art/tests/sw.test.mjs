import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shellPaths, shellHash, currentVersion, shellFile } from '../scripts/stamp.mjs';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

test('every app-shell file exists', () => {
  const paths = shellPaths();
  assert.ok(paths.includes('/') && !paths.includes('/index.html'));
  for (const p of paths) assert.ok(existsSync(join(PUBLIC, shellFile(p))), p);
  assert.ok(paths.includes('/daily/'), 'the daily page works offline');
});

test('sw.js VERSION matches the shell files (run npm run stamp after changing any)', () => {
  assert.equal(currentVersion(), shellHash());
});

// Shipped text files must not leak where they were built: no home folders, user paths or emails.
test('shipped text files name no machine paths or emails', () => {
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
  const text = walk(PUBLIC).concat(join(PUBLIC, '..', 'netlify.toml')).filter(f => /\.(html|js|mjs|css|json|webmanifest|svg|toml|txt)$/.test(f));
  assert.ok(text.length > 5);
  for (const f of text){
    const s = readFileSync(f, 'utf8');
    // An absolute path, not a relative import such as '../home/x' in painted code.
    assert.doesNotMatch(s, /(?<![\w.])\/home\/|(?<![\w.])\/Users\/|[A-Z]:\\\\Users|\.local\/bin/, f);
    assert.doesNotMatch(s, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, f);
  }
});

// Run sw.js against stand-ins for the worker globals.
function loadWorker(){
  const stores = new Map(), handlers = {};
  const store = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    const match = async (k, o = {}) => (o.ignoreSearch ? [...m].find(([x]) => x.split('?')[0] === k)?.[1] : m.get(k))?.clone();
    return { match, put: async (k, r) => { m.set(k, r); }, addAll: async () => {}, add: async () => {},
      keys: async () => [...m.keys()].map(k => ({ url: 'https://art.example' + k })), delete: async r => m.delete(new URL(r.url).pathname + new URL(r.url).search) };
  };
  const caches = { open: async n => store(n), keys: async () => [...stores.keys()], delete: async n => stores.delete(n) };
  const net = { calls: [], down: false, body: 'net' };
  const fetch = async req => { net.calls.push(new URL(req.url).pathname + new URL(req.url).search); if (net.down) throw new TypeError('offline'); return new Response(net.body, { status: 200 }); };
  const self = { addEventListener: (t, h) => { handlers[t] = h; }, location: { origin: 'https://art.example' }, skipWaiting: () => {}, clients: { claim: async () => {} } };
  new Function('self', 'caches', 'fetch', readFileSync(join(PUBLIC, 'sw.js'), 'utf8'))(self, caches, fetch);
  const get = async (path, mode = 'cors') => {
    let p;
    handlers.fetch({ request: { method: 'GET', url: 'https://art.example' + path, mode }, respondWith: x => { p = x; } });
    return p && (await p).text();
  };
  return { stores, handlers, net, get };
}

test('service worker: a kept day is cache-first by its version, the archive index is network-first', async () => {
  const w = loadWorker();
  assert.equal(await w.get('/data/archive/2026-12-12.json?v=abc1234-10'), 'net');
  w.net.body = 'changed';
  assert.equal(await w.get('/data/archive/2026-12-12.json?v=abc1234-10'), 'net', 'the second visit comes from the cache');
  assert.equal(w.net.calls.filter(p => p.includes('2026-12-12.json')).length, 1);
  await w.get('/data/archive/2026-12-12.webp?v=abc1234-10');
  assert.ok(w.stores.get('hand-watercolour-archive').has('/data/archive/2026-12-12.webp?v=abc1234-10'));

  w.net.body = 'index v1';
  assert.equal(await w.get('/data/archive/index.json'), 'index v1');
  w.net.body = 'index v2';
  assert.equal(await w.get('/data/archive/index.json'), 'index v2', 'fresh from the network');
  w.net.down = true;
  assert.equal(await w.get('/data/archive/index.json'), 'index v2', 'offline: the cached copy');
  assert.equal(await w.get('/data/archive/../x.json'), undefined, 'anything else under archive is left to the browser');
});

test('service worker: each page is its own cached copy, and the archive cache outlives versions', async () => {
  const w = loadWorker();
  const shell = [...w.stores.keys()];
  w.net.body = 'daily page';
  await w.get('/daily/?x=1', 'navigate');
  const cache = [...w.stores.entries()].find(([k]) => k !== 'hand-watercolour-archive')[1];
  assert.ok(cache.has('/daily/') && !cache.has('/'), 'the daily page is cached under /daily/');
  w.stores.set('hand-watercolour-archive', new Map([['/data/archive/2026-12-12.json', new Response('x')]]));
  w.stores.set('hand-watercolour-old', new Map());
  let done; w.handlers.activate({ waitUntil: p => { done = p; } }); await done;
  assert.ok(w.stores.has('hand-watercolour-archive'));
  assert.ok(!w.stores.has('hand-watercolour-old'));
  assert.equal(shell.length, 0);
});

test('service worker: a day rebuilt with --force is fetched again, and only its newest copy is kept', async () => {
  const w = loadWorker();
  w.net.body = 'built at 00:20';
  assert.equal(await w.get('/data/archive/2026-12-11.json?v=abc1234-10-20261211062000'), 'built at 00:20');
  w.net.body = 'rebuilt the next night';
  assert.equal(await w.get('/data/archive/2026-12-11.json?v=abc1234-99-20261212062000'), 'rebuilt the next night', 'a new version goes to the network');
  const keys = [...w.stores.get('hand-watercolour-archive').keys()].filter(k => k.includes('2026-12-11'));
  assert.deepEqual(keys, ['/data/archive/2026-12-11.json?v=abc1234-99-20261212062000'], 'the older build is dropped');
  w.net.body = 'unversioned';
  assert.equal(await w.get('/data/archive/2026-12-11.json'), 'unversioned', 'without a version: network first');
  w.net.down = true;
  assert.equal(await w.get('/data/archive/2026-12-11.json'), 'unversioned', 'offline: the last copy kept');
});
