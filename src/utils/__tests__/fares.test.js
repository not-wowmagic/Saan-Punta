import { describe, it, expect } from 'vitest';
import {
  calcTraditionalJeep,
  calcModernJeep,
  calcTricycle,
  calcBus,
  calcTaxi,
  calcTrain,
  calcMoveItAngkas,
  calculateLegFare
} from '../fares';

/**
 * Fare regression tests.
 *
 * These tests FREEZE the fare behavior that existed before the routing-engine
 * refactor. Every expected value below was derived from the original
 * implementation in src/utils/fares.js (see README fare matrix too).
 *
 * If a fare rule legitimately changes (e.g. an LTFRB fare hike), update the
 * production constant AND these tests together in a clearly-labeled commit.
 */

describe('traditional jeepney', () => {
  it('charges base fare at or below 4 km', () => {
    expect(calcTraditionalJeep(4).fare).toBe(14);
    expect(calcTraditionalJeep(2).fare).toBe(14);
    expect(calcTraditionalJeep(0).fare).toBe(14);
  });

  it('adds ₱2.00/km for excess distance beyond 4 km', () => {
    expect(calcTraditionalJeep(6).fare).toBe(18); // 14 + 2*2
    expect(calcTraditionalJeep(4.5).fare).toBe(15); // 14 + 0.5*2
  });

  it('applies 20% concessionary discount', () => {
    expect(calcTraditionalJeep(4, true).fare).toBe(11.2); // 14 * 0.8
    expect(calcTraditionalJeep(6, true).fare).toBe(14.4); // 18 * 0.8
  });

  it('formats text with two decimals and peso sign', () => {
    expect(calcTraditionalJeep(4).text).toBe('₱14.00');
  });
});

describe('modern jeepney', () => {
  it('charges base fare at or below 4 km', () => {
    expect(calcModernJeep(4).fare).toBe(17);
    expect(calcModernJeep(1).fare).toBe(17);
  });

  it('adds ₱2.40/km for excess distance beyond 4 km', () => {
    expect(calcModernJeep(9).fare).toBe(29); // 17 + 5*2.40
  });

  it('applies 20% concessionary discount', () => {
    expect(calcModernJeep(4, true).fare).toBe(13.6); // 17 * 0.8
  });
});

describe('tricycle', () => {
  const leg = { distance_km: 2 };

  it('shared mode: ₱10 base for first km + ₱2.50 per excess km', () => {
    expect(calcTricycle({ distance_km: 0.8 }, 'shared').fare).toBe(10);
    expect(calcTricycle(leg, 'shared').fare).toBe(12.5); // 10 + 1*2.50
  });

  it('special mode: uses negotiated flat_fare when present', () => {
    const flat = { distance_km: 5, flat_fare: 50 };
    const result = calcTricycle(flat, 'special');
    expect(result.fare).toBe(50);
    expect(result.text).toContain('(Special Solo)');
  });

  it('special mode without flat_fare: estimates ₱50 base + ₱15/km beyond 2 km', () => {
    expect(calcTricycle({ distance_km: 3 }, 'special').fare).toBe(65); // 50 + 1*15
    expect(calcTricycle({ distance_km: 1.5 }, 'special').fare).toBe(50); // no excess
  });

  it('defaults to shared mode when preference omitted', () => {
    expect(calcTricycle(leg).fare).toBe(12.5);
  });

  it('shared result is labeled', () => {
    expect(calcTricycle(leg, 'shared').text).toContain('(Shared)');
  });

  // Existing quirk kept intentionally: flat_fare of 0 is falsy, so the
  // distance-based estimate kicks in. Do not "fix" silently — changing this
  // alters displayed fares.
  it('treats flat_fare of 0 as absent (existing falsy-check behavior)', () => {
    expect(calcTricycle({ distance_km: 3, flat_fare: 0 }, 'special').fare).toBe(65);
  });
});

