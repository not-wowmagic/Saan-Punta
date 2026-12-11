import { describe, it, expect } from 'vitest';
import { findRouteAlternatives } from '../k-shortest';
import { getCheapestRoute } from '../dijkstra';
import routesData from '../../data/routes.json';

function mkLeg(id, from, to, extra = {}) {
  return {
    id,
    from,
    to,
    mode: 'jeepney',
    route_name: `Line ${id}`,
    distance_km: 4,
    fare_type: 'traditional',
    ...extra
  };
}

describe('explicit K via options.maxRoutes (enables fare-band dedupe)', () => {
  it('K=1 returns exactly the Dijkstra top-1 path ids (synthetic)', () => {
    const legs = [
      mkLeg('direct', 'A', 'C', { distance_km: 12 }),
      mkLeg('h1', 'A', 'X', { distance_km: 1 }),
      mkLeg('h2', 'X', 'C', { distance_km: 1 })
    ];
    const routes = findRouteAlternatives(legs, 'A', 'C', false, { maxRoutes: 1 });
    const best = getCheapestRoute(legs, 'A', 'C');
    expect(routes).toHaveLength(1);
    expect(routes[0].legs.map((s) => s.leg.id)).toEqual(best.legs.map((s) => s.leg.id));
    expect(routes[0].legs.map((s) => s.leg.id)).toEqual(['h1', 'h2']);
  });

  it('K=1 returns exactly the Dijkstra top-1 path ids (real OD)', () => {
    const legs = routesData.legs;
    const routes = findRouteAlternatives(legs, 'plv', 'sm_north', false, { maxRoutes: 1 });
    const best = getCheapestRoute(legs, 'plv', 'sm_north');
    expect(routes).toHaveLength(1);
    expect(routes[0].legs.map((s) => s.leg.id)).toEqual(best.legs.map((s) => s.leg.id));
  });

  it('K=3 and K=10 return the expected distinct sequences on a 10-path fixture', () => {
    // 10 parallel legs A→B, distinct lines, distinct fares
    // (traditional jeepney: ₱14 + ₱2/km beyond 4 km → 14,16,...,32; bands all distinct).
    const legs = [];
    for (let i = 0; i < 10; i++) {
      legs.push(mkLeg(`p${i}`, 'A', 'B', { route_name: `Line ${i}`, distance_km: 4 + i }));
    }

    const three = findRouteAlternatives(legs, 'A', 'B', false, { maxRoutes: 3 });
    expect(three.map((r) => r.legs[0].leg.id)).toEqual(['p0', 'p1', 'p2']);
    expect(three.map((r) => r.minTotalFare)).toEqual([14, 16, 18]);

    const ten = findRouteAlternatives(legs, 'A', 'B', false, { maxRoutes: 10 });
    const ids = ten.map((r) => r.legs[0].leg.id);
    expect(ids).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);
    expect(new Set(ids).size).toBe(10);
    const fares = ten.map((r) => r.minTotalFare);
    expect(fares).toEqual([...fares].sort((x, y) => x - y));
    const bands = fares.map((f) => Math.round(f));
    expect(new Set(bands).size).toBe(bands.length);
  });

  it('K larger than available distinct paths returns all of them, no duplicates, no crash', () => {
    const legs = [
      mkLeg('one', 'A', 'B', { route_name: 'One Line' }),
      mkLeg('two', 'A', 'B', { route_name: 'Two Line', distance_km: 6 })
    ];
    const routes = findRouteAlternatives(legs, 'A', 'B', false, { maxRoutes: 50 });
    expect(routes).toHaveLength(2);
    const shapes = routes.map((r) => r.legs.map((s) => s.leg.id).join('>'));
    expect(new Set(shapes).size).toBe(2);
  });

  it('K=0 returns [] explicitly; invalid K throws RangeError', () => {
    const legs = [mkLeg('l1', 'A', 'B')];
    expect(findRouteAlternatives(legs, 'A', 'B', false, { maxRoutes: 0 })).toEqual([]);
    expect(findRouteAlternatives(legs, 'A', 'B', false, {}, 0)).toEqual([]);

    const invalid = [-1, -5, 1.5, 2.5, NaN, Infinity, -Infinity];
    for (const maxRoutes of invalid) {
      expect(() => findRouteAlternatives(legs, 'A', 'B', false, { maxRoutes })).toThrow(RangeError);
      expect(() => findRouteAlternatives(legs, 'A', 'B', false, {}, maxRoutes)).toThrow(RangeError);
    }
    // Rejection precedes invalid-input early returns, like profile/ceilings.
    expect(() => findRouteAlternatives(legs, '', 'B', false, { maxRoutes: -1 })).toThrow(RangeError);
    // Conflicting explicit forms are ambiguous and rejected.
    expect(() => findRouteAlternatives(legs, 'A', 'B', false, { maxRoutes: 3 }, 5)).toThrow(RangeError);
    // Absent/null keeps the legacy default (no fare-band dedupe).
    expect(findRouteAlternatives(legs, 'A', 'B', false, { maxRoutes: null })).toHaveLength(1);
  });

  it('legacy positional maxRoutes is an explicit K (fare-band dedupe applies)', () => {
    const legs = [
      mkLeg('band-a', 'A', 'B', { route_name: 'Band A Line', distance_km: 4 }),
      mkLeg('band-b', 'A', 'B', { route_name: 'Band B Line', distance_km: 4.2 })
    ];
    // Positional form (pre-existing tests' style) now counts as explicit K.
    const routes = findRouteAlternatives(legs, 'A', 'B', false, {}, 5);
    expect(routes.map((r) => r.legs[0].leg.id)).toEqual(['band-a']);
  });
});

