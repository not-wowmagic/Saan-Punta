// Static route map geometry + tile mosaic (PR-19).
//
// Pure Web Mercator math for a fixed raster-tile mosaic: given route
// geometry and a container size, choose an integer zoom that fits the
// route inside the visible (cover-cropped) part of a 3x3 OSM tile grid
// (up to 4x4 images when the mosaic edges cut partial tiles), place the
// tiles in CSS pixels, and project [lat, lng] points into the same
// CSS-pixel overlay space. No Leaflet, no pan/zoom state.

/** @type {number} */
export const TILE_SIZE = 256;
/** @type {number} */
export const GRID_COLS = 3;
/** @type {number} */
export const GRID_ROWS = 3;
/** @type {number} */
export const MAP_PADDING_RATIO = 0.08;
/** @type {number} */
export const MIN_ZOOM = 10;
/** @type {number} */
export const MAX_ZOOM = 17;
/** @type {number} */
export const DEFAULT_ZOOM = 13;
/** @type {number} */
export const DEFAULT_CENTER_LAT = 14.6812;
/** @type {number} */
export const DEFAULT_CENTER_LNG = 120.9763;
/** @type {string} */
export const OSM_TILE_URL_TEMPLATE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
/** @type {string} */
export const OSM_ATTRIBUTION_TEXT = '© OpenStreetMap contributors';
/** @type {string} */
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';
/** @type {string} */
export const TILE_NOTICE_TEXT = 'Map tiles unavailable. Showing a route schematic.';
/** @type {string} */
export const OSRM_NOTICE_TEXT = 'Road routing unavailable. Showing straight lines between stops.';

/**
 * @typedef {{ lat: number, lng: number }} LatLng
 * @typedef {{ points: LatLng[], width: number, height: number }} MapLayoutInput
 * @typedef {Object} TilePlacement
 * @property {string} key
 * @property {number} z
 * @property {number} x
 * @property {number} y
 * @property {string} url
 * @property {number} left CSS pixels in the container
 * @property {number} top CSS pixels in the container
 * @property {number} size CSS pixels (square)
 * @typedef {Object} StaticMapLayout
 * @property {number} width
 * @property {number} height
 * @property {number} zoom
 * @property {number} worldSize
 * @property {number} originX World px at zoom of the mosaic top-left
 * @property {number} originY World px at zoom of the mosaic top-left
 * @property {number} scale CSS px per mosaic px
 * @property {number} offsetX CSS px offset of the mosaic in the container
 * @property {number} offsetY CSS px offset of the mosaic in the container
 * @property {TilePlacement[]} tiles
 */

/**
 * Normalized Web Mercator X in [0, 1] (zoom-independent).
 * @param {number} lng
 * @returns {number}
 */
export function mercatorX(lng) {
  return (Math.max(-180, Math.min(180, lng)) + 180) / 360;
}

/**
 * Normalized Web Mercator Y in [0, 1] (zoom-independent).
 * @param {number} lat
 * @returns {number}
 */
export function mercatorY(lat) {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / Math.PI) / 2;
}

/**
 * Bounding box of finite [lat, lng] points; null when there are none.
 * @param {LatLng[]} points
 * @returns {{ minLat: number, maxLat: number, minLng: number, maxLng: number } | null}
 */
export function computeBounds(points) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const point of points) {
    if (
      !point ||
      typeof point.lat !== 'number' ||
      typeof point.lng !== 'number' ||
      !Number.isFinite(point.lat) ||
      !Number.isFinite(point.lng) ||
      point.lat < -90 ||
      point.lat > 90 ||
      point.lng < -180 ||
      point.lng > 180
    ) {
      continue;
    }
    if (point.lat < minLat) minLat = point.lat;
    if (point.lat > maxLat) maxLat = point.lat;
    if (point.lng < minLng) minLng = point.lng;
    if (point.lng > maxLng) maxLng = point.lng;
  }
  if (minLat === Infinity) {
    return null;
  }
  return { minLat, maxLat, minLng, maxLng };
}

/**
 * OSM standard tile URL for one tile; null for an out-of-range y.
 * @param {number} z
 * @param {number} x
 * @param {number} y
 * @returns {string | null}
 */
export function buildTileUrl(z, x, y) {
  const n = 2 ** z;
  if (!Number.isInteger(z) || z < 0 || z > 22) return null;
  if (y < 0 || y >= n) return null;
  const wrappedX = ((x % n) + n) % n;
  return OSM_TILE_URL_TEMPLATE
    .replace('{z}', String(z))
    .replace('{x}', String(wrappedX))
    .replace('{y}', String(y));
}

/**
 * Chooses the tile zoom + 4x3 mosaic placement for a route inside a
 * container. The mosaic covers the container (cover crop, centered);
 * zoom fitting uses only the visible fraction of the mosaic so the
 * route always stays in view on both wide and tall containers.
 *
 * @param {MapLayoutInput} input
 * @returns {StaticMapLayout}
 */
