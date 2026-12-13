/**
 * Bounded k-shortest-route discovery (Yen's algorithm) backed by repeated
 * Dijkstra spur searches over the cached routing graph.
 *
 * Replaces full simple-path enumeration as the production route list source
 * while preserving the observable contract the UI depends on:
 *   - active-profile ordering (legacy fare-first when no profile is selected),
 *   - identical pricing/formatting via processPath,
 *   - empty array for unreachable/invalid inputs,
 *   - no mutation of legs or graph structures.
 *
 * Alternatives are de-duplicated by a commuter-facing similarity signature
 * built from the ordered sequence of transit lines (route_name) and modes,
 * so equivalent parallel legs cannot flood the results with near-identical
 * routes. Two routes sharing the same line/mode journey read identically to
 * a commuter even when their leg ids differ.
 *
 * Fare-band de-duplication is OPT-IN, keyed to an explicit K (options.maxRoutes
 * set, or the legacy positional argument): then paths sharing a fare band
 * (Math.round of total post-discount fare) also collapse to their
 * better-ranked representative. With no explicit K the legacy behavior is
 * preserved exactly — default cap 5, signature-only dedupe.
 */
import {
  calculateEdgeCost,
  calculateLegWalkDistance,
  getEdgeTransition,
  makeFarePricer,
  resolveConstraints
} from './edge-cost';
import { buildRoutingGraph } from './routing-graph';
import { processPath } from './graph';
import { dijkstraSearch, resolveAlgorithm } from './dijkstra';
import { resolveProfile } from './profiles';

const DEFAULT_MAX_ROUTES = 5;

// Termination bound for Yen exploration rounds: signature/fare-band
// duplicates still count as explored paths (they unlock further spurs), so
// an explicit cap guarantees termination on dense duplicate-heavy networks.
// The legacy (no explicit K) path keeps the historical bound of 25 exactly;
// explicit-K searches scale the bound with K so larger caps can fill.
const LEGACY_MAX_EXPLORED_PATHS = 25;
const EXPLORED_SLACK = 20;

/**
 * Resolves the alternatives cap. An explicit K (options.maxRoutes, or the
 * legacy positional argument kept for compatibility) must be a non-negative
 * integer; 0 is allowed and means "no alternatives". Absent/null keeps the
 * legacy default of 5 with signature-only dedupe. Passing BOTH forms with
 * different values is rejected as ambiguous.
 *
 * @param {{optionValue: number|null|undefined, positionalValue: number|undefined}} input
 * @returns {{limit: number, explicitK: boolean}}
 * @throws {RangeError} When K is set but invalid, or both forms disagree.
 */
function resolveMaxRoutes({ optionValue, positionalValue }) {
  const optionSet = optionValue !== undefined && optionValue !== null;
  const positionalSet = positionalValue !== undefined;
  /** @type {(value: number, name: string) => void} */
  const validate = (value, name) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new RangeError(`Invalid ${name}: ${value}`);
    }
  };
  if (optionSet) {
    validate(optionValue, 'maxRoutes');
  }
  if (positionalSet) {
    validate(positionalValue, 'maxRoutes');
  }
  if (optionSet && positionalSet && optionValue !== positionalValue) {
    throw new RangeError(
      `Conflicting maxRoutes: options.maxRoutes=${optionValue} vs positional=${positionalValue}`
    );
  }
  if (!optionSet && !positionalSet) {
    return { limit: DEFAULT_MAX_ROUTES, explicitK: false };
  }
  const chosen = optionSet ? optionValue : positionalValue;
  return { limit: /** @type {number} */ (chosen), explicitK: true };
}

/**
 * Stable identity of one edge (leg id + traversal direction).
 *
 * @param {import('./types.js').RoutingEdge} edge
 * @returns {string}
 */
function edgeKey(edge) {
  return `${edge.leg.id}:${edge.direction}`;
}

/**
 * Stable identity of an edge sequence (leg id + traversal direction).
 *
 * @param {import('./types.js').RoutingEdge[]} edges
 * @returns {string}
 */
function edgeSeqKey(edges) {
  return edges.map((e) => edgeKey(e)).join('>');
}

