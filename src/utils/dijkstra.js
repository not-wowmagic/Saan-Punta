/**
 * Weighted shortest-path search for Saan Punta.
 *
 * Dijkstra over the cached routing graph becomes the primary routing
 * primitive, replacing bounded-DFS enumeration:
 *   - non-negative edge costs are guaranteed by the calculateEdgeCost policy,
 *   - predecessor tracking reconstructs the winning path exactly once,
 *   - cost ties are broken by fewer legs (mirrors the legacy sort order),
 *   - unreachable targets resolve to null instead of throwing,
 *   - legs and graph structures are never mutated during search.
 */
import {
  HEURISTIC_SAFETY,
  calculateEdgeCost,
  calculateLegFareAmount,
  calculateLegWalkDistance,
  fareOptionsFingerprint,
  getEdgeTransition,
  haversineKm,
  minCostPerKm,
  resolveConstraints
} from './edge-cost';
import { buildRoutingGraph } from './routing-graph';
import { processPath } from './graph';
import { resolveProfile } from './profiles';

/** @typedef {{nodeId: string, serviceKey: import('./types.js').ServiceKey|null}} SearchState */
/**
 * Heap entry. `cost` is the push-time priority key (g for Dijkstra/labeled,
 * g+h for A*); tie-breaking always falls back to (gCost, hops) so A* explores
 * in the same order as Dijkstra among equal-priority entries.
 *
 * @typedef {{nodeId: string, cost: number, gCost?: number, hops: number, state?: SearchState, label?: ConstraintLabel}} HeapEntry
 */
/** @typedef {(nodeId: string) => number} HeuristicFunction */
/**
 * One nondominated partial path under hard cumulative constraints. `parent`
 * chains labels (not states), so reconstruction follows the exact prefix.
 *
 * @typedef {{state: SearchState, cost: number, hops: number, fare: number, walk: number, parent: ConstraintLabel|null, edge: import('./types.js').RoutingEdge|null, alive: boolean}} ConstraintLabel
 */

class MinHeap {
  constructor() {
    /** @type {HeapEntry[]} */
    this.items = [];
  }

  /** @param {HeapEntry} entry */
  push(entry) {
    const items = this.items;
    items.push(entry);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(items[i], items[parent]) >= 0) {
        break;
      }
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }

  /** @returns {HeapEntry|undefined} */
  pop() {
    const items = this.items;
    if (items.length === 0) {
      return undefined;
    }
    const top = items[0];
    const last = items.pop();
    if (items.length > 0 && last !== undefined) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && this.compare(items[left], items[smallest]) < 0) {
          smallest = left;
        }
        if (right < items.length && this.compare(items[right], items[smallest]) < 0) {
          smallest = right;
        }
        if (smallest === i) {
          break;
        }
        [items[i], items[smallest]] = [items[smallest], items[i]];
        i = smallest;
      }
    }
    return top;
  }

  get size() {
    return this.items.length;
  }

  /**
   * @param {HeapEntry} a
   * @param {HeapEntry} b
   * @returns {number}
   */
  compare(a, b) {
    if (a.cost !== b.cost) {
      return a.cost - b.cost;
    }
    const ga = a.gCost ?? a.cost;
    const gb = b.gCost ?? b.cost;
    if (ga !== gb) {
      return ga - gb;
    }
    return a.hops - b.hops;
  }
}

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
 * Label-correcting search used only when a hard cumulative ceiling
 * (maxFare / maxWalkDistanceKm) is set; the unconstrained searches above stay
 * byte-identical. Each state keeps its nondominated labels
 * (cost, hops, fare, walk): a label is dropped only when another label at the
 * same state is no worse on fare and walk and strictly better on cost (or
 * equal cost with no more hops), so a cheap prefix that burned the budget can
 * never crowd out a pricier feasible one. Relaxations that would exceed a
 * ceiling are pruned immediately — sound because fares and walk distances are
 * non-negative. The heap pops by (cost, hops), so the first destination label
 * popped is the optimal feasible path under the active profile. State is
 * (node, last service) when the profile charges transfers, else node-only;
 * walking preserves service exactly as in the unconstrained search. Yen spur
 * searches enter here with ceilings already reduced by the root path's
 * cumulative consumption, so whole-path totals are what get enforced.
 *
 * @param {Map<string, import('./types.js').RoutingEdge[]>} graph
 * @param {string} startNodeId
 * @param {string} endNodeId
 * @param {import('./types.js').RoutingOptions} options
 * @param {import('./types.js').RoutingProfile} profile
 * @param {{maxFare: number, maxWalkDistanceKm: number}} constraints Remaining ceilings for THIS search segment.
 * @param {Set<string>} excludedModes
 * @param {{poppedNodes: number, relaxedEdges: number}} [stats]
 * @param {import('./types.js').ServiceKey|null} [initialServiceKey]
 * @param {HeuristicFunction} [heuristic] Zero (Dijkstra-ordered labels) unless A* is selected.
 * @param {(edge: import('./types.js').RoutingEdge) => number} fareAmountFor Per-search memoized fare amount.
 * @param {(edge: import('./types.js').RoutingEdge) => number} edgeCostFor Per-search memoized composed edge cost (excl. transfer).
 * @returns {{edges: import('./types.js').RoutingEdge[], totalCost: number}|null}
 */
