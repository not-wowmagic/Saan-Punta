import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-19: the map is now a static, photo-rich route map. This spec covers
// the map's own mechanisms (static tile mosaic + SVG overlay, fallbacks,
// photo strip + attribution, a11y figure) and keeps the non-map guards
// that lived in this file (disclaimer lifecycle, dropdown keyboard paths,
// reducer selection reset) unchanged.

async function pick(page, inputId, query) {
  await page.locator(`#${inputId}`).click();
  await page.locator(`#${inputId}`).fill(query);
  await page.locator('.dropdown-option-item', { hasText: query }).first().click();
}

async function searchValenzuelaToSmNorth(page) {
  await page.goto('/');
  await page.getByRole('button', { name: /I Understand/ }).click();
  await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
  await pick(page, 'dest-node-select', 'SM North');
  await expect(page.locator('.route-card').first()).toBeVisible();
  await expect
    .poll(() => page.locator('.map-marker').count(), { timeout: 15000 })
    .toBeGreaterThanOrEqual(2);
}

test('static map renders tiles, route polyline, markers and attribution for a real search', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await searchValenzuelaToSmNorth(page);

  // Figure + accessible name/description (PR-20 checks a11y later; this
  // pins the semantics now).
  const figure = page.locator('figure.map-figure');
  await expect(figure).toHaveAttribute('aria-labelledby', 'map-caption');
  await expect(page.locator('#map-caption')).toContainText('Route map from Pamantasan ng Lungsod ng Valenzuela');
  await expect(page.locator('#map-caption')).toContainText('SM North');

  // Static tile mosaic: a handful of OSM tiles, each a decorative img with
  // empty alt (the figure carries the description), sized in CSS pixels.
  await expect(page.locator('.map-viewport')).toHaveAttribute('data-map-mode', 'tiles');
  await expect.poll(() => page.locator('img.map-tile').count(), { timeout: 15000 }).toBeGreaterThan(0);
  const tileCount = await page.locator('img.map-tile').count();
  expect(tileCount).toBeLessThanOrEqual(16); // 3x3 mosaic (+1 partial edge per axis): no prefetch storm
  for (let i = 0; i < tileCount; i += 1) {
    await expect(page.locator('img.map-tile').nth(i)).toHaveAttribute('alt', '');
  }
  const firstTile = page.locator('img.map-tile').first();
  const tileBox = await firstTile.boundingBox();
  expect(tileBox).not.toBeNull();
  expect(tileBox.width).toBeGreaterThan(20);

  // Route overlay: OSRM geometry traced as SVG path(s) with mode colors;
  // start A, destination B and any transfer T markers present.
  const routeLines = page.locator('.map-route-line');
  await expect.poll(() => routeLines.count(), { timeout: 15000 }).toBeGreaterThan(0);
  // The first render is the straight-line fallback (1 L); OSRM geometry
  // arrives after the debounced fetch (3 points => 2 L on the first leg),
  // so wait for it rather than racing the fallback frame.
  await expect
    .poll(async () => ((await routeLines.first().getAttribute('d'))?.match(/L/g) ?? []).length, {
      timeout: 15000
    })
    .toBeGreaterThanOrEqual(2);
  const d = await routeLines.first().getAttribute('d');
  expect(d).toMatch(/^M[\d.]+ [\d.]+ L/);
  await expect(page.locator('.map-marker[data-marker-type="start"]')).toHaveCount(1);
  await expect(page.locator('.map-marker[data-marker-type="end"]')).toHaveCount(1);
  await expect(page.locator('.map-marker[data-marker-type="start"] title')).toContainText('Pamantasan');
  await expect(page.locator('.map-marker[data-marker-type="end"] title')).toContainText('SM North');

  // Attribution is visible, linked and carries rel=noopener.
  const attribution = page.locator('.map-attribution');
  await expect(attribution).toBeVisible();
  await expect(attribution).toContainText('© OpenStreetMap contributors');
  const link = attribution.locator('a');
  await expect(link).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

  // No focusable dead controls in the map (lock/zoom/popups are gone by
  // the accepted static-map decision).
  await expect(page.locator('.map-lock-btn')).toHaveCount(0);
  await expect(page.locator('.map-legend')).toHaveCount(0);
  await expect(page.locator('.leaflet-container')).toHaveCount(0);
  const focusableInMap = await page.locator('#saan-punta-map-container').evaluate((root) =>
    root.querySelectorAll('button, [tabindex]:not([tabindex="-1"]), a[href]').length
  );
  // Only the attribution link (and photo links, none in this offline-free
  // search because the Commons fixture returns 2 photos -> check >=1).
  expect(focusableInMap).toBeGreaterThanOrEqual(1);
  const deadControls = await page.locator('.map-viewport button, .map-viewport [tabindex]').count();
  expect(deadControls).toBe(0);

  expect(attemptedExternal).toEqual([]);
});