/**
 * Prefix index for one accepted edge sequence. Everything Yen asks about a
 * root prefix - identity key, incremental score (including transfer
 * semantics), and cumulative constraint resources - is computed in one pass
 * and indexed by prefix length, so a spur never re-prices its root or
 * rebuilds a prefix string from scratch. Exported for the prefix-equality
 * test; production reaches it through findRouteAlternatives.
 *
 * Floating-point order matches the per-prefix scoring it replaces exactly:
 * cost is `total + (edgeCost + transitionCost)` and fares/walks accumulate
 * one edge at a time, so candidate costs stay bit-identical.
 *
 * @param {import('./types.js').RoutingEdge[]} edges
 * @param {{fare: (edge: import('./types.js').RoutingEdge) => number, cost: (edge: import('./types.js').RoutingEdge) => number}} pricing Per-search fare and composed edge cost (excl. transfer).
 * @param {number} transferPenalty
 * @returns {{
 *   keys: string[],
 *   sigs: string[],
 *   scores: {totalCost: number, lastServiceKey: import('./types.js').ServiceKey|null}[],
 *   fares: number[],
 *   walks: number[]
 * }} Arrays have length edges.length + 1; entry i covers edges.slice(0, i).
 */
export function indexPath(edges, pricing, transferPenalty) {
  /** @type {string[]} */
  const keys = [''];
  /** @type {string[]} */
  const sigs = [''];
  /** @type {{totalCost: number, lastServiceKey: import('./types.js').ServiceKey|null}[]} */
  const scores = [{ totalCost: 0, lastServiceKey: null }];
  /** @type {number[]} */
  const fares = [0];
  /** @type {number[]} */
  const walks = [0];
  let lastServiceKey = null;
  for (const edge of edges) {
    const transition = getEdgeTransition(edge, lastServiceKey, transferPenalty);
    const previous = scores[scores.length - 1];
    scores.push({
      totalCost: previous.totalCost + (pricing.cost(edge) + transition.transitionCost),
      lastServiceKey: transition.nextServiceKey
    });
    lastServiceKey = transition.nextServiceKey;
    const previousKey = keys[keys.length - 1];
    keys.push(previousKey === '' ? edgeKey(edge) : `${previousKey}>${edgeKey(edge)}`);
    const previousSig = sigs[sigs.length - 1];
    const token = signatureToken(edge);
    sigs.push(previousSig === '' ? token : `${previousSig}>${token}`);
    fares.push(fares[fares.length - 1] + pricing.fare(edge));
    walks.push(walks[walks.length - 1] + calculateLegWalkDistance(edge));
  }
  return { keys, sigs, scores, fares, walks };
}

/**
 * Per-edge token of the commuter-facing similarity signature: line/mode
 * journey leg. Joined with '>' by indexPath, so the final string is identical
 * to the historical whole-array signature.
 *
 * @param {import('./types.js').RoutingEdge} edge
 * @returns {string}
 */
function signatureToken(edge) {
  return `${edge.direction === 'reverse' ? '<' : ''}${edge.leg.route_name ?? edge.mode}|${edge.mode}`;
}

/**
 * One Yen candidate: a complete path plus the ordering key Yen has always
 * used (cost ascending, then fewer hops, then generation order). Exported for
 * the ordering test; production code owns the instance.
 *
 * @typedef {{edges: import('./types.js').RoutingEdge[], totalCost: number, hops: number, seq: number}} YenCandidate
 */
export class CandidateHeap {
  constructor() {
    /** @type {YenCandidate[]} */
    this.items = [];
  }

  /** @param {YenCandidate} candidate */
  push(candidate) {
    const items = this.items;
    items.push(candidate);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (CandidateHeap.compare(items[i], items[parent]) >= 0) {
        break;
      }
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }

