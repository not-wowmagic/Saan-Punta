/**
 * Fare calculation utilities for Saan Punta.
 *
 * Sources (checked 31 December 2026):
 * - LTFRB road fares effective 28 September 2026, rounded to the nearest
 *   25 centavos (PUJ, city bus, regular taxi).
 * - LRT-1: LRMC published matrix effective 2 April 2025 (beep/stored value
 *   and Single Journey Ticket), separate 50% concession for students,
 *   seniors and PWDs.
 * - LRT-2: LRTA 50% across-the-board fare matrix effective 23 March 2026
 *   (stored value and Single Journey Ticket). Concessions do not stack.
 * - MRT-3: DOTr-MRT3 50% discounted matrix effective 23 March 2026 (same
 *   fare for stored value and Single Journey Ticket). Concessions do not
 *   stack.
 *
 * One rule table per mode is the single dispatch source: each entry exposes
 * the numeric amount and the display wrapper. The cost path
 * (calcLegFareAmount) runs only the amount half; calculateLegFare keeps the
 * exact legacy {fare, isRange, text, note?} shape for processPath and tests.
 */

/**
 * Fare context derived once from (isDiscounted, options); the same
 * normalizations serve both the numeric and the display path.
 *
 * @param {boolean} isDiscounted
 * @param {import('./types.js').RoutingOptions} options
 */
function fareContext(isDiscounted, options) {
  return {
    isDiscounted: isDiscounted === true,
    tricycleMode: options.tricycleMode ?? "shared",
    busPreference: options.busPreference ?? "aircon",
    trainPreference: options.trainPreference ?? "svc"
  };
}

/**
 * LTFRB fare guides round every road fare to the nearest 25 centavos
 * (half up), each column independently (regular and discounted).
 *
 * @param {number} fare
 * @returns {number}
 */
function roundToNearest25(fare) {
  return Math.round(fare * 4) / 4;
}

/**
 * Base fare at or below `baseKm`, plus the per-km rate beyond it, with the
 * optional 20% concessionary discount, rounded to the nearest 25 centavos.
 * Shared by jeepney and bus classes.
 *
 * @param {{baseFare: number, baseKm: number, excessRate: number}} rate
 * @param {number} distanceKm
 * @param {boolean} isDiscounted
 * @returns {number} Rounded to the nearest 25 centavos.
 */
function excessFare(rate, distanceKm, isDiscounted) {
  let fare = rate.baseFare;
  if (distanceKm > rate.baseKm) {
    fare += (distanceKm - rate.baseKm) * rate.excessRate;
  }
  if (isDiscounted) {
    fare = fare * 0.8; // 20% discount
  }
  return roundToNearest25(fare);
}

const TRADITIONAL_JEEP = { baseFare: 14.0, baseKm: 4.0, excessRate: 2.0 };
const MODERN_JEEP = { baseFare: 17.0, baseKm: 4.0, excessRate: 2.4 };
const AIRCON_BUS = { baseFare: 18.0, baseKm: 5.0, excessRate: 2.98 };
const ORDINARY_BUS = { baseFare: 15.0, baseKm: 5.0, excessRate: 2.49 };

/**
 * Regular taxi (provisional LTFRB rates effective 28 September 2026):
 * ₱65.00 flag-down + ₱13.50/km + ₱2.00/min travel time. Leg data has no
 * travel-time component, so the estimate is flag-down + distance only.
 */
const REGULAR_TAXI = { flagdown: 65.0, perKm: 13.5 };

/**
 * Shared / Regular tricycle: ₱10 base for the first km + ₱2.50 per excess km.
 * LGU-regulated; local estimate (not an LTFRB matrix).
 *
 * @param {import('./types.js').TransitLeg} leg
 * @returns {number}
 */
function sharedTricycleAmount(leg) {
  const baseFare = 10.0;
  const excessRate = 2.5;
  let fare = baseFare;
  if (leg.distance_km > 1.0) {
    fare += (leg.distance_km - 1.0) * excessRate;
  }
  return Math.round(fare * 100) / 100;
}

