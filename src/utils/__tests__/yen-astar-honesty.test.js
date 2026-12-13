import { describe, it, expect } from 'vitest';
import routesData from '../../data/routes.json';
import { buildRoutingGraph } from '../routing-graph';
import { dijkstraSearch } from '../dijkstra';
import { compareYenCandidates, findRouteAlternatives, indexPath, joinEdgeKeys } from '../k-shortest';
import { MinHeap } from '../min-heap';
import {
  accumulateEdgeResources,
  makeEdgePricing,
  scoreEdgeSequence
} from '../edge-cost';
import { resolveProfile } from '../profiles';
import { cloneGraphWithout } from './fixtures/clone-graph-without';
import { routeIds } from './fixtures/route-helpers';

const legs = routesData.legs;
const coordsById = new Map(routesData.nodes.map((n) => [n.id, { lat: n.lat, lng: n.lng }]));
const graph = buildRoutingGraph(legs);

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
  const scenarios = [
    { options: { profileId: 'recommended' }, coords: undefined },
    { options: { profileId: 'kaunting-lakad', maxFare: 120, maxWalkDistanceKm: 8 }, coords: undefined },
    { options: { profileId: 'recommended', algorithm: 'astar' }, coords: coordsById }
  ];

  it('returns identical paths, costs and counters for every real spur, including multi-edge bans', () => {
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
          // Production also bans the spur edge of every explored route that
          // shares this root, so exercise genuine multi-edge ban sets. The
          // extra edges need not form a route; equivalence is about the
          // search space the clone built.
          if (basePath.edges[j + 1] !== undefined) {
            bannedEdges.add(basePath.edges[j + 1]);
          }
          const alt = (graph.get(basePath.edges[j].from) ?? []).find(
            (edge) => edge !== basePath.edges[j] && !bannedNodes.has(edge.to)
          );
          if (alt !== undefined) {
            bannedEdges.add(alt);
          }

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
            { banned: { nodes: bannedNodes, edges: bannedEdges } }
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

  it('matches the clone when the spur start or the destination itself is banned', () => {
    const options = { profileId: 'recommended' };
    const basePath = dijkstraSearch(graph, 'plv', 'intramuros', options);
    expect(basePath).not.toBeNull();

    for (const banned of [new Set([basePath.edges[1].from]), new Set(['intramuros'])]) {
      const oldResult = dijkstraSearch(
        cloneGraphWithout(graph, banned, new Set()),
        basePath.edges[1].from,
        'intramuros',
        options
      );
      const newResult = dijkstraSearch(
        graph,
        basePath.edges[1].from,
        'intramuros',
        options,
        undefined,
        null,
        undefined,
        { banned: { nodes: banned, edges: new Set() } }
      );
      expect(oldResult).toBeNull();
      expect(newResult).toBeNull();
    }
  });
});

describe('candidate heap ordering', () => {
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

    const heap = new MinHeap(compareYenCandidates);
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
    const heap = new MinHeap(compareYenCandidates);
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

describe('candidate key concatenation', () => {
  it('joins root and spur keys exactly like edgeSeqKey, with no dangling separator', () => {
    expect(joinEdgeKeys('', '')).toBe('');
    expect(joinEdgeKeys('a:forward', '')).toBe('a:forward');
    expect(joinEdgeKeys('', 'b:reverse')).toBe('b:reverse');
    expect(joinEdgeKeys('a:forward', 'b:reverse')).toBe('a:forward>b:reverse');
    // Real key tokens are `${leg.id}:${direction}`.
    const root = 'leg-1:forward>leg-2:reverse';
    const spur = 'leg-3:forward';
    expect(joinEdgeKeys(root, spur)).toBe(`${root}>${spur}`);
  });
});

describe('prefix index equality', () => {
  it('reproduces edge keys, signatures, scores, fares and walk sums exactly', () => {
    const options = { profileId: 'recommended' };
    const profile = resolveProfile('recommended');
    const pricing = makeEdgePricing(options, profile);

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

  it('scores a full path exactly like a from-scratch sequence score', () => {
    const options = { profileId: 'kaunting-lakad' };
    const profile = resolveProfile('kaunting-lakad');
    const pricing = makeEdgePricing(options, profile);
    const result = dijkstraSearch(graph, 'sm_north', 'feu_manila', options);
    expect(result).not.toBeNull();
    const index = indexPath(result.edges, pricing, profile.weights.transferPenalty);
    expect(index.scores[result.edges.length]).toEqual(
      scoreEdgeSequence(result.edges, options, null, profile)
    );
    expect(index.scores[result.edges.length].totalCost).toBe(result.totalCost);
  });
});
