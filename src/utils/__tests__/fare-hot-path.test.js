import { describe, it, expect } from 'vitest';
import { calcLegFareAmount, calculateLegFare } from '../fares';
import { buildRoutingGraph } from '../routing-graph';
import { calculateEdgeCost, calculateLegFareAmount, fareOptionsFingerprint } from '../edge-cost';
import { resolveProfile } from '../profiles';
import { getCheapestRoute } from '../dijkstra';
import { scoreEdgeSequence } from '../edge-cost';

function edgeFor(leg) {
  return buildRoutingGraph([leg]).get(leg.from)[0];
}

describe('numeric fare split (calcLegFareAmount)', () => {
  const cases = [
    [{ mode: 'jeepney', fare_type: 'traditional', distance_km: 6 }, false, {}],
    [{ mode: 'jeepney', fare_type: 'traditional', distance_km: 6 }, true, {}],
    [{ mode: 'jeepney', fare_type: 'modern', distance_km: 9 }, false, {}],
    [{ mode: 'jeepney', fare_type: 'estimate', distance_km: 4 }, false, {}],
    [{ mode: 'jeepney', fare_type: null, distance_km: 10 }, false, {}],
    [{ mode: 'walk', fare_type: null, distance_km: 2 }, true, {}],
    [{ mode: 'tricycle', fare_type: 'tricycle', distance_km: 2 }, false, { tricycleMode: 'shared' }],
    [{ mode: 'tricycle', fare_type: 'tricycle', distance_km: 3, flat_fare: 0 }, false, { tricycleMode: 'special' }],
    [{ mode: 'tricycle', fare_type: 'tricycle', distance_km: 3, flat_fare: 50 }, false, { tricycleMode: 'special' }],
    [{ mode: 'bus', fare_type: 'aircon', distance_km: 10 }, true, { busPreference: 'ordinary' }],
    [{ mode: 'bus', fare_type: 'aircon', distance_km: 10 }, false, { busPreference: 'aircon' }],
    [{ mode: 'taxi', fare_type: 'taxi', distance_km: 3 }, true, {}],
    [{ mode: 'train', fare_type: 'estimate', distance_km: 10 }, true, { trainPreference: 'sjt' }],
    [{ mode: 'train', fare_type: 'estimate', distance_km: 0 }, false, { trainPreference: 'svc' }],
    [{ mode: 'moto_taxi', fare_type: 'estimate', distance_km: 3 }, false, {}],
    [{ mode: 'helicopter', fare_type: 'estimate', distance_km: 10 }, false, {}]
  ];

  for (const [leg, isDiscounted, options] of cases) {
    it(`matches calculateLegFare for ${leg.mode}/${leg.fare_type} disc=${isDiscounted}`, () => {
      expect(calcLegFareAmount(leg, isDiscounted, options)).toBe(
        calculateLegFare(leg, isDiscounted, options).fare
      );
    });
  }

  it('edge amount uses the numeric path and matches the display fare', () => {
    const leg = {
      id: 'x1',
      from: 'A',
      to: 'B',
      mode: 'bus',
      route_name: 'Bus',
      distance_km: 10,
      fare_type: 'aircon'
    };
    const opts = { busPreference: 'ordinary', isDiscounted: true };
    expect(calculateLegFareAmount(edgeFor(leg), opts)).toBe(
      calculateLegFare(leg, true, { busPreference: 'ordinary' }).fare
    );
    expect(calculateEdgeCost(edgeFor(leg), opts)).toBe(
      calculateLegFare(leg, true, { busPreference: 'ordinary' }).fare
    );
  });
});

describe('fareOptionsFingerprint (slice 1)', () => {
  it('is stable for identical inputs and normalizes defaults', () => {
    expect(fareOptionsFingerprint({})).toBe(fareOptionsFingerprint({}));
    expect(fareOptionsFingerprint({})).toBe(
      fareOptionsFingerprint({
        isDiscounted: false,
        tricycleMode: 'shared',
        busPreference: 'aircon',
        trainPreference: 'svc'
      })
    );
  });

  it('differs when discount or any mode preference differs', () => {
    const base = fareOptionsFingerprint({});
    expect(fareOptionsFingerprint({ isDiscounted: true })).not.toBe(base);
    expect(fareOptionsFingerprint({ tricycleMode: 'special' })).not.toBe(base);
    expect(fareOptionsFingerprint({ busPreference: 'ordinary' })).not.toBe(base);
    expect(fareOptionsFingerprint({ trainPreference: 'sjt' })).not.toBe(base);
  });

  it('differs across profiles (by id and by resolved-profile fields)', () => {
    expect(fareOptionsFingerprint({ profileId: 'recommended' })).not.toBe(
      fareOptionsFingerprint({ profileId: 'pinakamura' })
    );
    expect(fareOptionsFingerprint({}, resolveProfile('recommended'))).toBe(
      fareOptionsFingerprint({ profileId: 'recommended' }, resolveProfile('recommended'))
    );
    const tweaked = {
      ...resolveProfile('recommended'),
      weights: { ...resolveProfile('recommended').weights, fareWeight: 2 }
    };
    expect(fareOptionsFingerprint({}, tweaked)).not.toBe(
      fareOptionsFingerprint({}, resolveProfile('recommended'))
    );
  });

  it('ignores fare-irrelevant options', () => {
    const base = fareOptionsFingerprint({ profileId: 'recommended' });
    expect(
      fareOptionsFingerprint({
        profileId: 'recommended',
        algorithm: 'astar',
        maxFare: 100,
        maxWalkDistanceKm: 2,
        maxRoutes: 3
      })
    ).toBe(base);
  });

  it('normalizes discount with === true semantics (truthy non-true = undiscounted)', () => {
    expect(fareOptionsFingerprint({ isDiscounted: 1 })).toBe(fareOptionsFingerprint({}));
  });
});

