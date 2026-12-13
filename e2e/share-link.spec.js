import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// Shareable route URLs (Task 10): deep-link restore, precedence over
// persisted preferences, invalid-param fall-through, and the copy button.
// Network lockdown (shared helper): OSRM fixed geometry, tiles/fonts
// fulfilled locally, anything else recorded + aborted + asserted empty.

/** @type {string[]} */
let attemptedExternal = [];

test.beforeEach(async ({ page }) => {
  attemptedExternal = await installNetworkLockdown(page);
});

test.afterEach(() => {
  expect(attemptedExternal).toEqual([]);
});

async function dismissDisclaimer(page) {
  const agree = page.getByRole('button', { name: /I Understand/ });
  await agree.click({ timeout: 3000 }).catch(() => {});
}

async function openPreferences(page) {
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
}

async function expectRestoredState(page, { origin, destination, profile, discounted }) {
  await expect(page.locator('#route-search-panel')).toBeVisible();
  await expect(page.locator('#start-node-select')).toHaveAttribute('placeholder', new RegExp(origin));
  await expect(page.locator('#dest-node-select')).toHaveAttribute('placeholder', new RegExp(destination));
  await openPreferences(page);
  await expect(page.getByRole('button', { name: profile, exact: true })).toHaveClass(/active/);
  if (discounted) {
    await expect(page.locator('#discount-toggle')).toBeChecked();
  } else {
    await expect(page.locator('#discount-toggle')).not.toBeChecked();
  }
  await expect(page.locator('.route-card').first()).toBeVisible();
}

const SEEDED_PREFS = {
  version: 1,
  startNode: 'cubao',
  destinationNode: 'recto',
  isDiscounted: true,
  tricycleMode: 'shared',
  busPreference: 'aircon',
  trainPreference: 'svc',
  profileId: 'pinakamura'
};

test('deep link restores origin/destination/profile/discount and renders results; reload is stable', async ({ page }) => {
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&discount=1');
  await dismissDisclaimer(page);
  await expectRestoredState(page, {
    origin: 'Pamantasan ng Lungsod ng Valenzuela',
    destination: 'Monumento',
    profile: 'Pinakamadali',
    discounted: true
  });

  await page.reload();
  await expectRestoredState(page, {
    origin: 'Pamantasan ng Lungsod ng Valenzuela',
    destination: 'Monumento',
    profile: 'Pinakamadali',
    discounted: true
  });
});

test('URL params win over persisted preferences', async ({ page }) => {
  await page.addInitScript((prefs) => {
    localStorage.setItem('saan_punta_preferences', JSON.stringify(prefs));
  }, SEEDED_PREFS);
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&discount=1');
  await dismissDisclaimer(page);
  await expectRestoredState(page, {
    origin: 'Pamantasan ng Lungsod ng Valenzuela',
    destination: 'Monumento',
    profile: 'Pinakamadali',
    discounted: true
  });
});

test('invalid URL values fall through to persisted preferences without crashing', async ({ page }) => {
  await page.addInitScript((prefs) => {
    localStorage.setItem('saan_punta_preferences', JSON.stringify(prefs));
  }, SEEDED_PREFS);
  // ghost origin + bogus profile + malformed discount are ignored;
  // the valid destination still applies.
  await page.goto('/?from=ghost-node&to=monumento&profile=bogus&discount=banana');
  await dismissDisclaimer(page);
  await expectRestoredState(page, {
    origin: 'Araneta Center-Cubao',
    destination: 'Monumento',
    profile: 'Pinakamura',
    discounted: true
  });
});

test('no params falls back to persisted preferences', async ({ page }) => {
  await page.addInitScript((prefs) => {
    localStorage.setItem('saan_punta_preferences', JSON.stringify(prefs));
  }, SEEDED_PREFS);
  await page.goto('/');
  await dismissDisclaimer(page);
  await expectRestoredState(page, {
    origin: 'Araneta Center-Cubao',
    destination: 'Recto',
    profile: 'Pinakamura',
    discounted: true
  });
});

test('copy-link button copies the shareable URL (mobile width, no layout break)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&discount=1');
  await dismissDisclaimer(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(page.url()).origin
  });

  // Accessible name is the visible text (PR-11 slice 4: the static
  // aria-label + button aria-live were removed; the outcome is announced
  // by the adjacent polite status instead).
  const copyButton = page.getByRole('button', { name: 'Copy share link' });
  await expect(copyButton).toBeVisible();
  const box = await copyButton.boundingBox();
  expect(box).not.toBeNull();
  expect(box.width).toBeLessThanOrEqual(390);

  await copyButton.click();
  await expect(page.locator('.share-link-btn')).toContainText('Link copied!');
  await expect(page.locator('.share-link-btn + span[role="status"]')).toHaveText('Link copied to clipboard');

  const clipboard = await page.evaluate(async () => {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  });
  expect(clipboard).toContain('from=plv');
  expect(clipboard).toContain('to=monumento');
  expect(clipboard).toContain('profile=pinakamadali');
  expect(clipboard).toContain('discount=1');
});

test('URL syncs on profile change (replaceState): reload keeps the new profile from the URL', async ({ page }) => {
  await page.goto('/?profile=pinakamadali');
  await dismissDisclaimer(page);
  await openPreferences(page);
  await expect(page.getByRole('button', { name: 'Pinakamadali', exact: true })).toHaveClass(/active/);

  await page.getByRole('button', { name: 'Pinakamura', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pinakamura', exact: true })).toHaveClass(/active/);
  await expect(page).toHaveURL(/profile=pinakamura/);

  await page.reload();
  await dismissDisclaimer(page);
  await openPreferences(page);
  await expect(page.getByRole('button', { name: 'Pinakamura', exact: true })).toHaveClass(/active/);
  expect(page.url()).toContain('profile=pinakamura');
});

test('deep link does not overwrite stored preferences on mount; a user change does persist', async ({ page }) => {
  await page.addInitScript((prefs) => {
    localStorage.setItem('saan_punta_preferences', JSON.stringify(prefs));
  }, SEEDED_PREFS);
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&discount=1');
  await dismissDisclaimer(page);
  await expect(page.locator('#start-node-select')).toHaveAttribute('placeholder', /Pamantasan/);

  // Mount alone must not have saved the deep-link values over the seeded prefs.
  const storedOnMount = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('saan_punta_preferences') ?? '{}')
  );
  expect(storedOnMount.profileId).toBe('pinakamura');
  expect(storedOnMount.startNode).toBe('cubao');

  // A user change does persist.
  await openPreferences(page);
  await page.getByRole('button', { name: 'Recommended', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem('saan_punta_preferences') ?? '{}').profileId)
    )
    .toBe('recommended');
});
