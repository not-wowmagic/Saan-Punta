/**
 * Legacy bounded-DFS oracle — TEST-ONLY, not production code.
 *
 * Moved verbatim from src/utils/graph.js in PR-06 (engine dedupe) so the
 * production graph module keeps only processPath. findPaths + getSortedRoutes
 * stay byte-identical to the pre-move implementation; only the processPath
 * import was added here. Callers are the regression/parity tests in this
 * directory and benchmarks/routing.bench.js. Production routing is Dijkstra /
 * Yen (src/utils/dijkstra.js, src/utils/k-shortest.js).
 */
import { processPath } from '../../graph';

/**
 * Finds all simple paths from startNodeId to endNodeId using DFS.
 * Honors directionality: legs are two-way unless `bidirectional === false`,
 * which emits only the forward step (same contract as routing-graph.js).
 *
 * @param {import('../../types.js').TransitLeg[]} legs Route legs from routes.json
 * @param {string} startNodeId Start node ID
 * @param {string} endNodeId Destination node ID
 * @returns {import('../../types.js').LegacyPathStep[][]} List of simple paths
 */
export function findPaths(legs, startNodeId, endNodeId) {
  if (!startNodeId || !endNodeId || startNodeId === endNodeId) {
    return [];
  }

  // ponytail: Pre-build adjacency list once to achieve O(V + E) lookup rather than O(E * V) scanning
  /** @type {Map<string, import('../../types.js').LegacyPathStep[]>} */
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

  /** @type {import('../../types.js').LegacyPathStep[][]} */
  const paths = [];
  const visited = new Set();

  /**
   * @param {string} currentNodeId
   * @param {import('../../types.js').LegacyPathStep[]} currentPath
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
 * Finds and sorts all paths between two nodes.
 * Sorted by:
 * 1. Total minimum fare (lowest first)
 * 2. Number of transfers/legs (fewer first)
 *
 * @param {import('../../types.js').TransitLeg[]} legs Legs array
 * @param {string} startNodeId Start node
 * @param {string} endNodeId Destination node
 * @param {boolean} [isDiscounted] Discount flag
 * @param {import('../../types.js').RoutingOptions} [options] Route options (tricycleMode, busPreference, trainPreference)
 * @returns {import('../../types.js').RouteResult[]} Sorted list of processed routes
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
