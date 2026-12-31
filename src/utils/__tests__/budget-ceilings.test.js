import { describe, it, expect } from 'vitest';
import { getCheapestRoute } from '../dijkstra';
import { findRouteAlternatives } from '../k-shortest';
import { resolveConstraints, accumulateEdgeResources } from '../edge-cost';
import { buildRoutingGraph } from '../routing-graph';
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

describe('resolveConstraints', () => {
  it('defaults to unconstrained (Infinity) when ceilings are omitted or null', () => {
    expect(resolveConstraints({})).toEqual({ maxFare: Infinity, maxWalkDistanceKm: Infinity });
    expect(resolveConstraints({ maxFare: null, maxWalkDistanceKm: null })).toEqual({
      maxFare: Infinity,
      maxWalkDistanceKm: Infinity
    });
    expect(resolveConstraints({ maxFare: 0 })).toEqual({
      maxFare: 0,
      maxWalkDistanceKm: Infinity
    });
  });

  it('rejects negative and non-finite ceilings with RangeError', () => {
    const badOptions = [
      { maxFare: -1 },
      { maxFare: NaN },
      { maxFare: Infinity },
      { maxWalkDistanceKm: -0.5 },
      { maxWalkDistanceKm: NaN },
      { maxWalkDistanceKm: -Infinity }
    ];
    for (const options of badOptions) {
      expect(() => resolveConstraints(options)).toThrow(RangeError);
    }
  });

  it('accumulates root-path fare/walk resources for spur budgeting', () => {
    const graph = buildRoutingGraph([
      mkLeg('j', 'A', 'B', { distance_km: 4 }),
      mkLeg('w', 'B', 'C', { mode: 'walk', route_name: null, fare_type: null, distance_km: 1.5 })
    ]);
    expect(accumulateEdgeResources([graph.get('A')[0], graph.get('B')[1]])).toEqual({
      totalFare: 14,
      totalWalk: 1.5
    });
  });
});

describe('maxFare hard ceiling', () => {
  // Two parallel jeep routes A→B: cheap 4 km = ₱14, pricier 6 km = ₱18.
  const legs = [
    mkLeg('cheap', 'A', 'B', { distance_km: 4 }),
    mkLeg('pricey', 'A', 'B', { distance_km: 6 })
  ];

  it('returns no path when the ceiling is below the cheapest feasible fare', () => {
    expect(getCheapestRoute(legs, 'A', 'B', { maxFare: 13 })).toBeNull();
    expect(findRouteAlternatives(legs, 'A', 'B', false, { maxFare: 13 })).toEqual([]);
  });

  it('routes normally unconstrained and within a feasible ceiling', () => {
    const unconstrained = getCheapestRoute(legs, 'A', 'B');
    expect(unconstrained.legs.map((s) => s.leg.id)).toEqual(['cheap']);
    expect(unconstrained.minTotalFare).toBe(14);

    const capped = getCheapestRoute(legs, 'A', 'B', { maxFare: 17 });
    expect(capped.legs.map((s) => s.leg.id)).toEqual(['cheap']);
    expect(capped.minTotalFare).toBeLessThanOrEqual(17);

    const routes = findRouteAlternatives(legs, 'A', 'B', false, { maxFare: 17 });
    expect(routes.map((r) => r.legs[0].leg.id)).toEqual(['cheap']);
    for (const route of routes) {
      expect(route.minTotalFare).toBeLessThanOrEqual(17);
    }
  });

  it('measures the ceiling on the post-discount fare', () => {
    // ₱14 undiscounted, ₱11.20 discounted: ceiling 12 admits only the discounted path.
    const single = [mkLeg('j', 'A', 'B', { distance_km: 4 })];
    expect(getCheapestRoute(single, 'A', 'B', { maxFare: 12 })).toBeNull();
    const discounted = getCheapestRoute(single, 'A', 'B', { maxFare: 12, isDiscounted: true });
    expect(discounted).not.toBeNull();
    expect(discounted.minTotalFare).toBe(11.25);
  });
});

