/*
  Service worker: keeps a copy of the app on your phone so it opens offline.
  When the app is updated, change VERSION below — phones then fetch the new files
  the next time the app is opened with an internet connection.
*/
const VERSION = '2026-11-29.2';
const CACHE = '90days-' + VERSION;
const FILES = [
  './',
  'index.html',
  'app.css',
  'app.js',
  'manifest.webmanifest',
  'fonts/outfit-latin.woff2',
  'fonts/outfit-latin-ext.woff2',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      // 'reload' skips the browser's own short-term cache so we always store the newest files.
      .then(cache => cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('90days-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  // Opening the app itself → serve the saved copy (works offline).
  // Other files opened directly (like reminders.ics) go to the internet as normal.
  const path = new URL(req.url).pathname;
  if (req.mode === 'navigate' && (path.endsWith('/') || path.endsWith('/index.html'))) {
    event.respondWith(
      caches.match('index.html').then(hit => hit || fetch(req))
    );
    return;
  }
  // Everything else: use the saved copy, fall back to the internet.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req))
  );
});
