import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-15 slice 2: fare-class preferences were only ever covered through the
// share-link round trip (full-share.spec.js asserts the URL and the pressed
// state). Nothing proved that flipping a fare class actually changes what the
// engine prices - a UI that wrote the param and ignored it would have passed.
// Each case below pins the top-card fare on both sides of the toggle, so the
// assertion is the priced result, not the control.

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

async function openPreferences(page) {
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
}

async function topFare(page) {
  await expect(page.locator('.route-card').first()).toBeVisible();
  return page.locator('.route-card').first().locator('.fare-value').textContent();
}

test('tricycle fare mode re-prices the winning route and is written to the URL', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/?from=plv&to=novaliches_term&profile=recommended');
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
  await openPreferences(page);

  await expect(page.getByRole('button', { name: 'Shared (Regular)', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  // Shared tricycle: ₱10 for the first km + ₱2.50/km, so the same physical
  // route prices at ₱36.00; the negotiated solo rate for that leg is ₱29.00.
  expect(await topFare(page)).toBe('₱36.00');
  await expect(page.locator('.route-card').first()).toContainText('Tricycle');

  await page.getByRole('button', { name: 'Special (Solo)', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Special (Solo)', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page).toHaveURL(/tricycle=special/);
  await expect.poll(() => topFare(page)).toBe('₱29.00');

  // Back to shared: the default is not written to the URL at all.
  await page.getByRole('button', { name: 'Shared (Regular)', exact: true }).click();
  await expect.poll(() => topFare(page)).toBe('₱36.00');
  await expect(page).not.toHaveURL(/tricycle=/);

  expect(pageErrors).toEqual([]);
});

test('bus class re-prices the winning route and is written to the URL', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/?from=plv&to=sm_north&profile=recommended');
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
  await openPreferences(page);

  // Aircon (the default) rides the EDSA Carousel: ₱36.50 door to door.
  await expect(page.getByRole('button', { name: 'Aircon Bus', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect(await topFare(page)).toBe('₱36.50');
  await expect(page.locator('.route-card').first()).toContainText('Bus');

  await page.getByRole('button', { name: 'Ordinary Bus', exact: true }).click();
  await expect(page).toHaveURL(/bus=ordinary/);
  // Ordinary class: ₱15 for the first 5 km + ₱2.49/km = ₱33.25 on the same legs.
  await expect.poll(() => topFare(page)).toBe('₱33.25');

  await page.getByRole('button', { name: 'Aircon Bus', exact: true }).click();
  await expect.poll(() => topFare(page)).toBe('₱36.50');
  await expect(page).not.toHaveURL(/bus=/);

  expect(pageErrors).toEqual([]);
});

test('the discount toggle re-prices the route, syncs the URL and survives a reload', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  // Every existing discount assertion checked a DEEP LINK landed with the
  // checkbox already checked; none clicked it and watched prices move.
  await page.goto('/?from=plv&to=sm_north&profile=recommended');
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
  await openPreferences(page);

  await expect(page.locator('#discount-toggle')).not.toBeChecked();
  expect(await topFare(page)).toBe('₱36.50');
  await expect(page).not.toHaveURL(/discount=/);

  // The checkbox itself is a 0x0 opacity-0 input inside the label (the
  // visible switch is a sibling span), so the label is the real click target.
  const discountLabel = page.locator('.discount-toggle-label');
  await discountLabel.click();
  await expect(page.locator('#discount-toggle')).toBeChecked();
  await expect(page).toHaveURL(/discount=1/);
  // 20% off every discountable leg with 25-centavo rounding: ₱36.50 -> ₱29.00.
  await expect.poll(() => topFare(page)).toBe('₱29.00');

  // Unchecking removes the param rather than writing discount=0.
  await discountLabel.click();
  await expect(page.locator('#discount-toggle')).not.toBeChecked();
  await expect.poll(() => topFare(page)).toBe('₱36.50');
  await expect(page).not.toHaveURL(/discount=/);

  // Checked again, then a reload: the discount is the state the URL describes.
  await discountLabel.click();
  await expect.poll(() => topFare(page)).toBe('₱29.00');
  await page.reload();
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
  await expect(page.locator('#discount-toggle')).toBeChecked();
  expect(await topFare(page)).toBe('₱29.00');

  expect(pageErrors).toEqual([]);
});

test('train ticket type re-prices the winning route and is written to the URL', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  // An LRT-2 direct trip, where the SVC and Single Journey Ticket rates
  // diverge (LRTA 50% discounted matrix: Recto-Cubao ₱11.50 beep / ₱13 SJT).
  await page.goto('/?from=recto&to=cubao&profile=recommended');
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
  await openPreferences(page);

  await expect(page.getByRole('button', { name: 'SVC / Beep Card', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect(await topFare(page)).toBe('₱11.50');

  await page.getByRole('button', { name: 'Single Ticket', exact: true }).click();
  await expect(page).toHaveURL(/train=sjt/);
  await expect.poll(() => topFare(page)).toBe('₱13.00');

  await page.getByRole('button', { name: 'SVC / Beep Card', exact: true }).click();
  await expect.poll(() => topFare(page)).toBe('₱11.50');
  await expect(page).not.toHaveURL(/train=/);

  expect(pageErrors).toEqual([]);
});