describe('bus', () => {
  it('aircon: ₱18 base for first 5 km + ₱2.98/km excess', () => {
    expect(calcBus(5, 'aircon').fare).toBe(18);
    expect(calcBus(10, 'aircon').fare).toBe(32.9); // 18 + 5*2.98
  });

  it('ordinary: ₱15 base for first 5 km + ₱2.49/km excess', () => {
    expect(calcBus(5, 'ordinary').fare).toBe(15);
    expect(calcBus(10, 'ordinary').fare).toBe(27.45); // 15 + 5*2.49
  });

  it('defaults to aircon when preference omitted', () => {
    expect(calcBus(10).fare).toBe(32.9);
  });

  it('applies 20% concessionary discount', () => {
    expect(calcBus(10, 'aircon', true).fare).toBe(26.32); // 32.9 * 0.8
  });

  it('labels the bus class in text', () => {
    expect(calcBus(10, 'aircon').text).toContain('Aircon');
    expect(calcBus(10, 'ordinary').text).toContain('Ordinary');
  });
});

describe('taxi', () => {
  it('uses ₱45 flagdown + ₱13.50/km', () => {
    expect(calcTaxi(3).fare).toBe(85.5); // 45 + 3*13.5
    expect(calcTaxi(0).fare).toBe(45);
  });

  it('never applies discounts', () => {
    // calcTaxi has no discount parameter by design; calculateLegFare must not
    // pass one either. Verified via dispatch test below.
    expect(calcTaxi(3).note).toBe('regulated but variable by traffic');
  });
});

describe('train (LRT-1)', () => {
  // raw = 16.25 boarding + 1.47/km
  it('SVC/Beep: rounds raw fare to nearest ₱1, clamped to [19, 52]', () => {
    expect(calcTrain(0, 'svc').fare).toBe(19); // raw 16.25 -> 16 -> clamp min 19
    expect(calcTrain(5, 'svc').fare).toBe(24); // raw 23.60 -> 24
    expect(calcTrain(10, 'svc').fare).toBe(31); // raw 30.95 -> 31
    expect(calcTrain(30, 'svc').fare).toBe(52); // raw 60.35 -> 60 -> clamp max 52
  });

  it('Single Journey Ticket: rounds raw fare to nearest ₱5, clamped to [20, 55]', () => {
    expect(calcTrain(0, 'sjt').fare).toBe(20); // raw 16.25 -> 15 -> clamp min 20
    expect(calcTrain(10, 'sjt').fare).toBe(30); // raw 30.95 -> 30
    expect(calcTrain(30, 'sjt').fare).toBe(55); // raw 60.35 -> 60 -> clamp max 55
  });

  it('discount applies after tier rounding/clamping', () => {
    expect(calcTrain(10, 'svc', true).fare).toBe(24.8); // 31 * 0.8
  });

  it('labels ticket type in text', () => {
    expect(calcTrain(10, 'svc').text).toContain('SVC/Beep');
    expect(calcTrain(10, 'sjt').text).toContain('Single Ticket');
  });
});

describe('motorcycle taxi (MoveIt / Angkas)', () => {
  it('returns a min/max range: min ₱50+₱10/km, max ₱80+₱15/km', () => {
    const r = calcMoveItAngkas(3);
    expect(r.minFare).toBe(80); // 50 + 3*10
    expect(r.maxFare).toBe(125); // 80 + 3*15
    expect(r.isRange).toBe(true);
    expect(r.text).toBe('₱80 - ₱125');
  });

  it('exposes minimum fare for sorting/comparison', () => {
    expect(calcMoveItAngkas(3).fare).toBe(80);
  });
});

