import { describe, it, expect } from 'vitest';
import { calcLegFareAmount, calculateLegFare } from '../fares';
import { buildRoutingGraph } from '../routing-graph';
import { calculateEdgeCost, calculateLegFareAmount } from '../edge-cost';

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
