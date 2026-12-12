import { describe, it, expect, vi, beforeEach } from 'vitest';
import routesData from '../../data/routes.json';

// Count how many fare evaluations the cost path actually performs. Everything
// else in the fares module stays real (importOriginal), so the values asserted
// below are produced by the production functions.
vi.mock('../fares', async (importOriginal) => {
  const actual = /** @type {any} */ (await importOriginal());
  return { ...actual, calcLegFareAmount: vi.fn(actual.calcLegFareAmount) };
});

const { calculateLegFare, calcLegFareAmount } = await import('../fares');
const { calculateEdgeCost, calculateLegFareAmount, fareOptionsFingerprint, scoreEdgeSequence } =
  await import('../edge-cost');
const { buildRoutingGraph } = await import('../routing-graph');
const { getCheapestRoute } = await import('../dijkstra');
const { resolveProfile } = await import('../profiles');
const { findRouteAlternatives } = await import('../k-shortest');

/** Fresh leg objects per test keep the module-global fare cache cold. */
function edgeFor(leg) {
  return buildRoutingGraph([leg]).get(leg.from)[0];
}

function jeep(id, from, to, distanceKm = 4) {
  return {
    id,
    from,
    to,
    mode: 'jeepney',
    route_name: 'J',
    distance_km: distanceKm,
    fare_type: 'traditional'
  };
}

