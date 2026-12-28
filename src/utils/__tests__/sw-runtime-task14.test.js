import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildServiceWorker } from '../../../scripts/sw-build.mjs';

// PR-14 slice 2: the worker's three fetch strategies and its cache cleanup
// run only in ServiceWorkerGlobalScope, so `tsc` excludes src/sw.js and the
// e2e happy path would be the only coverage. This loads the real worker
// source through the build (real tokens, real precache) into a stubbed
// scope, so the branches the e2e never reaches - a 5xx navigation, an HTML
// error page served at the dataset's URL, activate's cleanup - are tested.
const SOURCE = readFileSync(join(process.cwd(), 'src', 'sw.js'), 'utf8');
const ORIGIN = 'https://saan.test';
const BASE = '/';
const PRECACHE = ['/index.html', '/assets/dataset.json', '/assets/index-abc.js'];
const DATASET_URL = '/assets/dataset.json';

/** Cache keys are absolute, the way CacheStorage stores them. */
const absolute = (key) => new URL(String(key), ORIGIN).href;

/**
 * A request as the worker sees it. Playwright/Node cannot build a
 * `mode: 'navigate'` Request, and the worker only reads url/method/mode and
 * hands the request to a stubbed fetch, so a plain object is faithful here.
 *
 * @param {string} url
 * @param {{method?: string, mode?: string}} [init]
 */
function request(url, init = {}) {
  return { url: absolute(url), method: init.method ?? 'GET', mode: init.mode ?? 'cors' };
}

/** @param {string} body @param {string} type @returns {Response} */
function response(body, type) {
  return new Response(body, { status: 200, headers: { 'content-type': type } });
}

/**
 * Minimal ServiceWorkerGlobalScope: recording event listeners, an in-memory
 * Cache Storage with the operations the worker uses, and a `fetch` each test
 * replaces.
 */
function makeScope() {
  /** @type {Map<string, (event: any) => void>} */
  const listeners = new Map();
  /** @type {Map<string, Map<string, Response>>} */
  const caches = new Map();
  const state = { fetch: () => Promise.reject(new Error('no fetch stubbed')) };

  /** @param {string} name */
  const open = (name) => {
    if (!caches.has(name)) caches.set(name, new Map());
    return caches.get(name);
  };

  /** @param {string} name @returns {object} A Cache over the map. */
  const cacheObject = (name) => {
    const entries = open(name);
    return {
      put: (key, value) => {
        entries.set(absolute(key), value.clone());
        return Promise.resolve();
      },
      addAll: (keys) =>
        Promise.all(
          keys.map(async (key) => {
            const fetched = await state.fetch(request(key));
            entries.set(absolute(key), fetched.clone());
          })
        ),
      keys: () => Promise.resolve([...entries.keys()].map((url) => ({ url }))),
      match: (key) => Promise.resolve(entries.get(absolute(key))?.clone())
    };
  };

  const scope = {
    location: { origin: ORIGIN },
    addEventListener: (type, handler) => listeners.set(type, handler),
    fetch: (...args) => state.fetch(...args),
    caches: {
      open: (name) => Promise.resolve(cacheObject(name)),
      keys: () => Promise.resolve([...caches.keys()]),
      delete: (name) => Promise.resolve(caches.delete(name)),
      match: (key, options = {}) => {
        if (options.cacheName) return cacheObject(options.cacheName).match(key);
        for (const name of caches.keys()) {
          const hit = caches.get(name).get(absolute(key));
          if (hit) return Promise.resolve(hit.clone());
        }
        return Promise.resolve(undefined);
      }
    }
  };

  /** Seeds a cache entry directly, for tests that start from a warm cache. */
  const seed = (name, key, value) => {
    open(name).set(absolute(key), value.clone());
  };

  /** Runs the worker's `fetch` listener; null means nothing was intercepted. */
  const dispatchFetch = async (req) => {
    let responded = null;
    listeners.get('fetch')({
      request: req,
      respondWith: (promise) => {
        responded = promise;
      }
    });
    return responded === null ? null : responded;
  };

  /** Runs a lifecycle listener (install/activate) and awaits its work. */
  const dispatch = (type) => {
    let work = null;
    listeners.get(type)({
      waitUntil: (promise) => {
        work = promise;
      }
    });
    return work;
  };

  return { scope, state, caches, seed, dispatch, dispatchFetch, listeners };
}

/** Loads the built worker into a fresh stubbed scope. */
function loadWorker() {
  const { version, source } = buildServiceWorker({
    source: SOURCE,
    base: BASE,
    precache: PRECACHE,
    versionSeed: [{ path: 'index.html', bytes: Buffer.from('<html></html>') }],
    datasetUrl: DATASET_URL
  });
  const harness = makeScope();
  // The source is authored for ServiceWorkerGlobalScope, where `self`,
  // `caches` and `fetch` are globals; pass the stubs in explicitly.
  const run = new Function('self', 'caches', 'fetch', source);
  run(harness.scope, harness.scope.caches, harness.scope.fetch);
  return { ...harness, version, cacheName: `saan-punta-${version}` };
}

let worker;

beforeEach(() => {
  worker = loadWorker();
});

describe('worker install', () => {
  it('precaches the build list into the versioned cache', async () => {
    expect(worker.caches.has(worker.cacheName)).toBe(false);
    worker.state.fetch = (req) => Promise.resolve(response(`body of ${req.url}`, 'text/plain'));

    await worker.dispatch('install');

    expect([...worker.caches.keys()]).toEqual([worker.cacheName]);
    expect([...worker.caches.get(worker.cacheName).keys()]).toEqual(PRECACHE.map(absolute));
  });
});

