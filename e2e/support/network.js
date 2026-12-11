// Shared network lockdown for every spec (Task 13/14 hardening):
// a catch-all route handler registered before navigation. Same-origin
// requests continue; OSRM is fulfilled with fixed geometry; tiles and
// fonts are fulfilled locally (1x1 PNG / empty CSS) so NOTHING reaches a
// live external API. Any other external URL is recorded and aborted —
// specs assert the returned array stays empty in afterEach.

export const OSRM_FIXED_GEOMETRY = {
  code: 'Ok',
  routes: [
    {
      geometry: {
        type: 'LineString',
        coordinates: [
          [120.9754, 14.6993],
          [121.0, 14.68],
          [121.0315, 14.6567]
        ]
      }
    }
  ]
};

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

/**
 * Registers the lockdown handler on `page` before navigation.
 * @returns {Promise<string[]>} live array of attempted unmocked external URLs (assert empty per test)
 */
export async function installNetworkLockdown(page) {
  const attemptedExternal = [];
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    const host = new URL(url).host;
    if (host === '127.0.0.1:4173') {
      await route.continue();
    } else if (host.includes('router.project-osrm.org')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(OSRM_FIXED_GEOMETRY)
      });
    } else if (host.includes('tile.openstreetmap.org')) {
      await route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 });
    } else if (host.includes('fonts.googleapis.com') || host.includes('fonts.gstatic.com')) {
      await route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    } else {
      attemptedExternal.push(url);
      await route.abort();
    }
  });
  return attemptedExternal;
}
