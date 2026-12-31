import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-14 slice 7: the production build really runs from the service worker
// cache with the network gone. External hosts stay mocked by the shared
// lockdown, so "offline" is the only variable: the shell, the dataset and
// the lazy map chunk must come from the precache, search must still compute
// locally, and the map must degrade to straight lines and say so.

async function dismissDisclaimer(page) {
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
}

async function pick(page, inputId, query) {
  await page.locator(`#${inputId}`).click();
  await page.locator(`#${inputId}`).fill(query);
  await page.locator('.dropdown-option-item', { hasText: query }).first().click();
}

test('offline reload: worker serves shell + dataset, search and straight-line map still work', async ({ page, context }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  // The lockdown fulfils mocked hosts without touching the network, so the
  // flags below are flipped right before going offline to stand in for
  // "these hosts are unreachable" (same mechanism map-interactions.spec.js
  // uses); Playwright's offline mode covers everything else.
  const flags = { osrmFail: false, tileFail: false };
  const attemptedExternal = await installNetworkLockdown(page, flags);

  await page.goto('/');
  await dismissDisclaimer(page);
  await expect(page.locator('#start-node-select')).toBeVisible();

  // 0. The manifest is served and parses (install metadata, token colours).
  const manifest = await page.evaluate(async () => {
    const response = await fetch('/manifest.webmanifest');
    return { status: response.status, body: await response.json() };
  });
  expect(manifest.status).toBe(200);
  expect(manifest.body.name).toBe('Saan Punta — Commute Route Finder & Fare Calculator');
  expect(manifest.body.short_name).toBe('Saan Punta');
  expect(manifest.body.display).toBe('standalone');
  expect(manifest.body.lang).toBe('en');
  expect(manifest.body.start_url).toBe('/');
  expect(manifest.body.scope).toBe('/');
  expect(manifest.body.theme_color).toBe('#020617');
  expect(manifest.body.background_color).toBe('#020617');
  expect(manifest.body.icons).toEqual([
    { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
  ]);

  // 1. The worker installed from the production build and is active.
  //    Bounded poll (not `navigator.serviceWorker.ready`, which never
  //    settles if registration silently failed) so a broken worker fails
  //    with a named state instead of a 60s test timeout.
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          navigator.serviceWorker
            .getRegistration()
            .then((registration) => registration?.active?.state ?? null)
        ),
      { timeout: 15000 }
    )
    .toBe('activated');
  const scope = await page.evaluate(() =>
    navigator.serviceWorker.getRegistration().then((registration) => registration?.scope ?? '')
  );
  expect(new URL(scope).pathname).toBe('/');

  // 2. It cached this build: exactly one versioned cache, named after the
  //    version in the sw.js this preview serves (read over HTTP from the
  //    same origin, so the assertion is about the served build rather than
  //    whatever `dist/` holds at assertion time), holding the shell, the
  //    dataset and the hashed JS/CSS.
  const swResponse = await page.request.get('/sw.js');
  expect(swResponse.status()).toBe(200);
  const builtVersion = /const VERSION = "([0-9a-f]{12})"/.exec(await swResponse.text())?.[1];
  expect(builtVersion).toBeTruthy();
  const cacheKeys = await page.evaluate(() => caches.keys());
  expect(cacheKeys).toEqual([`saan-punta-${builtVersion}`]);
  const cachedPaths = await page.evaluate(async (cacheName) => {
    const cache = await caches.open(cacheName);
    return (await cache.keys()).map((request) => new URL(request.url).pathname);
  }, cacheKeys[0]);
  expect(cachedPaths).toContain('/index.html');
  expect(cachedPaths).toContain('/manifest.webmanifest');
  expect(cachedPaths).toContain('/favicon.svg');
  expect(cachedPaths).toContain('/assets/dataset.json');
  expect(cachedPaths.some((path) => /^\/assets\/index-.*\.js$/.test(path))).toBe(true);
  expect(cachedPaths.some((path) => /^\/assets\/index-.*\.css$/.test(path))).toBe(true);
  expect(cachedPaths.some((path) => /^\/assets\/RouteMap-.*\.js$/.test(path))).toBe(true);
  // The cache must equal the precache list the served worker declares, not a
  // subset: a file dropped from the build list is exactly the regression the
  // `.some()` checks above would miss.
  const declaredPrecache = /const PRECACHE = (\[[^\]]*\]);/.exec(await swResponse.text())?.[1];
  expect(declaredPrecache).toBeTruthy();
  expect([...cachedPaths].sort()).toEqual([...JSON.parse(declaredPrecache)].sort());
  expect(cachedPaths).not.toContain('/sw.js');

  // 3. A first-time visitor's storage: no prefilled pair, no road-geometry
  //    trace cache, so the offline search below is a real cold start.
  await page.evaluate(() => localStorage.clear());

  // 3b. Stamp the cached shell. If the offline reload were served by the
  //     network instead of this cache, the stamp would be missing, so the
  //     reload assertion below proves cache provenance and not just that the
  //     worker handled the navigation.
  const CACHE_STAMP = 'offline-cache-proof';
  await page.evaluate(async ({ cacheName, stamp }) => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match('/index.html');
    const headers = new Headers(cached.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    const html = (await cached.text()).replace('</head>', `<!-- ${stamp} --></head>`);
    await cache.put('/index.html', new Response(html, { headers }));
  }, { cacheName: cacheKeys[0], stamp: CACHE_STAMP });

  // 4. Network gone: the reload must come from the stamped cached shell.
  flags.osrmFail = true;
  flags.tileFail = true;
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  // A same-origin URL the worker does not precache must fail at the network,
  // so the reload below cannot have been served by a still-reachable server.
  const uncachedProbe = await page.evaluate(async () => {
    try {
      await fetch('/offline-probe-not-cached.txt', { cache: 'no-store' });
      return 'reached-network';
    } catch {
      return 'blocked';
    }
  });
  expect(uncachedProbe).toBe('blocked');
  const reloaded = await page.reload();
  expect(reloaded?.fromServiceWorker()).toBe(true);
  expect(await page.evaluate(() => document.documentElement.outerHTML)).toContain(CACHE_STAMP);
  await dismissDisclaimer(page);

  const banner = page.locator('.offline-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Search, fares and saved trips still work');
  expect(await page.evaluate(() => document.getElementById('offline-status')?.textContent ?? '')).not.toContain(
    'Back online'
  );

  // 5. The dataset came from the cache (the app left its loading state) and
  //    a fresh A→B search computes routes from the local engine.
  await expect(page.locator('#start-node-select')).toBeVisible();
  await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
  await pick(page, 'dest-node-select', 'SM North');
  await expect(page.locator('.route-card').first()).toBeVisible();
  await expect(page.locator('.route-card').first().locator('.fare-value')).toHaveText('₱36.50');

  // 6. Cross-origin road routing and tiles cannot resolve offline: the map
  //    says so, drops broken tiles and keeps the coordinate schematic with
  //    the straight-line fallback.
  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Map tiles unavailable');
  await expect(notice).toContainText('schematic');
  await expect(notice).toContainText('Road routing unavailable');
  await expect(notice).toContainText('straight lines');
  await expect(page.locator('.map-viewport')).toHaveAttribute('data-map-mode', 'schematic');
  await expect(page.locator('img.map-tile')).toHaveCount(0);
  await expect(page.locator('.map-route-line').first()).toBeVisible();
  await expect(page.locator('.map-photos')).toHaveCount(0);

  // 7. Back online, the banner clears and the (now hidden) live region
  //    announces the reconnect for screen-reader users.
  await context.setOffline(false);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.locator('.offline-banner')).toHaveCount(0);
  await expect
    .poll(
      () => page.evaluate(() => document.getElementById('offline-status')?.textContent ?? ''),
      { timeout: 3000 }
    )
    .toContain('Back online');
  // 8. The lockdown still sees cross-origin traffic with the worker active
  //    (the worker returns early for cross-origin requests, so nothing it
  //    fetches can escape this accounting). A probe host must be recorded
  //    and aborted, not reached.
  const probe = await page.evaluate(async () => {
    try {
      await fetch('https://unmocked.example/probe');
      return 'reached-network';
    } catch {
      return 'blocked';
    }
  });
  expect(probe).toBe('blocked');
  // The exact list names the offender if a future change starts requesting
  // an unmocked host, instead of an opaque length mismatch.
  expect(attemptedExternal.filter((url) => url.includes('unmocked.example'))).toEqual([
    'https://unmocked.example/probe'
  ]);

  expect(pageErrors).toEqual([]);
  expect(attemptedExternal).toEqual(['https://unmocked.example/probe']);
});

