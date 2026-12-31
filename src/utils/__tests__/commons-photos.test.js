import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  COMMONS_API_URL,
  COMMONS_PER_STOP_LIMIT,
  COMMONS_RADIUS_METERS,
  clearCommonsPhotoCache,
  buildCommonsPhotoUrl,
  fetchRoutePhotos,
  fetchStopPhotos,
  formatPhotoAttribution,
  haversineMeters,
  isFreeLicense,
  parseCommonsPhotos,
  selectPhotoStops,
  stripHtml
} from '../commons-photos.js';

const STOP = {
  id: 'plv',
  name: 'Pamantasan ng Lungsod ng Valenzuela (PLV)',
  lat: 14.6993,
  lng: 120.9754,
  type: 'start'
};

/**
 * Builds a formatversion=2 Commons geosearch payload with the given pages.
 * @param {Array<Record<string, unknown>>} pages
 */
function payload(pages) {
  return { query: { pages } };
}

/**
 * @param {number} pageid
 * @param {string} title
 * @param {object} [overrides]
 */
function page(pageid, title, overrides = {}) {
  const {
    lat = 14.6993,
    lng = 120.9754,
    mime = 'image/jpeg',
    thumburl = `https://upload.wikimedia.org/wikipedia/commons/thumb/${pageid}.jpg`,
    descriptionurl = `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title)}`,
    artist = 'Test Author',
    license = 'CC BY-SA 4.0'
  } = /** @type {Record<string, unknown>} */ (overrides);
  const extmetadata = {
    Artist: { value: artist },
    LicenseShortName: { value: license }
  };
  return {
    pageid,
    ns: 6,
    title: `File:${title}`,
    coordinates: [{ lat, lon: lng }],
    imageinfo: [
      {
        mime,
        thumburl,
        descriptionurl,
        extmetadata
      }
    ]
  };
}

beforeEach(() => {
  clearCommonsPhotoCache();
});

describe('haversineMeters', () => {
  it('measures one degree of latitude at about 111 km and zero at the same point', () => {
    expect(haversineMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 0 })).toBe(0);
    const oneDegree = haversineMeters({ lat: 14.7, lng: 120.97 }, { lat: 15.7, lng: 120.97 });
    expect(oneDegree).toBeGreaterThan(110_000);
    expect(oneDegree).toBeLessThan(112_000);
  });

  it('distinguishes 300 m from 1000 m at Manila latitudes', () => {
    const near = haversineMeters({ lat: 14.6993, lng: 120.9754 }, { lat: 14.7019, lng: 120.9754 });
    const far = haversineMeters({ lat: 14.6993, lng: 120.9754 }, { lat: 14.7083, lng: 120.9754 });
    expect(near).toBeGreaterThan(250);
    expect(near).toBeLessThan(350);
    expect(far).toBeGreaterThan(900);
  });
});

describe('buildCommonsPhotoUrl', () => {
  it('targets the keyless Commons geosearch API with origin=* and a bordered radius', () => {
    const url = new URL(buildCommonsPhotoUrl({ lat: 14.6993, lng: 120.9754 }));
    expect(`${url.origin}${url.pathname}`).toBe(COMMONS_API_URL);
    expect(url.searchParams.get('action')).toBe('query');
    expect(url.searchParams.get('generator')).toBe('geosearch');
    expect(url.searchParams.get('ggscoord')).toBe('14.6993|120.9754');
    expect(Number(url.searchParams.get('ggsradius'))).toBe(COMMONS_RADIUS_METERS);
    expect(Number(url.searchParams.get('ggsradius'))).toBeLessThanOrEqual(500);
    expect(url.searchParams.get('ggsnamespace')).toBe('6');
    expect(url.searchParams.get('prop')).toContain('coordinates');
    expect(url.searchParams.get('prop')).toContain('imageinfo');
    expect(url.searchParams.get('iiprop')).toContain('extmetadata');
    expect(url.searchParams.get('iiprop')).toContain('mime');
    expect(url.searchParams.get('iiurlwidth')).toBe('320');
    expect(url.searchParams.get('format')).toBe('json');
    expect(url.searchParams.get('formatversion')).toBe('2');
    expect(url.searchParams.get('origin')).toBe('*');
    expect(url.toString()).not.toMatch(/key=|token=|secret/i);
  });

  it('honors custom radius and limit', () => {
    const url = new URL(buildCommonsPhotoUrl({ lat: 1, lng: 2, radiusMeters: 300, limit: 5 }));
    expect(url.searchParams.get('ggsradius')).toBe('300');
    expect(url.searchParams.get('ggslimit')).toBe('5');
  });
});

