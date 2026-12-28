// Shared network lockdown for every spec (Task 13/14 hardening):
// a catch-all route handler registered before navigation. Same-origin
// requests continue; OSRM is fulfilled with fixed geometry; tiles are
// fulfilled locally (1x1 PNG) so NOTHING reaches a live external API. (The
// app ships a system font stack since PR-10: no font host is mocked any
// more, so a font request would be recorded as unmocked.) Any other
// external URL is recorded and aborted; specs assert the returned array
// stays empty in afterEach.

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
 *
 * The returned object carries every host seen: `external` is only the
 * unmocked hosts (what most specs assert empty), while `osrm`/`tiles` count
 * the mocked ones, so a spec can prove a request never happened at all
 * rather than merely that it was not recorded as unmocked.
 * @param {{osrmFail?: boolean, tileFail?: boolean}} [flags]
 * @returns {Promise<string[] & {osrm: number, tiles: number, external: string[]}>}
 */
export async function installNetworkLockdown(page, flags = {}) {
  const attemptedExternal = [];
  const counts = { osrm: 0, tiles: 0 };
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    const parsed = new URL(url);
    // Exact hostname comparison: a substring match would also accept
    // attacker-controlled hosts such as "router.project-osrm.org.evil.test".
    const hostname = parsed.hostname;
    if (LOCAL_HOSTS.has(hostname)) {
      await route.continue();
    } else if (hostname === OSRM_HOST) {
      counts.osrm += 1;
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
      counts.tiles += 1;
      if (flags.tileFail) {
        await route.abort();
      } else {
        await route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 });
      }
    } else {
      attemptedExternal.push(url);
      await route.abort();
    }
  });
  // Same array every spec already asserts on, plus counters for the mocked
  // hosts. The counters are non-enumerable so `toEqual([...])` keeps comparing
  // the URL list only, and no existing spec changes.
  Object.defineProperties(attemptedExternal, {
    external: { value: attemptedExternal },
    osrm: { get: () => counts.osrm },
    tiles: { get: () => counts.tiles }
  });
  return attemptedExternal;
}