test('tile failure hides broken images, shows the schematic fallback and a notice', async ({ page }) => {
  const flags = { tileFail: true };
  const attemptedExternal = await installNetworkLockdown(page, flags);
  await searchValenzuelaToSmNorth(page);

  // Broken tiles are never left as broken-image icons: the viewport
  // switches to the schematic mode with a styled background.
  const viewport = page.locator('.map-viewport');
  await expect(viewport).toHaveAttribute('data-map-mode', 'schematic');
  await expect(page.locator('img.map-tile')).toHaveCount(0);
  await expect(page.locator('.map-schematic-bg')).toBeVisible();
  await expect(page.locator('.map-attribution')).toHaveCount(0);

  // Route geometry is still drawn from coordinates in schematic mode.
  await expect(page.locator('.map-route-line').first()).toBeVisible();
  await expect(page.locator('.map-marker[data-marker-type="start"]')).toHaveCount(1);
  await expect(page.locator('.map-marker[data-marker-type="end"]')).toHaveCount(1);

  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Map tiles unavailable');
  await expect(notice).toContainText('schematic');

  // Selecting another route retries tiles (failure is keyed to the route
  // selection), and returning to the previously failed route retries too.
  flags.tileFail = false;
  await page.locator('.route-card').nth(1).locator('.fare-value').dispatchEvent('click');
  await expect.poll(() => page.locator('img.map-tile').count(), { timeout: 15000 }).toBeGreaterThan(0);
  await expect(viewport).toHaveAttribute('data-map-mode', 'tiles');
  await expect(page.locator('.map-notice')).toHaveCount(0);

  await page.locator('.route-card').nth(0).locator('.fare-value').dispatchEvent('click');
  await expect.poll(() => page.locator('img.map-tile').count(), { timeout: 15000 }).toBeGreaterThan(0);
  await expect(viewport).toHaveAttribute('data-map-mode', 'tiles');
  await expect(page.locator('.map-notice')).toHaveCount(0);

  expect(attemptedExternal).toEqual([]);
});

test('OSRM failure shows the straight-line notice and draws straight fallback geometry', async ({ page }) => {
  const flags = { osrmFail: true };
  const attemptedExternal = await installNetworkLockdown(page, flags);
  await searchValenzuelaToSmNorth(page);

  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Road routing unavailable');
  await expect(notice).toContainText('straight lines');
  // Fallback geometry is a straight 2-point line: one M + one L per leg.
  const firstPath = page.locator('.map-route-line').first();
  await expect(firstPath).toBeVisible();
  const d = await firstPath.getAttribute('d');
  expect((d.match(/L/g) ?? []).length).toBe(1);

  // Next successful fetch (different route selected) clears it.
  flags.osrmFail = false;
  await page.locator('.route-card').nth(1).locator('.fare-value').dispatchEvent('click');
  await page.waitForTimeout(900);
  await expect(page.locator('.map-notice')).toHaveCount(0);

  expect(attemptedExternal).toEqual([]);
});

test('tile and OSRM failures combine into one notice', async ({ page }) => {
  const flags = { tileFail: true, osrmFail: true };
  const attemptedExternal = await installNetworkLockdown(page, flags);
  await searchValenzuelaToSmNorth(page);

  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Map tiles unavailable');
  await expect(notice).toContainText('Road routing unavailable');

  expect(attemptedExternal).toEqual([]);
});

test('photo strip renders Commons photos with visible attribution when the API responds', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await searchValenzuelaToSmNorth(page);

  const strip = page.locator('.map-photos');
  await expect(strip).toBeVisible({ timeout: 15000 });
  await expect(strip).toContainText('Nearby photos');
  await expect(strip).toContainText('Wikimedia Commons');

  // Two free photos from the fixture pass; the all-rights-reserved photo,
  // the SVG diagram and the out-of-radius photo are filtered out.
  const cards = page.locator('.map-photo-card');
  await expect(cards).toHaveCount(2);
  await expect(strip).not.toContainText('All rights reserved');
  await expect(strip).not.toContainText('Valenzuela locator map');
  await expect(strip).not.toContainText('Far away photo');

  // Each card links to its Commons file page with rel=noopener noreferrer,
  // has a lazy thumbnail with real alt text, and shows author + license.
  // Nearest-first order: the street scene (37 m) precedes City Hall (48 m).
  const first = cards.first();
  await expect(first).toHaveAttribute('href', /commons\.wikimedia\.org\/wiki\/File:/);
  await expect(first).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(first).toHaveAttribute('target', '_blank');
  const thumb = first.locator('img.map-photo-thumb');
  await expect(thumb).toHaveAttribute('loading', 'lazy');
  await expect(thumb).toHaveAttribute('alt', /Photo near .*Valenzuela street scene/);
  await expect(first.locator('.map-photo-credit')).toContainText('Second Photographer');
  await expect(first.locator('.map-photo-credit')).toContainText('CC0');

  const cityHall = cards.filter({ hasText: 'Example Author' });
  await expect(cityHall).toHaveCount(1);
  await expect(cityHall.locator('img.map-photo-thumb')).toHaveAttribute(
    'alt',
    /Photo near .*Valenzuela City Hall facade/
  );
  await expect(cityHall.locator('.map-photo-credit')).toContainText('CC BY-SA 4.0');

  // No third-party HTML injection: metadata rendered as text (the Artist
  // value contains an <a> tag which must not become a DOM element).
  await expect(strip.locator('a a')).toHaveCount(0);

  expect(attemptedExternal).toEqual([]);
});