function constrainedSearch(
  graph,
  startNodeId,
  endNodeId,
  options,
  profile,
  constraints,
  excludedModes,
  fareAmountFor,
  edgeCostFor,
  stats,
  initialServiceKey,
  heuristic = () => 0
) {
  const { transferPenalty } = profile.weights;
  const trackService = transferPenalty > 0;
  const startServiceKey = initialServiceKey ?? null;

  /** @type {Map<string, Map<import('./types.js').ServiceKey|null, SearchState>>} */
  const statesByNode = new Map();
  /** @type {(nodeId: string, serviceKey: import('./types.js').ServiceKey|null) => SearchState} */
  const getState = (nodeId, serviceKey) => {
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

  /** @type {Map<SearchState, ConstraintLabel[]>} */
  const labelsByState = new Map();
  const heap = new MinHeap();

  /**
   * @param {ConstraintLabel} a
   * @param {ConstraintLabel} b
   * @returns {boolean} True when a makes b useless for every feasible completion.
   */
  const dominates = (a, b) =>
    a.fare <= b.fare &&
    a.walk <= b.walk &&
    (a.cost < b.cost || (a.cost === b.cost && a.hops <= b.hops));

  /**
   * @param {ConstraintLabel} candidate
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

  /** @type {ConstraintLabel} */
  const startLabel = {
    state: getState(startNodeId, trackService ? startServiceKey : null),
    cost: 0,
    hops: 0,
    fare: 0,
    walk: 0,
    parent: null,
    edge: null,
    alive: true
  };
  admit(startLabel);
  heap.push({
    nodeId: startNodeId,
    cost: heuristic(startNodeId),
    gCost: 0,
    hops: 0,
    state: startLabel.state,
    label: startLabel
  });

  /** @type {ConstraintLabel|null} */
  let destinationLabel = null;
  while (heap.size > 0) {
    const current = /** @type {HeapEntry} */ (heap.pop());
    if (stats) {
      stats.poppedNodes += 1;
    }
    const label = current.label;
    if (label === undefined || !label.alive) {
      continue;
    }
    if (label.state.nodeId === endNodeId) {
      destinationLabel = label;
      break;
    }

    const outgoing = graph.get(label.state.nodeId) ?? [];
    for (const edge of outgoing) {
      if (stats) {
        stats.relaxedEdges += 1;
      }
      if (excludedModes.has(edge.mode)) {
        continue;
      }
      const transition = getEdgeTransition(edge, label.state.serviceKey, transferPenalty);
      const nextFare = label.fare + fareAmountFor(edge);
      if (nextFare > constraints.maxFare) {
        continue;
      }
      const nextWalk = label.walk + calculateLegWalkDistance(edge);
      if (nextWalk > constraints.maxWalkDistanceKm) {
        continue;
      }
      /** @type {ConstraintLabel} */
      const candidate = {
        state: getState(edge.to, trackService ? transition.nextServiceKey : null),
        cost: label.cost + edgeCostFor(edge) + transition.transitionCost,
        hops: label.hops + 1,
        fare: nextFare,
        walk: nextWalk,
        parent: label,
        edge,
        alive: true
      };
      if (admit(candidate)) {
        heap.push({
          nodeId: edge.to,
          cost: candidate.cost + heuristic(edge.to),
          gCost: candidate.cost,
          hops: candidate.hops,
          state: candidate.state,
          label: candidate
        });
      }
    }
  }

  if (destinationLabel === null) {
    return null;
  }
  /** @type {import('./types.js').RoutingEdge[]} */
  const edges = [];
  let cursor = destinationLabel;
  while (cursor.parent !== null) {
    edges.push(/** @type {import('./types.js').RoutingEdge} */ (cursor.edge));
    cursor = cursor.parent;
  }
  edges.reverse();
  return { edges, totalCost: destinationLabel.cost };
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
 * @param {Map<string, {lat: number, lng: number}>} [coordsById] Node coordinates enabling the A* heuristic; absent = h ≡ 0.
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
  coordsById = undefined
) {
  const profile = resolveProfile(options.profileId);
  const constraints = resolveConstraints(options);
  const algorithm = resolveAlgorithm(options);
  if (!startNodeId || !endNodeId || startNodeId === endNodeId) {
    return null;
  }
  if (!graph.has(startNodeId) || !graph.has(endNodeId)) {
    return null;
  }

  const { transferPenalty } = profile.weights;
  const excludedModes = new Set(profile.excludedModes ?? []);
  /** @type {HeuristicFunction} */
  const heuristic =
    algorithm === 'astar' ? buildHeuristic(coordsById, endNodeId, profile) : () => 0;

  // Per-search memos: a leg's fare amount and composed edge cost depend only
  // on the edge + options + profile, all fixed for this search, so each is
  // computed once per search instead of per relaxation. Transfer pricing
  // (getEdgeTransition) stays per-relaxation - it is state-dependent.
  const fingerprint = fareOptionsFingerprint(options, profile);
  /** @type {Map<import('./types.js').RoutingEdge, number>} */
  const fareByEdge = new Map();
  /** @type {(edge: import('./types.js').RoutingEdge) => number} */
  const fareAmountFor = (edge) => {
    let fare = fareByEdge.get(edge);
    if (fare === undefined) {
      fare = calculateLegFareAmount(edge, options, profile, fingerprint);
      fareByEdge.set(edge, fare);
    }
    return fare;
  };
  /** @type {Map<import('./types.js').RoutingEdge, number>} */
  const costByEdge = new Map();
  /** @type {(edge: import('./types.js').RoutingEdge) => number} */
  const edgeCostFor = (edge) => {
    let cost = costByEdge.get(edge);
    if (cost === undefined) {
      cost = calculateEdgeCost(edge, options, profile, fareAmountFor(edge));
      costByEdge.set(edge, cost);
    }
    return cost;
  };

  if (constraints.maxFare !== Infinity || constraints.maxWalkDistanceKm !== Infinity) {
    return constrainedSearch(
      graph,
      startNodeId,
      endNodeId,
      options,
      profile,
      constraints,
      excludedModes,
      fareAmountFor,
      edgeCostFor,
      stats,
      initialServiceKey,
      heuristic
    );
  }
  if (transferPenalty > 0) {
    /** @type {Map<string, Map<import('./types.js').ServiceKey|null, SearchState>>} */
    const statesByNode = new Map();
    /** @type {(nodeId: string, serviceKey: import('./types.js').ServiceKey|null) => SearchState} */
    const getState = (nodeId, serviceKey) => {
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

    /** @type {Map<SearchState, number>} */
    const bestStateCost = new Map();
    /** @type {Map<SearchState, number>} */
    const bestStateHops = new Map();
    /** @type {Map<SearchState, {state: SearchState, edge: import('./types.js').RoutingEdge}>} */
    const previousState = new Map();
    const stateHeap = new MinHeap();
    const startState = getState(startNodeId, initialServiceKey);
    bestStateCost.set(startState, 0);
    bestStateHops.set(startState, 0);
    stateHeap.push({
      nodeId: startNodeId,
      cost: heuristic(startNodeId),
      gCost: 0,
      hops: 0,
      state: startState
    });

    /** @type {SearchState|null} */
    let destinationState = null;
    while (stateHeap.size > 0) {
      const current = /** @type {HeapEntry} */ (stateHeap.pop());
      const currentState = /** @type {SearchState} */ (current.state);
      if (stats) {
        stats.poppedNodes += 1;
      }
      if (
        (current.gCost ?? current.cost) > (bestStateCost.get(currentState) ?? Infinity) ||
        current.hops > (bestStateHops.get(currentState) ?? Infinity)
      ) {
        continue;
      }
      if (currentState.nodeId === endNodeId) {
        destinationState = currentState;
        break;
      }

      const outgoing = graph.get(currentState.nodeId) ?? [];
      for (const edge of outgoing) {
        if (stats) {
          stats.relaxedEdges += 1;
        }
        if (excludedModes.has(edge.mode)) {
          continue;
        }
        const transition = getEdgeTransition(edge, currentState.serviceKey, transferPenalty);
        const nextState = getState(edge.to, transition.nextServiceKey);
        const nextCost =
          (current.gCost ?? current.cost) + edgeCostFor(edge) + transition.transitionCost;
        const nextHops = current.hops + 1;
        const knownCost = bestStateCost.get(nextState);
        const knownHops = bestStateHops.get(nextState);
        const improves =
          knownCost === undefined ||
          nextCost < knownCost ||
          (nextCost === knownCost && nextHops < (knownHops ?? Infinity));
        if (improves) {
          bestStateCost.set(nextState, nextCost);
          bestStateHops.set(nextState, nextHops);
          previousState.set(nextState, { state: currentState, edge });
          stateHeap.push({
            nodeId: edge.to,
            cost: nextCost + heuristic(edge.to),
            gCost: nextCost,
            hops: nextHops,
            state: nextState
          });
        }
      }
    }

    if (destinationState === null) {
      return null;
    }
    const finalCost = /** @type {number} */ (bestStateCost.get(destinationState));
    /** @type {import('./types.js').RoutingEdge[]} */
    const edges = [];
    let cursorState = destinationState;
    while (cursorState !== startState) {
      const predecessor = previousState.get(cursorState);
      if (predecessor === undefined) {
        return null;
      }
      edges.push(predecessor.edge);
      cursorState = predecessor.state;
    }
    edges.reverse();
    return { edges, totalCost: finalCost };
  }

  /** @type {Map<string, number>} */
  const bestCost = new Map();
  /** @type {Map<string, number>} */
  const bestHops = new Map();
  /** @type {Map<string, import('./types.js').RoutingEdge>} */
  const prevEdge = new Map();
  const heap = new MinHeap();

  bestCost.set(startNodeId, 0);
  bestHops.set(startNodeId, 0);
  heap.push({ nodeId: startNodeId, cost: heuristic(startNodeId), gCost: 0, hops: 0 });

  while (heap.size > 0) {
    const current = /** @type {HeapEntry} */ (heap.pop());
    if (stats) {
      stats.poppedNodes += 1;
    }
    // Lazy deletion: skip entries superseded by a cheaper/equal-cost-fewer-hop discovery.
    if (
      (current.gCost ?? current.cost) > (bestCost.get(current.nodeId) ?? Infinity) ||
      current.hops > (bestHops.get(current.nodeId) ?? Infinity)
    ) {
      continue;
    }
    if (current.nodeId === endNodeId) {
      break;
    }

    const outgoing = graph.get(current.nodeId) ?? [];
    for (const edge of outgoing) {
      if (stats) {
        stats.relaxedEdges += 1;
      }
      if (excludedModes.has(edge.mode)) {
        continue;
      }
      const stepCost = edgeCostFor(edge);
      const nextCost = (current.gCost ?? current.cost) + stepCost;
      const nextHops = current.hops + 1;
      const knownCost = bestCost.get(edge.to);
      const knownHops = bestHops.get(edge.to);
      const improves =
        knownCost === undefined ||
        nextCost < knownCost ||
        (nextCost === knownCost && nextHops < (knownHops ?? Infinity));
      if (improves) {
        bestCost.set(edge.to, nextCost);
        bestHops.set(edge.to, nextHops);
        prevEdge.set(edge.to, edge);
        heap.push({
          nodeId: edge.to,
          cost: nextCost + heuristic(edge.to),
          gCost: nextCost,
          hops: nextHops
        });
      }
    }
  }

  const finalCost = bestCost.get(endNodeId);
  if (finalCost === undefined) {
    return null;
  }

  /** @type {import('./types.js').RoutingEdge[]} */
  const edges = [];
  let cursor = endNodeId;
  while (cursor !== startNodeId) {
    const edge = prevEdge.get(cursor);
    if (!edge) {
      return null;
    }
    edges.push(edge);
    cursor = edge.from;
  }
  edges.reverse();

  return { edges, totalCost: finalCost };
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
