import { calculateLegFare } from './fares';
import { calculateLegMinutes, getEdgeTransition } from './edge-cost';

/**
 * Finds all simple paths from startNodeId to endNodeId using DFS.
 * Honors directionality: legs are two-way unless `bidirectional === false`,
 * which emits only the forward step (same contract as routing-graph.js).
 * 
 * @param {import('./types.js').TransitLeg[]} legs Route legs from routes.json
 * @param {string} startNodeId Start node ID
 * @param {string} endNodeId Destination node ID
 * @returns {import('./types.js').LegacyPathStep[][]} List of simple paths
 */
export function findPaths(legs, startNodeId, endNodeId) {
  if (!startNodeId || !endNodeId || startNodeId === endNodeId) {
    return [];
  }

  // ponytail: Pre-build adjacency list once to achieve O(V + E) lookup rather than O(E * V) scanning
  /** @type {Map<string, import('./types.js').LegacyPathStep[]>} */
  const adj = new Map();
  for (const leg of legs) {
    const forwardBucket = adj.get(leg.from) ?? [];
    forwardBucket.push({ leg, nextNodeId: leg.to, isReversed: false });
    adj.set(leg.from, forwardBucket);
    if (leg.bidirectional !== false) {
      const reverseBucket = adj.get(leg.to) ?? [];
      reverseBucket.push({ leg, nextNodeId: leg.from, isReversed: true });
      adj.set(leg.to, reverseBucket);
    }
  }

  /** @type {import('./types.js').LegacyPathStep[][]} */
  const paths = [];
  const visited = new Set();

  /**
   * @param {string} currentNodeId
   * @param {import('./types.js').LegacyPathStep[]} currentPath
   */
  function dfs(currentNodeId, currentPath) {
    if (currentNodeId === endNodeId) {
      paths.push([...currentPath]);
      return;
    }

    // Limit exploration depth to 5 legs (max 4 transfers) to avoid lag/freeze
    if (currentPath.length >= 5) {
      return;
    }

    visited.add(currentNodeId);

    const neighbors = adj.get(currentNodeId) || [];
    for (const { leg, nextNodeId, isReversed } of neighbors) {
      if (!visited.has(nextNodeId)) {
        // Prevent using the same leg twice in one path
        if (!currentPath.some(step => step.leg.id === leg.id)) {
          currentPath.push({ leg, nextNodeId, isReversed });
          dfs(nextNodeId, currentPath);
          currentPath.pop();
        }
      }
    }

    visited.delete(currentNodeId);
  }

  dfs(startNodeId, []);
  return paths;
}

/**
 * Aggregates information for a path: total distance, total legs, and fare breakdown.
 * 
 * @param {import('./types.js').LegacyPathStep[]} path Single path from findPaths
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

/**
 * Finds and sorts all paths between two nodes.
 * Sorted by:
 * 1. Total minimum fare (lowest first)
 * 2. Number of transfers/legs (fewer first)
 * 
 * @param {import('./types.js').TransitLeg[]} legs Legs array
 * @param {string} startNodeId Start node
 * @param {string} endNodeId Destination node
 * @param {boolean} [isDiscounted] Discount flag
 * @param {import('./types.js').RoutingOptions} [options] Route options (tricycleMode, busPreference, trainPreference)
 * @returns {import('./types.js').RouteResult[]} Sorted list of processed routes
 */
export function getSortedRoutes(legs, startNodeId, endNodeId, isDiscounted = false, options = {}) {
  const rawPaths = findPaths(legs, startNodeId, endNodeId);
  const processedPaths = rawPaths.map(path => processPath(path, isDiscounted, options));

  return processedPaths.sort((a, b) => {
    // Sort by minimum fare first
    if (a.minTotalFare !== b.minTotalFare) {
      return a.minTotalFare - b.minTotalFare;
    }
    // Then sort by number of legs
    return a.legCount - b.legCount;
  });
}
