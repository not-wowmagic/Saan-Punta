/**
 * Weighted shortest-path search for Saan Punta.
 *
 * Dijkstra over the cached routing graph is the primary routing primitive,
 * replacing bounded-DFS enumeration:
 *   - non-negative edge costs are guaranteed by the calculateEdgeCost policy,
 *   - predecessor tracking reconstructs the winning path exactly once,
 *   - cost ties are broken by fewer legs (mirrors the legacy sort order),
 *   - unreachable targets resolve to null instead of throwing,
 *   - legs and graph structures are never mutated during search.
 *
 * ONE loop serves every variant (see search()): unconstrained node-only,
 * unconstrained with transfer-aware (node, service) state, and hard-ceiling
 * label-correcting search. The variants differ only in their frontier policy
 * and state key, never in heap ordering, relaxation or reconstruction.
 */
import {
  HEURISTIC_SAFETY,
  calculateLegWalkDistance,
  getEdgeTransition,
  haversineKm,
  makeEdgePricing,
  minCostPerKm,
  resolveConstraints
} from './edge-cost';
import { MinHeap } from './min-heap';
import { buildRoutingGraph } from './routing-graph';
import { processPath } from './graph';
import { resolveExcludedModes, resolveProfile } from './profiles';

/** @typedef {{nodeId: string, serviceKey: import('./types.js').ServiceKey|null}} SearchState */
/**
 * Heap entry. `cost` is the push-time priority key (g for Dijkstra/labeled,
 * g+h for A*); tie-breaking always falls back to (gCost, hops) so A* explores
 * in the same order as Dijkstra among equal-priority entries.
 *
 * @typedef {{nodeId: string, cost: number, gCost: number, hops: number}} HeapEntry
 */
/**
 * One accepted arrival in the search tree. `state` is the frontier key (the
 * node id for node-only searches, or an interned (node, last service) object
 * for transfer-aware searches). `parent` chains the winning prefix, so all
 * variants share one reconstruction. `cost` is the HEAP PRIORITY only
 * (gCost + heuristic), assigned when the arrival is accepted; dominance and
 * improve checks always use `gCost`, never `cost`. `fare`/`walk` are
 * constraint resources (zero when unconstrained); `alive` is the
 * label-correcting liveness flag (always true for best-per-state frontiers).
 *
 * @typedef {{nodeId: string, serviceKey: import('./types.js').ServiceKey|null, state: string|SearchState, cost: number, gCost: number, hops: number, fare: number, walk: number, parent: SearchNode|null, edge: import('./types.js').RoutingEdge|null, alive: boolean}} SearchNode
 */
/** @typedef {(nodeId: string) => number} HeuristicFunction */
/**
 * Nodes and edge references removed from one search's space, applied at
 * relaxation time. `nodes` behaves like a missing adjacency bucket: the node
 * is never expanded and no incoming edge to it is relaxed. Used by Yen spur
 * searches, which must exclude the root prefix and already-deviated edges
 * without cloning the graph.
 *
 * @typedef {{nodes: Set<string>, edges: Set<import('./types.js').RoutingEdge>}} BannedSearchSpace
 */

/**
 * Search priority: (cost, gCost, hops). A* puts g+h in `cost`; equal-priority
 * entries keep Dijkstra's g/hops tie-break.
 *
 * @param {HeapEntry} a
 * @param {HeapEntry} b
 * @returns {number}
 */
function compareHeapEntries(a, b) {
  if (a.cost !== b.cost) {
    return a.cost - b.cost;
  }
  if (a.gCost !== b.gCost) {
    return a.gCost - b.gCost;
  }
  return a.hops - b.hops;
}

/**
 * Options for repeated search runs that share pricing and/or ban sets (Yen
 * spurs). One context object keeps the public parameter tail stable.
 *
 * @typedef {{banned?: BannedSearchSpace, pricing?: import('./types.js').EdgePricing}} SearchContext
 */

/**
 * Resolves the search algorithm option. Default 'dijkstra' preserves today's
 * behavior exactly; anything else set is rejected.
 *
 * @param {import('./types.js').RoutingOptions} [options]
 * @returns {'dijkstra'|'astar'}
 * @throws {RangeError} When algorithm is set to an unknown value.
 */
export function resolveAlgorithm(options = {}) {
  const algorithm = options.algorithm;
  if (algorithm === undefined || algorithm === null || algorithm === 'dijkstra') {
    return 'dijkstra';
  }
  if (algorithm === 'astar') {
    return 'astar';
  }
  throw new RangeError(`Unknown search algorithm: ${algorithm}`);
}

