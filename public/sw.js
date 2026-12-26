// Makes ALAQSYBA installable and explains itself when the computer it runs on is off.
// Your documents, lessons and answers are never stored here: only the notice page is cached.
const CACHE = 'alaqsyba-1';
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/offline.html', '/icons/icon-192.png'])).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then((r) => [502, 503, 504].includes(r.status) ? caches.match('/offline.html') : r).catch(() => caches.match('/offline.html')));
  else if (new URL(e.request.url).pathname === '/icons/icon-192.png') e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});
