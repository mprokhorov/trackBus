// Service Worker for Транспорт BY PWA:
// - App shell cache-first / stale-while-revalidate
// - Map tile cache (OpenFreeMap / Esri / Google / Carto) with LRU cap for instant rendering
// - Network-only for live /api/* vehicle positions

const SHELL_CACHE = 'tby-shell-v15';
const TILE_CACHE = 'tby-tiles-v2';
const MAX_TILES = 800;

const TILE_HOSTS = [
  'tiles.openfreemap.org',
  'server.arcgisonline.com',
  'basemaps.cartocdn.com',
  'mt0.google.com',
  'mt1.google.com',
  'mt2.google.com',
  'mt3.google.com',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        cache
          .addAll([
            './',
            './manifest.webmanifest?v=2',
            './apple-touch-icon.png',
            './icons/icon-192.png',
            './icons/apple-touch-icon.png',
          ])
          .catch(() => {})
      )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== TILE_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

async function trimTileCache() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length > MAX_TILES) {
    const drop = keys.slice(0, keys.length - MAX_TILES);
    await Promise.all(drop.map((k) => cache.delete(k)));
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never cache live API
  if (url.pathname.includes('/api/')) return;

  // Cache map tiles aggressively for zero-flicker pan/zoom
  if (TILE_HOSTS.some((h) => url.hostname.endsWith(h))) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const resp = await fetch(req);
          if (resp.ok || resp.type === 'opaque') {
            cache.put(req, resp.clone()).then(trimTileCache).catch(() => {});
          }
          return resp;
        } catch (err) {
          if (cached) return cached;
          throw err;
        }
      })
    );
    return;
  }

  // Same-origin navigation (index.html): network-first so new deployments apply immediately
  if (url.origin === self.location.origin && req.mode === 'navigate') {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        try {
          const resp = await fetch(req);
          if (resp.ok) cache.put(req, resp.clone()).catch(() => {});
          return resp;
        } catch {
          const cached = (await cache.match(req)) || (await caches.match('./'));
          return cached || new Response('Нет подключения к сети', { status: 503 });
        }
      })
    );
    return;
  }

  // Same-origin static assets: stale-while-revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(SHELL_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((resp) => {
            if (resp.ok) cache.put(req, resp.clone()).catch(() => {});
            return resp;
          })
          .catch(() => cached || new Response('', { status: 503 }));
        return cached || networkPromise;
      })
    );
  }
});
