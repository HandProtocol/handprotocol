// Offline support for HAND, in watercolour.
// The page, scripts, styles, fonts and icons are one app shell, cached together under VERSION and
// served from that cache, so a page never pairs new HTML with old scripts. VERSION is a hash of
// the shell files, written by `npm run stamp` (the tests fail when it is out of date). A new
// version installs in the background and is used from the next visit.
// The data is fetched fresh when online, and from the cache when offline or slow. The daily
// pieces' index is network-first too. A day's snapshot and thumbnail can be rebuilt (the nightly
// job rebuilds the day that just ended), so the pages ask for them with the index entry's version
// in the query string (days.js snapshotPath): a versioned file is cache-first, kept under that
// version in its own cache that outlives app versions, and an older version of the same day is
// dropped when a newer one comes in. A day asked for without a version is network-first.
const VERSION = 'cab36ac7669b';
const CACHE = 'hand-watercolour-' + VERSION;
const SHELL = [
  '/', '/daily/', '/css/app.css', '/js/app.js', '/js/paint.js', '/js/state.js', '/js/layout.js', '/js/days.js', '/js/daily.js', '/js/progress.js', '/js/focus.js', '/js/timelapse.js',
  '/manifest.webmanifest', '/favicon.svg',
  '/fonts/caveat-latin.woff2', '/fonts/inter-tight-latin.woff2', '/fonts/jetbrains-mono-latin.woff2',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png'
];
const DATA = '/data/repo.json';
const INDEX = '/data/archive/index.json';
const ARCHIVE = 'hand-watercolour-archive';
const DAY_FILE = /^\/data\/archive\/\d{4}-\d{2}-\d{2}\.(json|webp)$/;
const SLOW_MS = 3000;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all([c.addAll(SHELL), c.add(DATA).catch(() => {})]))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('hand-watercolour-') && k !== CACHE && k !== ARCHIVE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Fresh data when the network answers within SLOW_MS; otherwise the cached copy.
async function dataFirst(req, key = DATA){
  const cache = await caches.open(CACHE);
  const net = fetch(req).then(res => { if (res.ok) cache.put(key, res.clone()); return res; });
  net.catch(() => {}); // a late failure after the cache has answered is not an error
  const slow = new Promise(r => setTimeout(r, SLOW_MS));
  try {
    const res = await Promise.race([net, slow.then(() => null)]);
    if (res) return res;
    return await cache.match(key) || await net;
  } catch (err) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  }
}

// The shell: from the versioned cache; anything missing comes from the network.
async function shellFirst(req, key){
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && SHELL.includes(key)) cache.put(key, res.clone());
  return res;
}

// A kept day. With a version (?v=): from the archive cache once fetched under that version.
// Without one: the network first, the last copy kept when offline.
async function dayFirst(req, url){
  const cache = await caches.open(ARCHIVE);
  const v = url.searchParams.get('v');
  const key = v ? `${url.pathname}?v=${encodeURIComponent(v)}` : url.pathname;
  if (v){
    const hit = await cache.match(key);
    if (hit) return hit;
  }
  try {
    const res = await fetch(req);
    if (res.ok){
      // One copy per day: drop the other versions of this file before keeping this one.
      const old = (await cache.keys()).filter(r => { const u = new URL(r.url); return u.pathname === url.pathname && u.pathname + u.search !== key; });
      await Promise.all(old.map(r => cache.delete(r)));
      await cache.put(key, res.clone());
    }
    return res;
  } catch (err) {
    const hit = await cache.match(url.pathname, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

const page = path => path === '/daily' || path.startsWith('/daily/') ? '/daily/' : '/';

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === DATA) e.respondWith(dataFirst(req));
  else if (url.pathname === INDEX) e.respondWith(dataFirst(req, INDEX));
  else if (DAY_FILE.test(url.pathname)) e.respondWith(dayFirst(req, url));
  // Every visit to a page, whatever its query string, is that page's one cached copy.
  else if (req.mode === 'navigate') e.respondWith(shellFirst(req, page(url.pathname)));
  else if (SHELL.includes(url.pathname)) e.respondWith(shellFirst(req, url.pathname));
});
