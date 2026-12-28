import { describe, it, expect } from 'vitest';
import routesData from '../../data/routes.json';
import { getCheapestRoute, dijkstraSearch } from '../dijkstra';
import { findRouteAlternatives } from '../k-shortest';
import { buildRoutingGraph } from '../routing-graph';

const legs = /** @type {import('../types.js').TransitLeg[]} */ (routesData.legs);
const nodes = /** @type {import('../types.js').TransitNode[]} */ (routesData.nodes);

/**
 * @param {import('../types.js').RouteResult|null} route
 * @returns {string}
 */
function signature(route) {
  return route === null
    ? 'null'
    : route.legs
        .map((step) => `${step.leg.id}${step.isReversed ? '^' : ''}:${step.leg.mode}`)
        .join(',');
}

/**
 * Every ordered pair's cheapest route signature for one options bag.
 *
 * @param {import('../types.js').RoutingOptions} options
 * @returns {Map<string, string>}
 */
function allPairs(options) {
  const out = new Map();
  for (const from of nodes) {
    for (const to of nodes) {
      if (from.id === to.id) {
        continue;
      }
      out.set(`${from.id}>${to.id}`, signature(getCheapestRoute(legs, from.id, to.id, options)));
    }
  }
  return out;
}

describe('options.excludedModes (PR-12 slice 8)', () => {
  it('is additive and byte-identical when absent, null or empty', () => {
    const base = allPairs({ profileId: 'pinakamadali' });
    const empty = allPairs({ profileId: 'pinakamadali', excludedModes: [] });
    const absentNull = allPairs({ profileId: 'pinakamadali', excludedModes: null });
    expect([...empty.entries()]).toEqual([...base.entries()]);
    expect([...absentNull.entries()]).toEqual([...base.entries()]);

    // Profile-only exclusions are untouched by an empty additive list.
    const profileBase = allPairs({ profileId: 'no-taxi-no-moto-taxi' });
    const profileEmpty = allPairs({ profileId: 'no-taxi-no-moto-taxi', excludedModes: [] });
    expect([...profileEmpty.entries()]).toEqual([...profileBase.entries()]);
  }, 30_000);

  it('excludes the requested mode from every returned route', () => {
    const base = allPairs({ profileId: 'pinakamadali' });
    const withoutJeepney = allPairs({ profileId: 'pinakamadali', excludedModes: ['jeepney'] });
    let changed = 0;
    for (const [key, value] of withoutJeepney) {
      if (value !== 'null') {
        expect(value, key).not.toContain(':jeepney');
      }
      if (value !== base.get(key)) {
        changed += 1;
      }
    }
    // Removing a common mode must change at least some pairs (proves the
    // option is threaded into the search, not merely validated).
    expect(changed).toBeGreaterThan(0);
  });

  it('unions option exclusions with the active profile exclusions', () => {
    const union = allPairs({ profileId: 'no-taxi-no-moto-taxi', excludedModes: ['jeepney'] });
    for (const [key, value] of union) {
      if (value === 'null') {
        continue;
      }
      for (const leg of value.split(',')) {
        expect(leg, key).not.toMatch(/:(?:taxi|moto_taxi|jeepney)$/);
      }
    }
  });

  it('validates exclusions before any early return (same/unreachable endpoints)', () => {
    expect(() => getCheapestRoute(legs, 'plv', 'plv', { excludedModes: ['flying'] })).toThrow(RangeError);
    expect(() => getCheapestRoute(legs, 'ghost-a', 'ghost-b', { excludedModes: ['flying'] })).toThrow(
      RangeError
    );
    const graph = buildRoutingGraph(legs);
    expect(() => dijkstraSearch(graph, 'plv', 'plv', { excludedModes: ['flying'] })).toThrow(RangeError);
  });

  it('rejects an unknown mode or a non-array with RangeError (programmer error)', () => {
    expect(() => getCheapestRoute(legs, 'plv', 'monumento', { excludedModes: ['flying'] })).toThrow(
      RangeError
    );
    expect(() => getCheapestRoute(legs, 'plv', 'monumento', { excludedModes: ['Jeepney'] })).toThrow(
      RangeError
    );
    expect(() =>
      getCheapestRoute(legs, 'plv', 'monumento', /** @type {any} */ ({ excludedModes: 'taxi' }))
    ).toThrow(RangeError);
    expect(() => findRouteAlternatives(legs, 'plv', 'monumento', false, { excludedModes: ['flying'] })).toThrow(
      RangeError
    );
  });

  it('is threaded through the first search and every Yen spur', () => {
    const results = findRouteAlternatives(legs, 'plv', 'monumento', false, {
      profileId: 'pinakamadali',
      maxRoutes: 15,
      excludedModes: ['jeepney', 'tricycle']
    });
    expect(results.length).toBeGreaterThan(0);
    for (const route of results) {
      for (const step of route.legs) {
        expect(['jeepney', 'tricycle']).not.toContain(step.leg.mode);
      }
    }
    // Direct dijkstraSearch path agrees.
    const graph = buildRoutingGraph(legs);
    const direct = dijkstraSearch(graph, 'plv', 'monumento', {
      profileId: 'pinakamadali',
      excludedModes: ['jeepney', 'tricycle']
    });
    expect(direct).not.toBeNull();
    for (const edge of direct?.edges ?? []) {
      expect(['jeepney', 'tricycle']).not.toContain(edge.mode);
    }
  });

  it('can exclude walking itself (0 km walked on every reachable route)', () => {
    const withoutWalk = allPairs({ profileId: 'pinakamadali', excludedModes: ['walk'] });
    for (const [key, value] of withoutWalk) {
      expect(value, key).not.toContain(':walk');
    }
  });
});
