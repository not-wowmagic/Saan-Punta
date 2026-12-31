import { describe, it, expect } from 'vitest';
import {
  dijkstraSearch,
  getCheapestRoute,
  buildHeuristic,
  resolveAlgorithm
} from '../dijkstra';
import { findRouteAlternatives } from '../k-shortest';
import { buildRoutingGraph } from '../routing-graph';
import { getSortedRoutes } from './fixtures/legacy-dfs';
import {
  calculateEdgeCost,
  minCostPerKm,
  haversineKm,
  HEURISTIC_SAFETY
} from '../edge-cost';
import { ROUTING_PROFILES, resolveProfile } from '../profiles';
import routesData from '../../data/routes.json';
import { routeIds, routeCost } from './fixtures/route-helpers';

const legs = routesData.legs;
const coordsById = new Map(routesData.nodes.map((n) => [n.id, { lat: n.lat, lng: n.lng }]));

const PROFILE_IDS = [
  undefined,
  'recommended',
  'pinakamura',
  'pinakamabilis',
  'kaunting-sakay',
  'kaunting-lakad',
  'pinakamadali',
  'no-taxi-no-moto-taxi'
];

// 20+ OD pairs: the 4 legacy-parity pairs plus cross-city, short-hop, and
// no-path (disconnected only via same/missing handling below) coverage.
const PAIRS = [
  ['plv', 'monumento'],
  ['plv', 'sm_north'],
  ['malanday_term', 'recto'],
  ['sm_fairview', 'intramuros'],
  ['plv', 'intramuros'],
  ['fatima_val', 'roosevelt_lrt'],
  ['vgc_term', 'monumento'],
  ['meycauayan', 'sm_north'],
  ['recto', 'cubao'],
  ['cubao', 'ayala'],
  ['sm_north', 'taft_edsa'],
  ['monumento', 'recto'],
  ['ust', 'dlsu'],
  ['bgc', 'ayala'],
  ['ph_arena', 'monumento'],
  ['la_mesa_eco', 'sm_fairview'],
  ['ateneo_katipunan', 'recto'],
  ['moa', 'luneta'],
  ['dlsu', 'gil_puyat'],
  ['ortigas', 'santolan_lrt2'],
  ['plv', 'plv'],
  ['plv', 'NOWHERE'],
  ['', 'monumento']
];

function idsOf(route) {
  return route ? route.legs.map((s) => s.leg.id) : null;
}