describe('maxWalkDistanceKm hard ceiling', () => {
  // Walk-heavy cheapest route: walk 2 km (free) + jeep ₱14. Walk-free
  // alternative: direct jeep A→C 6 km = ₱18.
  const legs = [
    mkLeg('walk-ac', 'A', 'X', { mode: 'walk', route_name: null, fare_type: null, distance_km: 2 }),
    mkLeg('jeep-xd', 'X', 'D', { distance_km: 4 }),
    mkLeg('direct-jeep', 'A', 'D', { distance_km: 6 })
  ];

  it('excludes the walk-heavy winner and returns the walk-light alternative', () => {
    const unconstrained = getCheapestRoute(legs, 'A', 'D');
    expect(unconstrained.legs.map((s) => s.leg.id)).toEqual(['walk-ac', 'jeep-xd']);

    const capped = getCheapestRoute(legs, 'A', 'D', { maxWalkDistanceKm: 0.5 });
    expect(capped).not.toBeNull();
    expect(capped.legs.map((s) => s.leg.id)).toEqual(['direct-jeep']);

    const routes = findRouteAlternatives(legs, 'A', 'D', false, { maxWalkDistanceKm: 0.5 });
    expect(routes.map((r) => r.legs.map((s) => s.leg.id).join('>'))).toEqual(['direct-jeep']);
  });

  it('returns no path when every route exceeds the walk ceiling', () => {
    const walkOnly = [
      mkLeg('w', 'A', 'D', { mode: 'walk', route_name: null, fare_type: null, distance_km: 3 })
    ];
    expect(getCheapestRoute(walkOnly, 'A', 'D', { maxWalkDistanceKm: 1 })).toBeNull();
    expect(findRouteAlternatives(walkOnly, 'A', 'D', false, { maxWalkDistanceKm: 1 })).toEqual([]);
    expect(getCheapestRoute(walkOnly, 'A', 'D')).not.toBeNull();
  });
});

describe('budget-crowding counterexample (nondominated labels required)', () => {
  // At interchange X two prefixes arrive:
  //  - cheap prefix: walk 2 km (₱0) + jeep ₱14 → fare 14, walk 2.0 (cheapest overall)
  //  - pricey prefix: jeep ₱14 + walk 0.5 km (₱0) → fare 14, walk 0.5
  // Both then ride jeep X→D (₱14, no walk). A single-label search keeps only
  // the cheap prefix (cost tie broken arbitrarily); under maxWalk 1.0 that
  // prefix can no longer complete, so a label-less search returns no path.
  // The walk-heavy prefix wins on cost under `recommended`? No: both prefixes
  // cost the same fare; distinguish by hops: cheap prefix has 2 legs, pricey
  // prefix has 2 legs too — equal. To make the cheap prefix strictly cheaper
  // under the pure-fare basis we shorten its jeep leg (still ₱14 base fare)
  // and lengthen the pricey prefix's jeep leg to 6 km (₱18).
  const legs = [
    mkLeg('cheap-walk', 'A', 'W1', { mode: 'walk', route_name: null, fare_type: null, distance_km: 2 }),
    mkLeg('cheap-jeep', 'W1', 'X', { distance_km: 1 }),
    mkLeg('pricey-jeep', 'A', 'W2', { distance_km: 6 }),
    mkLeg('pricey-walk', 'W2', 'X', { mode: 'walk', route_name: null, fare_type: null, distance_km: 0.5 }),
    mkLeg('final', 'X', 'D', { distance_km: 1 })
  ];

  it('finds the pricier feasible prefix instead of being crowded out', () => {
    const unconstrained = getCheapestRoute(legs, 'A', 'D');
    expect(unconstrained.legs.map((s) => s.leg.id)).toEqual(['cheap-walk', 'cheap-jeep', 'final']);
    expect(unconstrained.minTotalFare).toBe(28);

    const capped = getCheapestRoute(legs, 'A', 'D', { maxWalkDistanceKm: 1 });
    expect(capped).not.toBeNull();
    expect(capped.legs.map((s) => s.leg.id)).toEqual(['pricey-jeep', 'pricey-walk', 'final']);
    expect(capped.minTotalFare).toBe(32);

    const routes = findRouteAlternatives(legs, 'A', 'D', false, { maxWalkDistanceKm: 1 });
    expect(routes.map((r) => r.legs.map((s) => s.leg.id).join('>'))).toEqual([
      'pricey-jeep>pricey-walk>final'
    ]);
  });

  it('still finds the cheap prefix when the walk ceiling admits it', () => {
    const capped = getCheapestRoute(legs, 'A', 'D', { maxWalkDistanceKm: 2 });
    expect(capped.legs.map((s) => s.leg.id)).toEqual(['cheap-walk', 'cheap-jeep', 'final']);
  });
});