describe('calculateLegFare dispatch', () => {
  it('walk legs are free regardless of other fields', () => {
    const walkLeg = { mode: 'walk', fare_type: null, distance_km: 2 };
    const r = calculateLegFare(walkLeg);
    expect(r.fare).toBe(0);
    expect(r.text).toBe('Free');
  });

  it('legs with null fare_type are free (existing early-return behavior)', () => {
    // Quirk frozen intentionally: fare_type === null short-circuits to Free
    // before mode dispatch, even for paid modes.
    const oddLeg = { mode: 'jeepney', fare_type: null, distance_km: 10 };
    expect(calculateLegFare(oddLeg).text).toBe('Free');
  });

  it('routes jeepney legs by fare_type: traditional vs modern', () => {
    const trad = { mode: 'jeepney', fare_type: 'traditional', distance_km: 4 };
    const mod = { mode: 'jeepney', fare_type: 'modern', distance_km: 4 };
    expect(calculateLegFare(trad).fare).toBe(14);
    expect(calculateLegFare(mod).fare).toBe(17);
  });

  it('unknown jeepney fare_types fall through to modern pricing (existing else-branch)', () => {
    const estimate = { mode: 'jeepney', fare_type: 'estimate', distance_km: 4 };
    expect(calculateLegFare(estimate).fare).toBe(17);
  });

  it('bus fare follows options.busPreference, not fare_type', () => {
    const busLeg = { mode: 'bus', fare_type: 'aircon', distance_km: 10 };
    expect(calculateLegFare(busLeg, false, { busPreference: 'aircon' }).fare).toBe(32.9);
    expect(calculateLegFare(busLeg, false, { busPreference: 'ordinary' }).fare).toBe(27.45);
  });

  it('train fare follows options.trainPreference and discount flag', () => {
    const trainLeg = { mode: 'train', fare_type: 'estimate', distance_km: 10 };
    expect(calculateLegFare(trainLeg, false, { trainPreference: 'svc' }).fare).toBe(31);
    expect(calculateLegFare(trainLeg, true, { trainPreference: 'svc' }).fare).toBe(24.8);
  });

  it('tricycle fare follows options.tricycleMode', () => {
    const trike = { mode: 'tricycle', fare_type: 'tricycle', distance_km: 2 };
    expect(calculateLegFare(trike, false, { tricycleMode: 'shared' }).fare).toBe(12.5);
    expect(calculateLegFare(trike, false, { tricycleMode: 'special' }).fare).toBe(50);
  });

  it('taxi ignores discounts entirely', () => {
    const taxiLeg = { mode: 'taxi', fare_type: 'taxi', distance_km: 3 };
    expect(calculateLegFare(taxiLeg, true).fare).toBe(85.5);
  });

  it('moto_taxi returns a range with min used as sorting fare', () => {
    const moto = { mode: 'moto_taxi', fare_type: 'estimate', distance_km: 3 };
    const r = calculateLegFare(moto);
    expect(r.isRange).toBe(true);
    expect(r.minFare).toBe(80);
    expect(r.fare).toBe(80);
  });

  it('unsupported modes fall back to Free (existing default branch)', () => {
    const unknown = { mode: 'helicopter', fare_type: 'estimate', distance_km: 10 };
    expect(calculateLegFare(unknown).text).toBe('Free');
  });
});