describe('findRouteAlternatives algorithm honesty (Yen runs the requested algorithm)', () => {
  it('rejects an unknown algorithm with RangeError', () => {
    expect(() =>
      findRouteAlternatives(legs, 'plv', 'monumento', false, { algorithm: 'bellman-ford' })
    ).toThrow(RangeError);
  });

  it('Yen + A* without coordinates is byte-identical to Dijkstra (h ≡ 0)', () => {
    const withAstar = findRouteAlternatives(legs, 'plv', 'sm_north', false, { algorithm: 'astar' });
    const withDefault = findRouteAlternatives(legs, 'plv', 'sm_north');
    expect(withAstar.map(routeIds)).toEqual(withDefault.map(routeIds));
    expect(withAstar.map((r) => r.fareText)).toEqual(withDefault.map((r) => r.fareText));
  });

  it('Yen + A* with coordinates preserves the cost sequence, and the full alternative set when no explicit K dedupes by fare band', () => {
    const pairs = [
      ['plv', 'monumento'],
      ['plv', 'sm_north'],
      ['malanday_term', 'recto'],
      ['cubao', 'ayala'],
      ['cubao', 'ph_arena'],
      ['dlsu', 'meycauayan']
    ];
    const profileIds = [
      undefined,
      'recommended',
      'pinakamura',
      'pinakamabilis',
      'kaunting-sakay',
      'kaunting-lakad',
      'pinakamadali',
      'no-taxi-no-moto-taxi'
    ];
    for (const profileId of profileIds) {
      const base = profileId === undefined ? {} : { profileId };
      for (const [from, to] of pairs) {
        // Legacy call (no explicit K): signature-only dedupe.
        const legacyD = findRouteAlternatives(legs, from, to, false, base);
        const legacyA = findRouteAlternatives(legs, from, to, false, {
          ...base,
          algorithm: 'astar',
          coordsById
        });
        expect(legacyA, `${profileId} ${from}>${to} legacy count`).toHaveLength(legacyD.length);
        expect(
          legacyA.map((route) => routeIds(route)).sort(),
          `${profileId} ${from}>${to} legacy set`
        ).toEqual(legacyD.map((route) => routeIds(route)).sort());
        expect(
          legacyA.map((route) => routeCost(route, base)),
          `${profileId} ${from}>${to} legacy cost order`
        ).toEqual(legacyD.map((route) => routeCost(route, base)));

        // Explicit K: fare-band dedupe collapses equal-cost ties to whichever
        // representative is ranked first, so identity may shift even though
        // every cost is identical. Assert the invariant that matters: same
        // count and the exact same cost sequence.
        const kOptions = { ...base, maxRoutes: 15 };
        const kD = findRouteAlternatives(legs, from, to, false, kOptions);
        const kA = findRouteAlternatives(legs, from, to, false, {
          ...kOptions,
          algorithm: 'astar',
          coordsById
        });
        expect(kA, `${profileId} ${from}>${to} K count`).toHaveLength(kD.length);
        expect(
          kA.map((route) => routeCost(route, base)),
          `${profileId} ${from}>${to} K cost order`
        ).toEqual(kD.map((route) => routeCost(route, base)));
      }
    }
  }, 60_000);

  it('proves the heuristic is active in the first search AND a spur search (synthetic tie)', () => {
    // Three equal-cost routes A→{X,Y,Z}→D on the same line per branch. X is
    // closest to D, then Y, then Z; insertion order is Y, X, Z.
    const mk = (/** @type {string} */ id, /** @type {string} */ from, /** @type {string} */ to, /** @type {string} */ line) => ({
      id,
      from,
      to,
      mode: /** @type {const} */ ('jeepney'),
      route_name: line,
      distance_km: 2,
      fare_type: /** @type {const} */ ('traditional')
    });
    const tieLegs = [
      mk('ay', 'A', 'Y', 'Line Y'),
      mk('ax', 'A', 'X', 'Line X'),
      mk('az', 'A', 'Z', 'Line Z'),
      mk('yd', 'Y', 'D', 'Line Y'),
      mk('xd', 'X', 'D', 'Line X'),
      mk('zd', 'Z', 'D', 'Line Z')
    ];
    const tieCoords = new Map([
      ['A', { lat: 14.6, lng: 121.0 }],
      ['X', { lat: 14.68, lng: 121.0 }],
      ['Y', { lat: 14.66, lng: 121.0 }],
      ['Z', { lat: 14.62, lng: 121.0 }],
      ['D', { lat: 14.7, lng: 121.0 }]
    ]);
    const options = { profileId: /** @type {const} */ ('recommended') };
    const dijkstraRoutes = findRouteAlternatives(tieLegs, 'A', 'D', false, options);
    const astarRoutes = findRouteAlternatives(tieLegs, 'A', 'D', false, {
      ...options,
      algorithm: 'astar',
      coordsById: tieCoords
    });

    expect(dijkstraRoutes.map(routeIds)).toEqual(['az>zd', 'ay>yd', 'ax>xd']);
    expect(astarRoutes.map(routeIds)).toEqual(['ay>yd', 'ax>xd', 'az>zd']);
    // First route: the first search's tie choice differs (Y vs Z).
    // Second route: the following spur search's tie choice differs too.
    expect(astarRoutes[0].legs[0].leg.id).not.toBe(dijkstraRoutes[0].legs[0].leg.id);
    expect(astarRoutes[1].legs[0].leg.id).not.toBe(dijkstraRoutes[1].legs[0].leg.id);
    // Same alternatives and same optimal costs: only the tie representatives
    // and their equal-cost order differ.
    expect(astarRoutes.map(routeIds).sort()).toEqual(dijkstraRoutes.map(routeIds).sort());
    expect(astarRoutes.map((r) => routeCost(r, options))).toEqual(
      dijkstraRoutes.map((r) => routeCost(r, options))
    );
    expect(new Set(astarRoutes.map((r) => routeCost(r, options)))).toEqual(new Set([36]));
  });
});

