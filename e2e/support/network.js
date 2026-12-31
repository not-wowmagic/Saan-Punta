// Shared network lockdown for every spec (Task 13/14 hardening, PR-19
// Commons photos): a catch-all route handler registered before navigation.
// Same-origin requests continue; OSRM is fulfilled with fixed geometry;
// map tiles and photo thumbnails are fulfilled locally (1x1 PNG); Wikimedia
// Commons geosearch is fulfilled with fixed photo metadata, so NOTHING
// reaches a live external API. (The app ships a system font stack since
// PR-10: no font host is mocked any more, so a font request would be
// recorded as unmocked.) Any other external URL is recorded and aborted;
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

// Wikimedia Commons geosearch fixture (formatversion=2 shape): two real
// photographs with free licenses near PLV, one non-free photo and one SVG
// diagram that the client must filter out, and one far-away photo outside
// the radius. Tests assert the filtered two render with attribution.
export const COMMONS_FIXED_RESPONSE = {
  query: {
    pages: [
      {
        pageid: 900001,
        ns: 6,
        title: 'File:Valenzuela City Hall facade.jpg',
        coordinates: [{ lat: 14.6991, lon: 120.9758 }],
        imageinfo: [
          {
            mime: 'image/jpeg',
            thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Valenzuela_City_Hall_facade.jpg/320px-Valenzuela_City_Hall_facade.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Valenzuela_City_Hall_facade.jpg',
            extmetadata: {
              Artist: { value: '<a href="https://commons.wikimedia.org/wiki/User:ExampleAuthor">Example Author</a>' },
              LicenseShortName: { value: 'CC BY-SA 4.0' },
            }
          }
        ]
      },
      {
        pageid: 900002,
        ns: 6,
        title: 'File:Valenzuela street scene.jpg',
        coordinates: [{ lat: 14.6995, lon: 120.9751 }],
        imageinfo: [
          {
            mime: 'image/jpeg',
            thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/b/b2/Valenzuela_street_scene.jpg/320px-Valenzuela_street_scene.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Valenzuela_street_scene.jpg',
            extmetadata: {
              Artist: { value: 'Second Photographer' },
              LicenseShortName: { value: 'CC0' },
            }
          }
        ]
      },
      {
        pageid: 900003,
        ns: 6,
        title: 'File:All rights reserved poster.jpg',
        coordinates: [{ lat: 14.6992, lon: 120.9752 }],
        imageinfo: [
          {
            mime: 'image/jpeg',
            thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c3/All_rights_reserved_poster.jpg/320px.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:All_rights_reserved_poster.jpg',
            extmetadata: {
              Artist: { value: 'Poster Owner' },
              LicenseShortName: { value: 'All rights reserved' }
            }
          }
        ]
      },
      {
        pageid: 900004,
        ns: 6,
        title: 'File:Valenzuela locator map.svg',
        coordinates: [{ lat: 14.6993, lon: 120.9754 }],
        imageinfo: [
          {
            mime: 'image/svg+xml',
            thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/d4/Valenzuela_locator_map.svg/320px.png',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Valenzuela_locator_map.svg',
            extmetadata: {
              Artist: { value: 'Map Maker' },
              LicenseShortName: { value: 'CC BY-SA 4.0' }
            }
          }
        ]
      },
      {
        pageid: 900005,
        ns: 6,
        title: 'File:Far away photo.jpg',
        coordinates: [{ lat: 14.75, lon: 121.05 }],
        imageinfo: [
          {
            mime: 'image/jpeg',
            thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/e5/Far_away_photo.jpg/320px.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Far_away_photo.jpg',
            extmetadata: {
              Artist: { value: 'Distant Photographer' },
              LicenseShortName: { value: 'CC BY 4.0' }
            }
          }
        ]
      }
    ]
  }
};

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

const OSRM_HOST = 'router.project-osrm.org';
const TILE_HOST = 'tile.openstreetmap.org';
const TILE_SUBDOMAIN_SUFFIX = '.tile.openstreetmap.org';
const COMMONS_API_HOST = 'commons.wikimedia.org';
const COMMONS_IMAGE_HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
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
 * `flags.tileFail` aborts tile requests, `flags.commonsFail` aborts
 * Commons geosearch (photo API), `flags.photoImageFail` aborts photo
 * thumbnails (all off by default).
 *
 * The returned object carries every host seen: `external` is only the
 * unmocked hosts (what most specs assert empty), while
 * `osrm`/`tiles`/`commons`/`photos` count the mocked ones, so a spec can
 * prove a request never happened at all rather than merely that it was
 * not recorded as unmocked.
 * @param {{osrmFail?: boolean, tileFail?: boolean, commonsFail?: boolean, photoImageFail?: boolean}} [flags]
 * @returns {Promise<string[] & {osrm: number, tiles: number, commons: number, photos: number, external: string[]}>}
 */
export async function installNetworkLockdown(page, flags = {}) {
  const attemptedExternal = [];
  const counts = { osrm: 0, tiles: 0, commons: 0, photos: 0 };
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
    } else if (hostname === COMMONS_API_HOST) {
      counts.commons += 1;
      if (flags.commonsFail) {
        await route.abort();
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify(COMMONS_FIXED_RESPONSE)
        });
      }
    } else if (COMMONS_IMAGE_HOSTS.has(hostname)) {
      counts.photos += 1;
      if (flags.photoImageFail) {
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
    tiles: { get: () => counts.tiles },
    commons: { get: () => counts.commons },
    photos: { get: () => counts.photos }
  });
  return attemptedExternal;
}
