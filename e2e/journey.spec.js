import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { installNetworkLockdown } from './support/network.js';

// Full journey (Task 13): search -> profile switch -> route select -> map
// render, as ONE ordered flow. Network lockdown comes from the shared
// helper (support/network.js): OSRM/tiles/fonts fulfilled locally (zero
// LIVE external calls), anything else recorded + aborted + asserted empty.

async function dismissDisclaimer(page) {
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
}

async function pick(page, inputId, query) {
  await page.locator(`#${inputId}`).click();
  await page.locator(`#${inputId}`).fill(query);
  await page.locator('.dropdown-option-item', { hasText: query }).first().click();
}

test('full journey: search → profile switch → route select → map renders the route', async ({ page }) => {
  const attemptedExternal = await installNetworkLockdown(page);

  // 1. Enter origin + destination; results render (default profile).
  await test.step('search: enter origin + destination, results render', async () => {
    await page.goto('/');
    await dismissDisclaimer(page);
    await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
    await pick(page, 'dest-node-select', 'SM North');
    await expect(page.locator('.route-card').first()).toBeVisible();
    await expect(page.locator('.route-card').first().locator('.fare-value')).toHaveText('₱36.49');
    // Heading count must truthfully match the rendered cards (PR-08 slice 12).
    const cardCount = await page.locator('.route-card').count();
    await expect(page.locator('.section-title-sm')).toHaveText(`Available Route Options (${cardCount})`);
  });

  // 2. Switch routing profile; active state reflects it and results change
  //    (recommended bus route ₱36.49 → Pinakamadali jeepney route ₱34.60).
  await test.step('profile switch: Pinakamadali active, top fare changes', async () => {
    await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
    await page.getByRole('button', { name: 'Pinakamadali', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pinakamadali', exact: true })).toHaveClass(/active/);
    await expect(page.locator('.route-card').first().locator('.fare-value')).toHaveText('₱34.60');
  });

  // 3. Select a specific (second) route card; selected state + expanded guide.
  await test.step('route select: second card becomes active', async () => {
    const secondCard = page.locator('.route-card').nth(1);
    await expect(secondCard).toBeVisible();
    // The card sits in the sidebar's own scroll container, which defeats
    // Playwright's hit-target check (ancestors report interception even
    // after scrollIntoView). Dispatching click on the fare value bubbles to
    // the same card onClick handler a real pointer click would fire.
    await secondCard.locator('.fare-value').dispatchEvent('click');
    await expect(secondCard).toHaveClass(/active-route-card/);
    await expect(secondCard).toContainText('Step-by-step Commute Guide');
    await expect(page.locator('.route-card').first()).not.toHaveClass(/active-route-card/);
  });

  // 4. Map actually renders the selected route: wait for Leaflet's SVG
  //    polyline paths and marker icons (deterministic signals, no sleeps).
  await test.step('map render: polyline paths and markers present', async () => {
    await expect(page.locator('.leaflet-container')).toBeVisible();
    await expect
      .poll(() => page.locator('.leaflet-container svg path').count(), { timeout: 15000 })
      .toBeGreaterThan(0);
    await expect
      .poll(() => page.locator('.leaflet-container .leaflet-marker-icon').count(), { timeout: 15000 })
      .toBeGreaterThanOrEqual(2);
  });

  fs.mkdirSync('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/journey-map.png', fullPage: true });

  // 5. Zero live external calls were attempted outside the mocked set.
  expect(attemptedExternal).toEqual([]);
});