describe('worker activate', () => {
  it('deletes every other versioned cache and keeps its own', async () => {
    worker.caches.set('saan-punta-old', new Map());
    worker.caches.set('unrelated-cache', new Map());

    await worker.dispatch('activate');

    expect([...worker.caches.keys()].sort()).toEqual(['unrelated-cache']);
  });
});

describe('worker fetch: navigations', () => {
  it('serves the network response when the network succeeds', async () => {
    worker.state.fetch = () => Promise.resolve(response('<html>fresh</html>', 'text/html'));

    const served = await worker.dispatchFetch(request('/some/page', { mode: 'navigate' }));

    expect(await served.text()).toBe('<html>fresh</html>');
    // Not written back: the cached shell must stay the one this version built.
    expect(worker.caches.has(worker.cacheName)).toBe(false);
  });

  it('falls back to the cached shell when the network is gone', async () => {
    worker.seed(worker.cacheName, '/index.html', response('<html>cached</html>', 'text/html'));
    worker.state.fetch = () => Promise.reject(new TypeError('offline'));

    const served = await worker.dispatchFetch(request('/', { mode: 'navigate' }));

    expect(await served.text()).toBe('<html>cached</html>');
  });

  it('falls back to the cached shell on a 5xx instead of serving an error page', async () => {
    worker.seed(worker.cacheName, '/index.html', response('<html>cached</html>', 'text/html'));
    worker.state.fetch = () => Promise.resolve(new Response('boom', { status: 503 }));

    const served = await worker.dispatchFetch(request('/', { mode: 'navigate' }));

    expect(await served.text()).toBe('<html>cached</html>');
  });

  it('still returns the failed network response when there is no cached shell', async () => {
    worker.state.fetch = () => Promise.resolve(new Response('boom', { status: 503 }));

    const served = await worker.dispatchFetch(request('/', { mode: 'navigate' }));

    expect(served.status).toBe(503);
  });
});

describe('worker fetch: dataset', () => {
  it('serves fresh JSON from the network and refreshes the cached copy', async () => {
    worker.seed(worker.cacheName, DATASET_URL, response('{"v":1}', 'application/json'));
    worker.state.fetch = () => Promise.resolve(response('{"v":2}', 'application/json'));

    const served = await worker.dispatchFetch(request(DATASET_URL));

    expect(await served.text()).toBe('{"v":2}');
    expect(await worker.caches.get(worker.cacheName).get(absolute(DATASET_URL)).text()).toBe('{"v":2}');
  });

  it('serves the cached dataset when the network is gone', async () => {
    worker.seed(worker.cacheName, DATASET_URL, response('{"v":1}', 'application/json'));
    worker.state.fetch = () => Promise.reject(new TypeError('offline'));

    const served = await worker.dispatchFetch(request(DATASET_URL));

    expect(await served.text()).toBe('{"v":1}');
  });

  it('does not let an HTML error page replace the cached dataset', async () => {
    worker.seed(worker.cacheName, DATASET_URL, response('{"v":1}', 'application/json'));
    worker.state.fetch = () => Promise.resolve(response('<html>portal</html>', 'text/html'));

    const served = await worker.dispatchFetch(request(DATASET_URL));

    expect(await served.text()).toBe('{"v":1}');
    expect(await worker.caches.get(worker.cacheName).get(absolute(DATASET_URL)).text()).toBe('{"v":1}');
  });

  it('returns the uncacheable response when nothing is cached', async () => {
    worker.state.fetch = () => Promise.resolve(response('<html>portal</html>', 'text/html'));

    const served = await worker.dispatchFetch(request(DATASET_URL));

    expect(await served.text()).toBe('<html>portal</html>');
  });
});

describe('worker fetch: hashed assets', () => {
  it('serves the precached copy without touching the network', async () => {
    worker.seed(worker.cacheName, '/assets/index-abc.js', response('cached', 'text/javascript'));
    worker.state.fetch = () => Promise.reject(new Error('network must not be used'));

    // A module-script request carries an Origin header in a real browser; the
    // lookup is by URL string so the server's `Vary: Origin` cannot miss.
    const served = await worker.dispatchFetch(request('/assets/index-abc.js'));

    expect(await served.text()).toBe('cached');
  });

  it('falls back to the network for a precached path with no cached entry', async () => {
    // An empty cache: cachedFirst must not swallow the request.
    worker.state.fetch = () => Promise.resolve(response('fresh', 'text/javascript'));

    const served = await worker.dispatchFetch(request('/assets/index-abc.js'));

    expect(await served.text()).toBe('fresh');
  });

  it('leaves a path outside the precache list entirely to the network', async () => {
    worker.state.fetch = () => Promise.resolve(response('fresh', 'text/javascript'));

    expect(await worker.dispatchFetch(request('/assets/other-def.js'))).toBeNull();
  });

  it('does not intercept non-GET requests', async () => {
    worker.state.fetch = () => Promise.resolve(response('x', 'text/plain'));

    expect(await worker.dispatchFetch(request('/assets/index-abc.js', { method: 'POST' }))).toBeNull();
  });

  it('does not intercept cross-origin requests', async () => {
    worker.state.fetch = () => Promise.resolve(response('x', 'text/plain'));

    const external = {
      url: 'https://router.project-osrm.org/route/v1/driving/1,2;3,4',
      method: 'GET',
      mode: 'cors'
    };

    expect(await worker.dispatchFetch(external)).toBeNull();
  });

  it('lets an unlisted same-origin request reach the network untouched', async () => {
    worker.state.fetch = () => Promise.resolve(response('x', 'text/plain'));

    expect(await worker.dispatchFetch(request('/robots.txt'))).toBeNull();
  });
});
