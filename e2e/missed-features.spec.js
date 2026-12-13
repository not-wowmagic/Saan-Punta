import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-13 missed features: saved trips, recents curation, itinerary copy,
// print media, and use-my-location. Geolocation and clipboard are mocked at
// the platform boundary (Playwright context permissions/fixes, a slow
// provider double) — the app itself never receives fabricated coordinates
// from test code. Shared network lockdown; no live calls.

const PLV = { latitude: 14.6993, longitude: 120.9754 };
const FAR_AWAY = { latitude: 14.95, longitude: 121.15 };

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

async function searchPlvToMonumento(page) {
  await pick(page, 'start-node-select', 'Pamantasan ng Lungsod ng Valenzuela');
  await pick(page, 'dest-node-select', 'Monumento', { expectRoutes: true });
}

function favoriteChips(page) {
  return page.locator('#favorites-row .search-chip');
}

function recentChips(page) {
  return page.locator('#recent-searches .search-chip');
}

function readStorage(page, key) {
  return page.evaluate((storageKey) => window.localStorage.getItem(storageKey), key);
}

test.beforeEach(async ({ page }) => {
  attemptedExternal = await installNetworkLockdown(page);
});

test.afterEach(() => {
  expect(attemptedExternal).toEqual([]);
});

test.describe('saved trips (favorites)', () => {
  test('save, persist across reload, re-run, and unpin', async ({ page }) => {
    await page.goto('/');
    await dismissDisclaimer(page);
    await expect(page.locator('#favorites-row')).toHaveCount(0);

    await searchPlvToMonumento(page);
    const saveToggle = page.getByRole('button', { name: 'Save this trip' });
    await expect(saveToggle).toHaveAttribute('aria-pressed', 'false');
    await saveToggle.click();
    await expect(saveToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(favoriteChips(page)).toHaveCount(1);
    await expect(favoriteChips(page).first()).toContainText('Monumento');
    await expect(page.locator('#search-actions-status')).toHaveText('Saved this trip.');

    const stored = JSON.parse(await readStorage(page, 'saan_punta_favorites'));
    expect(stored.version).toBe(1);
    expect(stored.entries).toEqual([{ from: 'plv', to: 'monumento' }]);

    // Reload: the saved trip is still there and still pressed.
    await page.reload();
    await dismissDisclaimer(page);
    await expect(favoriteChips(page)).toHaveCount(1);
    await expect(saveToggle).toHaveAttribute('aria-pressed', 'true');

    // One tap re-runs the pair.
    await favoriteChips(page).first().locator('.search-chip-main').click();
    await expect(page.locator('#start-node-select')).toHaveAttribute('placeholder', /Pamantasan/);
    await expect(page.locator('#dest-node-select')).toHaveAttribute('placeholder', /Monumento/);
    await expect(page.locator('.route-card').first()).toBeVisible();

    // Explicit unpin removes only that pair and empties storage.
    await page
      .getByRole('button', { name: /Remove saved trip from Pamantasan/ })
      .click();
    await expect(page.locator('#favorites-row')).toHaveCount(0);
    await expect(saveToggle).toHaveAttribute('aria-pressed', 'false');
    expect(JSON.parse(await readStorage(page, 'saan_punta_favorites')).entries).toEqual([]);
  });

  test('a storage write the browser refuses never claims a save', async ({ page }) => {
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key, value) {
        if (key === 'saan_punta_favorites') {
          throw new DOMException('denied', 'QuotaExceededError');
        }
        return original.call(this, key, value);
      };
    });
    await page.goto('/');
    await dismissDisclaimer(page);
    await searchPlvToMonumento(page);

    const saveToggle = page.getByRole('button', { name: 'Save this trip' });
    await saveToggle.click();
    await expect(page.locator('.search-hint')).toHaveText(
      'Could not save this trip: your browser blocked storage.'
    );
    await expect(saveToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#favorites-row')).toHaveCount(0);
  });

  test('the 11th saved trip is refused with an explanation, not silently evicted', async ({ page }) => {
    const seeded = [
      ['plv', 'monumento'],
      ['plv', 'cubao'],
      ['plv', 'recto'],
      ['plv', 'intramuros'],
      ['plv', 'sm_north'],
      ['plv', 'ortigas'],
      ['plv', 'novaliches_term'],
      ['plv', 'sm_fairview'],
      ['plv', 'vgc_term'],
      ['plv', 'malanday_term']
    ].map(([from, to]) => ({ from, to }));
    await page.addInitScript((entries) => {
      localStorage.setItem('saan_punta_favorites', JSON.stringify({ version: 1, entries }));
    }, seeded);
    await page.goto('/');
    await dismissDisclaimer(page);
    await expect(favoriteChips(page)).toHaveCount(10);

    await searchPlvToMonumento(page);
    await page.locator('#start-node-select').click();
    await page.locator('#start-node-select').fill('Valenzuela City Hall');
    await page.locator('.dropdown-option-item', { hasText: 'Valenzuela City Hall' }).first().click();
    await expect(page.locator('.route-card').first()).toBeVisible();

    await page.getByRole('button', { name: 'Save this trip' }).click();
    await expect(page.locator('.search-hint')).toHaveText(
      'Saved trips are full (10). Remove one to save another.'
    );
    await expect(page.locator('#search-actions-status')).toHaveText(
      'Saved trips are full (10). Remove one to save another.'
    );
    await expect(favoriteChips(page)).toHaveCount(10);
    expect(JSON.parse(await readStorage(page, 'saan_punta_favorites')).entries).toHaveLength(10);
  });
});