describe('k-shortest root + spur cumulative budgeting', () => {
  // Root A→X jeep ₱14. Spur continuations X→D: jeep ₱14 (total ₱28) and aircon
  // bus ₱33.00 (total ₱47.00). Ceiling ₱45 admits the first whole path but the
  // bus continuation alone (₱33.00 ≤ 45) would pass a spur-local check — only
  // root-charged budgeting excludes it. Direct A→D jeep 12 km = ₱30 also fits.
  const legs = [
    mkLeg('root', 'A', 'X', { distance_km: 4 }),
    mkLeg('spur-jeep', 'X', 'D', { distance_km: 4 }),
    mkLeg('spur-bus', 'X', 'D', { mode: 'bus', route_name: 'Bus Line', fare_type: 'aircon', distance_km: 10 }),
    mkLeg('direct', 'A', 'D', { distance_km: 12 })
  ];

  it('excludes continuations that push the whole path over maxFare', () => {
    const unconstrained = findRouteAlternatives(legs, 'A', 'D');
    expect(unconstrained.map((r) => r.legs.map((s) => s.leg.id).join('>'))).toContain('root>spur-bus');

    const routes = findRouteAlternatives(legs, 'A', 'D', false, { maxFare: 45 });
    const shapes = routes.map((r) => r.legs.map((s) => s.leg.id).join('>'));
    expect(shapes).toContain('root>spur-jeep');
    expect(shapes).toContain('direct');
    expect(shapes).not.toContain('root>spur-bus');
    for (const route of routes) {
      expect(route.minTotalFare).toBeLessThanOrEqual(45);
    }
  });

  it('keeps the best feasible route first under the ceiling', () => {
    const routes = findRouteAlternatives(legs, 'A', 'D', false, { maxFare: 45 });
    expect(routes[0].legs.map((s) => s.leg.id)).toEqual(['root', 'spur-jeep']);
    expect(routes[0].minTotalFare).toBe(28);
  });
});

describe('orthogonality with profiles, exclusion, and step penalty', () => {
  // Pinakamadali fixture from Task 1: 1-leg taxi ₱58.50 vs 3-leg ₱28 incl. walk.
  const legs = [
    mkLeg('direct-taxi', 'A', 'D', { mode: 'taxi', route_name: null, fare_type: 'taxi', distance_km: 1 }),
    mkLeg('hop1', 'A', 'X', { distance_km: 1 }),
    mkLeg('walk2', 'X', 'Y', { mode: 'walk', route_name: null, fare_type: null, distance_km: 0.5 }),
    mkLeg('hop3', 'Y', 'D', { distance_km: 1 })
  ];

  it('applies ceilings within Pinakamadali without changing its ordering', () => {
    const capped = getCheapestRoute(legs, 'A', 'D', { profileId: 'pinakamadali', maxFare: 40 });
    // The 1-leg taxi (₱58.50) is over budget; the 3-leg route is the only feasible one.
    expect(capped.legs.map((s) => s.leg.id)).toEqual(['hop1', 'walk2', 'hop3']);

    const routes = findRouteAlternatives(legs, 'A', 'D', false, {
      profileId: 'pinakamadali',
      maxFare: 40
    });
    expect(routes.map((r) => r.legs.map((s) => s.leg.id).join('>'))).toEqual(['hop1>walk2>hop3']);
  });

  it('composes with the No Taxi / No Moto-Taxi exclusion profile', () => {
    const capped = getCheapestRoute(legs, 'A', 'D', {
      profileId: 'no-taxi-no-moto-taxi',
      maxWalkDistanceKm: 0.25
    });
    // Taxi excluded by profile; the walk leg (0.5 km) exceeds the walk ceiling.
    expect(capped).toBeNull();
  });
});

