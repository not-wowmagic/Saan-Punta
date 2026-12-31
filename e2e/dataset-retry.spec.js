import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-16: the live bug this file pins. The dataset fetch had exactly one
// attempt, so a single transient failure on a cold load parked the visitor in
// "Couldn't load route data" and the only recovery was a full page reload -
// which throws away the URL, the selections and the scroll position. One
// production load in five failed that way.
//
// Everything here goes through a route handler on `**/assets/dataset.json`
// and asserts the app recovers in place: no navigation, no reload, the same
// document. The give-up path then has to offer a "Try again" that works.

/** @type {string[][]} */
let attemptedExternalSets = [];

test.beforeEach(() => {
  // Same per-test reset every spec in this suite uses: a second test must not
  // inherit the first one's recorded hosts.
  attemptedExternalSets = [];
});

test.afterEach(() => {
  for (const attempted of attemptedExternalSets) {
    expect(attempted).toEqual([]);
  }
});

/**
 * Fails the dataset request `failures` times with `status`, then lets it
 * through. Returns a counter of every dataset request the page made, so a
 * test can assert the retry really happened rather than a lucky first try.
 *
 * The handler matches on the parsed URL: exact pathname, and the hostname
 * compared whole against the local hosts (the same rule
 * `e2e/support/network.js` uses). A substring match on the URL is how PR-09's
 * CodeQL finding started; nothing here may reintroduce it.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{failures: number, status?: number, abort?: boolean}} options
 */
async function failDatasetThenRecover(page, { failures, status = 503, abort = false }) {
  let remaining = failures;
  const requests = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const isDataset = url.pathname === '/assets/dataset.json' && LOCAL_HOSTNAMES.has(url.hostname);
    if (!isDataset) {
      await route.fallback();
      return;
    }    requests.push(url.pathname);
    if (remaining > 0) {
      remaining -= 1;
      if (abort) {
        await route.abort('connectionfailed');
        return;
      }
      await route.fulfill({ status, contentType: 'text/plain', body: 'unavailable' });
      return;
    }
    await route.continue();
  });
  return requests;
}

/** Whole-hostname allowlist, mirroring e2e/support/network.js. */
const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

async function dismissDisclaimer(page) {
  await page.getByRole('button', { name: /I Understand/ }).click({ timeout: 5000 }).catch(() => {});
}

async function searchFirstPair(page) {
  await page.locator('#start-node-select').click();
  await page.locator('#start-node-select').fill('Pamantasan ng Lungsod ng Valenzuela');
  await page.locator('.dropdown-option-item').first().click();
  await page.locator('#dest-node-select').click();
  await page.locator('#dest-node-select').fill('SM North');
  await page.locator('.dropdown-option-item').first().click();
}

/**
 * Tags the current document so "no reload happened" is provable: a real
 * navigation would drop the marker.
 *
 * @param {import('@playwright/test').Page} page
 */
async function stampDocument(page) {
  await page.evaluate(() => {
    window.__pr16NoReload = 'still-the-same-document';
  });
  const stamp = await page.evaluate(() => window.__pr16NoReload);
  expect(stamp).toBe('still-the-same-document');
}

/** @param {import('@playwright/test').Page} page */
async function expectSameDocument(page) {
  expect(await page.evaluate(() => window.__pr16NoReload)).toBe('still-the-same-document');
  expect(page.url()).not.toBe('about:blank');
}

test('one failed dataset fetch retries automatically and the app hydrates in place, with no reload', async ({
  page
}) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  attemptedExternalSets.push(await installNetworkLockdown(page));
  const requests = await failDatasetThenRecover(page, { failures: 1 });

  await page.goto('/');
  await stampDocument(page);
  await dismissDisclaimer(page);

  // Recovery, not a lucky first try: two dataset requests, one success.
  await expect(page.locator('#start-node-select')).toBeVisible();
  expect(requests).toHaveLength(2);
  // In place: the alert never got a chance to become the terminal state.
  await expect(page.locator('.status-placeholder[role="alert"]')).toHaveCount(0);

  // And the hydrated app really works from the recovered dataset.
  await searchFirstPair(page);
  await expect(page.locator('.route-card').first()).toBeVisible();
  await expectSameDocument(page);
  expect(pageErrors).toEqual([]);
});

test('a retrying state is announced and does not claim a retry count it cannot know', async ({
  page
}) => {
  attemptedExternalSets.push(await installNetworkLockdown(page));
  const requests = await failDatasetThenRecover(page, { failures: 2 });

  await page.goto('/');
  await stampDocument(page);
  await dismissDisclaimer(page);

  // The retrying copy is a real, visible card (not a silent spinner)...
  const retryingCard = page.locator('.status-placeholder[data-dataset-phase="retrying"]');
  await expect(retryingCard).toBeVisible({ timeout: 5000 });
  await expect(retryingCard).toContainText('Connection trouble - retrying...');
  const retryingText = await retryingCard.textContent();
  // ...and honest: no baked-in "attempt 2 of 4" the app cannot guarantee.
  expect(retryingText ?? '').not.toMatch(/attempt\s+\d+\s+of\s+\d+/i);
  // The polite live region carries the same state for screen readers.
  expect(await page.locator('#dataset-status-live').textContent()).toContain('Retrying automatically');

  await expect(page.locator('#start-node-select')).toBeVisible();
  expect(requests).toHaveLength(3);
  await expectSameDocument(page);
});