test.describe('recent searches curation', () => {
  const seeded = {
    version: 1,
    entries: [
      { from: 'plv', to: 'monumento' },
      { from: 'plv', to: 'cubao' },
      { from: 'monumento', to: 'sm_north' }
    ]
  };

  test('per-chip remove drops one entry and persists it', async ({ page }) => {
    await page.addInitScript((payload) => {
      localStorage.setItem('saan_punta_recent_searches', JSON.stringify(payload));
    }, seeded);
    await page.goto('/');
    await dismissDisclaimer(page);
    await expect(recentChips(page)).toHaveCount(3);

    await page
      .getByRole('button', { name: /Remove recent search from Monumento \(Caloocan\) to SM North/ })
      .click();
    await expect(recentChips(page)).toHaveCount(2);
    await expect(page.locator('#search-actions-status')).toHaveText('Removed from recent searches.');
    // Focus lands on the panel, not inside a freshly opened start listbox.
    await expect(page.locator('#start-node-select')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#route-search-panel')).toBeFocused();
    const stored = JSON.parse(await readStorage(page, 'saan_punta_recent_searches'));
    expect(stored.entries).toEqual([
      { from: 'plv', to: 'monumento' },
      { from: 'plv', to: 'cubao' }
    ]);
  });

  test('a refused recents write keeps the chip and says so', async ({ page }) => {
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      localStorage.setItem(
        'saan_punta_recent_searches',
        JSON.stringify({ version: 1, entries: [{ from: 'plv', to: 'cubao' }] })
      );
      Storage.prototype.setItem = function setItem(key, value) {
        if (key === 'saan_punta_recent_searches') {
          throw new DOMException('denied', 'QuotaExceededError');
        }
        return original.call(this, key, value);
      };
    });
    await page.goto('/');
    await dismissDisclaimer(page);
    await expect(recentChips(page)).toHaveCount(1);

    await page.getByRole('button', { name: /Remove recent search from/ }).click();
    await expect(page.locator('.search-hint')).toHaveText(
      'Could not remove this recent search: your browser blocked storage.'
    );
    await expect(recentChips(page)).toHaveCount(1);
    const stored = JSON.parse(await readStorage(page, 'saan_punta_recent_searches'));
    expect(stored.entries).toEqual([{ from: 'plv', to: 'cubao' }]);
  });

  test('Clear all confirms first, then empties the row and its storage', async ({ page }) => {
    await page.addInitScript((payload) => {
      localStorage.setItem('saan_punta_recent_searches', JSON.stringify(payload));
    }, seeded);
    await page.goto('/');
    await dismissDisclaimer(page);

    // Declining the browser confirm keeps every entry.
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(recentChips(page)).toHaveCount(3);

    page.once('dialog', (dialog) => {
      expect(dialog.message()).toBe('Clear all recent searches?');
      dialog.accept();
    });
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(page.locator('#recent-searches')).toHaveCount(0);
    await expect(page.locator('#search-actions-status')).toHaveText('Recent searches cleared.');
    expect(JSON.parse(await readStorage(page, 'saan_punta_recent_searches')).entries).toEqual([]);

    // The clear survives a fresh load (storage, not just component state).
    // A new page in the same context does not re-run this spec's seeding
    // init script, so it observes what the app actually persisted.
    const freshPage = await page.context().newPage();
    const freshExternal = await installNetworkLockdown(freshPage);
    await freshPage.goto('/');
    await dismissDisclaimer(freshPage);
    await expect(freshPage.locator('#recent-searches')).toHaveCount(0);
    expect(freshExternal).toEqual([]);
    await freshPage.close();
  });
});

