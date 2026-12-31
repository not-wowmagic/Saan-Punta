import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-12 slice 10: one end-to-end proof of the exposed engine surface.
// caps filter and restore, the full share link restores fare prefs + caps +
// the selected route in a brand-new context, and legacy links still decode to
// defaults. Network is fully mocked by the shared helper.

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

async function dismissDisclaimer(page) {
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
}

async function openPreferences(page) {
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
}

const SEARCH = '/?from=plv&to=monumento&profile=pinakamadali';

test('caps filter/clear and the full share link restores prefs, caps and selection; legacy links keep defaults', async ({ page, browser }) => {
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await expect(page.locator('.route-card-radio').first()).toBeVisible();
  const unfiltered = await page.locator('.route-card-radio').count();

  // --- Caps filter, clear restores -------------------------------------
  await openPreferences(page);
  await page.locator('#max-fare-input').fill('50');
  await expect.poll(async () => page.locator('.route-card-radio').count()).toBeLessThan(unfiltered);
  await page.getByRole('button', { name: 'Clear maximum fare limit' }).click();
  await expect.poll(async () => page.locator('.route-card-radio').count()).toBe(unfiltered);

  // --- Configure the full share state ----------------------------------
  await page.getByRole('button', { name: 'Special (Solo)', exact: true }).click();
  await page.getByRole('button', { name: 'Ordinary Bus', exact: true }).click();
  await page.getByRole('button', { name: 'Single Ticket', exact: true }).click();
  await page.locator('#max-fare-input').fill('50');
  await page.locator('#max-walk-input').fill('0.5');
  await page.getByRole('group', { name: 'Modes to avoid:' }).getByRole('button', { name: 'Taxi', exact: true }).click();
  await expect(page).toHaveURL(/budget=50/);
  await expect(page).toHaveURL(/walk=0.5/);
  await expect(page.locator('.route-card-radio').first()).toBeVisible();
  await page.locator('.route-card-radio').nth(1).click();
  await expect(page.locator('.route-card-radio').nth(1)).toHaveAttribute('aria-checked', 'true');

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(page.url()).origin
  });
  await page.getByRole('button', { name: 'Copy share link' }).click();
  await expect(page.locator('.share-link-btn')).toContainText('Link copied!');
  const shareUrl = await page.evaluate(() => navigator.clipboard.readText());
  expect(shareUrl).toContain('budget=50');
  expect(shareUrl).toContain('walk=0.5');
  expect(shareUrl).toContain('tricycle=special');
  expect(shareUrl).toContain('bus=ordinary');
  expect(shareUrl).toContain('train=sjt');
  expect(shareUrl).toContain('exclude=taxi');
  expect(shareUrl).toContain('route=');

  // --- Restore in a clean context --------------------------------------
  const sharedContext = await browser.newContext();
  const sharedPage = await sharedContext.newPage();
  attemptedExternalSets.push(await installNetworkLockdown(sharedPage));
  await sharedPage.goto(shareUrl);
  await dismissDisclaimer(sharedPage);
  await expect(sharedPage.locator('.route-card-radio').first()).toBeVisible();
  await openPreferences(sharedPage);
  await expect(sharedPage.getByRole('button', { name: 'Special (Solo)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(sharedPage.getByRole('button', { name: 'Ordinary Bus', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(sharedPage.getByRole('button', { name: 'Single Ticket', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(sharedPage.locator('#max-fare-input')).toHaveValue('50');
  await expect(sharedPage.locator('#max-walk-input')).toHaveValue('0.5');
  await expect(
    sharedPage.getByRole('group', { name: 'Modes to avoid:' }).getByRole('button', { name: 'Taxi', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(sharedPage.locator('.route-card-radio').nth(1)).toHaveAttribute('aria-checked', 'true');
  await sharedContext.close();

  // --- Legacy link: defaults unchanged ---------------------------------
  const legacyContext = await browser.newContext();
  const legacyPage = await legacyContext.newPage();
  attemptedExternalSets.push(await installNetworkLockdown(legacyPage));
  await legacyPage.goto('/?from=plv&to=monumento&profile=pinakamadali&discount=1');
  await dismissDisclaimer(legacyPage);
  await expect(legacyPage.locator('.route-card-radio').first()).toBeVisible();
  await openPreferences(legacyPage);
  await expect(legacyPage.getByRole('button', { name: 'Shared (Regular)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(legacyPage.getByRole('button', { name: 'Aircon Bus', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(legacyPage.getByRole('button', { name: 'SVC / Beep Card', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(legacyPage.locator('#max-fare-input')).toHaveValue('');
  await expect(legacyPage.locator('#max-walk-input')).toHaveValue('');
  await expect(legacyPage.locator('.caps-error')).toHaveCount(0);
  const modeGroup = legacyPage.getByRole('group', { name: 'Modes to avoid:' });
  for (const label of ['Jeepney', 'Public Bus', 'LRT/MRT Train', 'Taxi', 'Motorcycle Taxi', 'Walk', 'Tricycle']) {
    await expect(modeGroup.getByRole('button', { name: label, exact: true })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  }
  await expect(legacyPage.locator('#discount-toggle')).toBeChecked();
  await expect(legacyPage.locator('.route-card-radio').nth(0)).toHaveAttribute('aria-checked', 'true');
  expect(legacyPage.url()).not.toContain('budget=');
  expect(legacyPage.url()).not.toContain('exclude=');
  await legacyContext.close();
});
