import { test, expect } from '@playwright/test';

// Shareable route URLs (Task 10): deep-link restore, precedence over
// persisted preferences, invalid-param fall-through, and the copy button.
// All external network is mocked: OSRM returns a fixed geometry and map
// tiles/fonts are aborted so nothing hits a live API.

const OSRM_EMPTY_OK = {
  code: 'Ok',
  routes: [
    {
      geometry: {
        type: 'LineString',
        coordinates: [
          [121.0, 14.6],
          [121.01, 14.59]
        ]
      }
    }
  ]
};

async function mockExternalNetwork(page) {
  await page.route('**router.project-osrm.org/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(OSRM_EMPTY_OK) })
  );
  await page.route('**tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('**fonts.googleapis.com/**', (route) => route.abort());
  await page.route('**fonts.gstatic.com/**', (route) => route.abort());
}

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

test.beforeEach(async ({ page }) => {
  await mockExternalNetwork(page);
});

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

  const copyButton = page.getByRole('button', { name: 'Copy shareable route link' });
  await expect(copyButton).toBeVisible();
  const box = await copyButton.boundingBox();
  expect(box).not.toBeNull();
  expect(box.width).toBeLessThanOrEqual(390);

  await copyButton.click();
  await expect(copyButton).toContainText('Link copied!');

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
