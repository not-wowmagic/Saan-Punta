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
import { accumulateEdgeResources, resolveConstraints, scoreEdgeSequence } from './edge-cost';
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
 * Stable identity of an edge sequence (leg id + traversal direction).
 *
 * @param {import('./types.js').RoutingEdge[]} edges
 * @returns {string}
 */
function edgeSeqKey(edges) {
  return edges.map((e) => `${e.leg.id}:${e.direction}`).join('>');
}

/**
 * Commuter-facing similarity signature: line/mode journey sequence.
 *
 * @param {import('./types.js').RoutingEdge[]} edges
 * @returns {string}
 */
function signature(edges) {
  return edges
    .map((e) => `${e.direction === 'reverse' ? '<' : ''}${e.leg.route_name ?? e.mode}|${e.mode}`)
    .join('>');
}

/**
 * Clones adjacency buckets (reusing the original edge objects so references
 * stay comparable) while excluding banned nodes and edges entirely.
 *
 * @param {Map<string, import('./types.js').RoutingEdge[]>} graph
 * @param {Set<string>} bannedNodes Node ids removed from the search space.
 * @param {Set<import('./types.js').RoutingEdge>} bannedEdges Edges removed by reference.
 * @returns {Map<string, import('./types.js').RoutingEdge[]>}
 */
function cloneGraphWithout(graph, bannedNodes, bannedEdges) {
  /** @type {Map<string, import('./types.js').RoutingEdge[]>} */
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

  const first = dijkstraSearch(
    baseGraph,
    startNodeId,
    endNodeId,
    searchOptions,
    undefined,
    null,
    coordsById
  );
  if (!first) {
    return [];
  }

  /**
   * Fare band of a path: Math.round of its total post-discount fare
   * (canonical basis, minimum for ranged fares). One representative per band.
   * Only consulted on explicit-K calls; legacy calls never compute bands.
   *
   * @param {import('./types.js').RoutingEdge[]} edges
   * @returns {number}
   */
  const fareBand = (edges) =>
    Math.round(accumulateEdgeResources(edges, searchOptions, profile).totalFare);

  /** @typedef {{edges: import('./types.js').RoutingEdge[], totalCost: number, hops: number}} AcceptedPath */
  // explored drives spur generation (signature duplicates included);
  // results holds only signature-unique paths (plus fare-band-unique on
  // explicit-K calls) and is what gets returned.
  /** @type {AcceptedPath[]} */
  const explored = [{ edges: first.edges, totalCost: first.totalCost, hops: first.edges.length }];
  /** @type {AcceptedPath[]} */
  const results = [explored[0]];
  const seenSignatures = new Set([signature(first.edges)]);
  const seenFareBands = explicitK ? new Set([fareBand(first.edges)]) : null;
  const seenCandidates = new Set([edgeSeqKey(first.edges)]);

  /**
   * Yen candidate pool. `seq` preserves generation order under equal keys.
   *
   * @typedef {{edges: import('./types.js').RoutingEdge[], totalCost: number, hops: number, seq: number}} Candidate
   * @type {Candidate[]}
   */
  let candidates = [];
  let seqCounter = 0;

  const maxExplored = explicitK
    ? Math.max(LEGACY_MAX_EXPLORED_PATHS, limit + EXPLORED_SLACK)
    : LEGACY_MAX_EXPLORED_PATHS;
  while (results.length < limit && explored.length < maxExplored) {
    const basePath = explored[explored.length - 1].edges;

    for (let j = 0; j < basePath.length; j++) {
      const spurNode = basePath[j].from;
      const rootEdges = basePath.slice(0, j);
      const rootKey = edgeSeqKey(rootEdges);

      const bannedEdges = new Set([basePath[j]]);
      /** @type {Set<string>} */
      const bannedNodes = new Set(rootEdges.map((e) => e.from));

      // Deviations: ban the spur-edge of every explored route sharing this root.
      for (const prior of explored) {
        const p = prior.edges;
        if (p.length > j && edgeSeqKey(p.slice(0, j)) === rootKey && p[j] !== basePath[j]) {
          bannedEdges.add(p[j]);
        }
      }

      const spurGraph = cloneGraphWithout(baseGraph, bannedNodes, bannedEdges);
      const rootScore = scoreEdgeSequence(rootEdges, searchOptions, null, profile);
      // Hard ceilings are whole-path: the spur search only receives whatever
      // budget the root path has not already consumed (Infinity when unset).
      const rootResources =
        constraints.maxFare === Infinity && constraints.maxWalkDistanceKm === Infinity
          ? null
          : accumulateEdgeResources(rootEdges, searchOptions, profile);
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
        spurGraph,
        spurNode,
        endNodeId,
        spurOptions,
        undefined,
        rootScore.lastServiceKey,
        coordsById
      );
      if (!spur) {
        continue;
      }

      const candEdges = [...rootEdges, ...spur.edges];
      const candKey = edgeSeqKey(candEdges);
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

    candidates.sort(
      (a, b) => a.totalCost - b.totalCost || a.hops - b.hops || a.seq - b.seq
    );

    if (candidates.length === 0) {
      break;
    }

    const best = /** @type {Candidate} */ (candidates.shift());
    explored.push({ edges: best.edges, totalCost: best.totalCost, hops: best.hops });

    // Candidates surface in active-profile rank order, so the first path to
    // claim a signature (and, on explicit-K calls, a fare band) is its
    // better-ranked representative.
    const sig = signature(best.edges);
    const band = seenFareBands === null ? null : fareBand(best.edges);
    if (!seenSignatures.has(sig) && (band === null || seenFareBands === null || !seenFareBands.has(band))) {
      seenSignatures.add(sig);
      if (band !== null && seenFareBands !== null) {
        seenFareBands.add(band);
      }
      results.push({ edges: best.edges, totalCost: best.totalCost, hops: best.hops });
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
