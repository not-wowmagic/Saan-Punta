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
  // Fallback geometry is still drawn while the notice is up.
  await expect(page.locator('.leaflet-container svg path').first()).toBeVisible();

  // Next successful fetch (different route selected) clears it.
  flags.osrmFail = false;
  await page.locator('.route-card').nth(1).locator('.fare-value').dispatchEvent('click');
  await expect(notice).toHaveCount(0);

  expect(attemptedExternal).toEqual([]);
});

test('tile failure shows the map notice, dismisses, and keeps geometry', async ({ page }) => {
  const flags = { tileFail: true };
  const attemptedExternal = await installNetworkLockdown(page, flags);
  await searchValenzuelaToSmNorth(page);

  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Map tiles failed to load');
  await expect(page.locator('.leaflet-container svg path').first()).toBeVisible();

  await page.locator('.map-notice-dismiss').click();
  await expect(notice).toHaveCount(0);

  expect(attemptedExternal).toEqual([]);
});

test('lock default follows viewport width until the user overrides it', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await searchValenzuelaToSmNorth(page);

  // Desktop default: unlocked.
  await expect(page.locator('.map-lock-btn')).toContainText('Lock Map');
  await expect(page.locator('.map-lock-btn')).toHaveAttribute('aria-pressed', 'false');

  // Narrow viewport: default becomes locked.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.map-lock-btn')).toContainText('Unlock Map');
  await expect(page.locator('.map-lock-btn')).toHaveAttribute('aria-pressed', 'true');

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
  await expect(page.locator('#btn-accept-disclaimer')).toHaveCount(0);

  await page.reload();
  await expect(page.locator('.disclaimer-footer')).toBeVisible();
  await expect(page.locator('#btn-accept-disclaimer')).toHaveCount(0);

  await page.locator('#btn-reopen-disclaimer').click();
  await expect(page.locator('#btn-accept-disclaimer')).toBeVisible();
  await page.locator('#btn-accept-disclaimer').click();
  await expect(page.locator('#btn-accept-disclaimer')).toHaveCount(0);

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
