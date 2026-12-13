import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// Recent searches strip (Task 11): recording on successful search, cap 5,
// move-to-front on re-search, one-tap re-run, keyboard activation at 390px.
// Shared network lockdown; no live calls.

/** @type {string[]} */
let attemptedExternal = [];

async function dismissDisclaimer(page) {
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 3000 }).catch(() => {});
}

async function pick(page, inputId, query, { expectRoutes = false } = {}) {
  await page.locator(`#${inputId}`).click();
  await page.locator(`#${inputId}`).fill(query);
  await page.locator('.dropdown-option-item', { hasText: query }).first().click();
  if (expectRoutes) {
    await expect(page.locator('.route-card').first()).toBeVisible({ timeout: 10000 });
  }
}

function chips(page) {
  // One chip wrapper per entry; it holds the re-run button and its own
  // remove button (PR-13 slice 3).
  return page.locator('#recent-searches .search-chip');
}

test.beforeEach(async ({ page }) => {
  attemptedExternal = await installNetworkLockdown(page);
});

test.afterEach(() => {
  expect(attemptedExternal).toEqual([]);
});

test('records completed searches, shows newest first (max 5), one-tap re-run moves entry to front', async ({ page }) => {
  await page.goto('/');
  await dismissDisclaimer(page);
  await expect(page.locator('#recent-searches')).toHaveCount(0);

  await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
  await pick(page, 'dest-node-select', 'Monumento', { expectRoutes: true });
  await expect(chips(page)).toHaveCount(1);
  await expect(chips(page).first()).toContainText('Monumento');

  await pick(page, 'dest-node-select', 'Araneta Center-Cubao', { expectRoutes: true });
  await expect(chips(page)).toHaveCount(2);
  await expect(chips(page).first()).toContainText('Cubao');

  await pick(page, 'dest-node-select', 'Recto Avenue', { expectRoutes: true });
  await expect(chips(page)).toHaveCount(3);
  await expect(chips(page).first()).toContainText('Recto');

  // One-tap re-run of the Monumento entry: routes render and it moves to front.
  await chips(page).filter({ hasText: 'Monumento' }).locator('.search-chip-main').click();
  await expect(page.locator('#dest-node-select')).toHaveAttribute('placeholder', /Monumento/);
  await expect(page.locator('.route-card').first()).toBeVisible();
  await expect(chips(page)).toHaveCount(3);
  await expect(chips(page).first()).toContainText('Monumento');
});

test('seeded list renders at most 5 entries and drops unknown-node pairs', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'saan_punta_recent_searches',
      JSON.stringify({
        version: 1,
        entries: [
          { from: 'plv', to: 'monumento' },
          { from: 'ghost-node', to: 'cubao' },
          { from: 'plv', to: 'cubao' },
          { from: 'plv', to: 'recto' },
          { from: 'plv', to: 'intramuros' },
          { from: 'plv', to: 'sm_north' },
          { from: 'plv', to: 'ortigas' }
        ]
      })
    );
  });
  await page.goto('/');
  await dismissDisclaimer(page);
  await expect(chips(page)).toHaveCount(5);
  await expect(chips(page).first()).toContainText('Monumento');
});

test('keyboard activation at 390px: focused chip re-runs search, main form stays in view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem(
      'saan_punta_recent_searches',
      JSON.stringify({
        version: 1,
        entries: [
          { from: 'plv', to: 'monumento' },
          { from: 'plv', to: 'cubao' }
        ]
      })
    );
  });
  await page.goto('/');
  await dismissDisclaimer(page);

  // Main form is not pushed below the fold at mobile width.
  const startBox = await page.locator('#start-node-select').boundingBox();
  expect(startBox).not.toBeNull();
  expect(startBox.y).toBeLessThan(844);

  const chip = chips(page).first().locator('.search-chip-main');
  await expect(chip).toBeVisible();
  const chipBox = await chip.boundingBox();
  expect(chipBox.height).toBeGreaterThanOrEqual(40);

  await chip.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#dest-node-select')).toHaveAttribute('placeholder', /Monumento/);
  await expect(page.locator('.route-card').first()).toBeVisible();
});

