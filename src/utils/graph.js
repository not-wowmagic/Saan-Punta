/**
 * Path aggregation shared by the production engine and the legacy oracle.
 *
 * processPath is the ONLY production export here: it turns an ordered
 * LegacyPathStep sequence (Dijkstra edges or a legacy DFS path) into the
 * priced/displayed RouteResult the UI consumes. The bounded-DFS enumeration
 * that used to live in this module was moved verbatim to
 * __tests__/fixtures/legacy-dfs.js in PR-06; it is test-only now.
 */
import { calculateLegFare } from './fares';
import { calculateLegMinutes, getEdgeTransition } from './edge-cost';

/**
 * Aggregates information for a path: total distance, total legs, and fare breakdown.
 *
 * @param {import('./types.js').LegacyPathStep[]} path Single ordered path
 * @param {boolean} [isDiscounted] Whether senior/student/PWD discount is active
 * @param {import('./types.js').RoutingOptions} [options] Fare preferences (tricycleMode, busPreference, trainPreference)
 * @returns {import('./types.js').RouteResult} Calculated path details including costs and structured summary
 */
export function processPath(path, isDiscounted = false, options = {}) {
  let totalDistance = 0;
  let totalWalkDistance = 0;
  let totalEtaMinutes = 0;
  let transferCount = 0;
  /** @type {import('./types.js').ServiceKey | null} */
  let lastServiceKey = null;
  let minTotalFare = 0;
  let maxTotalFare = 0;
  const legsBreakdown = [];

  for (const step of path) {
    const { leg, nextNodeId, isReversed } = step;
    totalDistance += leg.distance_km;
    if (leg.mode === 'walk') {
      totalWalkDistance += leg.distance_km;
    }
    // Profile-independent transfer count, engine semantics: walks preserve
    // the last service, first boarding and same-service hops are free.
    const transition = getEdgeTransition(
      {
        leg,
        from: isReversed ? leg.to : leg.from,
        to: nextNodeId,
        direction: isReversed ? 'reverse' : 'forward',
        mode: leg.mode,
        distance: leg.distance_km
      },
      lastServiceKey,
      1
    );
    if (transition.transitionCost > 0) {
      transferCount += 1;
    }
    lastServiceKey = transition.nextServiceKey;

    // ETA is display-only: accumulated raw, rounded once at the end (2dp,
    // same convention as totalDistance/fares) so totals never drift.
    const etaMinutes = calculateLegMinutes(leg.mode, leg.distance_km);
    totalEtaMinutes += etaMinutes;

    const fareDetails = calculateLegFare(leg, isDiscounted, options);

    if (fareDetails.isRange) {
      // FareResult guarantees minFare/maxFare are set whenever isRange is true.
      minTotalFare += /** @type {number} */ (fareDetails.minFare);
      maxTotalFare += /** @type {number} */ (fareDetails.maxFare);
    } else {
      minTotalFare += fareDetails.fare;
      maxTotalFare += fareDetails.fare;
    }

    legsBreakdown.push({
      leg,
      fromNode: isReversed ? leg.to : leg.from,
      toNode: nextNodeId,
      isReversed,
      fareDetails,
      distance: leg.distance_km,
      etaMinutes: Math.round(etaMinutes * 100) / 100
    });
  }

  const isRange = minTotalFare !== maxTotalFare;

  return {
    legs: legsBreakdown,
    totalDistance: Math.round(totalDistance * 100) / 100,
    minTotalFare: Math.round(minTotalFare * 100) / 100,
    maxTotalFare: Math.round(maxTotalFare * 100) / 100,
    isRange,
    fareText: isRange
      ? `₱${Math.round(minTotalFare)} - ₱${Math.round(maxTotalFare)}`
      : `₱${(Math.round(minTotalFare * 100) / 100).toFixed(2)}`,
    legCount: path.length,
    transferCount,
    totalEtaMinutes: Math.round(totalEtaMinutes * 100) / 100,
    totalWalkDistance: Math.round(totalWalkDistance * 100) / 100
  };
}