/**
 * Special / Solo tricycle: negotiated flat fare from leg data, or an estimate
 * of ₱50 base + ₱15/km beyond 2 km. Existing quirk kept intentionally:
 * flat_fare of 0 is falsy, so the distance estimate kicks in.
 *
 * @param {import('./types.js').TransitLeg} leg
 * @returns {number}
 */
function specialTricycleAmount(leg) {
  return leg.flat_fare || 50.0 + Math.max(0, leg.distance_km - 2) * 15.0;
}

/**
 * MoveIt/Angkas estimate: the Metro Manila 2020 motorcycle-taxi pilot matrix
 * (₱50 first 2 km, ₱10/km for km 3-7, ₱15/km beyond 7 km; up to 1.5x surge).
 * There is no published official LTFRB motorcycle-taxi fare in 2026, so the
 * result is an estimate; the actual fare is the in-app quote.
 *
 * @param {number} distanceKm
 * @returns {number} Base (unsurged) fare.
 */
function motorcycleTaxiBase(distanceKm) {
  const withinBand = Math.min(Math.max(distanceKm - 2, 0), 5);
  const beyondBand = Math.max(0, distanceKm - 7);
  return 50 + withinBand * 10 + beyondBand * 15;
}

/**
 * MoveIt/Angkas estimate range, whole pesos: pilot base fare to its 1.5x
 * surge cap.
 *
 * @param {number} distanceKm
 * @returns {{minFare: number, maxFare: number}}
 */
function moveItAngkasRange(distanceKm) {
  const base = motorcycleTaxiBase(distanceKm);
  return {
    minFare: Math.round(base),
    maxFare: Math.round(base * 1.5)
  };
}

/**
 * Published station-pair rail fares, keyed by route_name then ticket type,
 * with an unordered (alphabetically sorted) dataset node pair. Sources:
 * - LRT-1 (svc = beep/stored value, sjt = Single Journey Ticket):
 *   https://lrmc.ph/our-business-featured/fare-matrix/ (effective 2 Apr 2025)
 * - LRT-2 (svc = beep, sjt = Single Journey Ticket): LRTA 50% discounted
 *   matrices, https://www.lrta.gov.ph/tickets-and-fares/ (effective 23 Mar 2026)
 * - MRT-3 (svc and sjt identical): DOTr-MRT3 50% discounted matrix,
 *   https://www.dotrmrt3.gov.ph/discounted-fare-matrix.pdf (effective 23 Mar 2026)
 *
 * Dataset node -> published station name:
 * LRT-1: monumento=Monumento, balintawak_lrt=Balintawak,
 *   roosevelt_lrt=Fernando Poe Jr., recto=D. Jose,
 *   central_terminal_lrt=Central, intramuros=Central (leg-81 notes
 *   "Central Terminal (Intramuros)"), gil_puyat=Gil Puyat, taft_edsa=EDSA,
 *   dlsu=Vito Cruz.
 * LRT-2: recto=Recto, legarda=Legarda, pureza=Pureza, v_mapa=V. Mapa,
 *   j_ruiz=J. Ruiz, gilmore_lrt2=Gilmore, betty_go_belmonte=Betty Go,
 *   cubao=Araneta Center-Cubao, anonas=Anonas, ateneo_katipunan=Katipunan,
 *   santolan_lrt2=Santolan, antipolo_lrt2=Antipolo.
 * MRT-3: sm_north=North Avenue, quezon_ave_mrt=Quezon Avenue,
 *   gma_kamuning=GMA Kamuning, cubao=Araneta-Cubao,
 *   santolan_annapolis=Santolan-Annapolis, ortigas=Ortigas,
 *   shaw_blvd=Shaw Boulevard, boni_mrt=Boni, guadalupe_mrt=Guadalupe,
 *   buendia_mrt=Buendia, ayala=Ayala, magallanes_mrt=Magallanes,
 *   taft_edsa=Taft Avenue.
 *
 * Pairs cover every train leg in src/data/routes.json plus the published
 * endpoint/sample anchors used by the fare tests.
 *
 * @type {Record<string, {svc: Record<string, number>, sjt: Record<string, number>}>}
 */
