// Single OSRM routing helper (PR-09 slices 1-3).
//
// One place builds the OSRM URL, applies fetch options with a timeout
// composed into the caller's AbortSignal, validates the response
// (code === 'Ok', geometry present, coordinates sane), and normalizes
// every failure into a discriminated result. Callers never throw-catch
// fetch internals: 'ok' carries [lat, lng] pairs, 'failed' means "draw
// the straight-line fallback and say so", 'aborted' means the caller
// went away (route change/unmount) and nothing should be applied.

/** @type {number} */
export const OSRM_TIMEOUT_MS = 5000;

const OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';

/**
 * @typedef {Object} LatLngPoint
 * @property {number} lat
 * @property {number} lng
 */

/**
 * @typedef {{status: 'ok', coords: [number, number][]}
 *   | {status: 'failed', reason: 'http'|'network'|'timeout'|'invalid'}
 *   | {status: 'aborted'}} OsrmResult
 */

/**
 * Builds the direct OSRM route URL for one leg (`lng,lat;lng,lat`).
 *
 * @param {LatLngPoint} from
 * @param {LatLngPoint} to
 * @returns {string}
 */
export function buildOsrmUrl(from, to) {
  return `${OSRM_BASE}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
}

/**
 * Validates raw GeoJSON `[lng, lat]` pairs and flips them to `[lat, lng]`.
 * Returns null for anything unusable: fewer than 2 points, a non-pair,
 * non-finite numbers, or out-of-range coordinates.
 *
 * @param {unknown} value
 * @returns {[number, number][] | null}
 */
function toLatLngPairs(value) {
  if (!Array.isArray(value) || value.length < 2) {
    return null;
  }
  /** @type {[number, number][]} */
  const coords = [];
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length < 2) {
      return null;
    }
    const [lng, lat] = pair;
    if (
      typeof lng !== 'number' || typeof lat !== 'number' ||
      !Number.isFinite(lng) || !Number.isFinite(lat) ||
      lng < -180 || lng > 180 || lat < -90 || lat > 90
    ) {
      return null;
    }
    coords.push([lat, lng]);
  }
  return coords;
}

/**
 * Fetches road-accurate coordinates for one leg. Never rejects.
 *
 * @param {LatLngPoint} from
 * @param {LatLngPoint} to
 * @param {Object} [options]
 * @param {AbortSignal} [options.signal] Caller signal (route change/unmount).
 * @param {number} [options.timeoutMs]
 * @param {(url: string, init: {signal: AbortSignal}) => Promise<{ok: boolean, json: () => Promise<unknown>}>} [options.fetchImpl]
 * @returns {Promise<OsrmResult>}
 */
export async function fetchOsrmCoords(from, to, options = {}) {
  const { signal, timeoutMs = OSRM_TIMEOUT_MS, fetchImpl = fetch } = options;
  if (signal?.aborted) {
    return { status: 'aborted' };
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener('abort', onCallerAbort, { once: true });
  try {
    const response = await fetchImpl(buildOsrmUrl(from, to), { signal: controller.signal });
    if (!response.ok) {
      return { status: 'failed', reason: 'http' };
    }
    /** @type {{code?: unknown, routes?: Array<{geometry?: {coordinates?: unknown}}>}} */
    let data;
    try {
      data = /** @type {typeof data} */ (await response.json());
    } catch {
      // Abort/timeout can land while the body streams in; classify it
      // exactly like the outer catch instead of misreporting invalid.
      if (signal?.aborted) {
        return { status: 'aborted' };
      }
      return { status: 'failed', reason: timedOut ? 'timeout' : 'invalid' };
    }
    if (data?.code !== 'Ok') {
      return { status: 'failed', reason: 'invalid' };
    }
    const coords = toLatLngPairs(data.routes?.[0]?.geometry?.coordinates);
    if (coords === null) {
      return { status: 'failed', reason: 'invalid' };
    }
    return { status: 'ok', coords };
  } catch {
    if (signal?.aborted) {
      return { status: 'aborted' };
    }
    return { status: 'failed', reason: timedOut ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}
