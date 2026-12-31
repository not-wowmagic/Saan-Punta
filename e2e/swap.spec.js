import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-15 slice 2: the swap control had no functional coverage at all. Every
// earlier spec touched `.swap-btn` only to measure its 44px target or its
// reduced-motion transition; nothing proved it actually exchanges the
// endpoints. Fares in this dataset are direction-symmetric, so the proof is
// the input values, the URL and a live re-render - not a fare delta.

/** @type {string[][]} */
let attemptedExternalSets = [];

test.beforeEach(async ({ page }) => {
  attemptedExternalSets = [];
  attemptedExternalSets.push(await installNetworkLockdown(page));
});

test.afterEach(() => {
  for (const attempted of attemptedExternalSets) {
    expect(attempted).toEqual([]);
  }
});

const PLV_LABEL = 'Pamantasan ng Lungsod ng Valenzuela (PLV)';
const MONUMENTO_LABEL = 'Monumento (Caloocan)';

test('swap exchanges both endpoints, the URL params, and re-renders the route', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/?from=plv&to=monumento&profile=pinakamadali');
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});

  const start = page.locator('#start-node-select');
  const dest = page.locator('#dest-node-select');
  await expect(start).toHaveValue(PLV_LABEL);
  await expect(dest).toHaveValue(MONUMENTO_LABEL);
  await expect(page.locator('.route-card-radio').first()).toBeVisible();
  const fareBefore = await page.locator('.route-card-radio').first().locator('.fare-value').textContent();
  expect(fareBefore).toBe('₱17.00');
  await expect(page.locator('.route-card-radio').first()).toHaveAttribute('aria-checked', 'true');

  await page.locator('.swap-btn').click();

  // The two inputs really traded values...
  await expect(start).toHaveValue(MONUMENTO_LABEL);
  await expect(dest).toHaveValue(PLV_LABEL);
  // ...the address bar follows (share links stay truthful)...
  await expect(page).toHaveURL(/from=monumento/);
  await expect(page).toHaveURL(/to=plv/);
  expect(page.url()).not.toContain('from=plv');
  // ...and the search re-ran on the new direction rather than going blank.
  await expect(page.locator('.route-card-radio').first()).toBeVisible();
  await expect(page.locator('.route-card-radio').first()).toHaveAttribute('aria-checked', 'true');

  // A reload proves the swapped state is the one the URL describes.
  await page.reload();
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
  await expect(page.locator('#start-node-select')).toHaveValue(MONUMENTO_LABEL);
  await expect(page.locator('#dest-node-select')).toHaveValue(PLV_LABEL);
  await expect(page.locator('.route-card-radio').first()).toBeVisible();

  expect(pageErrors).toEqual([]);
});
