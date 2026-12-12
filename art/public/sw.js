// Offline support for HAND, in watercolour.
// The page, scripts, styles, fonts and icons are one app shell, cached together under VERSION and
// served from that cache, so a page never pairs new HTML with old scripts. VERSION is a hash of
// the shell files, written by `npm run stamp` (the tests fail when it is out of date). A new
// version installs in the background and is used from the next visit.
// The data is fetched fresh when online, and from the cache when offline or slow.
const VERSION = '13bfe22beb86';
const CACHE = 'hand-watercolour-' + VERSION;
const SHELL = [
  '/', '/css/app.css', '/js/app.js', '/js/paint.js', '/js/state.js',
  '/manifest.webmanifest', '/favicon.svg',
  '/fonts/caveat-latin.woff2', '/fonts/inter-tight-latin.woff2', '/fonts/jetbrains-mono-latin.woff2',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png'
];
const DATA = '/data/repo.json';
const SLOW_MS = 3000;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all([c.addAll(SHELL), c.add(DATA).catch(() => {})]))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('hand-watercolour-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Fresh data when the network answers within SLOW_MS; otherwise the cached copy.
async function dataFirst(req){
  const cache = await caches.open(CACHE);
  const net = fetch(req).then(res => { if (res.ok) cache.put(DATA, res.clone()); return res; });
  net.catch(() => {}); // a late failure after the cache has answered is not an error
  const slow = new Promise(r => setTimeout(r, SLOW_MS));
  try {
    const res = await Promise.race([net, slow.then(() => null)]);
    if (res) return res;
    return await cache.match(DATA) || await net;
  } catch (err) {
    const hit = await cache.match(DATA);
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

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === DATA) e.respondWith(dataFirst(req));
  // Every page visit, whatever its query string, is the one cached page.
  else if (req.mode === 'navigate') e.respondWith(shellFirst(req, '/'));
  else if (SHELL.includes(url.pathname)) e.respondWith(shellFirst(req, url.pathname));
});
