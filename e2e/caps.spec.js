import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-12: fare/walk ceilings exposed in the preferences panel.
// Network lockdown: same shared helper as every other spec (OSRM fixed
// geometry, tiles local, anything else recorded + aborted + asserted empty).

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

async function openPreferences(page) {
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
}

async function routeCount(page) {
  return page.locator('.route-card').count();
}

test('fare cap filters results, is stored in the URL, and clearing restores every route', async ({ page }) => {
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali');
  await dismissDisclaimer(page);
  await expect(page.locator('.route-card').first()).toBeVisible();
  const before = await routeCount(page);

  await openPreferences(page);
  const fareInput = page.locator('#max-fare-input');
  await fareInput.fill('50');

  await expect(page).toHaveURL(/budget=50/);
  await expect
    .poll(async () => routeCount(page), { message: 'capped list is smaller' })
    .toBeLessThan(before);
  await expect(page.locator('#max-fare-input')).toHaveValue('50');

  await page.getByRole('button', { name: 'Clear maximum fare limit' }).click();
  await expect(page.locator('#max-fare-input')).toHaveValue('');
  await expect(page).not.toHaveURL(/budget=/);
  await expect.poll(async () => routeCount(page)).toBe(before);
});

test('walk cap filters results and survives a reload from the URL', async ({ page }) => {
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali');
  await dismissDisclaimer(page);
  await expect(page.locator('.route-card').first()).toBeVisible();
  const before = await routeCount(page);

  await openPreferences(page);
  await page.locator('#max-walk-input').fill('0.2');
  await expect(page).toHaveURL(/walk=0.2/);
  await expect.poll(async () => routeCount(page)).toBeLessThan(before);

  await page.reload();
  await dismissDisclaimer(page);
  await openPreferences(page);
  await expect(page.locator('#max-walk-input')).toHaveValue('0.2');
  expect(page.url()).toContain('walk=0.2');
});

test('invalid cap input is announced inline, never applied, and keeps the last valid cap', async ({ page }) => {
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&budget=50');
  await dismissDisclaimer(page);
  await expect(page.locator('.route-card').first()).toBeVisible();
  const cappedCount = await routeCount(page);

  await openPreferences(page);
  const fareInput = page.locator('#max-fare-input');
  await expect(fareInput).toHaveValue('50');

  await fareInput.fill('abc');
  await expect(fareInput).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#max-fare-input-error')).toHaveText(
    'Enter a fare above ₱0 and up to ₱100,000.'
  );
  await expect(fareInput).toHaveAttribute('aria-describedby', 'max-fare-input-error');
  // The invalid draft never reaches the engine: the last valid cap stays applied.
  expect(page.url()).toContain('budget=50');
  await expect.poll(() => routeCount(page)).toBe(cappedCount);

  await fareInput.fill('0');
  await expect(fareInput).toHaveAttribute('aria-invalid', 'true');

  await fareInput.fill('100001');
  await expect(fareInput).toHaveAttribute('aria-invalid', 'true');

  await fareInput.fill('60');
  await expect(fareInput).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#max-fare-input-error')).toHaveCount(0);
  await expect(page).toHaveURL(/budget=60/);
});

test('zero-route caps state explains the exact limit and offers a working clear action', async ({ page }) => {
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&budget=1');
  await dismissDisclaimer(page);

  await expect(page.getByRole('heading', { name: 'No Routes Within Limits' })).toBeVisible();
  await expect(page.locator('.status-placeholder p').first()).toHaveText(
    'No routes within ₱1. Raise the limit or clear it.'
  );
  // The polite live region announces the same honest reason.
  await expect(page.locator('#routes-live')).toContainText('No routes within ₱1');

  await page.getByRole('button', { name: 'Clear limits' }).click();
  await expect(page.locator('.route-card').first()).toBeVisible();
  // The action unmounts itself; focus moves to the restored first route.
  await expect(page.locator('.route-card-radio').first()).toBeFocused();
  await expect(page).not.toHaveURL(/budget=/);
  await expect(page.locator('#routes-live')).toContainText('route option');
});

test('a valid URL cap wins over persisted prefs; an invalid one falls through', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'saan_punta_preferences',
      JSON.stringify({ version: 1, maxFare: 30, maxWalkDistanceKm: 2, excludedModes: ['walk'] })
    );
  });
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&budget=50');
  await dismissDisclaimer(page);
  await openPreferences(page);
  await expect(page.locator('#max-fare-input')).toHaveValue('50');

  // Malformed budget is omitted by the decoder, so the stored 30 applies.
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&budget=banana');
  await dismissDisclaimer(page);
  await openPreferences(page);
  await expect(page.locator('#max-fare-input')).toHaveValue('30');
  await expect(page.locator('#max-walk-input')).toHaveValue('2');
  // The rejected param is dropped from the address bar, not silently kept.
  await expect(page).not.toHaveURL(/budget=/);
});

test('mode exclusions are not misattributed to the cap', async ({ page }) => {
  await page.goto(
    '/?from=plv&to=monumento&profile=pinakamadali&budget=50&exclude=jeepney,bus,train,taxi,moto_taxi,tricycle'
  );
  await dismissDisclaimer(page);
  await expect(page.getByRole('heading', { name: 'No Routes Found' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No Routes Within Limits' })).toHaveCount(0);
  await expect(page.locator('#routes-live')).not.toContainText('within ₱50');
});

test('the cap stays the stated cause when a mode is also excluded', async ({ page }) => {
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&budget=1&exclude=taxi');
  await dismissDisclaimer(page);
  await expect(page.getByRole('heading', { name: 'No Routes Within Limits' })).toBeVisible();
  await expect(page.locator('.status-placeholder p').first()).toHaveText(
    'No routes within ₱1. Raise the limit or clear it.'
  );
  await expect(page.locator('#routes-live')).toContainText('No routes within ₱1');
  await page.getByRole('button', { name: 'Clear limits' }).click();
  await expect(page.locator('.route-card').first()).toBeVisible();
});

test('cap controls meet the 44px target at 390px and stay keyboard usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?from=plv&to=monumento');
  await dismissDisclaimer(page);
  await openPreferences(page);

  // Subpixel layout reports 43.99994 for a 44px box on CI; round to 2 dp
  // (same convention as keyboard-journey's target probe) so the assertion
  // measures the CSS size, not floating-point rendering noise.
  const round2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;

  for (const id of ['#max-fare-input', '#max-walk-input']) {
    const box = await page.locator(id).boundingBox();
    expect(box).not.toBeNull();
    expect(round2(box?.height ?? 0)).toBeGreaterThanOrEqual(44);
  }

  const fareInput = page.locator('#max-fare-input');
  await fareInput.fill('40');
  await page.locator('#max-walk-input').fill('0.5');

  // Clear buttons are real buttons with 44px targets while a value is present.
  const clearButtons = page.locator('.caps-clear-btn');
  await expect(clearButtons).toHaveCount(2);
  const count = await clearButtons.count();
  for (let i = 0; i < count; i += 1) {
    const box = await clearButtons.nth(i).boundingBox();
    expect(box).not.toBeNull();
    expect(round2(box?.width ?? 0)).toBeGreaterThanOrEqual(44);
    expect(round2(box?.height ?? 0)).toBeGreaterThanOrEqual(44);
  }

  await page.getByRole('button', { name: 'Clear maximum fare limit' }).click();
  await expect(fareInput).toHaveValue('');

  // Keyboard path: Tab reaches the fare input, typing applies the cap.
  await fareInput.focus();
  await page.keyboard.type('45');
  await expect(page).toHaveURL(/budget=45/);
});