test('offline reload reuses the persisted road geometry (existing trace-cache caps)', async ({
  page,
  context
}) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const flags = { osrmFail: false, tileFail: false };
  const attemptedExternal = await installNetworkLockdown(page, flags);

  await page.goto('/');
  await dismissDisclaimer(page);

  // Warm the cache online: one real (mocked) OSRM pass writes road geometry
  // through the app's own trace cache.
  await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
  await pick(page, 'dest-node-select', 'SM North');
  await expect(page.locator('.route-card').first()).toBeVisible();

  const cachedLegs = () =>
    page.evaluate(() => {
      const raw = localStorage.getItem('saan_punta_road_coords_cache');
      if (!raw) return 0;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.entries) ? parsed.entries.length : 0;
    });
  // The trace cache writes through a 300ms debounce, so the first non-zero
  // read can still be growing. Wait for the count to hold still before
  // treating it as the baseline the offline visit must reproduce.
  await expect.poll(cachedLegs, { timeout: 15000 }).toBeGreaterThan(0);
  const settled = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const read = () => {
          const raw = localStorage.getItem('saan_punta_road_coords_cache');
          const parsed = raw ? JSON.parse(raw) : null;
          return Array.isArray(parsed?.entries) ? parsed.entries.length : 0;
        };
        let last = read();
        let stableFor = 0;
        const tick = () => {
          const now = read();
          if (now !== last) {
            last = now;
            stableFor = 0;
            return setTimeout(tick, 150);
          }
          stableFor += 150;
          if (stableFor < 800) return setTimeout(tick, 150);
          resolve(now);
        };
        setTimeout(tick, 150);
      })
  );
  const legsOnline = settled;

  await expect
    .poll(
      () =>
        page.evaluate(() =>
          navigator.serviceWorker
            .getRegistration()
            .then((registration) => registration?.active?.state ?? null)
        ),
      { timeout: 15000 }
    )
    .toBe('activated');

  // Keep the geometry, drop the saved pair so the offline visit has to run
  // the search again (and would have to refetch OSRM without the cache).
  await page.evaluate(() => {
    const trace = localStorage.getItem('saan_punta_road_coords_cache');
    localStorage.clear();
    if (trace) localStorage.setItem('saan_punta_road_coords_cache', trace);
  });

  // Baseline the mocked-host counters here, after the online warm pass and
  // its debounced cache writes have fully settled: everything counted from
  // this point on happens during the offline reload.
  const osrmOnline = attemptedExternal.osrm;
  const tilesOnline = attemptedExternal.tiles;

  flags.osrmFail = true;
  flags.tileFail = true;
  await context.setOffline(true);
  const reloaded = await page.reload();
  expect(reloaded?.fromServiceWorker()).toBe(true);
  await dismissDisclaimer(page);
  await expect(page.locator('.offline-banner')).toBeVisible();

  await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
  await pick(page, 'dest-node-select', 'SM North');
  await expect(page.locator('.route-card').first()).toBeVisible();

  // Tiles still fail, but routing was served from the trace cache, so the
  // map must not claim the straight-line fallback, and no geometry was lost.
  const notice = page.locator('.map-notice');
  await expect(notice).toContainText('Map tiles unavailable');
  // The notice can gain the OSRM clause after the tile clause appears, so an
  // instant `not.toContainText` could pass before the failing state arrived.
  // Wait for the drawing itself to settle, then assert the whole notice is
  // still tile-only.
  await expect(page.locator('.map-route-line').first()).toBeVisible();
  await expect(notice).toHaveText(/^(?!.*Road routing unavailable).*tiles unavailable.*$/is);
  await expect(notice).not.toContainText('Road routing unavailable');

  // The trace cache is written through a debounce, so an immediate read could
  // see the pre-search value whether or not geometry was produced. Wait for
  // it to reach the online baseline (it must not shrink) and stay there.
  await expect.poll(cachedLegs, { timeout: 15000 }).toBe(legsOnline);

  expect(pageErrors).toEqual([]);
  // Unmocked hosts only: the mocked tile and OSRM hosts are aborted without
  // being recorded there, so an empty list would not prove OSRM was spared.
  // The counters do: no OSRM request may happen after the offline reload,
  // because the geometry came from the trace cache. Tiles are still tried and
  // still fail, which is what makes the notice above meaningful.
  expect(attemptedExternal).toEqual([]);
  expect(attemptedExternal.osrm).toBe(osrmOnline);
  expect(attemptedExternal.tiles).toBeGreaterThan(tilesOnline);
});