  /** @returns {YenCandidate|undefined} */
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
        if (left < items.length && CandidateHeap.compare(items[left], items[smallest]) < 0) {
          smallest = left;
        }
        if (right < items.length && CandidateHeap.compare(items[right], items[smallest]) < 0) {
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
   * @param {YenCandidate} a
   * @param {YenCandidate} b
   * @returns {number}
   */
  static compare(a, b) {
    return a.totalCost - b.totalCost || a.hops - b.hops || a.seq - b.seq;
  }
}

/**
 * Finds up to `maxRoutes` meaningfully-different routes between two nodes,
 * ordered by the active profile's score, with legacy fare-first behavior when
 * no profile is selected.
 *
 * @param {import('./types.js').TransitLeg[]} legs Route legs from routes.json.
 * @param {string} startNodeId
 * @param {string} endNodeId
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @param {import('./types.js').RoutingOptions} [options] Fare preferences, profileId, ceilings, maxRoutes (explicit K; see resolveMaxRoutes), algorithm ('dijkstra' default | 'astar'), and coordsById (enables the A* heuristic). The first search AND every Yen spur search run the requested algorithm; 'astar' without coordsById degenerates to Dijkstra (h ≡ 0), so output is unchanged unless a caller opts in with coordinates.
 * @param {number} [maxRoutes] Legacy positional alias for options.maxRoutes; passing it (or options.maxRoutes) enables fare-band dedupe. Absent both = legacy default behavior.
 * @returns {import('./types.js').RouteResult[]}
 * @throws {RangeError} When profileId, a ceiling, K, or algorithm is invalid.
 */
export function findRouteAlternatives(
  legs,
  startNodeId,
  endNodeId,
  isDiscounted = false,
  options = {},
  maxRoutes = undefined
) {
  const profile = resolveProfile(options.profileId);
  // Validation only: the requested algorithm is threaded through searchOptions
  // and resolved again by each dijkstraSearch call (first search and every
  // spur), so an unknown value still throws here before any early return.
  resolveAlgorithm(options);
  const { coordsById } = options;
  const constraints = resolveConstraints(options);
  const { limit, explicitK } = resolveMaxRoutes({
    optionValue: options.maxRoutes,
    positionalValue: maxRoutes
  });
  if (!startNodeId || !endNodeId || startNodeId === endNodeId || limit < 1) {
    return [];
  }

  const baseGraph = buildRoutingGraph(legs);
  /** @type {import('./types.js').RoutingOptions} */
  const searchOptions = { ...options, isDiscounted };
  const transferPenalty = profile.weights.transferPenalty;
  // One fare pricer + one composed-cost memo for this call. Dijkstra builds
  // its own per-search memo, but both read the shared leg-fare WeakMap, so
  // prefix scores and fare bands are bit-identical to per-prefix scoring.
  const fareAmountFor = makeFarePricer(searchOptions, profile);
  /** @type {Map<import('./types.js').RoutingEdge, number>} */
  const costByEdge = new Map();
  /** @type {(edge: import('./types.js').RoutingEdge) => number} */
  const edgeCostFor = (edge) => {
    let cost = costByEdge.get(edge);
    if (cost === undefined) {
      cost = calculateEdgeCost(edge, searchOptions, profile, fareAmountFor(edge));
      costByEdge.set(edge, cost);
    }
    return cost;
  };
  const pricing = { fare: fareAmountFor, cost: edgeCostFor };

  const first = dijkstraSearch(
    baseGraph,
    startNodeId,
    endNodeId,
    searchOptions,
    undefined,
    null,
    coordsById,
    null,
    pricing
  );
  if (!first) {
    return [];
  }

  /**
   * One explored path plus its prefix index (see indexPath): keys/sigs/
   * scores/fares/walks[i] cover edges.slice(0, i).
   *
   * @typedef {{
   *   edges: import('./types.js').RoutingEdge[],
   *   totalCost: number,
   *   hops: number,
   *   keys: string[],
   *   sigs: string[],
   *   scores: {totalCost: number, lastServiceKey: import('./types.js').ServiceKey|null}[],
   *   fares: number[],
   *   walks: number[]
   * }} AcceptedPath
   */

  /**
   * Fare band of a path: Math.round of its total post-discount fare
   * (canonical basis, minimum for ranged fares). One representative per band.
   * Only consulted on explicit-K calls; legacy calls never compute bands.
   *
   * @param {AcceptedPath} path
   * @returns {number}
   */
  const fareBand = (path) => Math.round(path.fares[path.edges.length]);

  // explored drives spur generation (signature duplicates included);
  // results holds only signature-unique paths (plus fare-band-unique on
  // explicit-K calls) and is what gets returned.
  /** @type {AcceptedPath} */
  const firstPath = {
    edges: first.edges,
    totalCost: first.totalCost,
    hops: first.edges.length,
    ...indexPath(first.edges, pricing, transferPenalty)
  };
  /** @type {AcceptedPath[]} */
  const explored = [firstPath];
  /** @type {AcceptedPath[]} */
  const results = [firstPath];
  const seenSignatures = new Set([firstPath.sigs[first.edges.length]]);
  const seenFareBands = explicitK ? new Set([fareBand(firstPath)]) : null;
  const seenCandidates = new Set([edgeSeqKey(first.edges)]);

  /**
   * Yen candidate pool ordered exactly like the full-sort version it
   * replaced: cost ascending, then hops, then generation order.
   */
  const candidates = new CandidateHeap();
  let seqCounter = 0;

  const maxExplored = explicitK
    ? Math.max(LEGACY_MAX_EXPLORED_PATHS, limit + EXPLORED_SLACK)
    : LEGACY_MAX_EXPLORED_PATHS;
  while (results.length < limit && explored.length < maxExplored) {
    const base = explored[explored.length - 1];
    const basePath = base.edges;
    /** @type {Set<string>} */
    const bannedNodes = new Set();

    for (let j = 0; j < basePath.length; j++) {
      // Banned nodes are every node before the spur node on the root path;
      // adding the previous edge's origin keeps that exact set incrementally.
      if (j > 0) {
        bannedNodes.add(basePath[j - 1].from);
      }
      const spurNode = basePath[j].from;
      const rootEdges = basePath.slice(0, j);
      const rootKey = base.keys[j];

      const bannedEdges = new Set([basePath[j]]);

      // Deviations: ban the spur-edge of every explored route sharing this root.
      for (const prior of explored) {
        const p = prior.edges;
        if (p.length > j && prior.keys[j] === rootKey && p[j] !== basePath[j]) {
          bannedEdges.add(p[j]);
        }
      }

      const rootScore = base.scores[j];
      // Hard ceilings are whole-path: the spur search only receives whatever
      // budget the root path has not already consumed (Infinity when unset).
      const rootResources =
        constraints.maxFare === Infinity && constraints.maxWalkDistanceKm === Infinity
          ? null
          : { totalFare: base.fares[j], totalWalk: base.walks[j] };
      /** @type {import('./types.js').RoutingOptions} */
      const spurOptions =
        rootResources === null
          ? searchOptions
          : {
              ...searchOptions,
              maxFare:
                constraints.maxFare === Infinity
                  ? undefined
                  : Math.max(0, constraints.maxFare - rootResources.totalFare),
              maxWalkDistanceKm:
                constraints.maxWalkDistanceKm === Infinity
                  ? undefined
                  : Math.max(0, constraints.maxWalkDistanceKm - rootResources.totalWalk)
            };
      const spur = dijkstraSearch(
        baseGraph,
        spurNode,
        endNodeId,
        spurOptions,
        undefined,
        rootScore.lastServiceKey,
        coordsById,
        { nodes: bannedNodes, edges: bannedEdges },
        pricing
      );
      if (!spur) {
        continue;
      }

      const candEdges = [...rootEdges, ...spur.edges];
      const spurKey = edgeSeqKey(spur.edges);
      const candKey = rootKey === '' ? spurKey : `${rootKey}>${spurKey}`;
      if (seenCandidates.has(candKey)) {
        continue;
      }
      seenCandidates.add(candKey);
      candidates.push({
        edges: candEdges,
        totalCost: rootScore.totalCost + spur.totalCost,
        hops: candEdges.length,
        seq: seqCounter++
      });
    }

    if (candidates.size === 0) {
      break;
    }

    const best = /** @type {YenCandidate} */ (candidates.pop());
    /** @type {AcceptedPath} */
    const accepted = {
      edges: best.edges,
      totalCost: best.totalCost,
      hops: best.hops,
      ...indexPath(best.edges, pricing, transferPenalty)
    };
    explored.push(accepted);

    // Candidates surface in active-profile rank order, so the first path to
    // claim a signature (and, on explicit-K calls, a fare band) is its
    // better-ranked representative.
    const sig = accepted.sigs[accepted.edges.length];
    const band = seenFareBands === null ? null : fareBand(accepted);
    if (!seenSignatures.has(sig) && (band === null || seenFareBands === null || !seenFareBands.has(band))) {
      seenSignatures.add(sig);
      if (band !== null && seenFareBands !== null) {
        seenFareBands.add(band);
      }
      results.push(accepted);
    }
  }

  return results.map((path) => {
    const steps = path.edges.map((edge) => ({
      leg: edge.leg,
      nextNodeId: edge.to,
      isReversed: edge.direction === 'reverse'
    }));
    return processPath(steps, isDiscounted, options);
  });
}