describe('algorithm option resolution', () => {
  it("defaults to 'dijkstra' and accepts 'astar'; unknown values throw RangeError", () => {
    expect(resolveAlgorithm({})).toBe('dijkstra');
    expect(resolveAlgorithm({ algorithm: null })).toBe('dijkstra');
    expect(resolveAlgorithm({ algorithm: 'dijkstra' })).toBe('dijkstra');
    expect(resolveAlgorithm({ algorithm: 'astar' })).toBe('astar');
    expect(() => resolveAlgorithm({ algorithm: 'bellman-ford' })).toThrow(RangeError);
    expect(() => resolveAlgorithm({ algorithm: '' })).toThrow(RangeError);
  });

  it('rejects unknown algorithms before invalid-input early returns in both engines', () => {
    expect(() => getCheapestRoute(legs, 'plv', 'monumento', { algorithm: 'nope' })).toThrow(RangeError);
    expect(() => getCheapestRoute(legs, '', 'monumento', { algorithm: 'nope' })).toThrow(RangeError);
    const graph = buildRoutingGraph([legs[0]]);
    expect(() => dijkstraSearch(graph, 'A', 'B', { algorithm: 'nope' })).toThrow(RangeError);
  });
});

describe('heuristic derivation from profile weights', () => {
  it('pins minCostPerKm per profile (only time/walk terms are distance-proportional)', () => {
    expect(minCostPerKm(resolveProfile(undefined))).toBe(0);
    expect(minCostPerKm(ROUTING_PROFILES.pinakamura)).toBe(0);
    expect(minCostPerKm(ROUTING_PROFILES.pinakamadali)).toBe(0);
    expect(minCostPerKm(ROUTING_PROFILES.recommended)).toBeCloseTo(1, 10);
    expect(minCostPerKm(ROUTING_PROFILES['no-taxi-no-moto-taxi'])).toBeCloseTo(1, 10);
    expect(minCostPerKm(ROUTING_PROFILES['kaunting-sakay'])).toBeCloseTo(0.5, 10);
    expect(minCostPerKm(ROUTING_PROFILES['kaunting-lakad'])).toBeCloseTo(0.5, 10);
    expect(minCostPerKm(ROUTING_PROFILES.pinakamabilis)).toBeCloseTo(20, 10);
  });

  it('uses h=0 for timeValuePerMinute=0 profiles and missing coordinates', () => {
    const zeroH = buildHeuristic(coordsById, 'monumento', resolveProfile(undefined));
    expect(zeroH('plv')).toBe(0);
    const noCoords = buildHeuristic(undefined, 'monumento', ROUTING_PROFILES.recommended);
    expect(noCoords('plv')).toBe(0);
    const missingGoal = buildHeuristic(coordsById, 'NOWHERE', ROUTING_PROFILES.recommended);
    expect(missingGoal('plv')).toBe(0);
  });

  it('documents the dataset-derived safety factor (legs shorter than straight-line exist)', () => {
    expect(HEURISTIC_SAFETY).toBe(0.6);
  });
});

