import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-12 slice 7: route= carries the selected route identity (leg signature),
// restores after reload, and never selects anything for an unknown value.

/** @type {string[]} */
let attemptedExternal = [];

test.beforeEach(async ({ page }) => {
  attemptedExternal = await installNetworkLockdown(page);
});

test.afterEach(() => {
  expect(attemptedExternal).toEqual([]);
});

async function dismissDisclaimer(page) {
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
}

const SEARCH = '/?from=plv&to=monumento&profile=pinakamadali';

test('selecting a route writes route= and reload restores the same route', async ({ page }) => {
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  const cards = page.locator('.route-card-radio');
  await expect(cards.first()).toBeVisible();
  await expect(cards.nth(0)).toHaveAttribute('aria-checked', 'true');

  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(page).toHaveURL(/route=/);

  const selectedUrl = page.url();
  await page.reload();
  await dismissDisclaimer(page);
  await expect(page.locator('.route-card-radio').nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.route-card-radio').nth(0)).toHaveAttribute('aria-checked', 'false');
  expect(page.url()).toBe(selectedUrl);
});

test('an unknown route signature leaves the default first route selected', async ({ page }) => {
  await page.goto(`${SEARCH}&route=ghost-leg,other-leg`);
  await dismissDisclaimer(page);
  await expect(page.locator('.route-card-radio').first()).toBeVisible();
  await expect(page.locator('.route-card-radio').nth(0)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.route-card-radio').nth(1)).toHaveAttribute('aria-checked', 'false');
  // A signature that matches nothing is dropped from the address bar.
  await expect(page).not.toHaveURL(/route=/);
});

test('changing an input resets selection and the URL route param with it', async ({ page }) => {
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  const cards = page.locator('.route-card-radio');
  await expect(cards.first()).toBeVisible();
  await cards.nth(2).click();
  await expect(cards.nth(2)).toHaveAttribute('aria-checked', 'true');
  const thirdSignature = new URL(page.url()).searchParams.get('route');
  expect(thirdSignature).toBeTruthy();

  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
  await page.getByRole('button', { name: 'Pinakamura', exact: true }).click();
  await expect(page.locator('.route-card-radio').nth(0)).toHaveAttribute('aria-checked', 'true');
  const afterSignature = new URL(page.url()).searchParams.get('route');
  // The stale third-route signature must not survive, and the param must
  // still describe the newly selected (first) route rather than disappear.
  expect(afterSignature).not.toBeNull();
  expect(afterSignature).not.toBe(thirdSignature);
});
