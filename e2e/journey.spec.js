import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// Full journey (Task 13): search -> profile switch -> route select -> map
// render, as ONE ordered flow. Network lockdown is asserted in-code: every
// request is intercepted; same-origin continues, OSRM/tiles/fonts are
// fulfilled locally with fixed payloads (zero LIVE external calls), and any
// other external URL is recorded + aborted and fails the final assertion.

const OSRM_FIXED = {
  code: 'Ok',
  routes: [
    {
      geometry: {
        type: 'LineString',
        coordinates: [
          [120.9754, 14.6993],
          [121.0, 14.68],
          [121.0315, 14.6567]
        ]
      }
    }
  ]
};

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

async function dismissDisclaimer(page) {
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
}

async function pick(page, inputId, query) {
  await page.locator(`#${inputId}`).click();
  await page.locator(`#${inputId}`).fill(query);
  await page.locator('.dropdown-option-item', { hasText: query }).first().click();
}

test('full journey: search → profile switch → route select → map renders the route', async ({ page }) => {
  const attemptedExternal = [];
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    const host = new URL(url).host;
    if (host === '127.0.0.1:4173') {
      await route.continue();
    } else if (host.includes('router.project-osrm.org')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(OSRM_FIXED)
      });
    } else if (host.includes('tile.openstreetmap.org')) {
      await route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 });
    } else if (host.includes('fonts.googleapis.com') || host.includes('fonts.gstatic.com')) {
      await route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    } else {
      attemptedExternal.push(url);
      await route.abort();
    }
  });

  // 1. Enter origin + destination; results render (default profile).
  await test.step('search: enter origin + destination, results render', async () => {
    await page.goto('/');
    await dismissDisclaimer(page);
    await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
    await pick(page, 'dest-node-select', 'SM North');
    await expect(page.locator('.route-card').first()).toBeVisible();
    await expect(page.locator('.route-card').first().locator('.fare-value')).toHaveText('₱36.49');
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