describe('A* admissibility against Dijkstra true costs', () => {
  it('satisfies h(goal)=0, h(n) <= true cost, and triangle consistency on sampled triples', () => {
    const graph = buildRoutingGraph(legs);
    const sampledNodes = ['plv', 'monumento', 'recto', 'sm_north', 'intramuros', 'cubao', 'taft_edsa'];
    for (const profileId of ['recommended', 'pinakamabilis', 'kaunting-sakay', 'kaunting-lakad']) {
      const profile = ROUTING_PROFILES[profileId];
      for (const goalId of ['monumento', 'intramuros', 'sm_north']) {
        const h = buildHeuristic(coordsById, goalId, profile);
        expect(h(goalId)).toBe(0);
        for (const nodeId of sampledNodes) {
          const truth = dijkstraSearch(graph, nodeId, goalId, { profileId });
          if (truth !== null) {
            expect(h(nodeId)).toBeLessThanOrEqual(truth.totalCost + 1e-9);
          }
          // Unreachable sampled nodes: no true cost exists, nothing to bound.
        }
        // Consistency: h(a) <= c(a,b) + h(b) for every edge in the graph.
        for (const bucket of graph.values()) {
          for (const edge of bucket) {
            const c = calculateEdgeCost(edge, { profileId });
            expect(h(edge.from)).toBeLessThanOrEqual(c + h(edge.to) + 1e-9);
          }
        }
        for (const a of sampledNodes) {
          for (const b of sampledNodes) {
            const ab = dijkstraSearch(graph, a, b, { profileId });
            if (ab !== null) {
              expect(h(a)).toBeLessThanOrEqual(ab.totalCost + h(b) + 1e-9);
            }
          }
        }
      }
    }
  });

  it('keeps every leg at or above the safety-scaled straight-line floor', () => {
    // The admissibility premise, re-proven here: for every leg,
    // distance_km >= HEURISTIC_SAFETY * straight-line km. If a future data
    // edit breaks this, this test fails before A* can go inadmissible.
    for (const leg of legs) {
      const straight = haversineKm(coordsById.get(leg.from), coordsById.get(leg.to));
      expect(leg.distance_km).toBeGreaterThanOrEqual(HEURISTIC_SAFETY * straight - 1e-9);
    }
  });

  it('is consistent on EVERY dataset edge for every profile setting (dataset-wide proof)', () => {
    // h(goal)=0 plus h(from) <= c(edge) + h(to) on every edge, for every goal
    // and profile, implies admissibility for every path by induction. This is
    // the machine-checked version of the scale argument in buildHeuristic.
    const graph = buildRoutingGraph(legs);
    const nodes = routesData.nodes;
    /** @type {string[]} */
    const violations = [];
    for (const profileId of PROFILE_IDS) {
      const options = profileId === undefined ? {} : { profileId };
      const profile = resolveProfile(profileId);
      for (const goal of nodes) {
        const h = buildHeuristic(coordsById, goal.id, profile);
        if (h(goal.id) !== 0) {
          violations.push(`h(${goal.id}) != 0 for ${profileId}`);
        }
        for (const bucket of graph.values()) {
          for (const edge of bucket) {
            const edgeCost = calculateEdgeCost(edge, options, profile);
            if (h(edge.from) > edgeCost + h(edge.to) + 1e-9) {
              violations.push(`${profileId} ${edge.leg.id} ${edge.from}->${edge.to} goal ${goal.id}`);
            }
          }
        }
      }
    }
    expect(violations.slice(0, 10)).toEqual([]);
  }, 60_000);

  it('never exceeds the true remaining cost on every ordered dataset pair (recommended)', () => {
    const graph = buildRoutingGraph(legs);
    const profile = ROUTING_PROFILES.recommended;
    const nodes = routesData.nodes;
    /** @type {string[]} */
    const violations = [];
    for (const goal of nodes) {
      const h = buildHeuristic(coordsById, goal.id, profile);
      for (const start of nodes) {
        if (start.id === goal.id) {
          continue;
        }
        const truth = dijkstraSearch(graph, start.id, goal.id, { profileId: 'recommended' });
        if (truth !== null && h(start.id) > truth.totalCost + 1e-9) {
          violations.push(`${start.id}->${goal.id}: h=${h(start.id)} truth=${truth.totalCost}`);
        }
      }
    }
    expect(violations.slice(0, 10)).toEqual([]);
  }, 60_000);
});

