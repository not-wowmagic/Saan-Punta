/**
 * Shared assertions for priced routes in tests.
 *
 * `routeIds` is the ordered leg-id identity; `routeCost` rebuilds the engine
 * edge sequence from a RouteResult and re-scores it, which is the only way to
 * compare Yen alternatives by internal cost rather than display fare.
 */
import { scoreEdgeSequence } from '../../edge-cost';
import { resolveProfile } from '../../profiles';

/**
 * @param {import('../../types.js').RouteResult} route
 * @returns {string}
 */
export function routeIds(route) {
  return route.legs.map((step) => step.leg.id).join('>');
}

/**
 * @param {import('../../types.js').RouteResult} route
 * @param {import('../../types.js').RoutingOptions} options
 * @returns {number}
 */
export function routeCost(route, options) {
  const profile = resolveProfile(options.profileId);
  const edges = route.legs.map((step) => ({
    leg: step.leg,
    from: step.fromNode,
    to: step.toNode,
    direction: /** @type {'forward'|'reverse'} */ (step.isReversed ? 'reverse' : 'forward'),
    mode: step.leg.mode,
    distance: step.leg.distance_km
  }));
  return scoreEdgeSequence(edges, options, null, profile).totalCost;
}
