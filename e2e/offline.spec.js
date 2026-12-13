import { test, expect } from '@playwright/test';
import fs from 'node:fs';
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
  const registration = await page.evaluate(async () => {
    const ready = await navigator.serviceWorker.ready;
    return { state: ready.active?.state ?? null, scope: ready.scope };
  });
  expect(registration.state).toBe('activated');
  expect(new URL(registration.scope).pathname).toBe('/');

  // 2. It cached this build: exactly one versioned cache, named after the
  //    version in the emitted sw.js, holding the shell, the dataset and the
  //    hashed JS/CSS that actually shipped.
  const swSource = fs.readFileSync('dist/sw.js', 'utf8');
  const builtVersion = /const VERSION = "([0-9a-f]{12})"/.exec(swSource)?.[1];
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

  // 3. A first-time visitor's storage: no prefilled pair, no road-geometry
  //    trace cache, so the offline search below is a real cold start.
  await page.evaluate(() => localStorage.clear());

  // 4. Network gone: the reload must be served by the worker.
  flags.osrmFail = true;
  flags.tileFail = true;
  await context.setOffline(true);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  const reloaded = await page.reload();
  expect(reloaded?.fromServiceWorker()).toBe(true);
  await dismissDisclaimer(page);

  const banner = page.locator('.offline-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Search, fares and saved trips still work');

  // 5. The dataset came from the cache (the app left its loading state) and
  //    a fresh A→B search computes routes from the local engine.
  await expect(page.locator('#start-node-select')).toBeVisible();
  await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
  await pick(page, 'dest-node-select', 'SM North');
  await expect(page.locator('.route-card').first()).toBeVisible();
  await expect(page.locator('.route-card').first().locator('.fare-value')).toHaveText('₱36.49');

  // 6. Cross-origin road routing and tiles cannot resolve offline: the map
  //    says so and keeps the straight-line fallback.
  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Road routing unavailable');
  await expect(notice).toContainText('straight lines');

  // 7. Back online, the banner clears.
  await context.setOffline(false);
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.locator('.offline-banner')).toHaveCount(0);

  expect(pageErrors).toEqual([]);
  expect(attemptedExternal).toEqual([]);
});