describe('A* parity with Dijkstra (real dataset matrix)', () => {
  it('returns identical path ids and cost for 23 OD pairs x 8 profile settings', () => {
    const graphGraph = legs;
    expect(PAIRS.length).toBeGreaterThanOrEqual(20);
    for (const [from, to] of PAIRS) {
      for (const profileId of PROFILE_IDS) {
        const options = profileId === undefined ? {} : { profileId };
        const expected = getCheapestRoute(graphGraph, from, to, options);
        const actual = getCheapestRoute(graphGraph, from, to, { ...options, algorithm: 'astar' }, undefined, coordsById);
        if (expected === null) {
          expect(actual).toBeNull();
        } else {
          expect(actual).not.toBeNull();
          expect(idsOf(actual)).toEqual(idsOf(expected));
          expect(actual.minTotalFare).toBe(expected.minTotalFare);
          expect(actual.fareText).toBe(expected.fareText);
        }
      }
    }
  });

  it('matches totalCost at the search level under transfer-aware profiles', () => {
    const graph = buildRoutingGraph(legs);
    for (const profileId of ['recommended', 'kaunting-sakay', 'kaunting-lakad', 'no-taxi-no-moto-taxi']) {
      const d = dijkstraSearch(graph, 'plv', 'sm_north', { profileId });
      const a = dijkstraSearch(graph, 'plv', 'sm_north', { profileId, algorithm: 'astar' }, undefined, null, coordsById);
      expect(a.edges.map((e) => e.leg.id)).toEqual(d.edges.map((e) => e.leg.id));
      expect(a.totalCost).toBeCloseTo(d.totalCost, 10);
    }
  });

  it('degenerates to Dijkstra (identical exploration) under h=0 profiles', () => {
    const dStats = { poppedNodes: 0, relaxedEdges: 0 };
    const aStats = { poppedNodes: 0, relaxedEdges: 0 };
    getCheapestRoute(legs, 'plv', 'intramuros', { profileId: 'pinakamura' }, dStats);
    getCheapestRoute(
      legs,
      'plv',
      'intramuros',
      { profileId: 'pinakamura', algorithm: 'astar' },
      aStats,
      coordsById
    );
    expect(aStats).toEqual(dStats);
  });

  it('never explores more than Dijkstra with a nonzero heuristic, and strictly less on a cross-city witness', () => {
    /** @type {string[]} */
    const failures = [];
    for (const [from, to] of PAIRS) {
      for (const profileId of PROFILE_IDS) {
        const options = profileId === undefined ? {} : { profileId };
        const dijkstraStats = { poppedNodes: 0, relaxedEdges: 0 };
        const astarStats = { poppedNodes: 0, relaxedEdges: 0 };
        const expected = getCheapestRoute(legs, from, to, options, dijkstraStats);
        const actual = getCheapestRoute(
          legs,
          from,
          to,
          { ...options, algorithm: 'astar' },
          astarStats,
          coordsById
        );
        expect(idsOf(actual), `${profileId} ${from}>${to}`).toEqual(idsOf(expected));
        if (
          astarStats.poppedNodes > dijkstraStats.poppedNodes ||
          astarStats.relaxedEdges > dijkstraStats.relaxedEdges
        ) {
          failures.push(
            `${profileId} ${from}>${to}: astar ${astarStats.poppedNodes}/${astarStats.relaxedEdges} vs dijkstra ${dijkstraStats.poppedNodes}/${dijkstraStats.relaxedEdges}`
          );
        }
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);

    // Frozen-dataset witness that a nonzero h does real work (the property
    // above also holds when h ≡ 0).
    const dijkstraStats = { poppedNodes: 0, relaxedEdges: 0 };
    const astarStats = { poppedNodes: 0, relaxedEdges: 0 };
    getCheapestRoute(legs, 'cubao', 'ayala', { profileId: 'recommended' }, dijkstraStats);
    getCheapestRoute(
      legs,
      'cubao',
      'ayala',
      { profileId: 'recommended', algorithm: 'astar' },
      astarStats,
      coordsById
    );
    expect(astarStats.poppedNodes).toBeLessThan(dijkstraStats.poppedNodes);
    expect(astarStats.relaxedEdges).toBeLessThan(dijkstraStats.relaxedEdges);
  }, 60_000);

  it('still returns the legacy DFS top-1 under omitted profile (A* parity)', () => {
    // sm_fairview -> intramuros now has a 7-leg optimal route (beyond the
    // legacy DFS depth cap), so use sm_fairview -> recto instead.
    for (const [from, to] of [...PAIRS.slice(0, 3), ['sm_fairview', 'recto']]) {
      const legacyTop = getSortedRoutes(legs, from, to)[0];
      const astar = getCheapestRoute(legs, from, to, { algorithm: 'astar' }, undefined, coordsById);
      expect(astar).not.toBeNull();
      expect(idsOf(astar)).toEqual(idsOf(legacyTop));
    }
  });

  it('returns null for same-origin/destination and missing nodes under A*', () => {
    expect(getCheapestRoute(legs, 'plv', 'plv', { algorithm: 'astar' }, undefined, coordsById)).toBeNull();
    expect(getCheapestRoute(legs, 'plv', 'NOWHERE', { algorithm: 'astar' }, undefined, coordsById)).toBeNull();
    expect(getCheapestRoute(legs, '', 'monumento', { algorithm: 'astar' }, undefined, coordsById)).toBeNull();
  });
});

describe('A* under hard constraints (shared constrainedSearch)', () => {
  const crowdingLegs = [
    { id: 'cheap-walk', from: 'A', to: 'W1', mode: 'walk', route_name: null, distance_km: 2, fare_type: null },
    { id: 'cheap-jeep', from: 'W1', to: 'X', mode: 'jeepney', route_name: 'Cheap Line', distance_km: 1, fare_type: 'traditional' },
    { id: 'pricey-jeep', from: 'A', to: 'W2', mode: 'jeepney', route_name: 'Pricey Line', distance_km: 6, fare_type: 'traditional' },
    { id: 'pricey-walk', from: 'W2', to: 'X', mode: 'walk', route_name: null, distance_km: 0.5, fare_type: null },
    { id: 'final', from: 'X', to: 'D', mode: 'jeepney', route_name: 'Final Line', distance_km: 1, fare_type: 'traditional' }
  ];
  const crowdingCoords = new Map([
    ['A', { lat: 14.6, lng: 121.0 }],
    ['W1', { lat: 14.61, lng: 121.0 }],
    ['W2', { lat: 14.605, lng: 121.0 }],
    ['X', { lat: 14.615, lng: 121.0 }],
    ['D', { lat: 14.62, lng: 121.0 }]
  ]);

  it('matches Dijkstra on the budget-crowding fixture under maxWalkDistanceKm', () => {
    const options = { maxWalkDistanceKm: 1 };
    const d = getCheapestRoute(crowdingLegs, 'A', 'D', options);
    const a = getCheapestRoute(crowdingLegs, 'A', 'D', { ...options, algorithm: 'astar' }, undefined, crowdingCoords);
    expect(idsOf(a)).toEqual(['pricey-jeep', 'pricey-walk', 'final']);
    expect(idsOf(a)).toEqual(idsOf(d));
    expect(a.minTotalFare).toBe(d.minTotalFare);
  });

  it('matches Dijkstra under tight maxFare on the real dataset', () => {
    const options = { maxFare: 34 };
    const d = getCheapestRoute(legs, 'plv', 'sm_north', options);
    const a = getCheapestRoute(legs, 'plv', 'sm_north', { ...options, algorithm: 'astar' }, undefined, coordsById);
    if (d === null) {
      expect(a).toBeNull();
    } else {
      expect(idsOf(a)).toEqual(idsOf(d));
      expect(a.minTotalFare).toBeLessThanOrEqual(34);
    }
    // Walk ceiling parity too.
    const walkOptions = { maxWalkDistanceKm: 0 };
    const dw = getCheapestRoute(legs, 'plv', 'sm_north', walkOptions);
    const aw = getCheapestRoute(legs, 'plv', 'sm_north', { ...walkOptions, algorithm: 'astar' }, undefined, coordsById);
    expect(idsOf(aw)).toEqual(idsOf(dw));
  });

  it('composes with exclusion + constraints under A*', () => {
    const options = { profileId: 'no-taxi-no-moto-taxi', maxWalkDistanceKm: 0 };
    const d = getCheapestRoute(legs, 'plv', 'monumento', options);
    const a = getCheapestRoute(legs, 'plv', 'monumento', { ...options, algorithm: 'astar' }, undefined, coordsById);
    expect(idsOf(a)).toEqual(idsOf(d));
  });
});
