/* NEXT DOOR MANPOWER — service worker
   Network first (so updates show straight away), cached copy when offline.
   On a slow site connection we fall back to the cached copy after a few seconds
   (the network answer still refreshes the cache for next time).
   Bump CACHE whenever the file list changes so old caches get cleared. */
const CACHE = 'ndm-v2';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'sample-data.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-192.png', 'icons/maskable-512.png',
  'icons/apple-touch-icon.png', 'icons/favicon-32.png'];
const SLOW_MS = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const cacheable = url.origin === location.origin || url.hostname === 'cdnjs.cloudflare.com';
  if (!cacheable) return;
  const network = fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  });
  const cached = () => caches.match(e.request, { ignoreSearch: true })
    .then((r) => r || (e.request.mode === 'navigate' ? caches.match('index.html') : undefined));
  e.waitUntil(network.catch(() => {}));
  e.respondWith(new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done && r) { done = true; resolve(r); } };
    const timer = setTimeout(() => cached().then(finish), SLOW_MS);
    network.then((res) => { clearTimeout(timer); finish(res); })
      .catch(() => { clearTimeout(timer); cached().then((r) => { if (r) finish(r); else if (!done) { done = true; resolve(Response.error()); } }); });
  }));
});