const RAIL_PAIR_FARES = {
  "LRT-1": {
    svc: {
      "balintawak_lrt|monumento": 20, // Balintawak - Monumento
      "balintawak_lrt|roosevelt_lrt": 19, // Balintawak - Fernando Poe Jr.
      "monumento|recto": 24, // Monumento - D. Jose
      "central_terminal_lrt|recto": 18, // Central - D. Jose
      "intramuros|recto": 18, // Central (Intramuros) - D. Jose
      "recto|roosevelt_lrt": 30, // D. Jose - Fernando Poe Jr.
      "balintawak_lrt|recto": 28, // Balintawak - D. Jose
      "central_terminal_lrt|gil_puyat": 23, // Central - Gil Puyat
      "gil_puyat|taft_edsa": 19, // Gil Puyat - EDSA
      "dlsu|gil_puyat": 18, // Vito Cruz - Gil Puyat
      "central_terminal_lrt|dlsu": 22 // Central - Vito Cruz
    },
    sjt: {
      "balintawak_lrt|monumento": 20,
      "balintawak_lrt|roosevelt_lrt": 20,
      "monumento|recto": 25,
      "central_terminal_lrt|recto": 20,
      "intramuros|recto": 20,
      "recto|roosevelt_lrt": 30,
      "balintawak_lrt|recto": 30,
      "central_terminal_lrt|gil_puyat": 25,
      "gil_puyat|taft_edsa": 20,
      "dlsu|gil_puyat": 20,
      "central_terminal_lrt|dlsu": 25
    }
  },
  "LRT-2": {
    svc: {
      "cubao|recto": 11.5, // Recto - Cubao
      "cubao|santolan_lrt2": 9.5, // Cubao - Santolan
      "antipolo_lrt2|santolan_lrt2": 9, // Santolan - Antipolo
      "ateneo_katipunan|cubao": 8, // Katipunan - Cubao
      "ateneo_katipunan|santolan_lrt2": 8, // Katipunan - Santolan
      "antipolo_lrt2|ateneo_katipunan": 10.5, // Katipunan - Antipolo
      "legarda|recto": 7.5, // Recto - Legarda
      "legarda|pureza": 7.5, // Legarda - Pureza
      "pureza|v_mapa": 7.5, // Pureza - V. Mapa
      "j_ruiz|v_mapa": 7.5, // V. Mapa - J. Ruiz
      "gilmore_lrt2|j_ruiz": 7, // J. Ruiz - Gilmore
      "betty_go_belmonte|gilmore_lrt2": 7.5, // Gilmore - Betty Go
      "betty_go_belmonte|cubao": 7.5, // Betty Go - Cubao
      "anonas|cubao": 7.5, // Cubao - Anonas
      "anonas|ateneo_katipunan": 7, // Anonas - Katipunan
      "antipolo_lrt2|recto": 16.5 // Recto - Antipolo (anchor)
    },
    sjt: {
      "cubao|recto": 13,
      "cubao|santolan_lrt2": 10,
      "antipolo_lrt2|santolan_lrt2": 10,
      "ateneo_katipunan|cubao": 10,
      "ateneo_katipunan|santolan_lrt2": 10,
      "antipolo_lrt2|ateneo_katipunan": 13,
      "legarda|recto": 8,
      "legarda|pureza": 8,
      "pureza|v_mapa": 8,
      "j_ruiz|v_mapa": 8,
      "gilmore_lrt2|j_ruiz": 8,
      "betty_go_belmonte|gilmore_lrt2": 8,
      "betty_go_belmonte|cubao": 8,
      "anonas|cubao": 8,
      "anonas|ateneo_katipunan": 8,
      "antipolo_lrt2|recto": 18 // Recto - Antipolo (anchor)
    }
  },
  "MRT-3": {
    svc: {
      "cubao|sm_north": 8, // North Avenue - Araneta-Cubao
      "cubao|ortigas": 6,
      "ayala|ortigas": 10,
      "ayala|taft_edsa": 6,
      "ortigas|shaw_blvd": 6,
      "guadalupe_mrt|shaw_blvd": 6,
      "buendia_mrt|guadalupe_mrt": 6,
      "ayala|buendia_mrt": 6,
      "quezon_ave_mrt|sm_north": 6,
      "gma_kamuning|quezon_ave_mrt": 6,
      "cubao|santolan_annapolis": 6,
      "ortigas|santolan_annapolis": 6,
      "boni_mrt|shaw_blvd": 6,
      "boni_mrt|guadalupe_mrt": 6,
      "ayala|magallanes_mrt": 6,
      "magallanes_mrt|taft_edsa": 6,
      "cubao|gma_kamuning": 6,
      "ayala|cubao": 10, // Cubao - Ayala (anchor)
      "sm_north|taft_edsa": 14 // North Avenue - Taft Avenue (anchor)
    },
    sjt: {
      "cubao|sm_north": 8,
      "cubao|ortigas": 6,
      "ayala|ortigas": 10,
      "ayala|taft_edsa": 6,
      "ortigas|shaw_blvd": 6,
      "guadalupe_mrt|shaw_blvd": 6,
      "buendia_mrt|guadalupe_mrt": 6,
      "ayala|buendia_mrt": 6,
      "quezon_ave_mrt|sm_north": 6,
      "gma_kamuning|quezon_ave_mrt": 6,
      "cubao|santolan_annapolis": 6,
      "ortigas|santolan_annapolis": 6,
      "boni_mrt|shaw_blvd": 6,
      "boni_mrt|guadalupe_mrt": 6,
      "ayala|magallanes_mrt": 6,
      "magallanes_mrt|taft_edsa": 6,
      "cubao|gma_kamuning": 6,
      "ayala|cubao": 10,
      "sm_north|taft_edsa": 14
    }
  }
};

