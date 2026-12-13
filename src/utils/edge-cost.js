/**
 * Edge-cost policy for Saan Punta routing.
 *
 * Routing policy lives HERE, deliberately separate from graph traversal:
 * the Dijkstra engine (Phase 3) must stay ignorant of WHY an edge costs what
 * it costs, so future profiles (fare / time / walking penalty / transfer
 * penalty) can change weights without touching search logic.
 *
 * With no profile selected the composition reduces EXACTLY to the legacy
 * bounded-DFS ranking basis:
 *   - cost = the leg's canonical fare (MINIMUM for ranged fares),
 *   - discount flag flows through,
 *   - walking legs cost 0.
 *
 * Named profiles (see ./profiles.js) layer time/walk terms on top. This module
 * also owns the path-level service transition policy used by Dijkstra.
 */
import { calcLegFareAmount } from './fares';
import { MODE_SPEED_KMH, resolveProfile } from './profiles';

/**
 * Straight-line safety factor: dataset legs are NOT all ≥ their endpoints'
 * straight-line distance (83 of 354 are shorter; min ratio ≈ 0.6034,
 * measured against routes.json). 0.6 keeps the geometric heuristic
 * admissible on today's data; the admissibility test re-proves it against
 * Dijkstra costs so a data change that breaks it fails loudly.
 */
export const HEURISTIC_SAFETY = 0.6;

/**
 * Minimum distance-proportional cost per km (pesos) under the active profile,
 * over the modes that can actually be traversed (profile exclusions dropped).
 * The fare term is flat per leg (base fare dominates), so its per-km floor
 * tends to 0 and is excluded; the per-leg stepPenalty and transfer penalties
 * are likewise distance-independent. Only the time-value term (and the walk
 * penalty on walk legs) scale with distance. Returns 0 when no profile term
 * is distance-proportional (timeValuePerMinute = 0), in which case the A*
 * heuristic is provably 0 and A* degenerates to Dijkstra.
 *
 * @param {import('./types.js').RoutingProfile} profile
 * @returns {number} Non-negative pesos per km.
 */
export function minCostPerKm(profile) {
  const excluded = new Set(profile.excludedModes ?? []);
  /** @type {number} */
  let best = Infinity;
  for (const mode of /** @type {import('./types.js').TransportMode[]} */ (Object.keys(MODE_SPEED_KMH))) {
    if (excluded.has(mode)) {
      continue;
    }
    const speed = MODE_SPEED_KMH[mode];
    const rate =
      profile.weights.timeValuePerMinute * (60 / speed) +
      (mode === 'walk' ? profile.weights.walkPenaltyPerKm : 0);
    if (rate < best) {
      best = rate;
    }
  }
  return best === Infinity ? 0 : Math.max(0, best);
}

/**
 * Great-circle distance in km between two geographic points.
 *
 * @param {{lat: number, lng: number}} a
 * @param {{lat: number, lng: number}} b
 * @returns {number}
 */
export function haversineKm(a, b) {
  const R = 6371;
  const toRad = (/** @type {number} */ degrees) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Estimated travel minutes for one leg at the MODE_SPEED_KMH average for its
 * mode. Single source for the ETA shown in the UI and the time term inside
 * calculateEdgeCost, so display and routing can never drift apart.
 *
 * @param {import('./types.js').TransportMode} mode
 * @param {number} distanceKm Leg distance in kilometers.
 * @returns {number} Estimated travel minutes (unrounded).
 */
export function calculateLegMinutes(mode, distanceKm) {
  const speed = MODE_SPEED_KMH[mode] ?? 15;
  return (distanceKm / speed) * 60;
}

/**
 * Resolves and validates the hard path constraints on a routing options
 * object. Constraints are cumulative ceilings enforced during search, never
 * part of the cost function; undefined/null means unconstrained.
 *
 * @param {import('./types.js').RoutingOptions} [options]
 * @returns {{maxFare: number, maxWalkDistanceKm: number}} Infinity when unset.
 * @throws {RangeError} When a ceiling is negative or non-finite.
 */
export function resolveConstraints(options = {}) {
  /** @type {(value: number|null|undefined, name: string) => number} */
  const resolve = (value, name) => {
    if (value === undefined || value === null) {
      return Infinity;
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`Invalid ${name}: ${value}`);
    }
    return value;
  };
  return {
    maxFare: resolve(options.maxFare, 'maxFare'),
    maxWalkDistanceKm: resolve(options.maxWalkDistanceKm, 'maxWalkDistanceKm')
  };
}

