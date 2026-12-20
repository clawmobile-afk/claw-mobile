const CACHE_NAME = 'claw-mobile-shell-v2';
const BASE_URL = new URL('./', self.location.href);
const CORE_FILES = [
  BASE_URL.href,
  new URL('index.html', BASE_URL).href,
  new URL('config.js', BASE_URL).href,
  new URL('account-client.js', BASE_URL).href,
  new URL('manifest.webmanifest', BASE_URL).href,
  new URL('assets/claw-mobile-icon.svg', BASE_URL).href,
  new URL('assets/claw-mobile-monogram.svg', BASE_URL).href,
  new URL('assets/claw-home-hero.jpg', BASE_URL).href,
  new URL('assets/claw-cat-default.png', BASE_URL).href,
  new URL('assets/claw-dog-default.jpeg', BASE_URL).href,
  new URL('assets/claw-rodent-default.png', BASE_URL).href,
  new URL('assets/claw-pet-defaults.webp', BASE_URL).href,
  new URL('guide-banner.png', BASE_URL).href
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(CORE_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('claw-mobile-') && key !== CACHE_NAME).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.endsWith('/config.js')) {
    event.respondWith(fetch(request).then(response => {
      if (response && response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(async () => (await caches.match(request)) || Response.error()));
    return;
  }

  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(fetch(request).then(response => {
      if (response && response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    }).catch(async () => (await caches.match(request)) || (await caches.match(new URL('index.html', BASE_URL).href))));
    return;
  }

  event.respondWith(caches.match(request).then(cached => {
    if (cached) return cached;
    return fetch(request).then(response => {
      if (response && response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    });
  }));
});