describe('per-leg fare cache identity safety (slice 2)', () => {
  it('prices two synthetic legs with the same id but different fields independently', () => {
    const near = {
      id: 'dup',
      from: 'A',
      to: 'B',
      mode: 'jeepney',
      route_name: 'Line',
      distance_km: 4,
      fare_type: 'traditional'
    };
    const far = { ...near, distance_km: 6 };
    // Far first, then near: an id-keyed cache would serve 18 for both.
    expect(calculateLegFareAmount(edgeFor(far))).toBe(18);
    expect(calculateLegFareAmount(edgeFor(near))).toBe(14);
    expect(calculateLegFareAmount(edgeFor(near))).toBe(14);
    expect(calculateEdgeCost(edgeFor(far))).toBe(18);
    expect(calculateEdgeCost(edgeFor(near))).toBe(14);
  });

  it('separates cache entries by discount and mode preferences on the same leg', () => {
    const bus = {
      id: 'bus1',
      from: 'A',
      to: 'B',
      mode: 'bus',
      route_name: 'Bus',
      distance_km: 10,
      fare_type: 'aircon'
    };
    const edge = edgeFor(bus);
    expect(calculateLegFareAmount(edge, { busPreference: 'aircon' })).toBe(32.9);
    expect(calculateLegFareAmount(edge, { busPreference: 'ordinary' })).toBe(27.45);
    expect(calculateLegFareAmount(edge, { busPreference: 'aircon', isDiscounted: true })).toBe(26.32);
    expect(calculateLegFareAmount(edge, { busPreference: 'aircon' })).toBe(32.9);
  });
});

describe('per-search memoization (slice 3)', () => {
  const legs = [
    { id: 'j1', from: 'A', to: 'B', mode: 'jeepney', route_name: 'J', distance_km: 4, fare_type: 'traditional' },
    { id: 'j2', from: 'B', to: 'D', mode: 'jeepney', route_name: 'J', distance_km: 4, fare_type: 'traditional' },
    { id: 'b1', from: 'A', to: 'D', mode: 'bus', route_name: 'Bus', distance_km: 10, fare_type: 'aircon' }
  ];

  it('constrained search prices each edge once and still enforces maxFare', () => {
    const unconstrained = getCheapestRoute(legs, 'A', 'D', { profileId: 'recommended' });
    expect(unconstrained.legs.map((s) => s.leg.id)).toEqual(['j1', 'j2']);

    // Bus-only ceiling breach: direct bus fare 32.9 > 30, jeep pair totals 28.
    const constrained = getCheapestRoute(legs, 'A', 'D', { profileId: 'recommended', maxFare: 30 });
    expect(constrained.legs.map((s) => s.leg.id)).toEqual(['j1', 'j2']);
    expect(constrained.minTotalFare).toBe(28);

    const infeasible = getCheapestRoute(legs, 'A', 'D', { profileId: 'recommended', maxFare: 20 });
    expect(infeasible).toBeNull();
  });

  it('repeated searches over the same legs give identical results (cache stability)', () => {
    const first = getCheapestRoute(legs, 'A', 'D', { profileId: 'pinakamabilis' });
    const second = getCheapestRoute(legs, 'A', 'D', { profileId: 'pinakamabilis' });
    expect(second.legs.map((s) => s.leg.id)).toEqual(first.legs.map((s) => s.leg.id));
    expect(second.minTotalFare).toBe(first.minTotalFare);
  });
});

describe('resolved-profile threading (slice 4)', () => {
  const edges = () => {
    const legs = [
      { id: 'a', from: 'A', to: 'B', mode: 'jeepney', route_name: 'L1', distance_km: 4, fare_type: 'traditional' },
      { id: 'b', from: 'B', to: 'C', mode: 'bus', route_name: 'L2', distance_km: 10, fare_type: 'aircon' }
    ];
    const graph = buildRoutingGraph(legs);
    return [graph.get('A')[0], graph.get('B')[0]];
  };

  it('scoreEdgeSequence with a pre-resolved profile equals the fallback path', () => {
    const opts = { profileId: 'recommended' };
    expect(scoreEdgeSequence(edges(), opts, null, resolveProfile('recommended'))).toEqual(
      scoreEdgeSequence(edges(), opts)
    );
  });

  it('scoreEdgeSequence still rejects an unknown profileId when no profile is supplied', () => {
    expect(() => scoreEdgeSequence(edges(), { profileId: 'typo' })).toThrow(RangeError);
  });

  it('findRouteAlternatives still throws the RangeError for an invalid profile (order preserved)', async () => {
    const { findRouteAlternatives } = await import('../k-shortest');
    expect(() => findRouteAlternatives([], 'A', 'B', false, { profileId: 'typo' })).toThrow(
      /Unknown routing profile: typo/
    );
  });
});
