/* ============================================================================
 * KasToko — Service Worker (Network-First for Static Assets)
 * - Update dari GitHub Pages langsung masuk saat perangkat online.
 * - JANGAN PERNAH meng-cache request ke script.google.com / API backend.
 * ============================================================================ */

const CACHE_NAME = 'kastoko-static-v6';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

function isBypassHost(url) {
  const host = url.hostname.toLowerCase();
  return (
    host === 'script.google.com' ||
    host === 'script.googleusercontent.com' ||
    host.endsWith('.script.google.com')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Hanya tangani GET
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }

  // Jangan pernah intercept Google Apps Script / non-http(s)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isBypassHost(url)) return;

  // Strategi Network-First untuk aset statis & navigasi
  const isSameOrigin = url.origin === self.location.origin;
  if (!isSameOrigin) {
    // Biarkan CDN / eksternal memakai cache browser normal + fallback jika sudah ter-cache
    event.respondWith(
      fetch(req).catch(() => caches.match(req))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(req, clone).catch(() => {});
          });
        }
        return response;
      })
      .catch(() =>
        caches.match(req).then((cached) => {
          if (cached) return cached;
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return Response.error();
        })
      )
  );
});