/**
 * Collision-safe fingerprint of the fare-affecting inputs: the discount flag
 * (normalized `=== true`, same as the amount path), the three mode
 * preferences (normalized to their defaults with `??`, same as the amount
 * path), and the resolved-profile identity/weights/excludedModes when a
 * profile object is supplied (or the profileId string otherwise — never
 * resolved here, so this cannot throw or reorder validation). The fare
 * amount itself does not read the profile today; recording it keeps one
 * entry per profile instead of one shared entry, a deliberate forward-compat
 * width with bounded cost (see the cache note). Fare-irrelevant options
 * (algorithm, ceilings, maxRoutes) are excluded. JSON encoding of the field
 * tuple keeps boundaries unambiguous for arbitrary string values.
 *
 * @param {import('./types.js').RoutingOptions} [options]
 * @param {import('./types.js').RoutingProfile} [profile] Already-resolved profile, when the caller has one.
 * @returns {string}
 */
export function fareOptionsFingerprint(options = {}, profile = undefined) {
  const profileKey =
    profile !== undefined && profile !== null
      ? [
          profile.id,
          profile.weights.fareWeight,
          profile.weights.timeValuePerMinute,
          profile.weights.walkPenaltyPerKm,
          profile.weights.transferPenalty,
          profile.weights.stepPenalty,
          profile.excludedModes ?? []
        ]
      : [`id:${options.profileId ?? ''}`];
  return JSON.stringify([
    profileKey,
    options.isDiscounted === true,
    options.tricycleMode ?? 'shared',
    options.busPreference ?? 'aircon',
    options.trainPreference ?? 'svc'
  ]);
}

/**
 * Per-leg fare cache: leg object identity → fingerprint → amount. Keyed by
 * the leg OBJECT (WeakMap), never by leg id: synthetic legs reusing an id
 * with different fare-relevant fields price independently. Dataset legs are
 * expanded once per session and never mutated, so cached amounts stay
 * valid; entries die with their leg object, and each leg's inner map only
 * grows by fingerprints actually used on it (bounded by the profiles and
 * preference combinations a session can select), so growth cannot outlive
 * the dataset.
 */
const legFareCache = new WeakMap();

/**
 * Resolves one edge's fare through the shared cache for a fixed options +
 * profile. Build the pricer once per search: the fingerprint and the
 * normalized fare options are computed once, and the per-edge work is a
 * WeakMap lookup. The fingerprint cannot be mismatched with the options
 * because the caller no longer supplies it.
 *
 * @param {import('./types.js').RoutingOptions} [options]
 * @param {import('./types.js').RoutingProfile} [profile] Already-resolved profile, when the caller has one.
 * @returns {(edge: import('./types.js').RoutingEdge) => number} Non-negative canonical fare.
 */
export function makeFarePricer(options = {}, profile = undefined) {
  const fingerprint = fareOptionsFingerprint(options, profile);
  const legOptions = {
    tricycleMode: options.tricycleMode ?? 'shared',
    busPreference: options.busPreference ?? 'aircon',
    trainPreference: options.trainPreference ?? 'svc'
  };
  const isDiscounted = options.isDiscounted === true;
  return (edge) => {
    let byFingerprint = legFareCache.get(edge.leg);
    if (byFingerprint === undefined) {
      byFingerprint = new Map();
      legFareCache.set(edge.leg, byFingerprint);
    }
    let fare = byFingerprint.get(fingerprint);
    if (fare === undefined) {
      fare = Math.max(0, calcLegFareAmount(edge.leg, isDiscounted, legOptions));
      byFingerprint.set(fingerprint, fare);
    }
    return fare;
  };
}

/**
 * Builds the fare/cost pair used by one search (or, when ceilings differ
 * only, by a group of searches such as Yen spurs). The fare pricer is shared
 * through the leg cache; the composed cost is memoized once per edge, since it
 * depends only on edge + options + profile (never on ceilings or service
 * state).
 *
 * @param {import('./types.js').RoutingOptions} [options]
 * @param {import('./types.js').RoutingProfile} [profile] Already-resolved profile, when the caller has one.
 * @returns {import('./types.js').EdgePricing}
 */
export function makeEdgePricing(options = {}, profile = undefined) {
  const fare = makeFarePricer(options, profile);
  /** @type {Map<import('./types.js').RoutingEdge, number>} */
  const costByEdge = new Map();
  return {
    fare,
    cost: (edge) => {
      let cost = costByEdge.get(edge);
      if (cost === undefined) {
        cost = calculateEdgeCost(edge, options, profile, fare(edge));
        costByEdge.set(edge, cost);
      }
      return cost;
    }
  };
}

/**
 * Post-discount fare consumed by one directed edge (constraint resource).
 * Convenience wrapper for one-off callers; search loops build
 * makeFarePricer once instead.
 *
 * @param {import('./types.js').RoutingEdge} edge
 * @param {import('./types.js').RoutingOptions} [options]
 * @param {import('./types.js').RoutingProfile} [profile] Already-resolved profile, when the caller has one.
 * @returns {number} Non-negative canonical fare.
 */
