/**
 * Test-only oracle: the adjacency clone PR-07 deleted from k-shortest.js.
 *
 * Kept verbatim (modulo type-import paths) so the relaxation-time ban-set
 * search can be compared against the exact search space the clone produced:
 * banned node buckets are dropped entirely and any edge whose reference or
 * destination is banned is filtered out.
 *
 * Production code must not import this.
 */

/**
 * @param {Map<string, import('../../types.js').RoutingEdge[]>} graph
 * @param {Set<string>} bannedNodes
 * @param {Set<import('../../types.js').RoutingEdge>} bannedEdges
 * @returns {Map<string, import('../../types.js').RoutingEdge[]>}
 */
export function cloneGraphWithout(graph, bannedNodes, bannedEdges) {
  /** @type {Map<string, import('../../types.js').RoutingEdge[]>} */
  const clone = new Map();
  for (const [nodeId, bucket] of graph) {
    if (bannedNodes.has(nodeId)) {
      continue;
    }
    clone.set(
      nodeId,
      bucket.filter((edge) => !bannedEdges.has(edge) && !bannedNodes.has(edge.to))
    );
  }
  return clone;
}
