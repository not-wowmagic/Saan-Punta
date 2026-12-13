import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-12 slice 9: per-mode excludes in the preferences panel, persisted and
// share-encoded, with an honest all-excluded empty state.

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

const SEARCH = '/?from=plv&to=monumento&profile=pinakamadali';
const MODE_LABELS = ['Jeepney', 'Public Bus', 'LRT/MRT Train', 'Taxi', 'Motorcycle Taxi', 'Walk', 'Tricycle'];

test('excluding a mode filters routes, is exposed as aria-pressed, and persists', async ({ page }) => {
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await expect(page.locator('.route-card').first()).toBeVisible();
  const before = await page.locator('.route-card').count();
  expect(await page.locator('.route-card .mode-taxi').count()).toBeGreaterThan(0);

  await openPreferences(page);
  const group = page.getByRole('group', { name: 'Modes to avoid:' });
  await expect(group).toBeVisible();
  const taxi = group.getByRole('button', { name: 'Taxi', exact: true });
  await expect(taxi).toHaveAttribute('aria-pressed', 'false');
  await taxi.click();
  await expect(taxi).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/exclude=taxi/);
  await expect.poll(async () => page.locator('.route-card').count()).toBeLessThan(before);
  expect(await page.locator('.route-card .mode-taxi').count()).toBe(0);

  // Persistence is proven without the URL param: navigate to the clean search
  // URL and let stored preferences hydrate the exclusion.
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem('saan_punta_preferences') ?? '{}').excludedModes)
    )
    .toEqual(['taxi']);
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await openPreferences(page);
  await expect(
    page.getByRole('group', { name: 'Modes to avoid:' }).getByRole('button', { name: 'Taxi', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  expect(page.url()).not.toContain('exclude=');
});

test('all modes excluded shows the specific empty state and re-enable restores routes', async ({ page }) => {
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await openPreferences(page);
  const group = page.getByRole('group', { name: 'Modes to avoid:' });
  for (const label of MODE_LABELS) {
    await group.getByRole('button', { name: label, exact: true }).click();
  }
  for (const label of MODE_LABELS) {
    await expect(group.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }

  await expect(page.getByRole('heading', { name: 'All Modes Excluded' })).toBeVisible();
  await expect(page.locator('.status-placeholder p').first()).toHaveText(
    'Every transport mode is excluded, so no route can be built. Re-enable the modes you can use.'
  );
  await expect(page.locator('#routes-live')).toContainText('Every transport mode is excluded');
  await expect(page.locator('.route-card')).toHaveCount(0);

  await page.getByRole('button', { name: 'Re-enable all modes' }).click();
  await expect(page.locator('.route-card').first()).toBeVisible();
  for (const label of MODE_LABELS) {
    await expect(
      page.getByRole('group', { name: 'Modes to avoid:' }).getByRole('button', { name: label, exact: true })
    ).toHaveAttribute('aria-pressed', 'false');
  }
  await expect(page).not.toHaveURL(/exclude=/);
});

test('profile exclusions count toward the all-modes empty state', async ({ page }) => {
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await openPreferences(page);
  await page.getByRole('button', { name: 'No Taxi / No Moto-Taxi', exact: true }).click();
  const group = page.getByRole('group', { name: 'Modes to avoid:' });
  for (const label of ['Jeepney', 'Public Bus', 'LRT/MRT Train', 'Walk', 'Tricycle']) {
    await group.getByRole('button', { name: label, exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'All Modes Excluded' })).toBeVisible();
  await expect(page.locator('.route-card')).toHaveCount(0);
  // The effective state is honest: profile modes are pressed AND disabled.
  await expect(group.getByRole('button', { name: 'Taxi', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(group.getByRole('button', { name: 'Taxi', exact: true })).toBeDisabled();
});

test('the profile note is honest about exclusions the profile already applies', async ({ page }) => {
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await openPreferences(page);
  await expect(page.locator('.pref-note')).toHaveCount(0);

  await page.getByRole('button', { name: 'No Taxi / No Moto-Taxi', exact: true }).click();
  await expect(page.locator('.pref-note')).toHaveText(
    'Profile "No Taxi / No Moto-Taxi" already excludes Taxi, Motorcycle Taxi.'
  );
  // Profile exclusions show up as effective, disabled state; they are not
  // rewritten into the user's persisted list (no exclude= param).
  const group = page.getByRole('group', { name: 'Modes to avoid:' });
  const taxi = group.getByRole('button', { name: 'Taxi', exact: true });
  await expect(taxi).toHaveAttribute('aria-pressed', 'true');
  await expect(taxi).toBeDisabled();
  await expect(group.getByRole('button', { name: 'Motorcycle Taxi', exact: true })).toBeDisabled();
  expect(page.url()).not.toContain('exclude=taxi');
});

test('mode toggles meet the 44px target and are keyboard operable at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await openPreferences(page);
  const group = page.getByRole('group', { name: 'Modes to avoid:' });

  for (const label of MODE_LABELS) {
    const box = await group.getByRole('button', { name: label, exact: true }).boundingBox();
    expect(box).not.toBeNull();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeLessThanOrEqual(390);
  }

  const jeepney = group.getByRole('button', { name: 'Jeepney', exact: true });
  await jeepney.focus();
  await page.keyboard.press('Space');
  await expect(jeepney).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/exclude=jeepney/);
  await page.keyboard.press('Space');
  await expect(jeepney).toHaveAttribute('aria-pressed', 'false');
});