export function computeStaticMapLayout(input) {
  const { points, width, height } = input;
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const mosaicWidth = GRID_COLS * TILE_SIZE;
  const mosaicHeight = GRID_ROWS * TILE_SIZE;
  const containerAspect = w / h;
  const mosaicAspect = mosaicWidth / mosaicHeight;
  // Visible pixels of the mosaic when it is cover-fitted and centered.
  const visibleWidth = mosaicWidth * Math.min(1, containerAspect / mosaicAspect);
  const visibleHeight = mosaicHeight * Math.min(1, mosaicAspect / containerAspect);
  const availableWidth = Math.max(1, visibleWidth * (1 - 2 * MAP_PADDING_RATIO));
  const availableHeight = Math.max(1, visibleHeight * (1 - 2 * MAP_PADDING_RATIO));

  const bounds = computeBounds(points);
  let centerX = mercatorX(DEFAULT_CENTER_LNG);
  let centerY = mercatorY(DEFAULT_CENTER_LAT);
  let bboxWidth = 0;
  let bboxHeight = 0;
  if (bounds) {
    const x0 = mercatorX(bounds.minLng);
    const x1 = mercatorX(bounds.maxLng);
    const y0 = mercatorY(bounds.maxLat);
    const y1 = mercatorY(bounds.minLat);
    centerX = (x0 + x1) / 2;
    centerY = (y0 + y1) / 2;
    bboxWidth = x1 - x0;
    bboxHeight = y1 - y0;
  }

  let zoom = DEFAULT_ZOOM;
  if (bboxWidth > 0 || bboxHeight > 0) {
    // World px at zoom z = fraction * TILE_SIZE * 2^z.
    const fit = Math.min(
      availableWidth / Math.max(bboxWidth * TILE_SIZE, 1e-9),
      availableHeight / Math.max(bboxHeight * TILE_SIZE, 1e-9)
    );
    const z = Math.floor(Math.log2(fit));
    zoom = Number.isFinite(z) ? Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z)) : DEFAULT_ZOOM;
  }

  const worldSize = TILE_SIZE * 2 ** zoom;
  const originX = centerX * worldSize - mosaicWidth / 2;
  const originY = centerY * worldSize - mosaicHeight / 2;
  const scale = Math.max(w / mosaicWidth, h / mosaicHeight);
  const offsetX = (w - mosaicWidth * scale) / 2;
  const offsetY = (h - mosaicHeight * scale) / 2;
  const maxTileIndex = 2 ** zoom - 1;
  const firstTileX = Math.floor(originX / TILE_SIZE);
  const firstTileY = Math.floor(originY / TILE_SIZE);
  const lastTileX = Math.floor((originX + mosaicWidth - 0.001) / TILE_SIZE);
  const lastTileY = Math.floor((originY + mosaicHeight - 0.001) / TILE_SIZE);

  /** @type {TilePlacement[]} */
  const tiles = [];
  for (let ty = firstTileY; ty <= lastTileY; ty += 1) {
    if (ty < 0 || ty > maxTileIndex) continue;
    for (let tx = firstTileX; tx <= lastTileX; tx += 1) {
      const n = maxTileIndex + 1;
      const wrappedX = ((tx % n) + n) % n;
      const url = buildTileUrl(zoom, wrappedX, ty);
      if (!url) continue;
      tiles.push({
        key: `${zoom}/${wrappedX}/${ty}`,
        z: zoom,
        x: wrappedX,
        y: ty,
        url,
        left: offsetX + (tx * TILE_SIZE - originX) * scale,
        top: offsetY + (ty * TILE_SIZE - originY) * scale,
        size: TILE_SIZE * scale
      });
    }
  }

  return {
    width: w,
    height: h,
    zoom,
    worldSize,
    originX,
    originY,
    scale,
    offsetX,
    offsetY,
    tiles
  };
}

/**
 * Projects one [lat, lng] point into CSS-pixel container space.
 * @param {number} lat
 * @param {number} lng
 * @param {StaticMapLayout} layout
 * @returns {{ x: number, y: number }}
 */
export function projectPoint(lat, lng, layout) {
  const worldX = mercatorX(lng) * layout.worldSize;
  const worldY = mercatorY(lat) * layout.worldSize;
  return {
    x: layout.offsetX + (worldX - layout.originX) * layout.scale,
    y: layout.offsetY + (worldY - layout.originY) * layout.scale
  };
}

/**
 * SVG path data (`M x y L x y ...`) for a [lat, lng] polyline in
 * CSS-pixel container space.
 * @param {[number, number][]} positions
 * @param {StaticMapLayout} layout
 * @returns {string}
 */
export function buildPolylinePath(positions, layout) {
  const parts = [];
  for (const pair of positions) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const [lat, lng] = pair;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const point = projectPoint(lat, lng, layout);
    const x = Math.round(point.x * 10) / 10;
    const y = Math.round(point.y * 10) / 10;
    parts.push(`${parts.length === 0 ? 'M' : 'L'}${x} ${y}`);
  }
  return parts.join(' ');
}

/**
 * Tile vs schematic mode: a tile failure is keyed to the route identity,
 * so changing the route retries tiles while the same route stays on the
 * clean schematic fallback instead of rendering broken images.
 * @param {{ failureKey: string | null, routeKey: string }} state
 * @returns {'tiles' | 'schematic'}
 */
export function resolveTileMode(state) {
  return state.failureKey !== null && state.failureKey === state.routeKey ? 'schematic' : 'tiles';
}

/**
 * Combined map notice text for tile/OSRM degradation.
 * @param {boolean} tileFailed
 * @param {boolean} osrmFailed
 * @returns {string}
 */
export function buildMapNotice(tileFailed, osrmFailed) {
  return [
    tileFailed ? TILE_NOTICE_TEXT : null,
    osrmFailed ? OSRM_NOTICE_TEXT : null
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Accessible figure caption naming the map's endpoints.
 * @param {{ startName?: string | null, destinationName?: string | null, nodeCount?: number }} input
 * @returns {string}
 */
export function describeMapLabel(input) {
  const { startName, destinationName, nodeCount = 0 } = input;
  if (startName && destinationName) {
    return `Route map from ${startName} to ${destinationName}. A marks the start, B the destination, T each transfer stop.`;
  }
  return `Transit network overview map showing ${nodeCount} stops.`;
}