describe('fare-band dedupe ONLY under explicit K (Math.round totalFare)', () => {
  // Same-band pair: ₱14.00 (4.0 km) and ₱14.40 (4.2 km) → band 14; distinct
  // service sequences (different lines). Far path ₱18 → band 18.
  const legs = [
    mkLeg('band-a', 'A', 'B', { route_name: 'Band A Line', distance_km: 4 }),
    mkLeg('band-b', 'A', 'B', { route_name: 'Band B Line', distance_km: 4.2 }),
    mkLeg('far', 'A', 'B', { route_name: 'Far Line', distance_km: 6 })
  ];

  it('collapses the same-band pair to the better-ranked representative under explicit K', () => {
    const routes = findRouteAlternatives(legs, 'A', 'B', false, { maxRoutes: 5 });
    expect(routes.map((r) => r.legs[0].leg.id)).toEqual(['band-a', 'far']);
    expect(routes.map((r) => Math.round(r.minTotalFare))).toEqual([14, 18]);
  });

  it('keeps BOTH same-band paths under the default call (no K) — legacy behavior', () => {
    const routes = findRouteAlternatives(legs, 'A', 'B');
    expect(routes.map((r) => r.legs[0].leg.id)).toEqual(['band-a', 'band-b', 'far']);
  });

  it('keeps the better profile rank as band representative under Pinakamabilis + explicit K', () => {
    // 0.5 km taxi (1.4 min) outranks both jeeps under Pinakamabilis; the band-14
    // representative must be band-a (cheaper jeep), not band-b.
    const legs2 = [
      mkLeg('band-a', 'A', 'B', { route_name: 'Band A Line', distance_km: 4 }),
      mkLeg('band-b', 'A', 'B', { route_name: 'Band B Line', distance_km: 4.2 }),
      mkLeg('fast-taxi', 'A', 'B', { mode: 'taxi', route_name: null, fare_type: 'taxi', distance_km: 0.5 })
    ];
    const routes = findRouteAlternatives(legs2, 'A', 'B', false, {
      profileId: 'pinakamabilis',
      maxRoutes: 5
    });
    expect(routes.map((r) => r.legs[0].leg.id)).toEqual(['fast-taxi', 'band-a']);
  });
});

describe('default call (no K) is unchanged from pre-Task-4 behavior', () => {
  const legs = routesData.legs;

  it('returns the exact legacy default path-id list for plv → monumento', () => {
    const routes = findRouteAlternatives(legs, 'plv', 'monumento');
    expect(routes.map((r) => r.legs.map((s) => s.leg.id).join('>'))).toEqual([
      'leg-44',
      'leg-2>leg-4',
      'leg-71>leg-20',
      'leg-2>leg-18>leg-20',
      'leg-6>leg-4'
    ]);
    // Same-band duplicates survive at default (two ₱17.00, two ₱28.00 paths).
    expect(routes.map((r) => r.minTotalFare)).toEqual([17, 17, 28, 28, 30]);
  });

  it('explicit K=5 differs from default only by fare-band dedupe (top-1 preserved)', () => {
    const routes = findRouteAlternatives(legs, 'plv', 'monumento', false, { maxRoutes: 5 });
    expect(routes[0].legs.map((s) => s.leg.id)).toEqual(['leg-44']);
    const bands = routes.map((r) => Math.round(r.minTotalFare));
    expect(new Set(bands).size).toBe(bands.length);
    expect(routes.length).toBeLessThanOrEqual(5);
  });
});

describe('explicit K composes with constraints and Task 1 profiles', () => {
  it('tight maxFare + K=5 returns only feasible paths, count<=5, distinct bands', () => {
    const routes = findRouteAlternatives(routesData.legs, 'plv', 'sm_north', false, {
      maxFare: 36,
      maxRoutes: 5
    });
    expect(routes.length).toBeGreaterThanOrEqual(1);
    expect(routes.length).toBeLessThanOrEqual(5);
    for (const route of routes) {
      expect(route.minTotalFare).toBeLessThanOrEqual(36);
    }
    const bands = routes.map((r) => Math.round(r.minTotalFare));
    expect(new Set(bands).size).toBe(bands.length);
  });

  it('K with the exclusion profile never emits taxi/moto_taxi legs', () => {
    const routes = findRouteAlternatives(routesData.legs, 'plv', 'monumento', false, {
      profileId: 'no-taxi-no-moto-taxi',
      maxRoutes: 3
    });
    expect(routes.length).toBeGreaterThanOrEqual(1);
    expect(routes.length).toBeLessThanOrEqual(3);
    for (const route of routes) {
      for (const step of route.legs) {
        expect(['taxi', 'moto_taxi']).not.toContain(step.leg.mode);
      }
    }
  });

  it('K under Pinakamadali keeps fewest-steps ordering (bands: 59 vs 28)', () => {
    const legs = [
      mkLeg('direct-taxi', 'A', 'D', { mode: 'taxi', route_name: null, fare_type: 'taxi', distance_km: 1 }),
      mkLeg('hop1', 'A', 'X', { distance_km: 1 }),
      mkLeg('walk2', 'X', 'Y', { mode: 'walk', route_name: null, fare_type: null, distance_km: 1 }),
      mkLeg('hop3', 'Y', 'D', { distance_km: 1 })
    ];
    const routes = findRouteAlternatives(legs, 'A', 'D', false, {
      profileId: 'pinakamadali',
      maxRoutes: 2
    });
    expect(routes.map((r) => r.legs.map((s) => s.leg.id).join('>'))).toEqual([
      'direct-taxi',
      'hop1>walk2>hop3'
    ]);
  });
});
