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

const OSRM_HOST = 'router.project-osrm.org';
const TILE_HOST = 'tile.openstreetmap.org';
const TILE_SUBDOMAIN_SUFFIX = '.tile.openstreetmap.org';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * True for the tile host and its `{s}` shard subdomains (a./b./c.),
 * matched on a label boundary so no lookalike host can pass.
 */
function isTileHost (hostname) {
  return hostname === TILE_HOST || hostname.endsWith(TILE_SUBDOMAIN_SUFFIX);
}

/**
 * Registers the lockdown handler on `page` before navigation.
 * `flags` is read per request, so a test can flip failure modes
 * mid-flight: `flags.osrmFail` aborts OSRM requests,
 * `flags.tileFail` aborts tile requests (both off by default).
 * @param {{osrmFail?: boolean, tileFail?: boolean}} [flags]
 * @returns {Promise<string[]>} live array of attempted unmocked external URLs (assert empty per test)
 */
export async function installNetworkLockdown(page, flags = {}) {
  const attemptedExternal = [];
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    const parsed = new URL(url);
    // Exact hostname comparison: a substring match would also accept
    // attacker-controlled hosts such as "router.project-osrm.org.evil.test".
    const hostname = parsed.hostname;
    if (LOCAL_HOSTS.has(hostname)) {
      await route.continue();
    } else if (hostname === OSRM_HOST) {
      if (flags.osrmFail) {
        await route.abort();
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(OSRM_FIXED_GEOMETRY)
        });
      }
    } else if (isTileHost(hostname)) {
      if (flags.tileFail) {
        await route.abort();
      } else {
        await route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 });
      }
    } else if (hostname === 'fonts.googleapis.com' || hostname === 'fonts.gstatic.com') {
      await route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    } else {
      attemptedExternal.push(url);
      await route.abort();
    }
  });
  return attemptedExternal;
}