/**
 * Look up a published station-pair fare. Pairs are symmetric.
 *
 * @param {string|null|undefined} routeName
 * @param {string|undefined} from
 * @param {string|undefined} to
 * @param {'svc'|'sjt'} trainPreference
 * @returns {number|null} null when the line/pair is not in the tables.
 */
function railPairFare(routeName, from, to, trainPreference) {
  if (!routeName || !from || !to) return null;
  if (!Object.hasOwn(RAIL_PAIR_FARES, routeName)) return null;
  const line = RAIL_PAIR_FARES[routeName];
  const table = trainPreference === "sjt" ? line.sjt : line.svc;
  const key = from < to ? `${from}|${to}` : `${to}|${from}`;
  return Object.hasOwn(table, key) ? table[key] : null;
}

/**
 * LRT-1 distance fallback (LRMC effective 2 April 2025): ₱16.25 boarding +
 * ₱1.47/km. Stored value rounds to the nearest ₱1 and clamps to ₱17-₱52
 * (same-station trips are ₱16); Single Journey Ticket rounds the stored value
 * fare up to the nearest ₱5 and clamps to ₱20-₱55. Only used when a rail leg
 * has no published station-pair entry (e.g. station-less calls).
 *
 * @param {number} distanceKm
 * @param {'svc'|'sjt'} trainPreference
 * @returns {number}
 */
function lrt1DistanceFare(distanceKm, trainPreference) {
  const rawFare = 16.25 + distanceKm * 1.47;
  let fare = Math.round(rawFare);
  if (fare < 17) fare = 17;
  if (fare > 52) fare = 52;
  if (trainPreference === "sjt") {
    fare = Math.ceil(fare / 5) * 5;
    if (fare > 55) fare = 55;
  }
  return fare;
}

/**
 * LRT-1 concession fare (separate 50% for students, seniors, PWDs).
 * LRMC's published Single Journey Ticket 50% discount matrix (effective
 * 20 June 2025) rounds the concession to whole pesos, half up (P25 -> P13,
 * P35 -> P18, P55 -> P28), so SJT concessions use Math.round(0.5x). No
 * official LRMC concession matrix for the stored-value/beep card was
 * locateable; beep's FAQ states the 50% is deducted automatically, so the
 * SVC concession stays an exact 50% (e.g. P19 -> P9.50).
 *
 * @param {number} pairFare
 * @param {'svc'|'sjt'} trainPreference
 * @returns {number}
 */