describe('stripHtml', () => {
  it('removes markup and decodes entities so metadata renders as plain text', () => {
    expect(
      stripHtml('<a href="https://commons.wikimedia.org/wiki/User:Judgefloro" title="User:Judgefloro">Judgefloro</a>')
    ).toBe('Judgefloro');
    expect(stripHtml('A &amp; B&nbsp;&lt;photo&gt; &#39;quoted&#39;')).toBe("A & B <photo> 'quoted'");
    expect(stripHtml('  line\n  break  ')).toBe('line break');
    // Single-pass decode: an escaped entity stays literal, never double-unescaped.
    expect(stripHtml('&amp;#39; &amp;lt;tag&amp;gt;')).toBe('&#39; &lt;tag&gt;');
    expect(stripHtml(null)).toBe('');
    expect(stripHtml(42)).toBe('');
  });
});

describe('isFreeLicense', () => {
  it('accepts free licenses', () => {
    for (const license of [
      'CC0',
      'CC BY 4.0',
      'CC BY-SA 4.0',
      'cc by-sa 3.0',
      'Public domain',
      'PD-USGov',
      'GFDL'
    ]) {
      expect(isFreeLicense(license), license).toBe(true);
    }
  });

  it('rejects non-free or restricted licenses', () => {
    for (const license of [
      '',
      'All rights reserved',
      'Fair use',
      'CC BY-NC 4.0',
      'CC BY-NC-SA 4.0',
      'CC BY-ND 4.0',
      'NonCommercial',
      'NoDerivatives'
    ]) {
      expect(isFreeLicense(license), license).toBe(false);
    }
  });
});