test.describe('copy itinerary', () => {
  test('writes the human-readable trip to the clipboard and announces it', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await dismissDisclaimer(page);
    await searchPlvToMonumento(page);
    await page.locator('.route-card').first().click();

    const copyButton = page.getByRole('button', { name: 'Copy itinerary' });
    await copyButton.scrollIntoViewIfNeeded();
    await copyButton.click();
    await expect(page.getByRole('button', { name: 'Itinerary copied!' })).toBeVisible();
    await expect(page.locator('#routes-results-list [role="status"]')).toHaveText(
      'Itinerary copied to clipboard'
    );

    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboard).toContain('Saan Punta — commute itinerary');
    expect(clipboard).toContain('Pamantasan ng Lungsod ng Valenzuela (PLV) → Monumento (Caloocan)');
    expect(clipboard).toContain('Fare: ₱');
    expect(clipboard).toContain('1. Jeepney (Malanday - Monumento)');
    expect(clipboard).toContain('Fares are estimates, not official quotes.');
    expect(clipboard).not.toMatch(/https?:\/\//);
  });
});

test.describe('print media', () => {
  test('prints the trip on white paper without the map or controls', async ({ page }, testInfo) => {
    await page.goto('/');
    await dismissDisclaimer(page);
    await searchPlvToMonumento(page);
    await page.locator('.route-card').first().click();

    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.map-panel')).toBeHidden();
    await expect(page.locator('.search-actions')).toBeHidden();
    await expect(page.locator('#recent-searches')).toBeHidden();
    await expect(page.locator('.route-card').first()).toBeVisible();
    await expect(page.locator('.route-card').first()).toContainText('Malanday - Monumento');

    const cardStyle = await page.locator('.route-card').first().evaluate((card) => {
      const style = getComputedStyle(card);
      return { background: style.backgroundColor, text: style.color };
    });
    expect(cardStyle.background).toBe('rgb(255, 255, 255)');
    expect(cardStyle.text).toBe('rgb(17, 17, 17)');

    const shotPath = testInfo.outputPath('pr13-print-1440x900.png');
    await page.screenshot({ path: shotPath, fullPage: true });
    await testInfo.attach('print media', { path: shotPath, contentType: 'image/png' });
  });
});

