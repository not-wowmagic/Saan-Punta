import { describe, it, expect } from 'vitest';
import { getCheapestRoute } from '../dijkstra';
import { findRouteAlternatives } from '../k-shortest';
import { calculateEdgeCost, scoreEdgeSequence } from '../edge-cost';
import { buildRoutingGraph } from '../routing-graph';
import { ROUTING_PROFILES, PROFILE_LIST, resolveProfile } from '../profiles';
import routesData from '../../data/routes.json';

function mkLeg(id, from, to, extra = {}) {
  return {
    id,
    from,
    to,
    mode: 'jeepney',
    route_name: `Line ${id}`,
    distance_km: 3,
    fare_type: 'traditional',
    ...extra
  };
}

const EXCLUSION_PROFILE = 'no-taxi-no-moto-taxi';
const EXCLUDED_MODES = new Set(['taxi', 'moto_taxi']);

function modesOf(route) {
  return route.legs.map((step) => step.leg.mode);
}

describe('profile definitions (Task 1)', () => {
  it('defines exactly the seven named profiles with the Task 1 ids', () => {
    expect(Object.keys(ROUTING_PROFILES)).toEqual([
      'recommended',
      'pinakamura',
      'pinakamabilis',
      'kaunting-sakay',
      'kaunting-lakad',
      'pinakamadali',
      'no-taxi-no-moto-taxi'
    ]);
    expect(PROFILE_LIST.map((p) => p.id)).toEqual(Object.keys(ROUTING_PROFILES));
    expect(PROFILE_LIST.find((p) => p.id === 'pinakamadali')?.label).toBe('Pinakamadali');
    expect(PROFILE_LIST.find((p) => p.id === EXCLUSION_PROFILE)?.label).toBe(
      'No Taxi / No Moto-Taxi'
    );
  });

  it('pins Pinakamadali weights with a dominant 100 step penalty', () => {
    expect(ROUTING_PROFILES.pinakamadali.weights).toEqual({
      fareWeight: 1.0,
      timeValuePerMinute: 0,
      walkPenaltyPerKm: 0,
      transferPenalty: 0,
      stepPenalty: 100
    });
    expect(ROUTING_PROFILES.pinakamadali.excludedModes).toBeUndefined();
  });

  it('pins the exclusion profile as recommended weights plus hard mode exclusion', () => {
    const profile = ROUTING_PROFILES[EXCLUSION_PROFILE];
    expect(profile.weights).toEqual(ROUTING_PROFILES.recommended.weights);
    expect(profile.excludedModes).toEqual(['taxi', 'moto_taxi']);
  });

  it('keeps stepPenalty at 0 on every pre-existing profile and the legacy pure-fare profile', () => {
    for (const id of ['recommended', 'pinakamura', 'pinakamabilis', 'kaunting-sakay', 'kaunting-lakad']) {
      expect(ROUTING_PROFILES[id].weights.stepPenalty).toBe(0);
      expect(ROUTING_PROFILES[id].excludedModes).toBeUndefined();
    }
    expect(resolveProfile(undefined).weights.stepPenalty).toBe(0);
    expect(resolveProfile(undefined).excludedModes).toBeUndefined();
  });

  it('rejects unknown profile ids through the shared resolver', () => {
    expect(() => resolveProfile('typo')).toThrow(RangeError);
    expect(() => resolveProfile('no-taxi')).toThrow(RangeError);
  });
});

