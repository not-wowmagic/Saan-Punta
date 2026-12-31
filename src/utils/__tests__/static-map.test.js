import { describe, it, expect } from 'vitest';
import {
  GRID_COLS,
  GRID_ROWS,
  OSM_ATTRIBUTION_TEXT,
  OSRM_NOTICE_TEXT,
  TILE_NOTICE_TEXT,
  buildMapNotice,
  buildPolylinePath,
  buildTileUrl,
  computeBounds,
  computeStaticMapLayout,
  describeMapLabel,
  mercatorX,
  mercatorY,
  projectPoint,
  resolveTileMode
} from '../static-map.js';

const ROUTE_POINTS = [
  { lat: 14.6993, lng: 120.9754 },
  { lat: 14.68, lng: 121.0 },
  { lat: 14.6567, lng: 121.0315 }
];

describe('Web Mercator helpers', () => {
  it('maps the equator/prime meridian to the world center and edges to 0/1', () => {
    expect(mercatorX(0)).toBe(0.5);
    expect(mercatorX(-180)).toBe(0);
    expect(mercatorX(180)).toBe(1);
    expect(mercatorY(0)).toBeCloseTo(0.5, 10);
    expect(mercatorY(85.05112878)).toBeCloseTo(0, 4);
    expect(mercatorY(-85.05112878)).toBeCloseTo(1, 4);
  });

  it('clamps out-of-range latitude/longitude inputs', () => {
    expect(mercatorX(200)).toBe(1);
    expect(mercatorY(90)).toBe(mercatorY(85.05112878));
    expect(mercatorY(-90)).toBe(mercatorY(-85.05112878));
  });

  it('increases y southward and x eastward', () => {
    // Normalized Mercator Y grows southward: a higher latitude has smaller y.
    expect(mercatorY(15.0)).toBeLessThan(mercatorY(14.0));
    expect(mercatorX(120)).toBeLessThan(mercatorX(121));
  });
});

describe('computeBounds', () => {
  it('computes the lat/lng bounding box and ignores invalid points', () => {
    const bounds = computeBounds([
      { lat: 14.6993, lng: 120.9754 },
      { lat: 14.6567, lng: 121.0315 },
      { lat: Number.NaN, lng: 121 },
      { lat: 95, lng: 1 },
      { lat: 14.68, lng: 121.0 }
    ]);
    expect(bounds).toEqual({ minLat: 14.6567, maxLat: 14.6993, minLng: 120.9754, maxLng: 121.0315 });
  });

  it('returns null when no valid point exists', () => {
    expect(computeBounds([])).toBeNull();
    expect(computeBounds([{ lat: Number.POSITIVE_INFINITY, lng: 0 }])).toBeNull();
  });
});

describe('buildTileUrl', () => {
  it('builds the keyless OSM standard tile URL and wraps x', () => {
    expect(buildTileUrl(13, 6858, 3737)).toBe('https://tile.openstreetmap.org/13/6858/3737.png');
    const n = 2 ** 13;
    expect(buildTileUrl(13, n + 1, 2)).toBe('https://tile.openstreetmap.org/13/1/2.png');
    expect(buildTileUrl(13, -1, 2)).toBe(`https://tile.openstreetmap.org/13/${n - 1}/2.png`);
  });

  it('returns null for y out of range or invalid zoom', () => {
    expect(buildTileUrl(13, 1, -1)).toBeNull();
    expect(buildTileUrl(13, 1, 2 ** 13)).toBeNull();
    expect(buildTileUrl(-1, 1, 1)).toBeNull();
    expect(buildTileUrl(1.5, 1, 1)).toBeNull();
  });
});

describe('computeStaticMapLayout', () => {
  it('fits the route inside the container and yields at most a 3x3 grid plus edge tiles', () => {
    const layout = computeStaticMapLayout({ points: ROUTE_POINTS, width: 900, height: 700 });
    expect(layout.width).toBe(900);
    expect(layout.height).toBe(700);
    expect(layout.zoom).toBeGreaterThanOrEqual(10);
    expect(layout.zoom).toBeLessThanOrEqual(17);
    expect(layout.tiles.length).toBeGreaterThan(0);
    expect(layout.tiles.length).toBeLessThanOrEqual((GRID_COLS + 1) * (GRID_ROWS + 1));
    for (const tile of layout.tiles) {
      expect(tile.url).toBe(`https://tile.openstreetmap.org/${tile.z}/${tile.x}/${tile.y}.png`);
      expect(tile.z).toBe(layout.zoom);
      expect(tile.size).toBeGreaterThan(0);
    }
    const projected = ROUTE_POINTS.map((p) => projectPoint(p.lat, p.lng, layout));
    for (const point of projected) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(900);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(700);
    }
  });

  it('keeps the route visible in a tall portrait container too', () => {
    const layout = computeStaticMapLayout({ points: ROUTE_POINTS, width: 360, height: 650 });
    const projected = ROUTE_POINTS.map((p) => projectPoint(p.lat, p.lng, layout));
    for (const point of projected) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(360);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(650);
    }
  });

  it('uses a higher zoom for a tighter route than for a wide network bbox', () => {
    const tight = computeStaticMapLayout({ points: ROUTE_POINTS, width: 900, height: 700 });
    const wide = computeStaticMapLayout({
      points: [
        { lat: 14.4, lng: 120.7 },
        { lat: 14.95, lng: 121.3 }
      ],
      width: 900,
      height: 700
    });
    expect(tight.zoom).toBeGreaterThan(wide.zoom);
    expect(wide.zoom).toBeGreaterThanOrEqual(10);
    expect(wide.zoom).toBeLessThanOrEqual(17);
  });

  it('handles a single point with a default neighborhood zoom and covers the viewport', () => {
    const layout = computeStaticMapLayout({
      points: [{ lat: 14.6812, lng: 120.9763 }],
      width: 640,
      height: 400
    });
    expect(layout.zoom).toBe(13);
    expect(layout.tiles.length).toBeGreaterThan(0);
    const center = projectPoint(14.6812, 120.9763, layout);
    expect(center.x).toBeCloseTo(320, 0);
    expect(center.y).toBeCloseTo(200, 0);
    // Cover fit: the mosaic is at least as large as the container.
    expect(layout.scale).toBeGreaterThanOrEqual(640 / (GRID_COLS * 256));
    expect(layout.scale).toBeGreaterThanOrEqual(400 / (GRID_ROWS * 256));
  });

  it('falls back to the default center when there are no points', () => {
    const layout = computeStaticMapLayout({ points: [], width: 640, height: 400 });
    expect(layout.zoom).toBe(13);
    expect(layout.tiles.length).toBeGreaterThan(0);
    const center = projectPoint(14.6812, 120.9763, layout);
    expect(center.x).toBeCloseTo(320, 0);
    expect(center.y).toBeCloseTo(200, 0);
  });

  it('is deterministic for identical input', () => {
    const a = computeStaticMapLayout({ points: ROUTE_POINTS, width: 900, height: 700 });
    const b = computeStaticMapLayout({ points: ROUTE_POINTS, width: 900, height: 700 });
    expect(a).toEqual(b);
  });
});

