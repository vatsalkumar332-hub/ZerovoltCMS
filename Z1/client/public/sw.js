// Zerovolt driver PWA service worker.
// Goals: make the app installable, give an offline shell, and NEVER interfere with
// the API, the CMS, the pay page, or OCPP — those always go straight to the network.
const CACHE = 'zerovolt-v1';
const APP_SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only handle same-origin GETs.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Bypass everything that must be live: API, CMS, pay page, OCPP socket.
  if (/^\/(api|cms|pay|ocpp)(\/|$)/.test(url.pathname)) return;

  // App navigations → network-first (always get the freshest deploy), fall back to
  // the cached shell when offline so the app still opens.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/')));
    return;
  }

  // Static assets (hashed JS/CSS/icons) → cache-first for speed and offline.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
    })
  );
});