describe('stepPenalty composition', () => {
  it('charges the step penalty on every leg including walks under Pinakamadali', () => {
    const walkEdge = buildRoutingGraph([
      mkLeg('w', 'A', 'B', { mode: 'walk', route_name: null, fare_type: null, distance_km: 2 })
    ]).get('A')[0];
    const jeepEdge = buildRoutingGraph([mkLeg('j', 'A', 'B', { distance_km: 4 })]).get('A')[0];

    expect(calculateEdgeCost(jeepEdge, { profileId: 'pinakamadali' })).toBe(114);
    expect(calculateEdgeCost(walkEdge, { profileId: 'pinakamadali' })).toBe(100);
    expect(calculateEdgeCost(jeepEdge)).toBe(14);
    expect(calculateEdgeCost(walkEdge)).toBe(0);
  });

  it('applies the step penalty per edge in sequence scoring', () => {
    const graph = buildRoutingGraph([
      mkLeg('a', 'A', 'X', { distance_km: 1 }),
      mkLeg('b', 'X', 'D', { distance_km: 1 })
    ]);
    const edges = [graph.get('A')[0], graph.get('X')[1]];

    expect(scoreEdgeSequence(edges, { profileId: 'pinakamadali' })).toEqual({
      totalCost: 228,
      lastServiceKey: 'jeepney:Line b'
    });
    expect(scoreEdgeSequence(edges).totalCost).toBe(28);
  });
});

describe('hard exclusion under No Taxi / No Moto-Taxi', () => {
  const legs = [
    mkLeg('jeep-ac', 'A', 'C', { distance_km: 12 }),
    mkLeg('hop-a', 'A', 'X', { distance_km: 1 }),
    mkLeg('hop-b', 'X', 'C', { distance_km: 1 }),
    mkLeg('taxi-ac', 'A', 'C', { mode: 'taxi', route_name: null, fare_type: 'taxi', distance_km: 1 }),
    mkLeg('moto-ax', 'A', 'X', { mode: 'moto_taxi', route_name: null, fare_type: 'estimate', distance_km: 1 })
  ];

  it('returns zero taxi/moto_taxi legs from the single-best Dijkstra search', () => {
    const best = getCheapestRoute(legs, 'A', 'C', { profileId: EXCLUSION_PROFILE });
    expect(best).not.toBeNull();
    expect(best.legs.map((s) => s.leg.id)).toEqual(['hop-a', 'hop-b']);
    for (const mode of modesOf(best)) {
      expect(EXCLUDED_MODES.has(mode)).toBe(false);
    }
  });

  it('returns zero taxi/moto_taxi legs from every k-shortest alternative', () => {
    const routes = findRouteAlternatives(legs, 'A', 'C', false, { profileId: EXCLUSION_PROFILE });
    expect(routes.length).toBeGreaterThanOrEqual(1);
    expect(routes.map((r) => r.legs.map((s) => s.leg.id).join('>'))).toContain('jeep-ac');
    expect(routes.map((r) => r.legs.map((s) => s.leg.id).join('>'))).toContain('hop-a>hop-b');
    for (const route of routes) {
      for (const mode of modesOf(route)) {
        expect(EXCLUDED_MODES.has(mode)).toBe(false);
      }
    }
    expect(routes.some((r) => r.legs.some((s) => s.leg.mode === 'taxi'))).toBe(false);
    expect(routes.some((r) => r.legs.some((s) => s.leg.mode === 'moto_taxi'))).toBe(false);
  });

  it('finds no path when only an excluded mode connects the OD pair', () => {
    const taxiOnly = [
      mkLeg('only-taxi', 'A', 'B', { mode: 'taxi', route_name: null, fare_type: 'taxi', distance_km: 2 })
    ];
    expect(getCheapestRoute(taxiOnly, 'A', 'B', { profileId: EXCLUSION_PROFILE })).toBeNull();
    expect(findRouteAlternatives(taxiOnly, 'A', 'B', false, { profileId: EXCLUSION_PROFILE })).toEqual([]);

    const withoutProfile = getCheapestRoute(taxiOnly, 'A', 'B');
    expect(withoutProfile).not.toBeNull();
    expect(withoutProfile.legs.map((s) => s.leg.id)).toEqual(['only-taxi']);
  });

  it('never returns an excluded mode on a real-dataset OD under the exclusion profile', () => {
    const realLegs = routesData.legs;
    const best = getCheapestRoute(realLegs, 'plv', 'monumento', { profileId: EXCLUSION_PROFILE });
    expect(best).not.toBeNull();
    for (const mode of modesOf(best)) {
      expect(EXCLUDED_MODES.has(mode)).toBe(false);
    }

    const routes = findRouteAlternatives(realLegs, 'plv', 'monumento', false, {
      profileId: EXCLUSION_PROFILE
    });
    expect(routes.length).toBeGreaterThanOrEqual(1);
    for (const route of routes) {
      for (const mode of modesOf(route)) {
        expect(EXCLUDED_MODES.has(mode)).toBe(false);
      }
    }
  });
});

