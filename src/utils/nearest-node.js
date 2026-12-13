/**
 * Nearest-stop snapping for "Use my location" (PR-13 slice 7).
 *
 * Pure geometry over the shipped dataset nodes plus the honest copy for a
 * hit and a miss. No aliases, no synthetic stops, no city grouping: the
 * snapped node is a real dataset node, and the distance printed is the real
 * haversine distance from the fix the platform returned.
 */

/**
 * Snap radius. 500 m is about 6-7 minutes of walking, which is the usual
 * "walk to the stop" tolerance in Metro Manila and keeps the nearest stop
 * plausible instead of teleporting a commuter across a river or a highway.
 * Beyond it the app says so and asks for a manual choice.
 */
export const NEAREST_STOP_THRESHOLD_METERS = 500;

const EARTH_RADIUS_METERS = 6371008.8;
const toRadians = (/** @type {number} */ degrees) => (degrees * Math.PI) / 180;

/**
 * Great-circle distance between two lat/lng points.
 *
 * @param {{lat: number, lng: number}} a
 * @param {{lat: number, lng: number}} b
 * @returns {number} Meters.
 */
export function haversineMeters(a, b) {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * @param {import('./types.js').TransitNode[]} nodes
 * @param {{lat: number, lng: number}} coords
 * @returns {{node: import('./types.js').TransitNode, distanceMeters: number}|null}
 */
export function findNearestNode(nodes, coords) {
  let best = null;
  for (const node of nodes) {
    const distanceMeters = haversineMeters(coords, { lat: node.lat, lng: node.lng });
    if (best === null || distanceMeters < best.distanceMeters) {
      best = { node, distanceMeters };
    }
  }
  return best;
}

/**
 * @typedef {Object} NearestStopVerdict
 * @property {boolean} withinThreshold True when the stop may be snapped.
 * @property {string} message User-facing announcement.
 */

/**
 * Honest copy for a nearest-stop result. The threshold is inclusive.
 *
 * @param {{node: import('./types.js').TransitNode, distanceMeters: number}} nearest
 * @param {number} [thresholdMeters]
 * @returns {NearestStopVerdict}
 */
export function describeNearestStop(nearest, thresholdMeters = NEAREST_STOP_THRESHOLD_METERS) {
  // Compare the same whole-metre distance the copy prints, so a boundary
  // result cannot say "500 m away" and then refuse to snap to it.
  const roundedMeters = Math.round(nearest.distanceMeters);
  const withinThreshold = roundedMeters <= thresholdMeters;
  if (withinThreshold) {
    return {
      withinThreshold,
      message: `Closest stop: ${nearest.node.name}, ${roundedMeters} m away.`
    };
  }
  const distance =
    nearest.distanceMeters >= 1000
      ? `${(nearest.distanceMeters / 1000).toFixed(1)} km`
      : `${roundedMeters} m`;
  return {
    withinThreshold,
    message: `No stops near you. The closest stop is ${nearest.node.name}, ${distance} away. Choose a stop manually.`
  };
}