describe('numeric fare split matches display fares', () => {
  // Odd-but-frozen cases kept intentionally (TESTING.md "Adding new tests"
  // item 4): unknown jeepney fare_type prices as modern, flat_fare 0 falls
  // back to the tricycle estimate, unsupported modes are free, fare_type null
  // is free even for a paid mode, and walk legs are free.
  const cases = [
    [{ mode: 'jeepney', fare_type: 'traditional', distance_km: 6 }, false, {}],
    [{ mode: 'jeepney', fare_type: 'traditional', distance_km: 6 }, true, {}],
    [{ mode: 'jeepney', fare_type: 'modern', distance_km: 9 }, false, {}],
    // Unknown fare_type on a jeepney: frozen fall-through to modern pricing.
    [{ mode: 'jeepney', fare_type: 'estimate', distance_km: 4 }, false, {}],
    // fare_type null: frozen early return, free even for a paid mode.
    [{ mode: 'jeepney', fare_type: null, distance_km: 10 }, false, {}],
    [{ mode: 'walk', fare_type: null, distance_km: 2 }, true, {}],
    [{ mode: 'tricycle', fare_type: 'tricycle', distance_km: 2 }, false, { tricycleMode: 'shared' }],
    // flat_fare 0 is falsy: frozen fall-through to the distance estimate.
    [{ mode: 'tricycle', fare_type: 'tricycle', distance_km: 3, flat_fare: 0 }, false, { tricycleMode: 'special' }],
    [{ mode: 'tricycle', fare_type: 'tricycle', distance_km: 3, flat_fare: 50 }, false, { tricycleMode: 'special' }],
    [{ mode: 'bus', fare_type: 'aircon', distance_km: 10 }, true, { busPreference: 'ordinary' }],
    [{ mode: 'bus', fare_type: 'aircon', distance_km: 10 }, false, { busPreference: 'aircon' }],
    [{ mode: 'taxi', fare_type: 'taxi', distance_km: 3 }, true, {}],
    [{ mode: 'train', fare_type: 'estimate', distance_km: 10 }, true, { trainPreference: 'sjt' }],
    [{ mode: 'train', fare_type: 'estimate', distance_km: 0 }, false, { trainPreference: 'svc' }],
    [{ mode: 'moto_taxi', fare_type: 'estimate', distance_km: 3 }, false, {}],
    // Unsupported mode: frozen default branch, free.
    [{ mode: 'helicopter', fare_type: 'estimate', distance_km: 10 }, false, {}],
    // Object.prototype keys are not modes: frozen free branch, not a crash.
    [{ mode: 'constructor', fare_type: 'estimate', distance_km: 10 }, false, {}],
    [{ mode: 'toString', fare_type: 'estimate', distance_km: 10 }, false, {}]
  ];

  for (const [leg, isDiscounted, options] of cases) {
    it(`matches calculateLegFare for ${leg.mode}/${leg.fare_type} disc=${isDiscounted}`, () => {
      expect(calcLegFareAmount(leg, isDiscounted, options)).toBe(
        calculateLegFare(leg, isDiscounted, options).fare
      );
    });
  }

  it('matches calculateLegFare for every leg in the dataset under several preference sets', () => {
    const preferenceSets = [
      [false, {}],
      [true, {}],
      [false, { tricycleMode: 'special', busPreference: 'ordinary', trainPreference: 'sjt' }]
    ];
    for (const [isDiscounted, options] of preferenceSets) {
      for (const leg of routesData.legs) {
        expect(calcLegFareAmount(leg, isDiscounted, options), `${leg.id} ${leg.mode}`).toBe(
          calculateLegFare(leg, isDiscounted, options).fare
        );
      }
    }
  });

  it('edge amount uses the numeric path and matches the display fare', () => {
    const leg = {
      id: 'bus-x1',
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

describe('fareOptionsFingerprint', () => {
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

describe('per-leg fare cache identity safety', () => {
  it('prices two synthetic legs with the same id but different fields independently', () => {
    const near = jeep('dup', 'A', 'B', 4);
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
      id: 'bus-cache',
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

describe('search pricing reuses the cache', () => {
  beforeEach(() => {
    vi.mocked(calcLegFareAmount).mockClear();
  });

  it('prices each leg once on the first search and not at all on a repeat search', () => {
    const legs = [jeep('r1', 'A', 'B'), jeep('r2', 'B', 'C')];

    const first = getCheapestRoute(legs, 'A', 'C', { profileId: 'recommended' });
    expect(vi.mocked(calcLegFareAmount).mock.calls.length).toBe(2);

    const second = getCheapestRoute(legs, 'A', 'C', { profileId: 'recommended' });
    expect(vi.mocked(calcLegFareAmount).mock.calls.length).toBe(2);

    expect(second.legs.map((s) => s.leg.id)).toEqual(first.legs.map((s) => s.leg.id));
    expect(second.minTotalFare).toBe(first.minTotalFare);
  });

  it('constrained search prices each leg once per search (no per-relaxation fare)', () => {
    const legs = [
      jeep('c1', 'A', 'B'),
      jeep('c2', 'B', 'D'),
      { id: 'c3', from: 'A', to: 'D', mode: 'bus', route_name: 'Bus', distance_km: 10, fare_type: 'aircon' }
    ];

    // Ceiling forces the label-correcting search; it relaxes these three legs
    // from several labels, which previously priced them twice per relaxation.
    const result = getCheapestRoute(legs, 'A', 'D', { profileId: 'recommended', maxFare: 30 });
    expect(result.legs.map((s) => s.leg.id)).toEqual(['c1', 'c2']);
    expect(result.minTotalFare).toBe(28);
    expect(vi.mocked(calcLegFareAmount).mock.calls.length).toBe(3);

    const infeasible = getCheapestRoute(legs, 'A', 'D', { profileId: 'recommended', maxFare: 20 });
    expect(infeasible).toBeNull();
    // Cached from the first constrained run over the same leg objects.
    expect(vi.mocked(calcLegFareAmount).mock.calls.length).toBe(3);
  });

  it('yen alternatives price each leg once across all spur searches', () => {
    const legs = [
      jeep('y1', 'A', 'B'),
      jeep('y2', 'B', 'D'),
      jeep('y3', 'A', 'C'),
      jeep('y4', 'C', 'D')
    ];

    findRouteAlternatives(legs, 'A', 'D', false, { profileId: 'recommended', maxRoutes: 3 });
    expect(vi.mocked(calcLegFareAmount).mock.calls.length).toBe(4);
  });
});

describe('resolved-profile threading', () => {
  const edges = () => {
    const graph = buildRoutingGraph([jeep('t1', 'A', 'B'), jeep('t2', 'B', 'C')]);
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

  it('findRouteAlternatives still throws RangeError for an invalid profile (order preserved)', () => {
    expect(() => findRouteAlternatives([], 'A', 'B', false, { profileId: 'typo' })).toThrow(
      /Unknown routing profile: typo/
    );
  });
});