/**
 * Builds the A* heuristic h(node) = HEURISTIC_SAFETY × minCostPerKm(profile) ×
 * straight-line km to the goal. Admissible for the active cost model: every
 * traversed leg costs at least minCostPerKm per km of its distance_km, leg
 * distances are ≥ HEURISTIC_SAFETY × straight-line on this dataset (see
 * edge-cost.js), and the triangle inequality bounds any path's total distance
 * below by the straight-line distance. Returns the zero heuristic when the
 * profile has no distance-proportional term (A* then degenerates to
 * Dijkstra) or when coordinates are unavailable for either endpoint.
 *
 * Exported for the admissibility test; production callers go through
 * dijkstraSearch/getCheapestRoute.
 *
 * @param {Map<string, {lat: number, lng: number}>|undefined} coordsById
 * @param {string} endNodeId
 * @param {import('./types.js').RoutingProfile} profile
 * @returns {HeuristicFunction}
 */
export function buildHeuristic(coordsById, endNodeId, profile) {
  const zero = () => 0;
  const rate = minCostPerKm(profile);
  if (rate <= 0 || coordsById === undefined) {
    return zero;
  }
  const goal = coordsById.get(endNodeId);
  if (goal === undefined) {
    return zero;
  }
  /**
   * @param {string} nodeId
   * @returns {number}
   */
  return (nodeId) => {
    if (nodeId === endNodeId) {
      return 0;
    }
    const point = coordsById.get(nodeId);
    if (point === undefined) {
      return 0;
    }
    return HEURISTIC_SAFETY * rate * haversineKm(point, goal);
  };
}

/**
 * Frontier key for one search. Profiles with a transfer penalty key by
 * (node, last service) so arriving at the same interchange on different lines
 * stays distinct; every other profile keys by node alone, ignoring any
 * initialServiceKey exactly as the old node-only loop did. Service-aware keys
 * are interned and reused, so repeated relaxations at one (node, service)
 * allocate no key.
 *
 * @param {boolean} trackService
 * @returns {(nodeId: string, serviceKey: import('./types.js').ServiceKey|null) => string|SearchState}
 */
function makeStateEncoder(trackService) {
  if (!trackService) {
    return (nodeId) => nodeId;
  }
  /** @type {Map<string, Map<import('./types.js').ServiceKey|null, SearchState>>} */
  const statesByNode = new Map();
  return (nodeId, serviceKey) => {
    let statesByService = statesByNode.get(nodeId);
    if (statesByService === undefined) {
      statesByService = new Map();
      statesByNode.set(nodeId, statesByService);
    }
    let state = statesByService.get(serviceKey);
    if (state === undefined) {
      state = { nodeId, serviceKey };
      statesByService.set(serviceKey, state);
    }
    return state;
  };
}

/**
 * The one search loop. Runs Dijkstra (or A* with the supplied heuristic) from
 * startNodeId to endNodeId over a prebuilt adjacency graph.
 *
 * Variant selection is the state key plus the frontier bookkeeping below:
 *   - no ceilings + transferPenalty 0: node-only best-per-state records;
 *   - no ceilings + transferPenalty > 0: (node, service) best-per-state records;
 *   - any ceiling: nondominated labels per (node, service) state, with
 *     maxFare and maxWalkDistanceKm enforced cumulatively (relaxations over a
 *     ceiling are pruned immediately).
 *
 * Heap order is always (priority cost, gCost, hops); the first live
 * destination entry popped wins and its parent chain is the path. Stats
 * count every pop (including lazily skipped entries) and every examined
 * outgoing edge, matching the pre-refactor loops exactly.
 *
 * @param {Map<string, import('./types.js').RoutingEdge[]>} graph
 * @param {string} startNodeId
 * @param {string} endNodeId
 * @param {number} transferPenalty
 * @param {Set<string>} excludedModes
 * @param {import('./types.js').EdgePricing} pricing Per-search fare and composed edge cost (excl. transfer).
 * @param {{poppedNodes: number, relaxedEdges: number}|undefined} stats
 * @param {import('./types.js').ServiceKey|null} initialServiceKey
 * @param {HeuristicFunction} heuristic
 * @param {{maxFare: number, maxWalkDistanceKm: number}} constraints
 * @param {BannedSearchSpace|null} banned
 * @returns {{edges: import('./types.js').RoutingEdge[], totalCost: number}|null}
 */