function lrt1ConcessionFare(pairFare, trainPreference) {
  if (trainPreference === "sjt") {
    return Math.round(pairFare * 0.5);
  }
  return Math.round(pairFare * 50) / 100;
}

/**
 * Train fare: published station-pair lookup first, LRT-1 distance fallback
 * for station-less legs. LRT-1 concessions are a separate 50% (students,
 * seniors, PWDs); LRT-2/MRT-3 fares in the tables are already the
 * across-the-board 50% fare and concessions do not stack.
 *
 * @param {import('./types.js').TransitLeg} leg
 * @param {'svc'|'sjt'} trainPreference
 * @param {boolean} isDiscounted
 * @returns {number}
 */
function trainAmount(leg, trainPreference, isDiscounted) {
  const pairFare = railPairFare(leg.route_name, leg.from, leg.to, trainPreference);
  if (pairFare !== null) {
    if (isDiscounted && leg.route_name === "LRT-1") {
      return lrt1ConcessionFare(pairFare, trainPreference);
    }
    return pairFare;
  }
  const fare = lrt1DistanceFare(leg.distance_km, trainPreference);
  if (isDiscounted) {
    return lrt1ConcessionFare(fare, trainPreference);
  }
  return fare;
}

/**
 * Display wrapper for the simple two-decimal fare shape.
 *
 * @param {number} fare
 * @param {string} [suffix] Appended inside the parentheses, when the mode labels its variant.
 * @returns {import('./types.js').FareResult}
 */
function simpleFareText(fare, suffix = undefined) {
  return {
    fare,
    isRange: false,
    text: suffix === undefined ? `₱${fare.toFixed(2)}` : `₱${fare.toFixed(2)} (${suffix})`
  };
}

/**
 * Single mode dispatch: numeric amount + display wrapper per mode. Adding a
 * mode means one entry here; both the cost path and the display path follow.
 *
 * @type {Record<string, {
 *   amount: (leg: import('./types.js').TransitLeg, ctx: ReturnType<typeof fareContext>) => number,
 *   display: (amount: number, leg: import('./types.js').TransitLeg, ctx: ReturnType<typeof fareContext>) => import('./types.js').FareResult
 * }>}
 */
const FARE_RULES = {
  jeepney: {
    // Existing quirk kept intentionally: only "traditional" uses the
    // traditional rate; every other fare_type (modern, estimate, unknown)
    // falls through to modern pricing.
    amount: (leg, ctx) =>
      excessFare(
        leg.fare_type === "traditional" ? TRADITIONAL_JEEP : MODERN_JEEP,
        leg.distance_km,
        ctx.isDiscounted
      ),
    display: (amount) => simpleFareText(amount)
  },
  tricycle: {
    amount: (leg, ctx) =>
      ctx.tricycleMode === "special" ? specialTricycleAmount(leg) : sharedTricycleAmount(leg),
    display: (amount, leg, ctx) => ({
      fare: amount,
      isRange: false,
      text:
        ctx.tricycleMode === "special"
          ? `₱${amount.toFixed(2)} (Special Solo)`
          : `₱${amount.toFixed(2)} (Shared)`,
      note: "LGU-regulated; varies by city/zone — estimate"
    })
  },
  bus: {
    amount: (leg, ctx) =>
      excessFare(
        ctx.busPreference === "ordinary" ? ORDINARY_BUS : AIRCON_BUS,
        leg.distance_km,
        ctx.isDiscounted
      ),
    display: (amount, leg, ctx) =>
      simpleFareText(amount, ctx.busPreference === "aircon" ? "Aircon" : "Ordinary")
  },
  taxi: {
    amount: (leg, ctx) => {
      let fare = REGULAR_TAXI.flagdown + leg.distance_km * REGULAR_TAXI.perKm;
      if (ctx.isDiscounted) {
        fare = fare * 0.8; // 20% road discount
      }
      return roundToNearest25(fare);
    },
    display: (amount) => ({
      ...simpleFareText(amount),
      note: "provisional flag-down ₱65 + ₱13.50/km (excludes ₱2/min travel time); regulated but variable by traffic"
    })
  },
  train: {
    amount: (leg, ctx) => trainAmount(leg, ctx.trainPreference, ctx.isDiscounted),
    display: (amount, leg, ctx) =>
      simpleFareText(amount, ctx.trainPreference === "sjt" ? "Single Ticket" : "SVC/Beep")
  },
  moto_taxi: {
    amount: (leg) => moveItAngkasRange(leg.distance_km).minFare,
    display: (amount, leg) => {
      const { minFare, maxFare } = moveItAngkasRange(leg.distance_km);
      return {
        minFare,
        maxFare,
        fare: minFare, // use minimum for sorting/comparison purposes
        isRange: true,
        text: `₱${minFare} - ₱${maxFare}`,
        note: "estimate only — not an official 2026 rate; actual fare is the in-app quote"
      };
    }
  }
};

