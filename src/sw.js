/* Hand-written service worker (PR-14 slice 2), no workbox and no runtime
   dependency. scripts/sw-build.mjs fills the three tokens from the final
   build output before the file is emitted as /sw.js, so the cache name and
   the precache list always describe exactly what shipped (see
   DECISIONS.md "PR-14" for the versioning and update policy).

   This file runs in ServiceWorkerGlobalScope, which the app's DOM-lib
   typecheck does not model (install/activate/fetch are not window events),
   so tsconfig.json excludes it from `tsc`; src/utils/__tests__/
   sw-build-task14.test.js and e2e/offline.spec.js cover it instead.

   Scope is same-origin GET only. Cross-origin requests (OSRM, map tiles)
   are left to the network on purpose: the app's localStorage trace cache is
   the single OSRM cache, and an SW layer would duplicate it while also
   hiding those requests from the e2e network lockdown. */

const VERSION = '__SW_VERSION__';
const BASE = '__SW_BASE__';
const PRECACHE = __SW_PRECACHE__;
const CACHE_NAME = `saan-punta-${VERSION}`;
const SHELL_URL = `${BASE}index.html`;
const DATASET_URL = `${BASE}assets/dataset.json`;

self.addEventListener('install', (event) => {
  // No skipWaiting: this version precaches completely, then waits until no
  // old-version page is open. A running page never swaps assets under
  // itself; the update applies on the next visit.
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('saan-punta-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
});

/**
 * Serves a navigation from the network and falls back to the precached
 * shell when the network is gone. A successful response is NOT written back
 * into the cache: the cached shell must stay the one this version built,
 * otherwise an update could pair new HTML with assets this cache lacks.
 *
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function navigationFirst(request) {
  try {
    return await fetch(request);
  } catch {
    const cached = await caches.match(SHELL_URL, { cacheName: CACHE_NAME });
    if (cached) {
      return cached;
    }
    throw new Error('offline and no cached shell');
  }
}

/**
 * The dataset keeps its versioned path across builds, so it is refreshed
 * network-first (new fares/data ship on the next online load) and read from
 * the cache only when the network fails.
 *
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function datasetFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      try {
        const cache = await caches.open(CACHE_NAME);
        // Same URL-string key as the install precache, for the same Vary
        // reason as cachedFirst. A failed write must not downgrade a
        // successful network response.
        await cache.put(DATASET_URL, response.clone());
      } catch {
        // best effort
      }
    }
    return response;
  } catch {
    const cached = await caches.match(DATASET_URL, { cacheName: CACHE_NAME });
    if (cached) {
      return cached;
    }
    throw new Error('offline and no cached dataset');
  }
}

/**
 * Hashed build assets are immutable per version, so the precache copy is
 * authoritative. Lookup is by URL string, not by the request object: the
 * server sends `Vary: Origin` on its static responses, so a request born
 * with a CORS Origin header (module scripts, cross-origin stylesheets) would
 * never match the entry `cache.addAll` stored without one.
 *
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function cachedFirst(request) {
  const cached = await caches.match(request.url, { cacheName: CACHE_NAME });
  return cached ?? fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(navigationFirst(request));
    return;
  }
  if (url.pathname === DATASET_URL) {
    event.respondWith(datasetFirst(request));
    return;
  }
  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(cachedFirst(request));
  }
});