function search(
  graph,
  startNodeId,
  endNodeId,
  transferPenalty,
  excludedModes,
  pricing,
  stats,
  initialServiceKey,
  heuristic,
  constraints,
  banned
) {
  const trackService = transferPenalty > 0;
  const constrained =
    constraints.maxFare !== Infinity || constraints.maxWalkDistanceKm !== Infinity;
  const stateOf = makeStateEncoder(trackService);
  const heap = new MinHeap(compareHeapEntries);

  // Unconstrained frontier: one best (cost, hops) record per state. Accepts a
  // strict cost improvement or an equal-cost fewer-hop arrival; equal cost +
  // hops never replaces (first discovery wins). An improvement leaves the
  // older heap entry to be skipped as stale.
  /** @type {Map<string|SearchState, number>} */
  const bestCost = new Map();
  /** @type {Map<string|SearchState, number>} */
  const bestHops = new Map();

  // Constrained frontier: every state keeps its nondominated labels (cost,
  // hops, fare, walk). A label is dropped only when another label at the same
  // state is no worse on fare and walk and strictly better on cost (or equal
  // cost with no more hops), so a cheap prefix that burned the budget can
  // never crowd out a pricier feasible one. Sound because fares and walk
  // distances are non-negative.
  /** @type {Map<string|SearchState, SearchNode[]>} */
  const labelsByState = new Map();
  /**
   * @param {SearchNode} a
   * @param {SearchNode} b
   * @returns {boolean} True when a makes b useless for every feasible completion.
   */
  const dominates = (a, b) =>
    a.fare <= b.fare &&
    a.walk <= b.walk &&
    (a.gCost < b.gCost || (a.gCost === b.gCost && a.hops <= b.hops));
  /**
   * @param {SearchNode} candidate
   * @returns {boolean} True when the label is admitted to its state's frontier.
   */
  const admit = (candidate) => {
    const labels = labelsByState.get(candidate.state) ?? [];
    for (const existing of labels) {
      if (existing.alive && dominates(existing, candidate)) {
        return false;
      }
    }
    for (const existing of labels) {
      if (existing.alive && dominates(candidate, existing)) {
        existing.alive = false;
      }
    }
    labels.push(candidate);
    labelsByState.set(candidate.state, labels);
    return true;
  };

  const startServiceKey = trackService ? (initialServiceKey ?? null) : null;
  /** @type {SearchNode} */
  const start = {
    nodeId: startNodeId,
    serviceKey: startServiceKey,
    state: stateOf(startNodeId, startServiceKey),
    gCost: 0,
    cost: heuristic(startNodeId),
    hops: 0,
    fare: 0,
    walk: 0,
    parent: null,
    edge: null,
    alive: true
  };
  if (constrained) {
    admit(start);
  } else {
    bestCost.set(start.state, 0);
    bestHops.set(start.state, 0);
  }
  heap.push(start);

  /** @type {SearchNode|null} */
  let destination = null;
  while (heap.size > 0) {
    const current = /** @type {SearchNode} */ (heap.pop());
    if (stats) {
      stats.poppedNodes += 1;
    }
    if (
      constrained
        ? !current.alive
        : current.gCost > (bestCost.get(current.state) ?? Infinity) ||
          current.hops > (bestHops.get(current.state) ?? Infinity)
    ) {
      continue;
    }
    if (current.nodeId === endNodeId) {
      destination = current;
      break;
    }
    if (banned !== null && banned.nodes.has(current.nodeId)) {
      continue;
    }

    const outgoing = graph.get(current.nodeId) ?? [];
    for (const edge of outgoing) {
      // Banned edges/nodes were absent from the old per-spur graph clone, so
      // they are filtered before the examined-edge counter too.
      if (banned !== null && (banned.edges.has(edge) || banned.nodes.has(edge.to))) {
        continue;
      }
      if (stats) {
        stats.relaxedEdges += 1;
      }
      if (excludedModes.has(edge.mode)) {
        continue;
      }

      let fare = 0;
      let walk = 0;
      if (constrained) {
        fare = current.fare + pricing.fare(edge);
        if (fare > constraints.maxFare) {
          continue;
        }
        walk = current.walk + calculateLegWalkDistance(edge);
        if (walk > constraints.maxWalkDistanceKm) {
          continue;
        }
      }

      const transition = trackService
        ? getEdgeTransition(edge, current.serviceKey, transferPenalty)
        : null;
      const gCost =
        current.gCost + pricing.cost(edge) + (transition === null ? 0 : transition.transitionCost);
      const serviceKey = transition === null ? null : transition.nextServiceKey;
      /** @type {SearchNode} */
      const candidate = {
        nodeId: edge.to,
        serviceKey,
        state: stateOf(edge.to, serviceKey),
        gCost,
        cost: gCost,
        hops: current.hops + 1,
        fare,
        walk,
        parent: current,
        edge,
        alive: true
      };

      if (constrained) {
        if (admit(candidate)) {
          candidate.cost = gCost + heuristic(edge.to);
          heap.push(candidate);
        }
        continue;
      }
      const knownCost = bestCost.get(candidate.state);
      const knownHops = bestHops.get(candidate.state);
      if (
        knownCost === undefined ||
        candidate.gCost < knownCost ||
        (candidate.gCost === knownCost && candidate.hops < (knownHops ?? Infinity))
      ) {
        bestCost.set(candidate.state, candidate.gCost);
        bestHops.set(candidate.state, candidate.hops);
        candidate.cost = gCost + heuristic(edge.to);
        heap.push(candidate);
      }
    }
  }

  if (destination === null) {
    return null;
  }
  /** @type {import('./types.js').RoutingEdge[]} */
  const edges = [];
  for (let cursor = destination; cursor.parent !== null; cursor = cursor.parent) {
    edges.push(/** @type {import('./types.js').RoutingEdge} */ (cursor.edge));
  }
  edges.reverse();
  return { edges, totalCost: destination.gCost };
}

