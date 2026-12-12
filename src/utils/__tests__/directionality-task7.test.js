import { describe, it, expect } from 'vitest';
import { buildRoutingGraph } from '../routing-graph';
import { getCheapestRoute, dijkstraSearch } from '../dijkstra';
import { findRouteAlternatives } from '../k-shortest';
import { getSortedRoutes } from './fixtures/legacy-dfs';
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

describe('engine support for bidirectional:false (routing-graph expansion)', () => {
  it('emits only the forward edge for a one-way leg', () => {
    const g = buildRoutingGraph([mkLeg('ow', 'A', 'B', { bidirectional: false })]);
    expect(g.get('A')).toHaveLength(1);
    expect(g.get('A')[0].direction).toBe('forward');
    expect(g.get('B')).toEqual([]);
  });

  it('keeps two-way legs traversable in both directions (field absent)', () => {
    const legs = [mkLeg('tw', 'A', 'B')];
    const g = buildRoutingGraph(legs);
    expect(g.get('A')).toHaveLength(1);
    expect(g.get('B')).toHaveLength(1);
    expect(getCheapestRoute(legs, 'A', 'B')?.legs.map((s) => s.leg.id)).toEqual(['tw']);
    expect(getCheapestRoute(legs, 'B', 'A')?.legs.map((s) => s.leg.id)).toEqual(['tw']);
  });

  it('Dijkstra and k-shortest cannot traverse a one-way leg backwards', () => {
    const legs = [mkLeg('ow', 'A', 'B', { bidirectional: false })];
    expect(getCheapestRoute(legs, 'A', 'B')?.legs.map((s) => s.leg.id)).toEqual(['ow']);
    expect(getCheapestRoute(legs, 'B', 'A')).toBeNull();
    expect(findRouteAlternatives(legs, 'A', 'B').map((r) => r.legs.map((s) => s.leg.id))).toEqual([['ow']]);
    expect(findRouteAlternatives(legs, 'B', 'A')).toEqual([]);
    const graph = buildRoutingGraph(legs);
    expect(dijkstraSearch(graph, 'B', 'A')).toBeNull();
  });

  it('reroutes around a one-way leg when a detour exists', () => {
    const legs = [
      mkLeg('ow', 'A', 'B', { bidirectional: false, distance_km: 4 }),
      mkLeg('detour1', 'B', 'C', { distance_km: 4 }),
      mkLeg('detour2', 'C', 'A', { distance_km: 4 })
    ];
    // B→A cannot use 'ow' backwards; must go B→C→A.
    expect(getCheapestRoute(legs, 'B', 'A')?.legs.map((s) => s.leg.id)).toEqual(['detour1', 'detour2']);
    // A→B goes direct.
    expect(getCheapestRoute(legs, 'A', 'B')?.legs.map((s) => s.leg.id)).toEqual(['ow']);
  });
});

describe('dataset audit: exactly the evidenced one-way legs are marked', () => {
  // Evidence category (iii) — duplicate reverse pairs: both directions are
  // already encoded as separate forward legs, so marking each forward-only
  // changes nothing reachable while removing duplicated reverse edges.
  const EXPECTED_ONE_WAY = ['leg-48', 'leg-90', 'leg-147', 'leg-165', 'leg-178', 'leg-270', 'leg-278', 'leg-283'];

  it('marks exactly those 8 legs (336 audited at Task 7; 354 after Task 8 rail completion)', () => {
    expect(routesData.legs.length).toBeGreaterThanOrEqual(336);
    const marked = routesData.legs.filter((l) => l.bidirectional === false).map((l) => l.id);
    expect(marked.sort()).toEqual([...EXPECTED_ONE_WAY].sort());
    for (const leg of routesData.legs) {
      if (leg.bidirectional !== undefined) {
        expect(leg.bidirectional).toBe(false);
      }
    }
  });

  it('groups by mode: bus 4, moto_taxi 2, taxi 2, others 0', () => {
    const marked = routesData.legs.filter((l) => l.bidirectional === false);
    const byMode = {};
    for (const leg of marked) {
      byMode[leg.mode] = (byMode[leg.mode] ?? 0) + 1;
    }
    expect(byMode).toEqual({ bus: 4, moto_taxi: 2, taxi: 2 });
  });

  it('reachability invariant: every marked leg has a same mode+line reverse leg', () => {
    const legs = routesData.legs;
    for (const leg of legs.filter((l) => l.bidirectional === false)) {
      const reverse = legs.find(
        (other) =>
          other.id !== leg.id &&
          other.from === leg.to &&
          other.to === leg.from &&
          other.mode === leg.mode &&
          other.route_name === leg.route_name &&
          other.distance_km === leg.distance_km
      );
      expect(reverse, leg.id).toBeDefined();
    }
  });

  it('reachability invariant: endpoints of marked legs stay mutually reachable in the production graph', () => {
    const graph = buildRoutingGraph(routesData.legs);
    for (const leg of routesData.legs.filter((l) => l.bidirectional === false)) {
      expect(dijkstraSearch(graph, leg.from, leg.to)).not.toBeNull();
      expect(dijkstraSearch(graph, leg.to, leg.from)).not.toBeNull();
    }
  });
});

describe('parity after one-way marking', () => {
  const legs = routesData.legs;

  it('existing parity ODs keep their legacy top-1 (oracle ignores the field, production graph honors it)', () => {
    for (const [from, to] of [
      ['plv', 'monumento'],
      ['plv', 'sm_north'],
      ['malanday_term', 'recto'],
      ['sm_fairview', 'intramuros']
    ]) {
      const legacyTop = getSortedRoutes(legs, from, to)[0];
      const engine = getCheapestRoute(legs, from, to);
      expect(engine.legs.map((s) => s.leg.id)).toEqual(legacyTop.legs.map((s) => s.leg.id));
      expect(engine.minTotalFare).toBe(legacyTop.minTotalFare);
    }
  });

  it('no top-1 changed on the affected corridors (monumento↔sm_north, moa↔taft_edsa)', () => {
    // Before marking, both directions of each pair were already available as
    // forward edges of the counterpart leg (identical fare/distance), so the
    // optimal paths must be identical: assert exact ids and oracle parity.
    for (const [from, to] of [
      ['monumento', 'sm_north'],
      ['sm_north', 'monumento'],
      ['moa', 'taft_edsa'],
      ['taft_edsa', 'moa']
    ]) {
      const legacyTop = getSortedRoutes(legs, from, to)[0];
      const engine = getCheapestRoute(legs, from, to);
      expect(engine).not.toBeNull();
      expect(engine.legs.map((s) => s.leg.id)).toEqual(legacyTop.legs.map((s) => s.leg.id));
      expect(engine.minTotalFare).toBe(legacyTop.minTotalFare);
    }
  });

  it('production results never traverse a marked leg backwards', () => {
    const graph = buildRoutingGraph(legs);
    for (const [from, to] of [
      ['sm_north', 'monumento'],
      ['monumento', 'sm_north'],
      ['moa', 'taft_edsa'],
      ['taft_edsa', 'moa']
    ]) {
      const result = dijkstraSearch(graph, from, to);
      expect(result).not.toBeNull();
      for (const edge of result.edges) {
        if (edge.leg.bidirectional === false) {
          expect(edge.direction).toBe('forward');
        }
      }
    }
  });
});