export function calculateLegFareAmount(edge, options = {}, profile = undefined) {
  return makeFarePricer(options, profile)(edge);
}

/**
 * Walking distance consumed by one directed edge (constraint resource).
 *
 * @param {import('./types.js').RoutingEdge} edge
 * @returns {number} Kilometers walked on this edge (0 for non-walk modes).
 */
export function calculateLegWalkDistance(edge) {
  return edge.mode === 'walk' ? edge.distance : 0;
}

/**
 * Computes the traversal weight of one directed edge under the active profile.
 *
 * @param {import('./types.js').RoutingEdge} edge Directed edge from buildRoutingGraph.
 * @param {import('./types.js').RoutingOptions} [options] Fare preferences, discount, profileId.
 * @param {import('./types.js').RoutingProfile} [profile] Already-resolved profile for search loops.
 * @param {number} [fareAmount] Precomputed calculateLegFareAmount for this edge under options/profile (search loops memoize it; 0 is honored).
 * @returns {number} Non-negative cost.
 */
export function calculateEdgeCost(edge, options = {}, profile = undefined, fareAmount = undefined) {
  const { weights } = profile ?? resolveProfile(options.profileId);
  const fare = fareAmount ?? calculateLegFareAmount(edge, options, profile);

  const minutes = calculateLegMinutes(edge.mode, edge.distance);
  const cost =
    weights.fareWeight * fare +
    weights.timeValuePerMinute * minutes +
    (edge.mode === 'walk' ? weights.walkPenaltyPerKm * edge.distance : 0) +
    weights.stepPenalty;

  return Math.max(0, cost);
}

/**
 * Prices a service transition and carries the last boarded service over walks.
 *
 * @param {import('./types.js').RoutingEdge} edge
 * @param {import('./types.js').ServiceKey|null} [previousServiceKey]
 * @param {number} [transferPenalty]
 * @returns {{transitionCost: number, nextServiceKey: import('./types.js').ServiceKey|null}}
 */
export function getEdgeTransition(edge, previousServiceKey = null, transferPenalty = 0) {
  if (edge.mode === 'walk') {
    return { transitionCost: 0, nextServiceKey: previousServiceKey };
  }

  const nextServiceKey = `${edge.mode}:${edge.leg.route_name ?? edge.mode}`;
  return {
    transitionCost:
      previousServiceKey === null || previousServiceKey === nextServiceKey ? 0 : transferPenalty,
    nextServiceKey
  };
}

/**
 * Scores an ordered edge sequence with the same service-transition policy as Dijkstra.
 *
 * @param {import('./types.js').RoutingEdge[]} edges
 * @param {import('./types.js').RoutingOptions} [options]
 * @param {import('./types.js').ServiceKey|null} [initialServiceKey]
 * @param {import('./types.js').RoutingProfile} [resolvedProfile] Already-resolved profile, when the caller has one.
 * @returns {{totalCost: number, lastServiceKey: import('./types.js').ServiceKey|null}}
 */
export function scoreEdgeSequence(edges, options = {}, initialServiceKey = null, resolvedProfile = undefined) {
  const profile = resolvedProfile ?? resolveProfile(options.profileId);
  const fareAmountFor = makeFarePricer(options, profile);
  let totalCost = 0;
  let lastServiceKey = initialServiceKey;

  for (const edge of edges) {
    const transition = getEdgeTransition(
      edge,
      lastServiceKey,
      profile.weights.transferPenalty
    );
    totalCost +=
      calculateEdgeCost(edge, options, profile, fareAmountFor(edge)) + transition.transitionCost;
    lastServiceKey = transition.nextServiceKey;
  }

  return { totalCost, lastServiceKey };
}

/**
 * Cumulative constraint resources consumed by an ordered edge sequence
 * (root-path budgeting for Yen spur searches).
 *
 * @param {import('./types.js').RoutingEdge[]} edges
 * @param {import('./types.js').RoutingOptions} [options]
 * @param {import('./types.js').RoutingProfile} [profile] Already-resolved profile, when the caller has one.
 * @returns {{totalFare: number, totalWalk: number}}
 */
export function accumulateEdgeResources(edges, options = {}, profile = undefined) {
  const fareAmountFor = makeFarePricer(options, profile);
  let totalFare = 0;
  let totalWalk = 0;
  for (const edge of edges) {
    totalFare += fareAmountFor(edge);
    totalWalk += calculateLegWalkDistance(edge);
  }
  return { totalFare, totalWalk };
}