test.describe('use my location', () => {
  test('granted + near a stop: snaps into the empty start field with the distance', async ({
    page,
    context
  }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(PLV);
    await page.goto('/');
    await dismissDisclaimer(page);

    await page.getByRole('button', { name: 'Use my location' }).click();
    await expect(page.locator('#start-node-select')).toHaveAttribute('placeholder', /Pamantasan/);
    await expect(page.locator('.search-hint')).toHaveText(
      'Closest stop: Pamantasan ng Lungsod ng Valenzuela (PLV), 0 m away. Starting point set.'
    );
    await expect(page.locator('#search-actions-status')).toContainText('Closest stop:');
    // The destination stays empty: only one field is filled per request.
    await expect(page.locator('#dest-node-select')).toHaveAttribute('placeholder', /Search destination/);
  });

  test('shows a disabled loading state while resolving', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(PLV);
    // Slow provider double at the platform boundary (not a fabricated fix).
    await page.addInitScript(() => {
      const original = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (success, error, options) => {
        setTimeout(() => original(success, error, options), 1200);
      };
    });
    await page.goto('/');
    await dismissDisclaimer(page);

    const button = page.getByRole('button', { name: 'Use my location' });
    await button.click();
    const locating = page.getByRole('button', { name: 'Locating…' });
    await expect(locating).toBeDisabled();
    await expect(page.locator('#start-node-select')).toHaveAttribute('placeholder', /Search starting/);
    await expect(locating).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator('#start-node-select')).toHaveAttribute('placeholder', /Pamantasan/);
  });

  test('denied permission says so and fills nothing', async ({ browser }) => {
    const deniedContext = await browser.newContext();
    const deniedPage = await deniedContext.newPage();
    const deniedExternal = await installNetworkLockdown(deniedPage);
    await deniedPage.goto('/');
    await dismissDisclaimer(deniedPage);

    await deniedPage.getByRole('button', { name: 'Use my location' }).click();
    await expect(deniedPage.locator('.search-hint')).toHaveText(
      'Location permission denied. Choose a stop manually.'
    );
    await expect(deniedPage.locator('#search-actions-status')).toHaveText(
      'Location permission denied. Choose a stop manually.'
    );
    await expect(deniedPage.locator('#start-node-select')).toHaveAttribute(
      'placeholder',
      /Search starting/
    );
    await expect(deniedPage.locator('#dest-node-select')).toHaveAttribute('placeholder', /Search destination/);
    expect(deniedExternal).toEqual([]);
    await deniedContext.close();
  });

  test('beyond the snapping radius: names the true nearest stop and fills nothing', async ({
    page,
    context
  }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(FAR_AWAY);
    await page.goto('/');
    await dismissDisclaimer(page);

    await page.getByRole('button', { name: 'Use my location' }).click();
    await expect(page.locator('.search-hint')).toContainText('No stops near you. The closest stop is');
    await expect(page.locator('.search-hint')).toContainText('km away. Choose a stop manually.');
    await expect(page.locator('#start-node-select')).toHaveAttribute('placeholder', /Search starting/);
    await expect(page.locator('#dest-node-select')).toHaveAttribute('placeholder', /Search destination/);
  });
});

test.describe('node search matching', () => {
  test('is case-insensitive, accent-safe, and ranks prefix above substring', async ({ page }) => {
    await page.goto('/');
    await dismissDisclaimer(page);

    await page.locator('#start-node-select').click();
    // Accented query: no node in this dataset carries accents, and the app
    // says so honestly instead of inventing matches.
    await page.locator('#start-node-select').fill('Peña');
    await expect(page.locator('#start-node-select-listbox .dropdown-no-results')).toBeVisible();

    await page.locator('#start-node-select').fill('VALENZUELA');
    const labels = page.locator('#start-node-select-listbox .option-label');
    await expect(labels.first()).toHaveText('Valenzuela City Hall');
    await expect(labels.nth(1)).toHaveText('Valenzuela Gateway Complex (VGC)');
    await expect(labels.nth(2)).toHaveText('Pamantasan ng Lungsod ng Valenzuela (PLV)');

    // Enter still selects the highlighted first option.
    await page.keyboard.press('Enter');
    await expect(page.locator('#start-node-select')).toHaveAttribute('placeholder', /Valenzuela City Hall/);
  });
});
