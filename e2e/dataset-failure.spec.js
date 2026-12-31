import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-15 slice 2: the dataset load-failure surface (App's gave-up branch) had
// no end-to-end coverage. The loading placeholder and the error card are the
// two states every cold visit passes through, and a broken fetch used to be
// invisible: search would simply never become available.
//
// PR-16 changed what "a failure" costs: the fetch now retries automatically,
// so a card that recovers on its own is success, not failure, and this spec
// has to pin the state that survives the retry budget instead. Every dataset
// request during the first document fails, so the alert is reached only after
// 1 + 3 attempts; the "Reload page" button then has to recover for real - its
// second document is the only one allowed to reach the network. That is a
// stronger claim than the old single-shot setup, not a weaker one.

/** @type {string[][]} */
let attemptedExternalSets = [];

test.beforeEach(() => {
  // Reset per test: a second test in this file must not inherit the first
  // one's recorded hosts (every other spec resets in beforeEach too).
  attemptedExternalSets = [];
});

test.afterEach(() => {
  for (const attempted of attemptedExternalSets) {
    expect(attempted).toEqual([]);
  }
});

test('an exhausted dataset fetch shows the alert and the reload button recovers the app', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  attemptedExternalSets.push(await installNetworkLockdown(page));

  // Fail every dataset request until the reload is requested, then let it
  // through: the reload has to be a real recovery, not another attempt taken
  // by the retrying fetch. The flag is read per request, so the first document
  // can never see the recovery the button unlocks.
  let recoveryAllowed = false;
  const datasetRequests = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const isDataset =
      url.pathname === '/assets/dataset.json' &&
      new Set(['127.0.0.1', 'localhost', '[::1]']).has(url.hostname);
    if (!isDataset) {
      await route.fallback();
      return;
    }
    datasetRequests.push(url.pathname);
    if (!recoveryAllowed) {
      await route.fulfill({ status: 503, contentType: 'text/plain', body: 'unavailable' });
      return;
    }
    await route.continue();
  });

  await page.goto('/');

  // The compliance modal opens over the alert state too (it is not gated on
  // the dataset), so it has to be acknowledged before the card is clickable.
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 5000 });

  const alert = page.locator('.status-placeholder[role="alert"]');
  await expect(alert).toBeVisible({ timeout: 15000 });
  await expect(alert).toContainText("Couldn't load route data");
  await expect(alert).toContainText('search is unavailable');
  // Reached by spending the budget, not by the first failure: 1 + 3 retries.
  expect(datasetRequests).toHaveLength(4);
  // The companion panel says the same thing instead of leaving an empty map.
  await expect(page.getByRole('heading', { name: 'Map unavailable' })).toBeVisible();
  // Load-failure is not the offline state: it must not claim the offline strip.
  await expect(page.locator('.offline-banner')).toHaveCount(0);
  // No search surface is reachable behind the alert.
  await expect(page.locator('#start-node-select')).toHaveCount(0);

  await page.getByRole('button', { name: 'Reload page' }).click();
  recoveryAllowed = true;

  // Recovered: the real app, a real search, a real priced result.
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
  await expect(page.locator('#start-node-select')).toBeVisible();
  await expect(page.locator('.status-placeholder[role="alert"]')).toHaveCount(0);
  await page.locator('#start-node-select').click();
  await page.locator('#start-node-select').fill('Pamantasan ng Lungsod ng Valenzuela');
  await page.locator('.dropdown-option-item').first().click();
  await page.locator('#dest-node-select').click();
  await page.locator('#dest-node-select').fill('SM North');
  await page.locator('.dropdown-option-item').first().click();
  await expect(page.locator('.route-card').first()).toBeVisible();

  // A 503 is a handled failure, not a crash: no uncaught error either side.
  expect(pageErrors).toEqual([]);
});