describe('Pinakamadali fewest-steps ordering', () => {
  // Direct: 1 leg, ₱58 (taxi 1km). Alternative: 3 legs incl. one walk, ₱28.
  // Fare gap ₱30 < 200, so one extra step (100) outweighs the fare gap twice over.
  const legs = [
    mkLeg('direct-taxi', 'A', 'D', { mode: 'taxi', route_name: null, fare_type: 'taxi', distance_km: 1 }),
    mkLeg('hop1', 'A', 'X', { distance_km: 1 }),
    mkLeg('walk2', 'X', 'Y', { mode: 'walk', route_name: null, fare_type: null, distance_km: 1 }),
    mkLeg('hop3', 'Y', 'D', { distance_km: 1 })
  ];

  it('ranks the 1-leg pricier route first under Pinakamadali in Dijkstra', () => {
    const best = getCheapestRoute(legs, 'A', 'D', { profileId: 'pinakamadali' });
    expect(best).not.toBeNull();
    expect(best.legs.map((s) => s.leg.id)).toEqual(['direct-taxi']);
    expect(best.minTotalFare).toBe(58.5);

    const legacyBest = getCheapestRoute(legs, 'A', 'D');
    expect(legacyBest.legs.map((s) => s.leg.id)).toEqual(['hop1', 'walk2', 'hop3']);
    expect(legacyBest.minTotalFare).toBe(28);
  });

  it('ranks the 1-leg pricier route first under Pinakamadali in k-shortest', () => {
    const routes = findRouteAlternatives(legs, 'A', 'D', false, { profileId: 'pinakamadali' });
    expect(routes.map((r) => r.legs.map((s) => s.leg.id).join('>'))).toEqual([
      'direct-taxi',
      'hop1>walk2>hop3'
    ]);

    const legacyRoutes = findRouteAlternatives(legs, 'A', 'D');
    expect(legacyRoutes[0].legs.map((s) => s.leg.id)).toEqual(['hop1', 'walk2', 'hop3']);
    expect(legacyRoutes[0].minTotalFare).toBe(28);
  });
});

describe('omitted profile and unknown profile invariants', () => {
  const legs = [
    mkLeg('direct', 'A', 'C', { distance_km: 12 }),
    mkLeg('h1', 'A', 'X', { distance_km: 1 }),
    mkLeg('h2', 'X', 'C', { distance_km: 1 })
  ];

  it('keeps the legacy pure-fare winner when profileId is omitted', () => {
    const best = getCheapestRoute(legs, 'A', 'C');
    expect(best.legs.map((s) => s.leg.id)).toEqual(['h1', 'h2']);
    expect(best.minTotalFare).toBe(28);

    const routes = findRouteAlternatives(legs, 'A', 'C');
    expect(routes[0].legs.map((s) => s.leg.id)).toEqual(['h1', 'h2']);
    expect(routes[0].minTotalFare).toBe(28);
  });

  it('rejects unknown profile ids in both production engines', () => {
    expect(() => getCheapestRoute(legs, 'A', 'C', { profileId: 'typo' })).toThrow(RangeError);
    expect(() => findRouteAlternatives(legs, 'A', 'C', false, { profileId: 'typo' })).toThrow(
      RangeError
    );
  });
});