describe('parseCommonsPhotos', () => {
  it('keeps only free-licensed raster photos inside the radius, nearest first', () => {
    const data = payload([
      page(1, 'Far photo.jpg', { lat: 14.75, lng: 121.05 }),
      page(2, 'Street scene.jpg', { lat: 14.6995, lng: 120.9751, license: 'CC0', artist: '<b>Second</b>' }),
      page(3, 'City hall.jpg', { lat: 14.6991, lng: 120.9758, artist: '<a href="x">First</a>' }),
      page(4, 'Restricted.jpg', { license: 'CC BY-NC 4.0' }),
      page(5, 'Diagram.svg', { mime: 'image/svg+xml' }),
      page(6, 'Missing thumb.jpg', { thumburl: '' }),
      page(7, 'Missing page.jpg', { descriptionurl: 'http://insecure.example/file' })
    ]);
    const photos = parseCommonsPhotos(data, { ...STOP, lat: STOP.lat, lng: STOP.lng, stopName: STOP.name });
    expect(photos).toHaveLength(2);
    expect(photos[0].title).toBe('Street scene');
    expect(photos[0].author).toBe('Second');
    expect(photos[0].license).toBe('CC0');
    expect(photos[0].distanceMeters).toBeLessThan(photos[1].distanceMeters);
    expect(photos[1].title).toBe('City hall');
    expect(photos[1].author).toBe('First');
    expect(photos[1].license).toBe('CC BY-SA 4.0');
    for (const photo of photos) {
      expect(photo.thumbUrl.startsWith('https://')).toBe(true);
      expect(photo.descriptionUrl.startsWith('https://commons.wikimedia.org/')).toBe(true);
      expect(photo.alt).toContain(STOP.name);
      expect(photo.alt).toContain(photo.title);
      expect(photo.placeName).toBe(STOP.name);
    }
  });

  it('handles formatversion=1 pages objects, missing coordinates and missing author', () => {
    const data = {
      query: {
        pages: {
          a: {
            pageid: 42,
            title: 'File:Example photo.jpg',
            coordinates: [{ lat: 14.6993, lon: 120.9754 }],
            imageinfo: [
              {
                mime: 'image/jpeg',
                thumburl: 'https://upload.wikimedia.org/example.jpg',
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:Example_photo.jpg',
                extmetadata: { LicenseShortName: { value: 'CC0' } }
              }
            ]
          },
          b: {
            pageid: 43,
            title: 'File:No coordinates.jpg',
            coordinates: [],
            imageinfo: [
              {
                mime: 'image/jpeg',
                thumburl: 'https://upload.wikimedia.org/no-coords.jpg',
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:No_coordinates.jpg',
                extmetadata: { LicenseShortName: { value: 'CC0' } }
              }
            ]
          }
        }
      }
    };
    const photos = parseCommonsPhotos(data, { lat: STOP.lat, lng: STOP.lng, stopName: STOP.name });
    expect(photos).toHaveLength(1);
    expect(photos[0].id).toBe('commons-42');
    expect(photos[0].title).toBe('Example photo');
    expect(photos[0].author).toBe('Unknown author');
  });

  it('caps photos per stop (default 2) and respects the radius argument', () => {
    const data = payload([
      page(1, 'A.jpg'),
      page(2, 'B.jpg'),
      page(3, 'C.jpg')
    ]);
    expect(parseCommonsPhotos(data, { lat: STOP.lat, lng: STOP.lng })).toHaveLength(COMMONS_PER_STOP_LIMIT);
    const tight = parseCommonsPhotos(
      payload([page(1, 'Inside.jpg', { lat: 14.6993, lng: 120.9754 }), page(2, 'Outside.jpg', { lat: 14.72, lng: 120.99 })]),
      { lat: STOP.lat, lng: STOP.lng, radiusMeters: 100 }
    );
    expect(tight).toHaveLength(1);
    expect(tight[0].title).toBe('Inside');
  });

  it('returns [] for malformed payloads', () => {
    expect(parseCommonsPhotos(null, { lat: 0, lng: 0 })).toEqual([]);
    expect(parseCommonsPhotos({}, { lat: 0, lng: 0 })).toEqual([]);
    expect(parseCommonsPhotos({ query: { pages: [] } }, { lat: 0, lng: 0 })).toEqual([]);
  });

  it('truncates very long author strings and strips markup in titles', () => {
    const data = payload([
      page(1, '<i>Long</i> title.jpg', {
        artist: 'A'.repeat(300),
        license: 'CC0'
      })
    ]);
    const photos = parseCommonsPhotos(data, { lat: STOP.lat, lng: STOP.lng });
    expect(photos[0].author.length).toBeLessThanOrEqual(80);
    expect(photos[0].author.endsWith('…')).toBe(true);
    expect(photos[0].title).toBe('Long title');
  });
});

describe('formatPhotoAttribution', () => {
  it('formats author and license text for every license shown', () => {
    expect(formatPhotoAttribution({ author: 'Judgefloro', license: 'CC0' })).toBe('Judgefloro · CC0');
    expect(formatPhotoAttribution({ author: 'Example Author', license: 'CC BY-SA 4.0' })).toBe(
      'Example Author · CC BY-SA 4.0'
    );
  });
});

describe('selectPhotoStops', () => {
  it('picks start, destination, then transfers, deduped and capped at 4', () => {
    const nodes = [
      { id: 'a', name: 'Start', lat: 1, lng: 1, type: 'start' },
      { id: 't1', name: 'Transfer 1', lat: 2, lng: 2, type: 'transfer' },
      { id: 't2', name: 'Transfer 2', lat: 3, lng: 3, type: 'transfer' },
      { id: 't3', name: 'Transfer 3', lat: 4, lng: 4, type: 'transfer' },
      { id: 'b', name: 'End', lat: 5, lng: 5, type: 'end' }
    ];
    const stops = selectPhotoStops(nodes);
    expect(stops.map((stop) => stop.id)).toEqual(['a', 'b', 't1', 't2']);
    expect(stops).toHaveLength(4);
  });

  it('returns [] for an overview with only generic nodes', () => {
    expect(
      selectPhotoStops([{ id: 'g', name: 'Generic', lat: 1, lng: 1, type: 'generic' }])
    ).toEqual([]);
  });
});