/**
 * Own-property rule lookup. A plain object property read would inherit
 * Object.prototype, so a mode named `constructor`/`toString` would resolve to
 * a non-rule and throw; own-property lookup keeps the frozen "unsupported
 * modes are free" behavior for every string.
 *
 * @param {string} mode
 * @returns {(typeof FARE_RULES)[keyof typeof FARE_RULES]|undefined}
 */
function ruleFor(mode) {
  return Object.hasOwn(FARE_RULES, mode) ? FARE_RULES[mode] : undefined;
}

/**
 * Calculates traditional jeepney fare.
 * Formula: ₱14.00 for the first 4km, ₱2.00 per km thereafter, rounded to the
 * nearest 25 centavos. 20% discount applies to student/senior/PWD.
 *
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {import('./types.js').FareResult}
 */
export function calcTraditionalJeep(distanceKm, isDiscounted = false) {
  return simpleFareText(excessFare(TRADITIONAL_JEEP, distanceKm, isDiscounted === true));
}

/**
 * Calculates modern jeepney fare.
 * Formula: ₱17.00 for the first 4km, ₱2.40 per km thereafter, rounded to the
 * nearest 25 centavos. 20% discount applies to student/senior/PWD.
 *
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {import('./types.js').FareResult}
 */
export function calcModernJeep(distanceKm, isDiscounted = false) {
  return simpleFareText(excessFare(MODERN_JEEP, distanceKm, isDiscounted === true));
}

/**
 * Calculates tricycle fare. LGU-regulated; varies by city/zone - estimate.
 * 1. Shared / Regular: ₱10.00 base for first km + ₱2.50 per excess km.
 * 2. Special / Solo: Negotiated flat fare from leg data, or estimated based on distance (base ₱50.00 + ₱15.00/km excess of 2km).
 *
 * @param {import('./types.js').TransitLeg} leg
 * @param {'shared'|'special'} [tricycleMode]
 * @returns {import('./types.js').FareResult}
 */
export function calcTricycle(leg, tricycleMode = "shared") {
  const ctx = fareContext(false, { tricycleMode });
  return FARE_RULES.tricycle.display(FARE_RULES.tricycle.amount(leg, ctx), leg, ctx);
}

/**
 * Calculates bus fare.
 * 1. Ordinary Bus: ₱15.00 base for first 5km + ₱2.49/km thereafter.
 * 2. Air-conditioned Bus: ₱18.00 base for first 5km + ₱2.98/km thereafter.
 * Rounded to the nearest 25 centavos. 20% discount applies to
 * student/senior/PWD.
 *
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {'aircon'|'ordinary'} [busPreference]
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {import('./types.js').FareResult}
 */
export function calcBus(distanceKm, busPreference = "aircon", isDiscounted = false) {
  const ctx = fareContext(isDiscounted, { busPreference });
  const leg = /** @type {import('./types.js').TransitLeg} */ ({
    distance_km: distanceKm,
    mode: "bus",
    fare_type: "aircon"
  });
  return FARE_RULES.bus.display(FARE_RULES.bus.amount(leg, ctx), leg, ctx);
}

/**
 * Calculates regular taxi fare (provisional LTFRB rates effective
 * 28 September 2026).
 * Formula: ₱65.00 flagdown + ₱13.50/km (₱2.00/min travel time is not part of
 * the dataset), rounded to the nearest 25 centavos. 20% road discount applies
 * to student/senior/PWD. Flagged as "regulated but variable by traffic".
 *
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {import('./types.js').FareResult}
 */
