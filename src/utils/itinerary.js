/**
 * Plain-text itinerary formatter for the clipboard (PR-13 slice 4).
 *
 * Pure: takes the already-computed route plus display names and returns a
 * stable, human-readable text block. No URLs, storage keys, markup or
 * secrets go into the payload — a pasted itinerary is just the journey the
 * user sees. The format is asserted verbatim in the unit tests so a copy
 * regression is a test failure, not a vibe.
 */
import { MODE_LABELS } from './constants';

/**
 * @typedef {Object} FormatItineraryOptions
 * @property {import('./types.js').RouteResult} route
 * @property {Record<string, import('./types.js').TransitNode>} nodesById
 * @property {string} startNode
 * @property {string} destinationNode
 * @property {boolean} [isDiscounted]
 * @property {string} [profileLabel] Active routing profile label, when shown.
 */

/**
 * @param {string} id
 * @param {Record<string, import('./types.js').TransitNode>} nodesById
 * @returns {string}
 */
function nodeName(id, nodesById) {
  return nodesById[id]?.name ?? id;
}

/**
 * @param {FormatItineraryOptions} options
 * @returns {string}
 */
export function formatItinerary(options) {
  const { route, nodesById, startNode, destinationNode, isDiscounted = false, profileLabel } = options;
  const eta = route.legs.reduce((sum, step) => sum + Math.ceil(step.etaMinutes), 0);
  const transfers =
    route.transferCount === 0
      ? 'Direct'
      : `${route.transferCount} transfer${route.transferCount === 1 ? '' : 's'}`;

  /** @type {string[]} */
  const lines = [
    'Saan Punta — commute itinerary',
    `${nodeName(startNode, nodesById)} → ${nodeName(destinationNode, nodesById)}`,
    `Fare: ${route.fareText} · ${route.totalDistance.toFixed(1)} km · ~${eta} min · ${transfers}`
  ];
  if (route.totalWalkDistance >= 0.05) {
    lines.push(`Walk: ${route.totalWalkDistance.toFixed(1)} km`);
  }
  if (isDiscounted) {
    lines.push('Discount: concessionary discount applied (20% road, 50% rail).');
  }
  if (profileLabel) {
    lines.push(`Profile: ${profileLabel}`);
  }

  route.legs.forEach((step, index) => {
    const label = MODE_LABELS[step.leg.mode] ?? step.leg.mode;
    lines.push('');
    lines.push(`${index + 1}. ${label}${step.leg.route_name ? ` (${step.leg.route_name})` : ''}`);
    lines.push(`   ${nodeName(step.fromNode, nodesById)} → ${nodeName(step.toNode, nodesById)}`);
    lines.push(
      `   ${step.distance.toFixed(1)} km · ~${Math.ceil(step.etaMinutes)} min · ${step.fareDetails.text}`
    );
  });

  lines.push('');
  lines.push('Fares are estimates, not official quotes.');
  return lines.join('\n');
}
