import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-08 mechanism guards: direct-Leaflet popups/lock, disclaimer
// derived-state lifecycle, dropdown keyboard paths, and the reducer's
// selection reset. Same network lockdown as the other specs.

async function pick(page, inputId, query) {
  await page.locator(`#${inputId}`).click();
  await page.locator(`#${inputId}`).fill(query);
  await page.locator('.dropdown-option-item', { hasText: query }).first().click();
}

/** Drags the map to force a fresh tile batch at the same zoom. */
async function dragMap(page) {
  const box = await page.locator('.leaflet-container').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 180, cy + 120, { steps: 10 });
  await page.mouse.up();
}

/** Waits for an OSRM response (settle evidence); swallows timeout when every leg was cached. */
async function waitForOsrmSettle(page) {
  await page
    .waitForResponse((response) => {
      try {
        return new URL(response.url()).hostname === 'router.project-osrm.org';
      } catch {
        return false;
      }
    }, { timeout: 8000 })
    .catch(() => {});
  await page.waitForTimeout(800);
}

async function searchValenzuelaToSmNorth(page) {
  await page.goto('/');
  await page.getByRole('button', { name: /I Understand/ }).click();
  await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
  await pick(page, 'dest-node-select', 'SM North');
  await expect(page.locator('.route-card').first()).toBeVisible();
  await expect
    .poll(() => page.locator('.leaflet-container .leaflet-marker-icon').count(), { timeout: 15000 })
    .toBeGreaterThanOrEqual(2);
}

test('marker popup shows node details and survives a lock toggle', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await searchValenzuelaToSmNorth(page);

  await page.locator('.leaflet-marker-icon').first().click();
  const popup = page.locator('.leaflet-popup-content .map-popup');
  await expect(popup).toBeVisible();
  await expect(popup.locator('.node-popup-title')).toContainText('Pamantasan');
  await expect(popup).toContainText('Starting Point (A)');

  // Locking rerenders RouteMap; the open popup must not be discarded.
  await expect(page.locator('.map-lock-btn')).toContainText('Lock Map');
  await page.locator('.map-lock-btn').click();
  await expect(page.locator('.map-lock-btn')).toContainText('Unlock Map');
  await expect(popup).toBeVisible();
  await page.locator('.map-lock-btn').click();
  await expect(page.locator('.map-lock-btn')).toContainText('Lock Map');

  expect(attemptedExternal).toEqual([]);
});

test('polyline popup shows leg distance and fare', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await searchValenzuelaToSmNorth(page);

  // Dispatch on the SVG path: a center-point click can miss the stroke.
  await page.locator('.leaflet-container svg path').first().dispatchEvent('click');
  const popup = page.locator('.leaflet-popup-content .map-popup');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText(/Leg/);
  await expect(popup).toContainText(/Distance:/);
  await expect(popup).toContainText(/Fare:/);

  expect(attemptedExternal).toEqual([]);
});

