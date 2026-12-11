import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// Collapsed-card badges (Task 12): ETA + walking + transfer text on the
// collapsed card, collapsed ETA equals the expanded per-leg sum, and no
// walk badge on zero-walk routes. Shared network lockdown; no live calls.

/** @type {string[]} */
let attemptedExternal = [];

async function dismissDisclaimer(page) {
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
}

test.beforeEach(async ({ page }) => {
  attemptedExternal = await installNetworkLockdown(page);
});

test.afterEach(() => {
  expect(attemptedExternal).toEqual([]);
});

test('collapsed card shows ETA + walk + transfers; collapsed ETA equals expanded per-leg sum', async ({ page }) => {
  await page.goto('/?from=plv&to=sm_north&profile=pinakamura');
  await dismissDisclaimer(page);

  const card = page.locator('.route-card').first();
  await expect(card).toBeVisible();
  const badges = card.locator('.stat-badge');
  await expect(badges).toContainText(['10.7 km', '1 transfer', 'Walk 1.0 km', '~53 min']);

  // Expanded per-leg ETAs (top card is selected by default): 22 + 17 + 14 = 53.
  const metas = await card.locator('.step-meta').allInnerTexts();
  const perLegMinutes = metas.map((m) => Number(m.match(/~(\d+) min/)?.[1]));
  expect(perLegMinutes).toEqual([22, 17, 14]);
  const expandedSum = perLegMinutes.reduce((a, b) => a + b, 0);
  const collapsedText = await badges.last().innerText();
  expect(collapsedText).toBe(`~${expandedSum} min`);
  // Hard-coded total for this fixed OD (ground truth, not derived from the DOM sum above).
  expect(collapsedText).toBe('~53 min');
});

test('same-line consecutive legs show Direct (no transfer counted)', async ({ page }) => {
  // cubao→ayala under recommended: leg-104 + leg-105, both EDSA Carousel —
  // two legs, one service, zero transfers.
  await page.goto('/?from=cubao&to=ayala');
  await dismissDisclaimer(page);
  const card = page.locator('.route-card').first();
  await expect(card).toBeVisible();
  await expect(card.locator('.stat-badge')).toContainText(['Direct', '~28 min']);
  await expect(card.locator('.stat-badge', { hasText: 'transfer' })).toHaveCount(0);
});

test('zero-walk route shows no walk badge', async ({ page }) => {
  await page.goto('/?from=plv&to=monumento&profile=pinakamura');
  await dismissDisclaimer(page);
  const card = page.locator('.route-card').first();
  await expect(card).toBeVisible();
  await expect(card.locator('.stat-badge')).toContainText(['5.5 km', 'Direct', '~22 min']);
  await expect(card.locator('.stat-badge', { hasText: 'Walk' })).toHaveCount(0);
});

test('badges do not overflow at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?from=plv&to=sm_north&profile=pinakamura');
  await dismissDisclaimer(page);
  const card = page.locator('.route-card').first();
  await expect(card).toBeVisible();
  await expect(card.locator('.stat-badge', { hasText: 'Walk 1.0 km' })).toBeVisible();
  const cardBox = await card.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(cardBox.width).toBeLessThanOrEqual(390);
  for (const badge of await card.locator('.stat-badge').all()) {
    const box = await badge.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
});