test('photo strip hides gracefully when the Commons API fails', async ({ page }) => {
  const flags = { commonsFail: true };
  const attemptedExternal = await installNetworkLockdown(page, flags);
  await searchValenzuelaToSmNorth(page);

  // The map itself still renders fully; the strip simply stays absent.
  await expect(page.locator('.map-viewport')).toBeVisible();
  await expect(page.locator('.map-route-line').first()).toBeVisible();
  await expect.poll(() => attemptedExternal.commons, { timeout: 10000 }).toBeGreaterThan(0);
  await expect(page.locator('.map-photos')).toHaveCount(0);
  await expect(page.locator('.map-notice')).toHaveCount(0);
  await expect(page.locator('[role="alert"]')).toHaveCount(0);

  expect(attemptedExternal).toEqual([]);
});

test('failed photo thumbnails are hidden while card attribution stays visible', async ({ page }) => {
  const flags = { photoImageFail: true };
  const attemptedExternal = await installNetworkLockdown(page, flags);
  await searchValenzuelaToSmNorth(page);

  await expect(page.locator('.map-photo-card')).toHaveCount(2, { timeout: 15000 });
  const thumbs = page.locator('img.map-photo-thumb');
  await expect
    .poll(() => thumbs.evaluateAll((imgs) => imgs.every((img) => /** @type {HTMLImageElement} */ (img).hidden)))
    .toBe(true);
  await expect(thumbs.first()).not.toBeVisible();
  const firstCard = page.locator('.map-photo-card').first();
  await expect(firstCard.locator('.map-photo-place')).toBeVisible();
  await expect(firstCard.locator('.map-photo-credit')).toContainText('Second Photographer');
  await expect(firstCard).toHaveAttribute('href', /commons\.wikimedia\.org\/wiki\/File:/);

  expect(attemptedExternal).toEqual([]);
});

test('photo strip is not requested when offline and the map still renders', async ({ page, context }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await page.goto('/');
  await page.getByRole('button', { name: /I Understand/ }).click();
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
  await pick(page, 'dest-node-select', 'SM North');
  await expect(page.locator('.route-card').first()).toBeVisible();
  await expect.poll(() => page.locator('.map-marker').count(), { timeout: 15000 }).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(900);
  await expect(page.locator('.map-photos')).toHaveCount(0);
  await expect(page.locator('.map-viewport')).toBeVisible();
  await context.setOffline(false);

  expect(attemptedExternal).toEqual([]);
});

test('disclaimer: auto-opens for new users, stays closed after accept, reopens from banner', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);

  await page.goto('/');
  await expect(page.locator('#btn-accept-disclaimer')).toBeVisible();
  await page.locator('#btn-accept-disclaimer').click();
  await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.querySelector('dialog.modal-overlay')?.open))
    .toBe(false);

  await page.reload();
  await expect(page.locator('.disclaimer-footer')).toBeVisible();
  await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.querySelector('dialog.modal-overlay')?.open))
    .toBe(false);

  await page.locator('#btn-reopen-disclaimer').click();
  await expect(page.locator('#btn-accept-disclaimer')).toBeVisible();
  await page.locator('#btn-accept-disclaimer').click();
  await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.querySelector('dialog.modal-overlay')?.open))
    .toBe(false);

  expect(attemptedExternal).toEqual([]);
});

test('dropdown keyboard: Enter selects highlighted, Escape closes and restores label', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await page.goto('/');
  await page.getByRole('button', { name: /I Understand/ }).click();

  await page.locator('#start-node-select').click();
  await page.locator('#start-node-select').fill('Pamantasan');
  await page.keyboard.press('Enter');
  await expect(page.locator('#start-node-select')).toHaveValue(/Pamantasan ng Lungsod ng Valenzuela/);

  await page.locator('#start-node-select').click();
  await page.locator('#start-node-select').fill('SM');
  await page.keyboard.press('Escape');
  await expect(page.locator('.dropdown-options-list')).toHaveCount(0);
  await expect(page.locator('#start-node-select')).toHaveValue(/Pamantasan ng Lungsod ng Valenzuela/);

  expect(attemptedExternal).toEqual([]);
});

test('changing a routing input after selecting a route resets selection to first', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await searchValenzuelaToSmNorth(page);

  const secondCard = page.locator('.route-card').nth(1);
  await secondCard.locator('.fare-value').dispatchEvent('click');
  await expect(secondCard).toHaveClass(/active-route-card/);

  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
  await page.getByRole('button', { name: 'Pinakamadali', exact: true }).click();
  await expect(page.locator('.route-card').first()).toHaveClass(/active-route-card/);
  await expect(secondCard).not.toHaveClass(/active-route-card/);

  expect(attemptedExternal).toEqual([]);
});