test('legend renders all seven modes with the walk swatch dashed', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await searchValenzuelaToSmNorth(page);

  await expect(page.locator('.legend-item')).toHaveCount(7);
  for (const label of ['Jeepney', 'Bus', 'Tricycle', 'Taxi', 'MC Taxi', 'Train', 'Walk']) {
    await expect(page.locator('.map-legend')).toContainText(label);
  }
  await expect(page.locator('.legend-item').last()).toContainText('Walk');
  const walkLine = page.locator('.legend-item').last().locator('.legend-line');
  await expect(walkLine).toHaveClass(/legend-line--dashed/);
  const borderStyle = await walkLine.evaluate((el) => getComputedStyle(el).borderBottomStyle);
  expect(borderStyle).toBe('dashed');
  const walkBg = await walkLine.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(walkBg).toBe('rgba(0, 0, 0, 0)');

  // Swatch colors come from MODE_COLORS: jeepney #3b82f6, tricycle #f97316.
  const jeepLine = page.locator('.legend-item').nth(0).locator('.legend-line');
  await expect(jeepLine).toHaveClass(/legend-line$/);
  expect(await jeepLine.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(59, 130, 246)');
  expect(await jeepLine.evaluate((el) => getComputedStyle(el).borderBottomStyle)).toBe('none');
  const triLine = page.locator('.legend-item').nth(2).locator('.legend-line');
  expect(await triLine.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(249, 115, 22)');

  expect(attemptedExternal).toEqual([]);
});

test('OSRM failure shows the straight-line notice and clears on the next success', async ({ page }) => {
  const flags = { osrmFail: true };
  const attemptedExternal = await installNetworkLockdown(page, flags);
  await searchValenzuelaToSmNorth(page);

  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Road routing unavailable');
  await expect(notice).toContainText('straight lines');
  // Fallback geometry is drawn as a straight 2-point line (one L
  // segment), not the 3-point OSRM mock geometry (two L segments).
  const firstPath = page.locator('.leaflet-container svg path').first();
  await expect(firstPath).toBeVisible();
  const d = await firstPath.getAttribute('d');
  expect((d.match(/L/g) ?? []).length).toBe(1);

  // Next successful fetch (different route selected) clears it; wait
  // for the settle so the assertion is not the transient identity
  // hide, then switch back and assert it stays absent.
  flags.osrmFail = false;
  await page.locator('.route-card').nth(1).locator('.fare-value').dispatchEvent('click');
  await waitForOsrmSettle(page);
  await expect(notice).toHaveCount(0);
  await page.locator('.route-card').nth(0).locator('.fare-value').dispatchEvent('click');
  await waitForOsrmSettle(page);
  await expect(notice).toHaveCount(0);

  // The notice also appears at mobile width. Both routes' legs are
  // cached by now, so clear the persisted cache and reload at mobile
  // width (persisted prefs restore the search) to force a refetch.
  flags.osrmFail = true;
  await page.evaluate(() => localStorage.removeItem('saan_punta_road_coords_cache'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator('.route-card').first()).toBeVisible({ timeout: 15000 });
  await expect
    .poll(() => page.locator('.leaflet-container .leaflet-marker-icon').count(), { timeout: 15000 })
    .toBeGreaterThanOrEqual(2);
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('straight lines');

  expect(attemptedExternal).toEqual([]);
});

test('tile failure shows the map notice, clears on a clean batch, then dismisses', async ({ page }) => {
  const flags = { tileFail: true };
  const attemptedExternal = await installNetworkLockdown(page, flags);
  await searchValenzuelaToSmNorth(page);

  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Some map tiles failed to load');
  await expect(page.locator('.leaflet-container svg path').first()).toBeVisible();

  // A clean tile batch (dragging with tiles succeeding) clears it.
  // Two drags: the first clean batch may only consume the previous
  // errored batch's flag; the second is unambiguously clean.
  flags.tileFail = false;
  await dragMap(page);
  await dragMap(page);
  await expect(notice).toHaveCount(0);

  // Failing again brings it back; dismiss hides it and returns
  // keyboard focus to the lock button.
  flags.tileFail = true;
  await dragMap(page);
  await expect(notice).toBeVisible();
  await page.locator('.map-notice-dismiss').click();
  await expect(notice).toHaveCount(0);
  await expect(page.locator('.map-lock-btn')).toBeFocused();

  expect(attemptedExternal).toEqual([]);
});

test('tile and OSRM failures combine into one notice', async ({ page }) => {
  const flags = { tileFail: true, osrmFail: true };
  const attemptedExternal = await installNetworkLockdown(page, flags);
  await searchValenzuelaToSmNorth(page);

  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Some map tiles failed to load');
  await expect(notice).toContainText('Road routing unavailable');

  expect(attemptedExternal).toEqual([]);
});

test('lock default follows viewport width until the user overrides it', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await searchValenzuelaToSmNorth(page);

  // Desktop default: unlocked, with a 44px touch target.
  await expect(page.locator('.map-lock-btn')).toContainText('Lock Map');
  const lockBox = await page.locator('.map-lock-btn').boundingBox();
  expect(lockBox.height).toBeGreaterThanOrEqual(44);

  // Narrow viewport: default becomes locked.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.map-lock-btn')).toContainText('Unlock Map');

  // Explicit user choice: lock on desktop, then cross breakpoints.
  // The override must survive both moves (mobile default is also
  // locked, so the proof is returning to desktop and staying locked
  // where the viewport default would have unlocked).
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.map-lock-btn')).toContainText('Lock Map');
  await page.locator('.map-lock-btn').click();
  await expect(page.locator('.map-lock-btn')).toContainText('Unlock Map');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.map-lock-btn')).toContainText('Unlock Map');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.map-lock-btn')).toContainText('Unlock Map');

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