export function calcTaxi(distanceKm, isDiscounted = false) {
  const ctx = fareContext(isDiscounted, {});
  const leg = /** @type {import('./types.js').TransitLeg} */ ({
    distance_km: distanceKm,
    mode: "taxi",
    fare_type: "taxi"
  });
  return FARE_RULES.taxi.display(FARE_RULES.taxi.amount(leg, ctx), leg, ctx);
}

/**
 * Calculates LRT-1 distance-based fare (station-less fallback; dataset legs
 * use the published station-pair matrix through calculateLegFare).
 * Boarding fee: ₱16.25, Distance rate: ₱1.47/km (effective 2 April 2025).
 * SVC/Beep: rounded to nearest ₱1, clamped to ₱17-₱52.
 * SJT: SVC rounded up to nearest ₱5, clamped to ₱20-₱55.
 * 50% concession applies for student/senior/PWD.
 *
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {'svc'|'sjt'} [trainPreference]
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {import('./types.js').FareResult}
 */
export function calcTrain(distanceKm, trainPreference = "svc", isDiscounted = false) {
  const ctx = fareContext(isDiscounted, { trainPreference });
  const leg = /** @type {import('./types.js').TransitLeg} */ ({
    distance_km: distanceKm,
    mode: "train",
    fare_type: "estimate"
  });
  return FARE_RULES.train.display(FARE_RULES.train.amount(leg, ctx), leg, ctx);
}

/**
 * Calculates MoveIt/Angkas fare estimate (motorcycle taxi).
 * No official 2026 LTFRB rate exists; estimates from the Metro Manila 2020
 * pilot matrix (₱50 first 2 km, ₱10/km km 3-7, ₱15/km beyond 7 km) up to its
 * 1.5x surge cap, in whole pesos. Actual fare is the in-app quote.
 *
 * @param {number} distanceKm Leg distance in kilometers.
 * @returns {import('./types.js').FareResult}
 */
export function calcMoveItAngkas(distanceKm) {
  const ctx = fareContext(false, {});
  const leg = /** @type {import('./types.js').TransitLeg} */ ({
    distance_km: distanceKm,
    mode: "moto_taxi",
    fare_type: "estimate"
  });
  return FARE_RULES.moto_taxi.display(
    FARE_RULES.moto_taxi.amount(leg, ctx),
    leg,
    ctx
  );
}

/**
 * Main calculator that routes to the specific mode.
 * Existing quirks kept intentionally: walk legs and any leg with
 * fare_type === null are free before mode dispatch; unsupported modes are
 * free too.
 *
 * @param {import('./types.js').TransitLeg} leg
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @param {import('./types.js').RoutingOptions} [options] Fare preferences.
 * @returns {import('./types.js').FareResult}
 */
export function calculateLegFare(leg, isDiscounted = false, options = {}) {
  if (leg.mode === "walk" || leg.fare_type === null) {
    return { fare: 0, isRange: false, text: "Free" };
  }
  const rule = ruleFor(leg.mode);
  if (rule === undefined) {
    return { fare: 0, isRange: false, text: "Free" };
  }
  const ctx = fareContext(isDiscounted, options);
  return rule.display(rule.amount(leg, ctx), leg, ctx);
}

/**
 * Numeric-only counterpart of calculateLegFare for the cost path: the
 * canonical fare (minimum for ranged fares), no display text or result-object
 * allocation. Same FARE_RULES dispatch and guard as calculateLegFare, so the
 * two cannot drift; existing quirks preserved (see calculateLegFare).
 *
 * @param {import('./types.js').TransitLeg} leg
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @param {import('./types.js').RoutingOptions} [options] Fare preferences.
 * @returns {number}
 */
export function calcLegFareAmount(leg, isDiscounted = false, options = {}) {
  if (leg.mode === "walk" || leg.fare_type === null) {
    return 0;
  }
  const rule = ruleFor(leg.mode);
  if (rule === undefined) {
    return 0;
  }
  return rule.amount(leg, fareContext(isDiscounted, options));
}
