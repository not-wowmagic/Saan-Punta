import { describe, it, expect } from 'vitest';
import routesData from '../../data/routes.json';
import { buildRoutingGraph } from '../routing-graph';
import { dijkstraSearch } from '../dijkstra';
import { CandidateHeap, findRouteAlternatives, indexPath } from '../k-shortest';
import {
  accumulateEdgeResources,
  calculateEdgeCost,
  makeFarePricer,
  scoreEdgeSequence
} from '../edge-cost';
import { resolveProfile } from '../profiles';

const legs = routesData.legs;
const coordsById = new Map(routesData.nodes.map((n) => [n.id, { lat: n.lat, lng: n.lng }]));
const graph = buildRoutingGraph(legs);

/** Ordered leg-id sequence of one priced route. */
function routeIds(route) {
  return route.legs.map((step) => step.leg.id).join('>');
}

/**
 * The exact engine cost of a priced route, rebuilt from its steps. Used to
 * compare Yen+Dijkstra vs Yen+A* by cost order (tie representatives may
 * differ among equal-cost alternatives; costs may not).
 */
function routeCost(route, options) {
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

describe('coordsById threading', () => {
  it('is accepted by findRouteAlternatives and never changes the Dijkstra path', () => {
    for (const [from, to] of [
      ['plv', 'intramuros'],
      ['sm_north', 'recto'],
      ['cubao', 'ph_arena']
    ]) {
      const without = findRouteAlternatives(legs, from, to, false, { maxRoutes: 15 });
      const withCoords = findRouteAlternatives(legs, from, to, false, {
        maxRoutes: 15,
        coordsById
      });
      expect(withCoords.map(routeIds)).toEqual(without.map(routeIds));
      expect(withCoords.map((r) => r.fareText)).toEqual(without.map((r) => r.fareText));
    }
  });

  it('never mutates the coordinate map (or legs) during a search', () => {
    const snapshot = JSON.stringify([...coordsById.entries()]);
    findRouteAlternatives(legs, 'plv', 'sm_north', false, {
      maxRoutes: 15,
      algorithm: 'astar',
      coordsById
    });
    expect(JSON.stringify([...coordsById.entries()])).toBe(snapshot);
  });
});

describe('ban-set search equivalence with the deleted graph clone', () => {
  // Verbatim copy of the function PR-07 deleted from k-shortest.js, kept as
  // the oracle: the relaxation-time ban must reproduce its search space.
  /** @param {Map<string, import('../types.js').RoutingEdge[]>} source */
  function cloneGraphWithout(source, bannedNodes, bannedEdges) {
    /** @type {Map<string, import('../types.js').RoutingEdge[]>} */
    const clone = new Map();
    for (const [nodeId, bucket] of source) {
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

  const scenarios = [
    { options: { profileId: 'recommended' }, coords: undefined },
    { options: { profileId: 'kaunting-lakad', maxFare: 120, maxWalkDistanceKm: 8 }, coords: undefined },
    { options: { profileId: 'recommended', algorithm: 'astar' }, coords: coordsById }
  ];

  it('returns identical paths, costs and examined-edge counts for every real spur', () => {
    for (const { options, coords } of scenarios) {
      const profile = resolveProfile(options.profileId);
      for (const [from, to] of [
        ['plv', 'intramuros'],
        ['sm_north', 'recto'],
        ['cubao', 'ph_arena']
      ]) {
        const basePath = dijkstraSearch(graph, from, to, options, undefined, null, coords);
        expect(basePath).not.toBeNull();
        for (let j = 0; j < basePath.edges.length; j++) {
          const rootEdges = basePath.edges.slice(0, j);
          const bannedNodes = new Set(rootEdges.map((edge) => edge.from));
          const bannedEdges = new Set([basePath.edges[j]]);
          const rootScore = scoreEdgeSequence(rootEdges, options, null, profile);
          const spurNode = basePath.edges[j].from;

          const oldStats = { poppedNodes: 0, relaxedEdges: 0 };
          const newStats = { poppedNodes: 0, relaxedEdges: 0 };
          const oldResult = dijkstraSearch(
            cloneGraphWithout(graph, bannedNodes, bannedEdges),
            spurNode,
            to,
            options,
            oldStats,
            rootScore.lastServiceKey,
            coords
          );
          const newResult = dijkstraSearch(
            graph,
            spurNode,
            to,
            options,
            newStats,
            rootScore.lastServiceKey,
            coords,
            { nodes: bannedNodes, edges: bannedEdges }
          );

          expect(newResult?.edges.map((edge) => edge.leg.id)).toEqual(
            oldResult?.edges.map((edge) => edge.leg.id)
          );
          expect(newResult?.totalCost).toBe(oldResult?.totalCost);
          expect(newStats).toEqual(oldStats);
        }
      }
    }
  });
});

describe('CandidateHeap ordering', () => {
  it('pops in the exact old sort order (cost, hops, generation seq) with ties', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    /** @type {Array<{edges: [], totalCost: number, hops: number, seq: number}>} */
    const candidates = [];
    for (let seq = 0; seq < 80; seq++) {
      candidates.push({
        edges: [],
        totalCost: Math.floor(rnd() * 6),
        hops: 1 + Math.floor(rnd() * 4),
        seq
      });
    }
    const expected = [...candidates].sort(
      (a, b) => a.totalCost - b.totalCost || a.hops - b.hops || a.seq - b.seq
    );

    const heap = new CandidateHeap();
    for (const candidate of candidates) {
      heap.push(candidate);
    }
    const popped = [];
    while (heap.size > 0) {
      popped.push(heap.pop());
    }
    expect(popped).toEqual(expected);
    expect(popped.map((c) => c.seq)).toEqual(expected.map((c) => c.seq));
  });

  it('breaks equal cost+hops ties by generation order, never by heap shape', () => {
    const heap = new CandidateHeap();
    for (let seq = 0; seq < 12; seq++) {
      heap.push({ edges: [], totalCost: 10, hops: 2, seq });
    }
    const order = [];
    while (heap.size > 0) {
      order.push(heap.pop()?.seq);
    }
    expect(order).toEqual([...Array(12).keys()]);
  });
});

describe('prefix index equality', () => {
  it('reproduces edge keys, signatures, scores, fares and walk sums exactly', () => {
    const options = { profileId: 'recommended' };
    const profile = resolveProfile('recommended');
    const fareAmountFor = makeFarePricer(options, profile);
    const costByEdge = new Map();
    const pricing = {
      fare: fareAmountFor,
      cost: (edge) => {
        let cost = costByEdge.get(edge);
        if (cost === undefined) {
          cost = calculateEdgeCost(edge, options, profile, fareAmountFor(edge));
          costByEdge.set(edge, cost);
        }
        return cost;
      }
    };

    for (const [from, to] of [
      ['plv', 'intramuros'],
      ['plv', 'sm_north'],
      ['cubao', 'ph_arena'],
      ['meycauayan', 'sm_north']
    ]) {
      const result = dijkstraSearch(graph, from, to, options);
      expect(result).not.toBeNull();
      const edges = result.edges;
      const index = indexPath(edges, pricing, profile.weights.transferPenalty);
      expect(index.keys).toHaveLength(edges.length + 1);
      expect(index.sigs).toHaveLength(edges.length + 1);

      for (let i = 0; i <= edges.length; i++) {
        const prefix = edges.slice(0, i);
        expect(index.keys[i]).toBe(
          prefix.map((edge) => `${edge.leg.id}:${edge.direction}`).join('>')
        );
        expect(index.sigs[i]).toBe(
          prefix
            .map(
              (edge) =>
                `${edge.direction === 'reverse' ? '<' : ''}${edge.leg.route_name ?? edge.mode}|${edge.mode}`
            )
            .join('>')
        );
        // Exact equality: the index must not merely approximate the rescoring.
        expect(index.scores[i]).toEqual(scoreEdgeSequence(prefix, options, null, profile));
        const resources = accumulateEdgeResources(prefix, options, profile);
        expect(index.fares[i]).toBe(resources.totalFare);
        expect(index.walks[i]).toBe(resources.totalWalk);
      }
    }
  });
});
