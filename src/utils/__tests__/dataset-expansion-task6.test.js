import { describe, it, expect } from 'vitest';
import { getCheapestRoute } from '../dijkstra';
import { findRouteAlternatives } from '../k-shortest';
import { getSortedRoutes } from './fixtures/legacy-dfs';
import routesData from '../../data/routes.json';

const legs = routesData.legs;
const NEW_NODE_IDS = ['shaw_blvd', 'guadalupe_mrt', 'buendia_mrt'];

describe('Task 6 dataset expansion (41→44 nodes, 316→336 legs)', () => {
  it('has the exact new nodes with sourced coordinates', () => {
    // Counts updated by Task 8 (+12 rail stations, +18 rail legs → 56/354);
    // the Task 6 node/leg assertions below remain exact for their own additions.
    expect(routesData.nodes.length).toBeGreaterThanOrEqual(44);
    expect(legs.length).toBeGreaterThanOrEqual(336);
    const byId = new Map(routesData.nodes.map((n) => [n.id, n]));
    expect(byId.get('shaw_blvd')).toMatchObject({ lat: 14.5811, lng: 121.0535 });
    expect(byId.get('guadalupe_mrt')).toMatchObject({ lat: 14.5669, lng: 121.0457 });
    expect(byId.get('buendia_mrt')).toMatchObject({ lat: 14.5542, lng: 121.0342 });
  });

  it('new legs are leg-317..leg-336 on the four EDSA segments, two-way by default', () => {
    const newLegs = legs.filter((l) => {
      const n = Number(l.id.split('-')[1]);
      return n >= 317 && n <= 336;
    });
    expect(newLegs.map((l) => l.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => `leg-${317 + i}`)
    );
    const pairs = new Set(newLegs.map((l) => `${l.from}->${l.to}`));
    expect(pairs).toEqual(
      new Set([
        'ortigas->shaw_blvd',
        'shaw_blvd->guadalupe_mrt',
        'guadalupe_mrt->buendia_mrt',
        'buendia_mrt->ayala'
      ])
    );
    for (const leg of newLegs) {
      expect(leg.bidirectional).toBeUndefined();
      expect(['jeepney', 'bus', 'train', 'taxi', 'moto_taxi']).toContain(leg.mode);
    }
  });

  it('every new node is genuinely reachable (degree > 0 in both directions)', () => {
    for (const id of NEW_NODE_IDS) {
      const touching = legs.filter((l) => l.from === id || l.to === id);
      expect(touching.length).toBeGreaterThan(0);
    }
  });
});

describe('parity through the new corridor (Dijkstra top-1 == legacy DFS oracle)', () => {
  const ODS = [
    ['ortigas', 'ayala'],
    ['cubao', 'buendia_mrt'],
    ['ortigas', 'guadalupe_mrt'],
    ['shaw_blvd', 'taft_edsa']
  ];

  for (const [from, to] of ODS) {
    it(`matches legacy top route for ${from} → ${to}`, () => {
      const legacyTop = getSortedRoutes(legs, from, to)[0];
      const engine = getCheapestRoute(legs, from, to);
      expect(engine).not.toBeNull();
      expect(engine.legs.map((s) => s.leg.id)).toEqual(legacyTop.legs.map((s) => s.leg.id));
      expect(engine.minTotalFare).toBe(legacyTop.minTotalFare);
      expect(engine.fareText).toBe(legacyTop.fareText);
    });
  }

  it('existing parity ODs are unchanged by the expansion', () => {
    for (const [from, to] of [
      ['plv', 'monumento'],
      ['plv', 'sm_north']
    ]) {
      const legacyTop = getSortedRoutes(legs, from, to)[0];
      const engine = getCheapestRoute(legs, from, to);
      expect(engine.legs.map((s) => s.leg.id)).toEqual(legacyTop.legs.map((s) => s.leg.id));
      expect(engine.minTotalFare).toBe(legacyTop.minTotalFare);
    }
  });
});

describe('k-shortest traverses the new corridor', () => {
  it('finds alternatives through Shaw/Guadalupe/Buendia for shaw_blvd → ayala', () => {
    const routes = findRouteAlternatives(legs, 'shaw_blvd', 'ayala', false, { maxRoutes: 15 });
    expect(routes.length).toBeGreaterThanOrEqual(2);
    const throughNew = routes.filter((r) =>
      r.legs.some((s) => NEW_NODE_IDS.includes(s.leg.from) || NEW_NODE_IDS.includes(s.leg.to))
    );
    expect(throughNew.length).toBeGreaterThanOrEqual(1);
    // Endpoint-forced traversal: at least one alternative must ride the new
    // MRT-3 segments south of Shaw (leg-322/327/332).
    const usesTrainSegment = routes.some((r) =>
      r.legs.some((s) => ['leg-322', 'leg-327', 'leg-332'].includes(s.leg.id))
    );
    expect(usesTrainSegment).toBe(true);
  });

  it('routes each new node as an endpoint', () => {
    for (const id of NEW_NODE_IDS) {
      const route = getCheapestRoute(legs, 'plv', id);
      expect(route).not.toBeNull();
      expect(route.legs.length).toBeGreaterThan(0);
    }
  });
});