describe('invalid constraint rejection in both engines', () => {
  const legs = [mkLeg('l1', 'A', 'B', { distance_km: 4 })];

  it('rejects bad ceilings before any result, including for invalid OD inputs', () => {
    const badOptions = [{ maxFare: -1 }, { maxFare: NaN }, { maxWalkDistanceKm: -1 }];
    for (const extra of badOptions) {
      expect(() => getCheapestRoute(legs, 'A', 'B', extra)).toThrow(RangeError);
      expect(() => findRouteAlternatives(legs, 'A', 'B', false, extra)).toThrow(RangeError);
      expect(() => getCheapestRoute(legs, '', 'B', extra)).toThrow(RangeError);
      expect(() => findRouteAlternatives(legs, 'A', 'A', false, extra)).toThrow(RangeError);
    }
  });

  it('still rejects unknown profiles alongside valid ceilings', () => {
    expect(() => getCheapestRoute(legs, 'A', 'B', { profileId: 'typo', maxFare: 100 })).toThrow(
      RangeError
    );
  });
});

describe('real-dataset ceilings (plv → sm_north)', () => {
  const legs = routesData.legs;

  function walkTotal(route) {
    return route.legs
      .filter((step) => step.leg.mode === 'walk')
      .reduce((sum, step) => sum + step.leg.distance_km, 0);
  }

  it('returns the unconstrained top route under a generous budget', () => {
    const unconstrained = getCheapestRoute(legs, 'plv', 'sm_north');
    const capped = getCheapestRoute(legs, 'plv', 'sm_north', {
      maxFare: 100000,
      maxWalkDistanceKm: 100000
    });
    expect(capped).not.toBeNull();
    expect(capped.legs.map((s) => s.leg.id)).toEqual(unconstrained.legs.map((s) => s.leg.id));
    expect(capped.minTotalFare).toBe(unconstrained.minTotalFare);
  });

  it('excludes the unconstrained winner under a tight-but-feasible walk ceiling', () => {
    // Unconstrained winner walks 1.0 km (leg-55); a walk-free alternative exists.
    const unconstrained = getCheapestRoute(legs, 'plv', 'sm_north');
    const unconstrainedWalk = walkTotal(unconstrained);
    expect(unconstrainedWalk).toBe(1);

    const cappedRoutes = findRouteAlternatives(legs, 'plv', 'sm_north', false, {
      maxWalkDistanceKm: 0
    });
    expect(cappedRoutes.length).toBeGreaterThanOrEqual(1);
    const winnerIds = unconstrained.legs.map((s) => s.leg.id).join('>');
    for (const route of cappedRoutes) {
      expect(walkTotal(route)).toBe(0);
      expect(route.legs.map((s) => s.leg.id).join('>')).not.toBe(winnerIds);
    }

    const best = getCheapestRoute(legs, 'plv', 'sm_north', { maxWalkDistanceKm: 0 });
    expect(best).not.toBeNull();
    expect(walkTotal(best)).toBe(0);
    expect(best.legs.map((s) => s.leg.id).join('>')).not.toBe(winnerIds);
  });

  it('returns no path when the fare ceiling is below every feasible fare', () => {
    expect(getCheapestRoute(legs, 'plv', 'sm_north', { maxFare: 1 })).toBeNull();
    expect(findRouteAlternatives(legs, 'plv', 'sm_north', false, { maxFare: 1 })).toEqual([]);
  });
});