describe('fetchStopPhotos / fetchRoutePhotos', () => {
  const okData = payload([page(1, 'City hall.jpg', { lat: 14.6993, lng: 120.9754 })]);

  it('fetches once per stop and serves the second call from the in-memory cache', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => okData
    }));
    const first = await fetchStopPhotos(STOP, { fetchImpl });
    expect(first).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const second = await fetchStopPhotos(STOP, { fetchImpl });
    expect(second).toEqual(first);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('commons.wikimedia.org');
  });

  it('returns [] on HTTP failure, network rejection or abort, and does not cache failures', async () => {
    const failingHttp = vi.fn(async () => ({ ok: false, json: async () => ({}) }));
    expect(await fetchStopPhotos(STOP, { fetchImpl: failingHttp })).toEqual([]);
    const failingNetwork = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await fetchStopPhotos(STOP, { fetchImpl: failingNetwork })).toEqual([]);
    expect(failingNetwork).toHaveBeenCalledTimes(1);
    const aborted = new AbortController();
    aborted.abort();
    const notCalled = vi.fn(async () => ({ ok: true, json: async () => okData }));
    expect(await fetchStopPhotos(STOP, { fetchImpl: notCalled, signal: aborted.signal })).toEqual([]);
    expect(notCalled).not.toHaveBeenCalled();
  });

  it('caches an empty result (no photos near the stop) so route changes do not spam the API', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => payload([]) }));
    expect(await fetchStopPhotos(STOP, { fetchImpl })).toEqual([]);
    expect(await fetchStopPhotos(STOP, { fetchImpl })).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('fetches key stops in parallel and caps the merged total at 6', async () => {
    const nodes = [
      { id: 'a', name: 'Start', lat: 14.6993, lng: 120.9754, type: 'start' },
      { id: 'b', name: 'End', lat: 14.6567, lng: 121.0315, type: 'end' },
      { id: 't1', name: 'Transfer 1', lat: 14.68, lng: 121.0, type: 'transfer' },
      { id: 't2', name: 'Transfer 2', lat: 14.69, lng: 120.99, type: 'transfer' }
    ];
    let callIndex = 0;
    const fetchImpl = vi.fn(async (/** @type {string} */ url) => {
      const base = callIndex * 10;
      callIndex += 1;
      const [lat, lng] = String(new URL(url).searchParams.get('ggscoord')).split('|').map(Number);
      return {
        ok: true,
        json: async () =>
          payload([
            page(base + 1, `Photo ${base + 1}.jpg`, { lat, lng }),
            page(base + 2, `Photo ${base + 2}.jpg`, { lat, lng }),
            page(base + 3, `Photo ${base + 3}.jpg`, { lat, lng })
          ])
      };
    });
    const photos = await fetchRoutePhotos(nodes, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(photos).toHaveLength(6);
  });

  it('dedupes the same Commons photo returned for two stops', async () => {
    const nodes = [
      { id: 'a', name: 'Start', lat: 14.6993, lng: 120.9754, type: 'start' },
      { id: 'b', name: 'End', lat: 14.6994, lng: 120.9755, type: 'end' }
    ];
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () =>
        payload([
          page(1, 'Same photo.jpg', { lat: 14.6993, lng: 120.9754 }),
          page(2, 'Second photo.jpg', { lat: 14.6993, lng: 120.9754 })
        ])
    }));
    const photos = await fetchRoutePhotos(nodes, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(photos.map((photo) => photo.title)).toEqual(['Same photo', 'Second photo']);
  });

  it('returns [] without fetching when there are no key stops', async () => {
    const fetchImpl = vi.fn();
    expect(await fetchRoutePhotos([], { fetchImpl })).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