/**
 * Runs Dijkstra from startNodeId to endNodeId over a prebuilt routing graph.
 *
 * @param {Map<string, import('./types.js').RoutingEdge[]>} graph Adjacency from buildRoutingGraph.
 * @param {string} startNodeId
 * @param {string} endNodeId
 * @param {import('./types.js').RoutingOptions} [options] Fare preferences + discount flag + algorithm ('dijkstra' default | 'astar').
 * @param {{poppedNodes: number, relaxedEdges: number}} [stats] Caller-owned counters for observability.
 * @param {import('./types.js').ServiceKey|null} [initialServiceKey] Last service before a spur search.
 * @param {import('./types.js').CoordsById} [coordsById] Node coordinates enabling the A* heuristic; absent = h ≡ 0.
 * @param {SearchContext} [context] Shared ban set and/or pricing for repeated searches (Yen spurs); absent = whole graph, own pricing.
 * @returns {{edges: import('./types.js').RoutingEdge[], totalCost: number}|null}
 *   Ordered edges origin→destination, or null when unreachable/invalid input.
 */
export function dijkstraSearch(
  graph,
  startNodeId,
  endNodeId,
  options = {},
  stats = undefined,
  initialServiceKey = null,
  coordsById = undefined,
  context = undefined
) {
  const profile = resolveProfile(options.profileId);
  const constraints = resolveConstraints(options);
  const algorithm = resolveAlgorithm(options);
  // Validation before any early return: an invalid exclusion is a programmer
  // error whether or not this particular input is routable.
  const excludedModes = resolveExcludedModes(options, profile);
  if (!startNodeId || !endNodeId || startNodeId === endNodeId) {
    return null;
  }
  if (!graph.has(startNodeId) || !graph.has(endNodeId)) {
    return null;
  }

  const { transferPenalty } = profile.weights;
  /** @type {HeuristicFunction} */
  const heuristic =
    algorithm === 'astar' ? buildHeuristic(coordsById, endNodeId, profile) : () => 0;

  // One fare/cost pair per search; callers repeating searches with identical
  // fare options (Yen spurs) pass theirs in `context.pricing`. Ceilings and
  // ban sets do not affect edge cost, so sharing it is exact.
  const pricing = context?.pricing ?? makeEdgePricing(options, profile);

  return search(
    graph,
    startNodeId,
    endNodeId,
    transferPenalty,
    excludedModes,
    pricing,
    stats,
    initialServiceKey,
    heuristic,
    constraints,
    context?.banned ?? null
  );
}

/**
 * Finds the single cheapest route between two nodes and prices it through the
 * shared aggregation pipeline, guaranteeing fare math and formatting identical
 * to the legacy engine's output shape.
 *
 * @param {import('./types.js').TransitLeg[]} legs Route legs from routes.json.
 * @param {string} startNodeId
 * @param {string} endNodeId
 * @param {import('./types.js').RoutingOptions} [options]
 * @param {{poppedNodes: number, relaxedEdges: number}} [stats]
 * @returns {import('./types.js').RouteResult|null}
 */
export function getCheapestRoute(
  legs,
  startNodeId,
  endNodeId,
  options = {},
  stats = undefined,
  coordsById = undefined
) {
  const result = dijkstraSearch(
    buildRoutingGraph(legs),
    startNodeId,
    endNodeId,
    options,
    stats,
    null,
    coordsById
  );
  if (!result) {
    return null;
  }
  const path = result.edges.map((edge) => ({
    leg: edge.leg,
    nextNodeId: edge.to,
    isReversed: edge.direction === 'reverse'
  }));
  return processPath(path, options.isDiscounted === true, options);
}
