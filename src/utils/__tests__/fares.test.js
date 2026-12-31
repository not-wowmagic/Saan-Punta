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
import routesData from '../../data/routes.json';

/**
 * Fare regression tests for the December 2026 fare update.
 *
 * Road figures are LTFRB rates effective 28 September 2026, printed in the
 * guides rounded to the nearest 25 centavos (each column independently).
 * Rail figures come from the operators' published station-pair matrices:
 * LRT-1 (LRMC, effective 2 April 2025), LRT-2 (LRTA 50% discount since
 * 23 March 2026) and MRT-3 (DOTr-MRT3 50% discount since 23 March 2026).
 *
 * If a fare rule legitimately changes, update the production constants AND
 * these tests together in a clearly-labeled commit.
 */

describe('LTFRB road rounding table (nearest 25 centavos)', () => {
  // Rows transcribed from the published effective-28-Sep-2026 LTFRB fare
  // guides: distance, regular, 20% student/senior/PWD.
  const traditionalRows = [
    [4, 14, 11.25],
    [5, 16, 12.75],
    [6, 18, 14.5],
    [7, 20, 16],
    [10, 26, 20.75]
  ];
  const modernRows = [
    [4, 17, 13.5],
    [5, 19.5, 15.5],
    [6, 21.75, 17.5],
    [7, 24.25, 19.25],
    [10, 31.5, 25]
  ];
  const ordinaryBusRows = [
    [5, 15, 12],
    [6, 17.5, 14],
    [7, 20, 16],
    [10, 27.5, 22]
  ];
  const airconBusRows = [
    [5, 18, 14.5],
    [6, 21, 16.75],
    [7, 24, 19.25],
    [10, 33, 26.25]
  ];

  it('traditional jeepney matches the printed guide rows', () => {
    for (const [km, regular, discounted] of traditionalRows) {
      expect(calcTraditionalJeep(km).fare, `${km}km regular`).toBe(regular);
      expect(calcTraditionalJeep(km, true).fare, `${km}km discounted`).toBe(discounted);
    }
  });

  it('modern jeepney matches the printed guide rows', () => {
    for (const [km, regular, discounted] of modernRows) {
      expect(calcModernJeep(km).fare, `${km}km regular`).toBe(regular);
      expect(calcModernJeep(km, true).fare, `${km}km discounted`).toBe(discounted);
    }
  });

  it('ordinary city bus matches the printed guide rows', () => {
    for (const [km, regular, discounted] of ordinaryBusRows) {
      expect(calcBus(km, 'ordinary').fare, `${km}km regular`).toBe(regular);
      expect(calcBus(km, 'ordinary', true).fare, `${km}km discounted`).toBe(discounted);
    }
  });

  it('aircon city bus matches the printed guide rows', () => {
    for (const [km, regular, discounted] of airconBusRows) {
      expect(calcBus(km, 'aircon').fare, `${km}km regular`).toBe(regular);
      expect(calcBus(km, 'aircon', true).fare, `${km}km discounted`).toBe(discounted);
    }
  });
});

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

  it('applies 20% concessionary discount rounded to 25 centavos', () => {
    expect(calcTraditionalJeep(4, true).fare).toBe(11.25); // 14 * 0.8 = 11.20 -> 11.25
    expect(calcTraditionalJeep(6, true).fare).toBe(14.5); // 18 * 0.8 = 14.40 -> 14.50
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

  it('applies 20% concessionary discount rounded to 25 centavos', () => {
    expect(calcModernJeep(4, true).fare).toBe(13.5); // 17 * 0.8 = 13.60 -> 13.50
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

  it('labels both modes as LGU-regulated estimates', () => {
    expect(calcTricycle(leg, 'shared').note).toBe('LGU-regulated; varies by city/zone — estimate');
    expect(calcTricycle(leg, 'special').note).toBe('LGU-regulated; varies by city/zone — estimate');
  });

  // Existing quirk kept intentionally: flat_fare of 0 is falsy, so the
  // distance-based estimate kicks in. Do not "fix" silently - changing this
  // alters displayed fares.
  it('treats flat_fare of 0 as absent (existing falsy-check behavior)', () => {
    expect(calcTricycle({ distance_km: 3, flat_fare: 0 }, 'special').fare).toBe(65);
  });
});

describe('bus', () => {
  it('aircon: ₱18 base for first 5 km + ₱2.98/km excess', () => {
    expect(calcBus(5, 'aircon').fare).toBe(18);
    expect(calcBus(10, 'aircon').fare).toBe(33); // 32.90 -> 33.00
  });

  it('ordinary: ₱15 base for first 5 km + ₱2.49/km excess', () => {
    expect(calcBus(5, 'ordinary').fare).toBe(15);
    expect(calcBus(10, 'ordinary').fare).toBe(27.5); // 27.45 -> 27.50
  });

  it('defaults to aircon when preference omitted', () => {
    expect(calcBus(10).fare).toBe(33);
  });

  it('applies 20% concessionary discount rounded to 25 centavos', () => {
    expect(calcBus(10, 'aircon', true).fare).toBe(26.25); // raw 32.90 * 0.8 = 26.32 -> 26.25
  });

  it('labels the bus class in text', () => {
    expect(calcBus(10, 'aircon').text).toContain('Aircon');
    expect(calcBus(10, 'ordinary').text).toContain('Ordinary');
  });
});

describe('taxi (provisional rates effective 28 September 2026)', () => {
  it('uses ₱65 flagdown + ₱13.50/km rounded to 25 centavos', () => {
    expect(calcTaxi(0).fare).toBe(65);
    expect(calcTaxi(3).fare).toBe(105.5); // 65 + 40.50
    expect(calcTaxi(1.8).fare).toBe(89.25); // 65 + 24.30 = 89.30 -> 89.25
  });

  it('applies the 20% road discount to student/senior/PWD', () => {
    expect(calcTaxi(3, true).fare).toBe(84.5); // 105.50 * 0.8 = 84.40 -> 84.50
  });

  it('notes the provisional rate, missing time component, and traffic variability', () => {
    expect(calcTaxi(3).note).toContain('provisional');
    expect(calcTaxi(3).note).toContain('₱65');
    expect(calcTaxi(3).note).toContain('₱13.50/km');
    expect(calcTaxi(3).note).toContain('regulated but variable by traffic');
  });
});

describe('train LRT-1 station-less fallback (effective 2 April 2025)', () => {
  // raw = 16.25 boarding + 1.47/km; SVC rounds to nearest ₱1 (clamp 17..52);
  // SJT rounds the SVC fare up to nearest ₱5 (clamp 20..55).
  it('SVC/Beep: rounds raw fare to nearest ₱1, clamped to [17, 52]', () => {
    expect(calcTrain(0, 'svc').fare).toBe(17); // raw 16.25 -> clamp min 17
    expect(calcTrain(5, 'svc').fare).toBe(24); // raw 23.60 -> 24
    expect(calcTrain(10, 'svc').fare).toBe(31); // raw 30.95 -> 31
    expect(calcTrain(30, 'svc').fare).toBe(52); // raw 60.35 -> clamp max 52
  });

  it('Single Journey Ticket: SVC fare rounded up to nearest ₱5, clamped to [20, 55]', () => {
    expect(calcTrain(0, 'sjt').fare).toBe(20);
    expect(calcTrain(10, 'sjt').fare).toBe(35); // SVC 31 -> 35
    expect(calcTrain(30, 'sjt').fare).toBe(55); // SVC 52 -> 55
  });

  it('applies the LRT-1 concession with LRMC SJT whole-peso half-up rounding', () => {
    expect(calcTrain(10, 'svc', true).fare).toBe(15.5); // SVC 31 * 0.5
    expect(calcTrain(10, 'sjt', true).fare).toBe(18); // SJT 35 -> 17.5 -> 18
  });

  it('labels ticket type in text', () => {
    expect(calcTrain(10, 'svc').text).toContain('SVC/Beep');
    expect(calcTrain(10, 'sjt').text).toContain('Single Ticket');
  });
});

describe('train station-pair matrices (dataset legs)', () => {
  // Every train leg in routes.json resolved through its published matrix.
  // Columns: id, line, from, to, svc, sjt, svc-discounted, sjt-discounted.
  const EXPECTED = [
    ['leg-11', 'LRT-1', 'monumento', 'balintawak_lrt', 2.4, 20, 20, 10, 10],
    ['leg-33', 'LRT-1', 'balintawak_lrt', 'roosevelt_lrt', 1.8, 19, 20, 9.5, 10],
    ['leg-54', 'LRT-1', 'monumento', 'recto', 6, 24, 25, 12, 13],
    ['leg-81', 'LRT-1', 'recto', 'intramuros', 2, 18, 20, 9, 10],
    ['leg-82', 'LRT-1', 'roosevelt_lrt', 'recto', 8.4, 30, 30, 15, 15],
    ['leg-83', 'LRT-1', 'balintawak_lrt', 'recto', 6, 28, 30, 14, 15],
    ['leg-93', 'LRT-1', 'recto', 'central_terminal_lrt', 1.8, 18, 20, 9, 10],
    ['leg-94', 'LRT-1', 'central_terminal_lrt', 'gil_puyat', 4.1, 23, 25, 11.5, 13],
    ['leg-95', 'LRT-1', 'gil_puyat', 'taft_edsa', 2.1, 19, 20, 9.5, 10],
    ['leg-96', 'LRT-2', 'recto', 'cubao', 7.2, 11.5, 13, 11.5, 13],
    ['leg-97', 'LRT-2', 'cubao', 'santolan_lrt2', 3.6, 9.5, 10, 9.5, 10],
    ['leg-98', 'LRT-2', 'santolan_lrt2', 'antipolo_lrt2', 3.8, 9, 10, 9, 10],
    ['leg-99', 'MRT-3', 'sm_north', 'cubao', 4.2, 8, 8, 8, 8],
    ['leg-100', 'MRT-3', 'cubao', 'ortigas', 3.9, 6, 6, 6, 6],
    ['leg-101', 'MRT-3', 'ortigas', 'ayala', 4.4, 10, 10, 10, 10],
    ['leg-102', 'MRT-3', 'ayala', 'taft_edsa', 1.9, 6, 6, 6, 6],
    ['leg-140', 'LRT-1', 'dlsu', 'gil_puyat', 0.6, 18, 20, 9, 10],
    ['leg-143', 'LRT-1', 'dlsu', 'central_terminal_lrt', 3.5, 22, 25, 11, 13],
    ['leg-189', 'LRT-2', 'ateneo_katipunan', 'cubao', 3.5, 8, 10, 8, 10],
    ['leg-297', 'LRT-2', 'ateneo_katipunan', 'santolan_lrt2', 3, 8, 10, 8, 10],
    ['leg-298', 'LRT-2', 'ateneo_katipunan', 'antipolo_lrt2', 7, 10.5, 13, 10.5, 13],
    ['leg-317', 'MRT-3', 'ortigas', 'shaw_blvd', 0.8, 6, 6, 6, 6],
    ['leg-322', 'MRT-3', 'shaw_blvd', 'guadalupe_mrt', 1.8, 6, 6, 6, 6],
    ['leg-327', 'MRT-3', 'guadalupe_mrt', 'buendia_mrt', 1.9, 6, 6, 6, 6],
    ['leg-332', 'MRT-3', 'buendia_mrt', 'ayala', 1.1, 6, 6, 6, 6],
    ['leg-337', 'MRT-3', 'sm_north', 'quezon_ave_mrt', 1.8, 6, 6, 6, 6],
    ['leg-338', 'MRT-3', 'quezon_ave_mrt', 'gma_kamuning', 1, 6, 6, 6, 6],
    ['leg-339', 'MRT-3', 'cubao', 'santolan_annapolis', 1.7, 6, 6, 6, 6],
    ['leg-340', 'MRT-3', 'santolan_annapolis', 'ortigas', 2.2, 6, 6, 6, 6],
    ['leg-341', 'MRT-3', 'shaw_blvd', 'boni_mrt', 0.9, 6, 6, 6, 6],
    ['leg-342', 'MRT-3', 'boni_mrt', 'guadalupe_mrt', 0.9, 6, 6, 6, 6],
    ['leg-343', 'MRT-3', 'ayala', 'magallanes_mrt', 1, 6, 6, 6, 6],
    ['leg-344', 'MRT-3', 'magallanes_mrt', 'taft_edsa', 2.2, 6, 6, 6, 6],
    ['leg-345', 'LRT-2', 'recto', 'legarda', 1.2, 7.5, 8, 7.5, 8],
    ['leg-346', 'LRT-2', 'legarda', 'pureza', 1.3, 7.5, 8, 7.5, 8],
    ['leg-347', 'LRT-2', 'pureza', 'v_mapa', 1.3, 7.5, 8, 7.5, 8],
    ['leg-348', 'LRT-2', 'v_mapa', 'j_ruiz', 1.2, 7.5, 8, 7.5, 8],
    ['leg-349', 'LRT-2', 'j_ruiz', 'gilmore_lrt2', 0.9, 7, 8, 7, 8],
    ['leg-350', 'LRT-2', 'gilmore_lrt2', 'betty_go_belmonte', 1.1, 7.5, 8, 7.5, 8],
    ['leg-351', 'LRT-2', 'betty_go_belmonte', 'cubao', 1.2, 7.5, 8, 7.5, 8],
    ['leg-352', 'LRT-2', 'cubao', 'anonas', 1.4, 7.5, 8, 7.5, 8],
    ['leg-353', 'LRT-2', 'anonas', 'ateneo_katipunan', 1.9, 7, 8, 7, 8],
    ['leg-354', 'MRT-3', 'gma_kamuning', 'cubao', 1.7, 6, 6, 6, 6]
  ];

  it('pins every train leg in the dataset to its published matrix fare', () => {
    const trainLegs = routesData.legs.filter((l) => l.mode === 'train');
    expect(trainLegs).toHaveLength(EXPECTED.length);
    const byId = new Map(routesData.legs.map((l) => [l.id, l]));
    for (const [id, line, from, to, distanceKm, svc, sjt, svcDisc, sjtDisc] of EXPECTED) {
      const leg = byId.get(id);
      expect(leg, id).toBeDefined();
      expect(leg.route_name).toBe(line);
      expect(leg.from).toBe(from);
      expect(leg.to).toBe(to);
      expect(leg.distance_km).toBe(distanceKm);
      expect(calculateLegFare(leg, false, { trainPreference: 'svc' }).fare, `${id} svc`).toBe(svc);
      expect(calculateLegFare(leg, false, { trainPreference: 'sjt' }).fare, `${id} sjt`).toBe(sjt);
      expect(calculateLegFare(leg, true, { trainPreference: 'svc' }).fare, `${id} svc disc`).toBe(svcDisc);
      expect(calculateLegFare(leg, true, { trainPreference: 'sjt' }).fare, `${id} sjt disc`).toBe(sjtDisc);

      // Symmetric lookup: same pair reversed prices identically.
      const reversed = { ...leg, from: to, to: from };
      expect(calculateLegFare(reversed, false, { trainPreference: 'svc' }).fare, `${id} rev svc`).toBe(svc);
      expect(calculateLegFare(reversed, false, { trainPreference: 'sjt' }).fare, `${id} rev sjt`).toBe(sjt);
    }
  });

  it('covers every distinct route+station pair in routes.json', () => {
    const pairs = new Set();
    for (const leg of routesData.legs.filter((l) => l.mode === 'train')) {
      const key = leg.from < leg.to ? `${leg.from}|${leg.to}` : `${leg.to}|${leg.from}`;
      pairs.add(`${leg.route_name}:${key}`);
    }
    // One distinct dataset node pair per train leg (43 legs -> 43 node pairs);
    // recto|intramuros and recto|central_terminal_lrt both resolve to the
    // published D. Jose - Central station pair inside the fare tables.
    expect(pairs.size).toBe(43);
  });

  it('satisfies the published anchor pairs', () => {
    const fare = (route_name, from, to, pref = 'svc', disc = false) =>
      calculateLegFare(
        { mode: 'train', route_name, from, to, distance_km: 1, fare_type: 'estimate' },
        disc,
        { trainPreference: pref }
      ).fare;

    // LRT-1 (LRMC matrix, separate 50% concession)
    expect(fare('LRT-1', 'monumento', 'recto', 'svc')).toBe(24);
    expect(fare('LRT-1', 'monumento', 'recto', 'sjt')).toBe(25);
    expect(fare('LRT-1', 'recto', 'central_terminal_lrt', 'svc')).toBe(18);
    expect(fare('LRT-1', 'dlsu', 'gil_puyat', 'svc')).toBe(18);
    expect(fare('LRT-1', 'monumento', 'recto', 'svc', true)).toBe(12);
    expect(fare('LRT-1', 'monumento', 'recto', 'sjt', true)).toBe(13);
    // LRMC Single Journey 50% discount matrix (effective 20 Jun 2025):
    // whole-peso half-up rounding (₱35->₱18, ₱55->₱28). SVC/beep concession
    // is an exact 50% (no official SVC concession matrix found).
    expect(calcTrain(10, 'sjt', true).fare).toBe(18); // ₱35 -> ₱18
    expect(calcTrain(30, 'sjt', true).fare).toBe(28); // ₱55 -> ₱28
    expect(calcTrain(10, 'svc', true).fare).toBe(15.5); // ₱31 * 0.5

    // LRT-2 (LRTA 50% discounted matrix; concession does not stack)
    expect(fare('LRT-2', 'recto', 'legarda', 'svc')).toBe(7.5);
    expect(fare('LRT-2', 'recto', 'cubao', 'svc')).toBe(11.5);
    expect(fare('LRT-2', 'recto', 'antipolo_lrt2', 'svc')).toBe(16.5);
    expect(fare('LRT-2', 'recto', 'legarda', 'sjt')).toBe(8);
    expect(fare('LRT-2', 'recto', 'cubao', 'sjt')).toBe(13);
    expect(fare('LRT-2', 'recto', 'antipolo_lrt2', 'sjt')).toBe(18);
    expect(fare('LRT-2', 'recto', 'antipolo_lrt2', 'svc', true)).toBe(16.5);
    expect(fare('LRT-2', 'recto', 'antipolo_lrt2', 'sjt', true)).toBe(18);

    // MRT-3 (DOTr-MRT3 50% discounted matrix; same fare for both tickets)
    expect(fare('MRT-3', 'sm_north', 'taft_edsa', 'svc')).toBe(14);
    expect(fare('MRT-3', 'cubao', 'ayala', 'svc')).toBe(10);
    expect(fare('MRT-3', 'taft_edsa', 'ayala', 'svc')).toBe(6);
    expect(fare('MRT-3', 'sm_north', 'taft_edsa', 'sjt')).toBe(14);
    expect(fare('MRT-3', 'cubao', 'ayala', 'sjt')).toBe(10);
    expect(fare('MRT-3', 'taft_edsa', 'ayala', 'sjt')).toBe(6);
    expect(fare('MRT-3', 'sm_north', 'taft_edsa', 'svc', true)).toBe(14);
    expect(fare('MRT-3', 'sm_north', 'taft_edsa', 'sjt', true)).toBe(14);
  });
});

describe('motorcycle taxi (MoveIt / Angkas)', () => {
  it('uses the 2020 pilot matrix: ₱50 first 2 km, ₱10/km to 7 km, ₱15/km beyond', () => {
    expect(calcMoveItAngkas(0).minFare).toBe(50);
    expect(calcMoveItAngkas(2).minFare).toBe(50);
    expect(calcMoveItAngkas(3).minFare).toBe(60); // 50 + 1*10
    expect(calcMoveItAngkas(7).minFare).toBe(100); // 50 + 5*10
    expect(calcMoveItAngkas(10).minFare).toBe(145); // 50 + 50 + 3*15
  });

  it('returns a min/max range up to the 1.5x surge cap, whole pesos', () => {
    const r = calcMoveItAngkas(3);
    expect(r.minFare).toBe(60);
    expect(r.maxFare).toBe(90); // round(60 * 1.5)
    expect(r.isRange).toBe(true);
    expect(r.text).toBe('₱60 - ₱90');
    expect(calcMoveItAngkas(10).maxFare).toBe(218); // round(145 * 1.5) = round(217.5)
    expect(calcMoveItAngkas(3).fare).toBe(60); // minimum used for sorting
  });

  it('labels the range as an estimate, not official, with in-app quote', () => {
    const note = calcMoveItAngkas(3).note;
    expect(note).toContain('estimate only');
    expect(note).toContain('not an official 2026 rate');
    expect(note).toContain('in-app quote');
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
    expect(calculateLegFare(busLeg, false, { busPreference: 'aircon' }).fare).toBe(33);
    expect(calculateLegFare(busLeg, false, { busPreference: 'ordinary' }).fare).toBe(27.5);
  });

  it('train fare uses station-pair matrix and the rail concession rules', () => {
    const lrt2Leg = {
      mode: 'train',
      route_name: 'LRT-2',
      from: 'recto',
      to: 'cubao',
      fare_type: 'estimate',
      distance_km: 7.2
    };
    expect(calculateLegFare(lrt2Leg, false, { trainPreference: 'svc' }).fare).toBe(11.5);
    expect(calculateLegFare(lrt2Leg, true, { trainPreference: 'svc' }).fare).toBe(11.5);
    expect(calculateLegFare(lrt2Leg, false, { trainPreference: 'sjt' }).fare).toBe(13);

    const lrt1Leg = {
      mode: 'train',
      route_name: 'LRT-1',
      from: 'monumento',
      to: 'recto',
      fare_type: 'estimate',
      distance_km: 6
    };
    expect(calculateLegFare(lrt1Leg, false, { trainPreference: 'svc' }).fare).toBe(24);
    expect(calculateLegFare(lrt1Leg, true, { trainPreference: 'svc' }).fare).toBe(12);

    // Station-less train legs fall back to the LRT-1 distance formula.
    const noStations = { mode: 'train', fare_type: 'estimate', distance_km: 10 };
    expect(calculateLegFare(noStations, false, { trainPreference: 'svc' }).fare).toBe(31);
    expect(calculateLegFare(noStations, true, { trainPreference: 'svc' }).fare).toBe(15.5);
    expect(calculateLegFare(noStations, false, { trainPreference: 'sjt' }).fare).toBe(35);
  });

  it('tricycle fare follows options.tricycleMode', () => {
    const trike = { mode: 'tricycle', fare_type: 'tricycle', distance_km: 2 };
    expect(calculateLegFare(trike, false, { tricycleMode: 'shared' }).fare).toBe(12.5);
    expect(calculateLegFare(trike, false, { tricycleMode: 'special' }).fare).toBe(50);
  });

  it('taxi applies the 20% road discount', () => {
    const taxiLeg = { mode: 'taxi', fare_type: 'taxi', distance_km: 3 };
    expect(calculateLegFare(taxiLeg, false).fare).toBe(105.5);
    expect(calculateLegFare(taxiLeg, true).fare).toBe(84.5);
  });

  it('moto_taxi returns a range with min used as sorting fare', () => {
    const moto = { mode: 'moto_taxi', fare_type: 'estimate', distance_km: 3 };
    const r = calculateLegFare(moto);
    expect(r.isRange).toBe(true);
    expect(r.minFare).toBe(60);
    expect(r.fare).toBe(60);
  });

  it('unsupported modes fall back to Free (existing default branch)', () => {
    const unknown = { mode: 'helicopter', fare_type: 'estimate', distance_km: 10 };
    expect(calculateLegFare(unknown).text).toBe('Free');
  });
});

describe('Task 6 dataset expansion legs (existing rules only, no new constants)', () => {
  const NEW_LEGS = [
    ['leg-317', 'train', 'estimate', 0.8, 6],
    ['leg-318', 'bus', 'aircon', 0.9, () => calcBus(0.9, 'aircon').fare],
    ['leg-319', 'jeepney', 'traditional', 0.9, () => calcTraditionalJeep(0.9).fare],
    ['leg-320', 'taxi', 'taxi', 0.9, () => calcTaxi(0.9).fare],
    ['leg-321', 'moto_taxi', 'estimate', 0.9, () => calcMoveItAngkas(0.9).minFare],
    ['leg-322', 'train', 'estimate', 1.8, 6],
    ['leg-323', 'bus', 'aircon', 2.0, () => calcBus(2.0, 'aircon').fare],
    ['leg-324', 'jeepney', 'traditional', 2.0, () => calcTraditionalJeep(2.0).fare],
    ['leg-325', 'taxi', 'taxi', 2.0, () => calcTaxi(2.0).fare],
    ['leg-326', 'moto_taxi', 'estimate', 2.0, () => calcMoveItAngkas(2.0).minFare],
    ['leg-327', 'train', 'estimate', 1.9, 6],
    ['leg-328', 'bus', 'aircon', 2.1, () => calcBus(2.1, 'aircon').fare],
    ['leg-329', 'jeepney', 'traditional', 2.1, () => calcTraditionalJeep(2.1).fare],
    ['leg-330', 'taxi', 'taxi', 2.1, () => calcTaxi(2.1).fare],
    ['leg-331', 'moto_taxi', 'estimate', 2.1, () => calcMoveItAngkas(2.1).minFare],
    ['leg-332', 'train', 'estimate', 1.1, 6],
    ['leg-333', 'bus', 'aircon', 1.3, () => calcBus(1.3, 'aircon').fare],
    ['leg-334', 'jeepney', 'traditional', 1.3, () => calcTraditionalJeep(1.3).fare],
    ['leg-335', 'taxi', 'taxi', 1.3, () => calcTaxi(1.3).fare],
    ['leg-336', 'moto_taxi', 'estimate', 1.3, () => calcMoveItAngkas(1.3).minFare]
  ];

  it('prices every new leg with its existing rule (same value, same range shape)', () => {
    const byId = new Map(routesData.legs.map((l) => [l.id, l]));
    for (const [id, mode, fareType, distanceKm, expected] of NEW_LEGS) {
      const leg = byId.get(id);
      expect(leg, id).toBeDefined();
      expect(leg.mode).toBe(mode);
      expect(leg.fare_type).toBe(fareType);
      expect(leg.distance_km).toBe(distanceKm);
      const dispatched = calculateLegFare(leg);
      const expectedFare = typeof expected === 'function' ? expected() : expected;
      expect(dispatched.fare, id).toBe(expectedFare);
      if (mode === 'moto_taxi') {
        const direct = calcMoveItAngkas(distanceKm);
        expect(dispatched.isRange, id).toBe(true);
        expect(dispatched.minFare, id).toBe(direct.minFare);
        expect(dispatched.maxFare, id).toBe(direct.maxFare);
      }
    }
  });

  it('pins the derived fares for the four new corridor segments', () => {
    // MRT-3 station pairs resolve to the discounted matrix (P6), not distance.
    expect(calculateLegFare({ mode: 'train', fare_type: 'estimate', distance_km: 0.8 }).fare).toBe(17);
    expect(calculateLegFare({ mode: 'jeepney', fare_type: 'traditional', distance_km: 0.9 }).fare).toBe(14);
    expect(calculateLegFare({ mode: 'bus', fare_type: 'aircon', distance_km: 2.1 }).fare).toBe(18);
    expect(calculateLegFare({ mode: 'taxi', fare_type: 'taxi', distance_km: 0.9 }).fare).toBe(77.25);
    expect(calculateLegFare({ mode: 'taxi', fare_type: 'taxi', distance_km: 2.0 }).fare).toBe(92);
    const moto = calculateLegFare({ mode: 'moto_taxi', fare_type: 'estimate', distance_km: 2.1 });
    expect(moto.isRange).toBe(true);
    expect(moto.minFare).toBe(51);
    expect(moto.maxFare).toBe(77);
  });
});