test('offline: no retry is spent at a dead interface, and "online" resumes the load', async ({
  page,
  context
}) => {
  attemptedExternalSets.push(await installNetworkLockdown(page));

  // Hold the first dataset request open so the browser can be taken offline
  // while it is in flight - the exact moment a real connection drops.
  /** @type {() => void} */
  let releaseFirst = () => {};
  const gate = new Promise((resolve) => {
    releaseFirst = () => resolve(undefined);
  });
  const requests = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const isDataset = url.pathname === '/assets/dataset.json' && LOCAL_HOSTNAMES.has(url.hostname);
    if (!isDataset) {
      await route.fallback();
      return;
    }
    requests.push(url.pathname);
    if (requests.length === 1) {
      await gate;
      await route.fulfill({ status: 503, contentType: 'text/plain', body: 'unavailable' });
      return;
    }
    await route.continue();
  });

  await page.goto('/');
  await stampDocument(page);
  await dismissDisclaimer(page);

  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  releaseFirst();

  // The app waits for the connection instead of spending retries at a dead
  // interface: one request made, no timer retry, and honest offline copy.
  const offlineCard = page.locator('.status-placeholder[data-dataset-phase="retrying"]');
  await expect(offlineCard).toBeVisible({ timeout: 10000 });
  await expect(offlineCard).toContainText('Offline - waiting to reconnect');
  expect(requests).toHaveLength(1);
  // Longer than the first backoff (400 ms): a timer retry would have fired by
  // now, so the count staying at 1 is the proof the budget was spared.
  await page.waitForTimeout(1200);
  expect(requests).toHaveLength(1);

  // Reconnect: the same attempt resumes and the app hydrates in place.
  await context.setOffline(false);
  await expect(page.locator('#start-node-select')).toBeVisible();
  expect(requests).toHaveLength(2);
  await expectSameDocument(page);
});

test('giving up offers Try again that recovers in place, keeping the manual reload', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  attemptedExternalSets.push(await installNetworkLockdown(page));
  // Every automatic attempt fails: 1 initial + 3 retries, checked below.
  const requests = await failDatasetThenRecover(page, { failures: 99 });

  await page.goto('/');
  await stampDocument(page);
  await dismissDisclaimer(page);

  const alert = page.locator('.status-placeholder[role="alert"]');
  await expect(alert).toBeVisible({ timeout: 15000 });
  await expect(alert).toContainText("Couldn't load route data");
  expect(requests).toHaveLength(4);

  // Both recoveries are offered; the reload that already existed is not lost.
  const tryAgain = page.getByRole('button', { name: 'Try again' });
  await expect(tryAgain).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload page' })).toBeVisible();

  // The network comes back; Try again must recover the same document.
  await page.unroute('**/*');
  attemptedExternalSets.push(await installNetworkLockdown(page));

  await tryAgain.click();
  await expect(page.locator('#start-node-select')).toBeVisible();
  await expect(page.locator('.status-placeholder[role="alert"]')).toHaveCount(0);
  await searchFirstPair(page);
  await expect(page.locator('.route-card').first()).toBeVisible();
  await expectSameDocument(page);
  expect(pageErrors).toEqual([]);
});

test('a network-level failure (not just a status) is retried too', async ({ page }) => {
  attemptedExternalSets.push(await installNetworkLockdown(page));
  const requests = await failDatasetThenRecover(page, { failures: 1, abort: true });

  await page.goto('/');
  await stampDocument(page);
  await dismissDisclaimer(page);

  await expect(page.locator('#start-node-select')).toBeVisible();
  expect(requests).toHaveLength(2);
  await expectSameDocument(page);
});

test('Try again keeps the deep link: the URL that failed to load is what hydrates', async ({
  page
}) => {
  // The strongest form of "recovery without a page reload": the query string
  // that the visitor arrived with still selects the journey, because the
  // retry re-runs the same mount path instead of starting a new document.
  attemptedExternalSets.push(await installNetworkLockdown(page));
  const requests = await failDatasetThenRecover(page, { failures: 99 });

  await page.goto('/?from=plv&to=sm_north&profile=fastest');
  await stampDocument(page);
  await dismissDisclaimer(page);

  const alert = page.locator('.status-placeholder[role="alert"]');
  await expect(alert).toBeVisible({ timeout: 15000 });
  expect(requests).toHaveLength(4);

  // Let the network through, then recover in place.
  await page.unroute('**/*');
  attemptedExternalSets.push(await installNetworkLockdown(page));
  await page.getByRole('button', { name: 'Try again' }).click();

  await expect(page.locator('#start-node-select')).toBeVisible();
  // Same document (no navigation), same URL...
  await expectSameDocument(page);
  expect(page.url()).toContain('from=plv');
  expect(page.url()).toContain('to=sm_north');
  // ...and the deep link really selected the pair, with priced results.
  await expect(page.locator('#start-node-select')).toHaveValue(/Pamantasan/);
  await expect(page.locator('.route-card').first()).toBeVisible();
});