describe('buildPolylinePath + projectPoint', () => {
  it('maps [lat,lng] positions to an SVG M/L path in container space', () => {
    const layout = computeStaticMapLayout({ points: ROUTE_POINTS, width: 900, height: 700 });
    const positions = ROUTE_POINTS.map((p) => [p.lat, p.lng]);
    const d = buildPolylinePath(positions, layout);
    expect(d).toMatch(/^M[\d.]+ [\d.]+ L[\d.]+ [\d.]+ L[\d.]+ [\d.]+$/);
    expect((d.match(/L/g) ?? []).length).toBe(2);
    const p0 = projectPoint(ROUTE_POINTS[0].lat, ROUTE_POINTS[0].lng, layout);
    expect(d.startsWith(`M${Math.round(p0.x * 10) / 10} ${Math.round(p0.y * 10) / 10} `)).toBe(true);
  });

  it('draws a straight 2-point fallback with a single L segment', () => {
    const layout = computeStaticMapLayout({ points: ROUTE_POINTS, width: 900, height: 700 });
    const d = buildPolylinePath(
      [
        [ROUTE_POINTS[0].lat, ROUTE_POINTS[0].lng],
        [ROUTE_POINTS[2].lat, ROUTE_POINTS[2].lng]
      ],
      layout
    );
    expect((d.match(/L/g) ?? []).length).toBe(1);
  });

  it('skips malformed positions and returns empty for no points', () => {
    const layout = computeStaticMapLayout({ points: ROUTE_POINTS, width: 640, height: 400 });
    expect(buildPolylinePath([], layout)).toBe('');
    expect(
      buildPolylinePath(
        /** @type {[number, number][]} */ ([
          [Number.NaN, 120],
          [14.6993, 120.9754],
          [14.68, 121.0]
        ]),
        layout
      )
    ).toMatch(/^M[\d.]+ [\d.]+ L[\d.]+ [\d.]+$/);
  });
});

describe('tile/schematic fallback state', () => {
  it('uses tiles until a failure is recorded for the same route', () => {
    expect(resolveTileMode({ failureKey: null, routeKey: 'route-1' })).toBe('tiles');
    expect(resolveTileMode({ failureKey: 'route-1', routeKey: 'route-1' })).toBe('schematic');
  });

  it('retries tiles when the route changes (failure key is per route)', () => {
    expect(resolveTileMode({ failureKey: 'route-1', routeKey: 'route-2' })).toBe('tiles');
  });
});

describe('buildMapNotice', () => {
  it('returns an empty string when nothing failed', () => {
    expect(buildMapNotice(false, false)).toBe('');
  });

  it('combines tile and OSRM failure clauses', () => {
    expect(buildMapNotice(true, false)).toBe(TILE_NOTICE_TEXT);
    expect(buildMapNotice(false, true)).toBe(OSRM_NOTICE_TEXT);
    expect(buildMapNotice(true, true)).toBe(`${TILE_NOTICE_TEXT} ${OSRM_NOTICE_TEXT}`);
    expect(buildMapNotice(true, true)).toContain('schematic');
    expect(buildMapNotice(true, true)).toContain('straight lines');
  });
});

describe('describeMapLabel', () => {
  it('names the start and destination for a route', () => {
    const label = describeMapLabel({ startName: 'PLV', destinationName: 'SM North' });
    expect(label).toContain('Route map from PLV to SM North');
    expect(label).toContain('A marks the start');
  });

  it('names the overview map when there is no route', () => {
    expect(describeMapLabel({ nodeCount: 56 })).toBe('Transit network overview map showing 56 stops.');
  });

  it('pins the OSM attribution wording', () => {
    expect(OSM_ATTRIBUTION_TEXT).toBe('© OpenStreetMap contributors');
  });
});
