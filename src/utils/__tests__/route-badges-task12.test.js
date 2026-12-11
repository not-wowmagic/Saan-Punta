import { describe, it, expect } from 'vitest';
import { processPath } from '../graph';
import { calculateLegMinutes } from '../edge-cost';
import { getCheapestRoute } from '../dijkstra';
import routesData from '../../data/routes.json';

function leg(id, from, to, extra = {}) {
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

describe('processPath walk-total aggregation (shared layer)', () => {
  it('sums walk-leg distances and leg ETAs on a multi-leg fixture with a walk leg', () => {
    const path = [
      { leg: leg('j1', 'A', 'B', { distance_km: 9 }), nextNodeId: 'B', isReversed: false },
      { leg: leg('w1', 'B', 'C', { mode: 'walk', route_name: null, fare_type: null, distance_km: 0.9 }), nextNodeId: 'C', isReversed: false },
      { leg: leg('t1', 'C', 'D', { mode: 'train', route_name: 'LRT-1', fare_type: 'estimate', distance_km: 10 }), nextNodeId: 'D', isReversed: false }
    ];
    const r = processPath(path);
    expect(r.totalWalkDistance).toBe(0.9);
    expect(r.legs.map((s) => s.etaMinutes)).toEqual([36, 12, 20]);
    expect(r.totalEtaMinutes).toBe(68);
    // Collapsed-card ETA (sum of displayed per-leg ceils) equals expanded sum.
    const displayedSum = r.legs.reduce((sum, s) => sum + Math.ceil(s.etaMinutes), 0);
    expect(displayedSum).toBe(68);
  });

  it('reports zero walk distance on a zero-walk route', () => {
    const path = [
      { leg: leg('j1', 'A', 'B', { distance_km: 4 }), nextNodeId: 'B', isReversed: false },
      { leg: leg('j2', 'B', 'C', { distance_km: 4 }), nextNodeId: 'C', isReversed: false }
    ];
    const r = processPath(path);
    expect(r.totalWalkDistance).toBe(0);
    expect(r.totalEtaMinutes).toBe(32);
  });

  it('counts reversed walk legs too (direction-independent)', () => {
    const path = [
      { leg: leg('w1', 'B', 'A', { mode: 'walk', route_name: null, fare_type: null, distance_km: 1.5 }), nextNodeId: 'B', isReversed: true }
    ];
    const r = processPath(path);
    expect(r.totalWalkDistance).toBe(1.5);
    expect(r.legs[0].etaMinutes).toBeCloseTo(calculateLegMinutes('walk', 1.5), 2);
  });
});

describe('transferCount semantics (engine-consistent, profile-independent)', () => {
  it('cubao → ayala recommended: two consecutive EDSA Carousel legs = same service, 0 transfers', () => {
    const r = getCheapestRoute(routesData.legs, 'cubao', 'ayala', { profileId: 'recommended' });
    expect(r.legCount).toBe(2);
    expect(r.legs.map((s) => s.leg.id)).toEqual(['leg-104', 'leg-105']);
    expect(r.transferCount).toBe(0);
  });

  it('plv → sm_north pure fare: jeep→jeep→walk = exactly 1 transfer (walk preserves service)', () => {
    const r = getCheapestRoute(routesData.legs, 'plv', 'sm_north', { profileId: 'pinakamura' });
    expect(r.legCount).toBe(3);
    expect(r.transferCount).toBe(1);
  });
});

describe('real-dataset walk totals feed the collapsed badges', () => {
  it('plv → sm_north under pure fare walks 1.0 km across 3 legs', () => {
    const r = getCheapestRoute(routesData.legs, 'plv', 'sm_north', { profileId: 'pinakamura' });
    expect(r).not.toBeNull();
    expect(r.legCount).toBe(3);
    expect(r.totalWalkDistance).toBe(1);
    expect(r.legs.filter((s) => s.leg.mode === 'walk')).toHaveLength(1);
  });

  it('plv → monumento direct route has zero walk distance', () => {
    const r = getCheapestRoute(routesData.legs, 'plv', 'monumento', { profileId: 'pinakamura' });
    expect(r).not.toBeNull();
    expect(r.totalWalkDistance).toBe(0);
  });
});
