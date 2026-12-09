// Service Worker for trackBus PWA:
// - App shell cache-first / stale-while-revalidate
// - Multi-zoom persistent map tile cache (3,500 tiles across OpenFreeMap / Esri / Google / Carto)
//   with canonical Google mt0..mt3 keys and smart eviction preserving overview zooms (z <= 14)
// - Dedicated font/glyph cache so map labels never compete with tile quota
// - Network-only for live /api/* vehicle positions

const SHELL_CACHE = 'tby-shell-v59';
const TILE_CACHE = 'tby-tiles-v5';
const FONT_CACHE = 'tby-fonts-v1';
const MAX_TILES = 3500;
const TRIM_EVERY_N_WRITES = 40;

const TILE_HOSTS = [
  'tiles.openfreemap.org',
  'server.arcgisonline.com',
  'basemaps.cartocdn.com',
  'mt0.google.com',
  'mt1.google.com',
  'mt2.google.com',
  'mt3.google.com',
];

const FONT_HOSTS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com',
];

let tileWritesSinceTrim = 0;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        cache
          .addAll([
            './',
            './manifest.webmanifest?v=3',
            './apple-touch-icon.png?v=3',
            './icons/icon-192.png?v=3',
            './icons/apple-touch-icon.png',
          ])
          .catch(() => {})
      )
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([SHELL_CACHE, TILE_CACHE, FONT_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

/**
 * Normalizes Google satellite subdomain mirrors (mt0..mt3) to a single canonical URL
 * so the same map tile hits cache 100% of the time instead of 25%.
 */
function canonicalTileKey(url) {
  if (/^mt[0-3]\.google\.com$/i.test(url.hostname)) {
    return `https://mt.google.com${url.pathname}${url.search}`;
  }
  return url.href;
}

/**
 * Extracts zoom level from OpenFreeMap / Esri / Google tile URLs when present.
 * Overview tiles (z <= 14) are preserved preferentially during LRU trim.
 */
function extractZoomFromUrl(urlStr) {
  const qz = /[?&]z=(\d+)/.exec(urlStr);
  if (qz) return Number(qz[1]);
  const esri = /\/tile\/(\d+)\/\d+\/\d+/.exec(urlStr);
  if (esri) return Number(esri[1]);
  const zxy = /\/(\d+)\/\d+\/\d+(?:\.pbf|\.mvt|\.png|\.jpg|\.webp)?/.exec(urlStr);
  if (zxy) return Number(zxy[1]);
  return 99;
}

async function trimTileCache() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length <= MAX_TILES) return;

  const excess = keys.length - MAX_TILES + 120;
  // Evict oldest high-zoom detail tiles first; keep overview zooms (z <= 14) cached longer
  const highZoom = [];
  const lowZoom = [];
  for (const k of keys) {
    const z = extractZoomFromUrl(k.url);
    if (z <= 14) lowZoom.push(k);
    else highZoom.push(k);
  }
  const drop = highZoom.concat(lowZoom).slice(0, excess);
  await Promise.all(drop.map((k) => cache.delete(k)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never cache live transport API
  if (url.pathname.includes('/api/')) return;

  // Permanent font & map-glyph cache (MapLibre demotiles / OpenFreeMap / CartoCDN /fonts/* and Google Fonts)
  const isMapFont =
    (((url.hostname.endsWith('tiles.openfreemap.org') ||
      url.hostname.endsWith('basemaps.cartocdn.com')) &&
      url.pathname.includes('/fonts/')) ||
      (url.hostname.endsWith('demotiles.maplibre.org') &&
        url.pathname.includes('/font/'))) ||
    FONT_HOSTS.some((h) => url.hostname.endsWith(h));

  if (isMapFont) {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const cached = await cache.match(url.href, { ignoreVary: true });
        if (cached) return cached;
        const resp = await fetch(req);
        if (resp.ok || resp.type === 'opaque') {
          cache.put(url.href, resp.clone()).catch(() => {});
        }
        return resp;
      })
    );
    return;
  }

  // OpenFreeMap TileJSON manifest (/planet): stale-while-revalidate so offline startup is instant
  if (url.hostname.endsWith('tiles.openfreemap.org') && url.pathname === '/planet') {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(url.href, { ignoreVary: true });
        const net = fetch(req)
          .then((resp) => {
            if (resp.ok) cache.put(url.href, resp.clone()).catch(() => {});
            return resp;
          })
          .catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  // Multi-zoom map tiles: cache-first with canonical key for instant zero-square revisit
  if (TILE_HOSTS.some((h) => url.hostname.endsWith(h))) {
    const key = canonicalTileKey(url);
    const isEsri = url.hostname.endsWith('server.arcgisonline.com');
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(key, { ignoreVary: true });
        if (cached) return cached;
        try {
          const resp = await fetch(req);
          // Reject Esri's 2521-byte gray "Map data not yet available" placeholder so MapLibre overzooms z18 cleanly
          if (
            isEsri &&
            resp.ok &&
            (resp.headers.get('etag') === '"vvvvvvvvvvvvf"' ||
              resp.headers.get('content-length') === '2521')
          ) {
            return new Response(null, { status: 404, statusText: 'No Tile Data' });
          }
          if (resp.ok || resp.type === 'opaque') {
            cache
              .put(key, resp.clone())
              .then(() => {
                tileWritesSinceTrim += 1;
                if (tileWritesSinceTrim >= TRIM_EVERY_N_WRITES) {
                  tileWritesSinceTrim = 0;
                  return trimTileCache();
                }
              })
              .catch(() => {});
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