describe('Task 6 dataset expansion legs (existing rules only, no new constants)', () => {
  // Every new leg (leg-317..leg-336) is priced by the SAME dispatch above.
  // Expected values are computed by calling the real rule functions (not
  // copies) and cross-checked against the frozen constants.
  const NEW_LEGS = [
    ['leg-317', 'train', 'estimate', 0.8, calcTrain],
    ['leg-318', 'bus', 'aircon', 0.9, (d) => calcBus(d, 'aircon')],
    ['leg-319', 'jeepney', 'traditional', 0.9, (d) => calcTraditionalJeep(d)],
    ['leg-320', 'taxi', 'taxi', 0.9, (d) => calcTaxi(d)],
    ['leg-321', 'moto_taxi', 'estimate', 0.9, (d) => calcMoveItAngkas(d)],
    ['leg-322', 'train', 'estimate', 1.8, calcTrain],
    ['leg-323', 'bus', 'aircon', 2.0, (d) => calcBus(d, 'aircon')],
    ['leg-324', 'jeepney', 'traditional', 2.0, (d) => calcTraditionalJeep(d)],
    ['leg-325', 'taxi', 'taxi', 2.0, (d) => calcTaxi(d)],
    ['leg-326', 'moto_taxi', 'estimate', 2.0, (d) => calcMoveItAngkas(d)],
    ['leg-327', 'train', 'estimate', 1.9, calcTrain],
    ['leg-328', 'bus', 'aircon', 2.1, (d) => calcBus(d, 'aircon')],
    ['leg-329', 'jeepney', 'traditional', 2.1, (d) => calcTraditionalJeep(d)],
    ['leg-330', 'taxi', 'taxi', 2.1, (d) => calcTaxi(d)],
    ['leg-331', 'moto_taxi', 'estimate', 2.1, (d) => calcMoveItAngkas(d)],
    ['leg-332', 'train', 'estimate', 1.1, calcTrain],
    ['leg-333', 'bus', 'aircon', 1.3, (d) => calcBus(d, 'aircon')],
    ['leg-334', 'jeepney', 'traditional', 1.3, (d) => calcTraditionalJeep(d)],
    ['leg-335', 'taxi', 'taxi', 1.3, (d) => calcTaxi(d)],
    ['leg-336', 'moto_taxi', 'estimate', 1.3, (d) => calcMoveItAngkas(d)]
  ];

  it('prices every new leg with its existing rule (same value, same range shape)', async () => {
    const { default: routesData } = await import('../../data/routes.json');
    const byId = new Map(routesData.legs.map((l) => [l.id, l]));
    for (const [id, mode, fareType, distanceKm, rule] of NEW_LEGS) {
      const leg = byId.get(id);
      expect(leg, id).toBeDefined();
      expect(leg.mode).toBe(mode);
      expect(leg.fare_type).toBe(fareType);
      expect(leg.distance_km).toBe(distanceKm);
      const dispatched = calculateLegFare(leg);
      const direct = rule(distanceKm);
      expect(dispatched.fare).toBe(direct.fare);
      expect(dispatched.isRange).toBe(direct.isRange);
      if (direct.isRange) {
        expect(dispatched.minFare).toBe(direct.minFare);
        expect(dispatched.maxFare).toBe(direct.maxFare);
      }
    }
  });

  it('pins the derived fares for the four new corridor segments (Task 8 rail completes below)', () => {
    // Segment distances: rail ×1.0 straight-line, road ×1.13, 1 decimal.
    // Train SVC clamps to its ₱19 floor on all four short segments; jeepney
    // traditional is its ₱14 base; aircon bus its ₱18 base.
    expect(calculateLegFare({ mode: 'train', fare_type: 'estimate', distance_km: 0.8 }).fare).toBe(19);
    expect(calculateLegFare({ mode: 'train', fare_type: 'estimate', distance_km: 1.8 }).fare).toBe(19);
    expect(calculateLegFare({ mode: 'train', fare_type: 'estimate', distance_km: 1.9 }).fare).toBe(19);
    expect(calculateLegFare({ mode: 'train', fare_type: 'estimate', distance_km: 1.1 }).fare).toBe(19);
    expect(calculateLegFare({ mode: 'jeepney', fare_type: 'traditional', distance_km: 0.9 }).fare).toBe(14);
    expect(calculateLegFare({ mode: 'bus', fare_type: 'aircon', distance_km: 2.1 }).fare).toBe(18);
    expect(calculateLegFare({ mode: 'taxi', fare_type: 'taxi', distance_km: 0.9 }).fare).toBe(57.15);
    expect(calculateLegFare({ mode: 'taxi', fare_type: 'taxi', distance_km: 2.0 }).fare).toBe(72);
    const moto = calculateLegFare({ mode: 'moto_taxi', fare_type: 'estimate', distance_km: 2.1 });
    expect(moto.isRange).toBe(true);
    expect(moto.minFare).toBe(71);
    expect(moto.maxFare).toBe(112);
  });
});

