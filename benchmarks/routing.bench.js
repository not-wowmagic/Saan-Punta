import { bench, describe } from 'vitest';
import routes from '../src/data/routes.json';
import { getSortedRoutes } from '../src/utils/__tests__/fixtures/legacy-dfs';
import { getCheapestRoute } from '../src/utils/dijkstra';
import { findRouteAlternatives } from '../src/utils/k-shortest';
import { makeGrid } from './grid-fixture';

const legs = /** @type {{nodes: any[], legs: any[]}} */ (routes).legs;
const coordsById = new Map(
  (/** @type {{nodes: any[]}} */ (routes).nodes).map((n) => [n.id, { lat: n.lat, lng: n.lng }])
);

describe('routing engines on the real dataset (56 nodes / 354 legs)', () => {
  bench('legacy bounded DFS enumeration', () => {
    getSortedRoutes(legs, 'plv', 'intramuros');
  });

  bench('dijkstra single best route', () => {
    getCheapestRoute(legs, 'plv', 'intramuros');
  });

  // A* under 'recommended' has a nonzero heuristic (time term ₱1/km floor);
  // under the omitted (pure-fare) profile h ≡ 0, so A* degenerates to Dijkstra.
  bench('astar single best route (recommended, nonzero h)', () => {
    getCheapestRoute(
      legs,
      'plv',
      'intramuros',
      { profileId: 'recommended', algorithm: 'astar' },
      undefined,
      coordsById
    );
  });

  bench('astar single best route (omitted profile, h=0)', () => {
    getCheapestRoute(legs, 'plv', 'intramuros', { algorithm: 'astar' }, undefined, coordsById);
  });

  // Constrained label-correcting search: exercises the per-relaxation fare
  // accounting that the fare cache / numeric split target. Ceilings are set
  // wide enough not to prune, so the search runs its full relaxation loop.
  bench('dijkstra constrained (maxFare/maxWalk set)', () => {
    getCheapestRoute(legs, 'plv', 'intramuros', {
      profileId: 'recommended',
      maxFare: 1000,
      maxWalkDistanceKm: 50
    });
  });

  // Yen spur search: repeated dijkstra over the same graph with per-spur
  // ban sets, the k-shortest production path (also exercises prefix indexing).
  bench('yen alternatives (k=5, recommended)', () => {
    findRouteAlternatives(legs, 'plv', 'intramuros', false, {
      profileId: 'recommended',
      maxRoutes: 5
    });
  });

  // Production shape: App requests K=15 and threads coordinates (Dijkstra
  // ignores them; A* would use them). This is the ban-set/heap/prefix-index
  // path at its widest explored bound.
  bench('yen alternatives (k=15, recommended, coords threaded)', () => {
    findRouteAlternatives(legs, 'plv', 'intramuros', false, {
      profileId: 'recommended',
      maxRoutes: 15,
      coordsById
    });
  });
});

describe('routing engines on a synthetic 15x15 grid (225 nodes)', () => {
  const grid = makeGrid(15, 15);

  // Fair comparison: 4 hops, inside the legacy 5-leg depth cap.
  describe('near pair (4 hops, within legacy depth cap)', () => {
    bench('legacy bounded DFS enumeration', () => {
      getSortedRoutes(grid, 'n0-0', 'n2-2');
    });

    bench('dijkstra single best route', () => {
      getCheapestRoute(grid, 'n0-0', 'n2-2');
    });
  });

  // Deep query: unreachable for legacy (needs ~28 hops > depth cap);
  // documents why the cap exists rather than a speed contest.
  describe('deep pair (~28 hops, exceeds legacy depth cap)', () => {
    bench('legacy bounded DFS enumeration', () => {
      getSortedRoutes(grid, 'n0-0', 'n14-14');
    });

    bench('dijkstra single best route', () => {
      getCheapestRoute(grid, 'n0-0', 'n14-14');
    });
  });
});

describe('dijkstra scalability on a 40x40 grid (1600 nodes)', () => {
  const big = makeGrid(40, 40);

  bench('dijkstra single best route', () => {
    getCheapestRoute(big, 'n0-0', 'n39-39');
  });

  // Grid legs carry no coordinates, so the heuristic is identically 0 here:
  // A* must track Dijkstra's cost rather than beat it.
  bench('astar single best route (no coordinates, h=0)', () => {
    getCheapestRoute(big, 'n0-0', 'n39-39', { algorithm: 'astar' });
  });

  bench('astar single best route (recommended, no coordinates, h=0)', () => {
    getCheapestRoute(big, 'n0-0', 'n39-39', { profileId: 'recommended', algorithm: 'astar' });
  });
});
