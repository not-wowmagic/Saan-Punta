/**
 * Fare calculation utilities for Saan Punta (reflecting current rates and guidelines)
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
 * Base fare at or below `baseKm`, plus the per-km rate beyond it, with the
 * optional 20% concessionary discount. Shared by jeepney and bus classes.
 *
 * @param {{baseFare: number, baseKm: number, excessRate: number}} rate
 * @param {number} distanceKm
 * @param {boolean} isDiscounted
 * @returns {number} Rounded to 2 decimal places.
 */
function excessFare(rate, distanceKm, isDiscounted) {
  let fare = rate.baseFare;
  if (distanceKm > rate.baseKm) {
    fare += (distanceKm - rate.baseKm) * rate.excessRate;
  }
  if (isDiscounted) {
    fare = fare * 0.8; // 20% discount
  }
  return Math.round(fare * 100) / 100;
}

const TRADITIONAL_JEEP = { baseFare: 14.0, baseKm: 4.0, excessRate: 2.0 };
const MODERN_JEEP = { baseFare: 17.0, baseKm: 4.0, excessRate: 2.4 };
const AIRCON_BUS = { baseFare: 18.0, baseKm: 5.0, excessRate: 2.98 };
const ORDINARY_BUS = { baseFare: 15.0, baseKm: 5.0, excessRate: 2.49 };

/**
 * Shared / Regular tricycle: ₱10 base for the first km + ₱2.50 per excess km.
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
 * MoveIt/Angkas range: ₱50 + ₱10/km to ₱80 + ₱15/km, whole pesos.
 *
 * @param {number} distanceKm
 * @returns {{minFare: number, maxFare: number}}
 */
function moveItAngkasRange(distanceKm) {
  return {
    minFare: Math.round(50 + distanceKm * 10),
    maxFare: Math.round(80 + distanceKm * 15)
  };
}

/**
 * Train (LRT-1): ₱16.25 boarding + ₱1.47/km. SVC rounds to the nearest ₱1 and
 * clamps to [19, 52]; SJT rounds to the nearest ₱5 and clamps to [20, 55].
 * The 20% discount applies after tier rounding/clamping.
 *
 * @param {number} distanceKm
 * @param {'svc'|'sjt'} trainPreference
 * @param {boolean} isDiscounted
 * @returns {number}
 */
function trainAmount(distanceKm, trainPreference, isDiscounted) {
  const boardingFee = 16.25;
  const distanceRate = 1.47;
  const rawFare = boardingFee + distanceKm * distanceRate;
  let fare;
  if (trainPreference === "sjt") {
    fare = Math.round(rawFare / 5) * 5;
    if (fare < 20) fare = 20;
    if (fare > 55) fare = 55;
  } else {
    fare = Math.round(rawFare);
    if (fare < 19) fare = 19;
    if (fare > 52) fare = 52;
  }
  if (isDiscounted) {
    fare = fare * 0.8;
  }
  return Math.round(fare * 100) / 100;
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
    display: (amount, leg, ctx) =>
      ctx.tricycleMode === "special"
        ? {
            fare: amount,
            isRange: false,
            text: `₱${amount.toFixed(2)} (Special Solo)`,
            note: "negotiated flat rate"
          }
        : {
            fare: amount,
            isRange: false,
            text: `₱${amount.toFixed(2)} (Shared)`,
            note: "shared passenger rate"
          }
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
    amount: (leg) => {
      const flagdown = 45.0;
      const ratePerKm = 13.5;
      return Math.round((flagdown + leg.distance_km * ratePerKm) * 100) / 100;
    },
    display: (amount) => ({
      ...simpleFareText(amount),
      note: "regulated but variable by traffic"
    })
  },
  train: {
    amount: (leg, ctx) => trainAmount(leg.distance_km, ctx.trainPreference, ctx.isDiscounted),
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
        note: "rough estimate, not sourced from any official rate"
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
 * Formula: ₱14.00 for the first 4km, ₱2.00 per km thereafter.
 * 20% discount applies to student/senior/PWD.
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
 * Formula: ₱17.00 for the first 4km, ₱2.40 per km thereafter.
 * 20% discount applies to student/senior/PWD.
 *
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {import('./types.js').FareResult}
 */
export function calcModernJeep(distanceKm, isDiscounted = false) {
  return simpleFareText(excessFare(MODERN_JEEP, distanceKm, isDiscounted === true));
}

/**
 * Calculates tricycle fare.
 * Tricycles have both:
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
 * 20% discount applies to student/senior/PWD.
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
 * Calculates taxi fare.
 * Formula: ₱45 flagdown rate + ₱13.50 per km.
 * No discounts apply. Flagged as "regulated but variable by traffic".
 *
 * @param {number} distanceKm Leg distance in kilometers.
 * @returns {import('./types.js').FareResult}
 */
export function calcTaxi(distanceKm) {
  const ctx = fareContext(false, {});
  const leg = /** @type {import('./types.js').TransitLeg} */ ({
    distance_km: distanceKm,
    mode: "taxi",
    fare_type: "taxi"
  });
  return FARE_RULES.taxi.display(FARE_RULES.taxi.amount(leg, ctx), leg, ctx);
}

/**
 * Calculates train fare (LRT-1).
 * Boarding fee: ₱16.25, Distance rate: ₱1.47/km.
 * SVC (Beep): Boarding + (Dist * 1.47) rounded to nearest ₱1. Min 19, Max 52.
 * SJT (Single Ticket): Boarding + (Dist * 1.47) rounded to nearest ₱5. Min 20, Max 55.
 * 20% discount applies to student/senior/PWD on the computed ticket rate.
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
 * Calculates MoveIt/Angkas fare (motorcycle taxi).
 * Surge pricing means there is no fixed formula, and showing a single number is misleading.
 * We calculate and store ONLY as a wide estimate range (min-max).
 * No discounts apply. Labeled as "rough estimate, not sourced from any official rate".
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