describe('Task 8 rail completion: new legs priced by calcTrain only', () => {
  const NEW_RAIL_LEGS = [
    ['leg-337', 'sm_north', 'quezon_ave_mrt', 'MRT-3', 1.8],
    ['leg-338', 'quezon_ave_mrt', 'gma_kamuning', 'MRT-3', 1],
    ['leg-339', 'cubao', 'santolan_annapolis', 'MRT-3', 1.7],
    ['leg-340', 'santolan_annapolis', 'ortigas', 'MRT-3', 2.2],
    ['leg-341', 'shaw_blvd', 'boni_mrt', 'MRT-3', 0.9],
    ['leg-342', 'boni_mrt', 'guadalupe_mrt', 'MRT-3', 0.9],
    ['leg-343', 'ayala', 'magallanes_mrt', 'MRT-3', 1],
    ['leg-344', 'magallanes_mrt', 'taft_edsa', 'MRT-3', 2.2],
    ['leg-345', 'recto', 'legarda', 'LRT-2', 1.2],
    ['leg-346', 'legarda', 'pureza', 'LRT-2', 1.3],
    ['leg-347', 'pureza', 'v_mapa', 'LRT-2', 1.3],
    ['leg-348', 'v_mapa', 'j_ruiz', 'LRT-2', 1.2],
    ['leg-349', 'j_ruiz', 'gilmore_lrt2', 'LRT-2', 0.9],
    ['leg-350', 'gilmore_lrt2', 'betty_go_belmonte', 'LRT-2', 1.1],
    ['leg-351', 'betty_go_belmonte', 'cubao', 'LRT-2', 1.2],
    ['leg-352', 'cubao', 'anonas', 'LRT-2', 1.4],
    ['leg-353', 'anonas', 'ateneo_katipunan', 'LRT-2', 1.9],
    ['leg-354', 'gma_kamuning', 'cubao', 'MRT-3', 1.7]
  ];

  it('asserts every new leg fare == calcTrain(distance) via the real dispatch', async () => {
    const { default: routesData } = await import('../../data/routes.json');
    const byId = new Map(routesData.legs.map((l) => [l.id, l]));
    for (const [id, from, to, line, distanceKm] of NEW_RAIL_LEGS) {
      const leg = byId.get(id);
      expect(leg, id).toBeDefined();
      expect(leg.mode).toBe('train');
      expect(leg.route_name).toBe(line);
      expect(leg.from).toBe(from);
      expect(leg.to).toBe(to);
      expect(leg.distance_km).toBe(distanceKm);
      expect(calculateLegFare(leg).fare).toBe(calcTrain(distanceKm).fare);
      expect(calculateLegFare(leg, false, { trainPreference: 'sjt' }).fare).toBe(
        calcTrain(distanceKm, 'sjt').fare
      );
    }
  });

  it('tier boundaries over the enlarged network (frozen tier table)', async () => {
    const { default: routesData } = await import('../../data/routes.json');
    const byId = new Map(routesData.legs.map((l) => [l.id, l]));
    // Shortest new leg: still on the ₱19 SVC floor (raw 17.57 → clamp 19).
    expect(calculateLegFare(byId.get('leg-341')).fare).toBe(19);
    expect(calcTrain(0.9).fare).toBe(19);
    // Longest new legs (2.2 km): raw 19.49 → rounds to 19, still floor-adjacent.
    expect(calculateLegFare(byId.get('leg-340')).fare).toBe(19);
    expect(calcTrain(2.2).fare).toBe(19);
    // First above-floor existing leg: leg-99 (4.2 km, raw 22.42 → ₱22).
    expect(calculateLegFare(byId.get('leg-99')).fare).toBe(calcTrain(4.2).fare);
    expect(calcTrain(4.2).fare).toBe(22);
    // Mid tier: leg-54 (6.0 km, raw 25.07 → ₱25).
    expect(calculateLegFare(byId.get('leg-54')).fare).toBe(25);
    // Long tier: leg-82 (8.4 km, raw 28.60 → ₱29).
    expect(calculateLegFare(byId.get('leg-82')).fare).toBe(29);
    // Beep (SVC) rounding unchanged at the clamp edges (frozen behavior, re-asserted here):
    expect(calcTrain(0, 'svc').fare).toBe(19);
    expect(calcTrain(30, 'svc').fare).toBe(52);
    expect(calcTrain(5, 'svc', true).fare).toBeCloseTo(19.2, 10);
    // SJT rounding to nearest ₱5 unchanged:
    expect(calcTrain(0, 'sjt').fare).toBe(20);
    expect(calcTrain(10, 'sjt').fare).toBe(30);
  });
});
