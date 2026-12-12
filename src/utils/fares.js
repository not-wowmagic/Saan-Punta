/**
 * Fare calculation utilities for Saan Punta (reflecting current rates and guidelines)
 *
 * Each mode has a numeric-only amount helper (no display text, no object
 * allocation beyond the number) plus its display wrapper. The hot cost path
 * uses calcLegFareAmount; calculateLegFare keeps the exact legacy
 * {fare, isRange, text, note?} shape for processPath and tests.
 */

/**
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {number}
 */
function traditionalJeepAmount(distanceKm, isDiscounted = false) {
  let fare = 14.0;
  if (distanceKm > 4.0) {
    fare += (distanceKm - 4.0) * 2.0;
  }
  if (isDiscounted) {
    fare *= 0.8;
  }
  return Math.round(fare * 100) / 100;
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
  const fare = traditionalJeepAmount(distanceKm, isDiscounted);
  return {
    fare,
    isRange: false,
    text: `₱${fare.toFixed(2)}`
  };
}

/**
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {number}
 */
function modernJeepAmount(distanceKm, isDiscounted = false) {
  let fare = 17.0;
  if (distanceKm > 4.0) {
    fare += (distanceKm - 4.0) * 2.4;
  }
  if (isDiscounted) {
    fare *= 0.8;
  }
  return Math.round(fare * 100) / 100;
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
  const fare = modernJeepAmount(distanceKm, isDiscounted);
  return {
    fare,
    isRange: false,
    text: `₱${fare.toFixed(2)}`
  };
}

/**
 * @param {import('./types.js').TransitLeg} leg
 * @param {'shared'|'special'} [tricycleMode]
 * @returns {number}
 */
function tricycleAmount(leg, tricycleMode = 'shared') {
  if (tricycleMode === 'special') {
    return leg.flat_fare || 50.0 + Math.max(0, leg.distance_km - 2) * 15.0;
  }
  let fare = 10.0;
  if (leg.distance_km > 1.0) {
    fare += (leg.distance_km - 1.0) * 2.5;
  }
  return Math.round(fare * 100) / 100;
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
export function calcTricycle(leg, tricycleMode = 'shared') {
  const fare = tricycleAmount(leg, tricycleMode);
  if (tricycleMode === 'special') {
    return {
      fare,
      isRange: false,
      text: `₱${fare.toFixed(2)} (Special Solo)`,
      note: 'negotiated flat rate'
    };
  }
  return {
    fare,
    isRange: false,
    text: `₱${fare.toFixed(2)} (Shared)`,
    note: 'shared passenger rate'
  };
}

/**
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {'aircon'|'ordinary'} [busPreference]
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {number}
 */
function busAmount(distanceKm, busPreference = 'aircon', isDiscounted = false) {
  let baseFare = 18.0;
  let excessRate = 2.98;
  if (busPreference === 'ordinary') {
    baseFare = 15.0;
    excessRate = 2.49;
  }
  let fare = baseFare;
  if (distanceKm > 5.0) {
    fare += (distanceKm - 5.0) * excessRate;
  }
  if (isDiscounted) {
    fare *= 0.8;
  }
  return Math.round(fare * 100) / 100;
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
export function calcBus(distanceKm, busPreference = 'aircon', isDiscounted = false) {
  const fare = busAmount(distanceKm, busPreference, isDiscounted);
  return {
    fare,
    isRange: false,
    text: `₱${fare.toFixed(2)} (${busPreference === 'aircon' ? 'Aircon' : 'Ordinary'})`
  };
}

/**
 * @param {number} distanceKm Leg distance in kilometers.
 * @returns {number}
 */
function taxiAmount(distanceKm) {
  return Math.round((45.0 + distanceKm * 13.5) * 100) / 100;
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
  const fare = taxiAmount(distanceKm);
  return {
    fare,
    isRange: false,
    text: `₱${fare.toFixed(2)}`,
    note: 'regulated but variable by traffic'
  };
}

/**
 * @param {number} distanceKm Leg distance in kilometers.
 * @param {'svc'|'sjt'} [trainPreference]
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @returns {number}
 */
function trainAmount(distanceKm, trainPreference = 'svc', isDiscounted = false) {
  const rawFare = 16.25 + distanceKm * 1.47;
  let fare;
  if (trainPreference === 'sjt') {
    fare = Math.round(rawFare / 5) * 5;
    if (fare < 20) fare = 20;
    if (fare > 55) fare = 55;
  } else {
    fare = Math.round(rawFare);
    if (fare < 19) fare = 19;
    if (fare > 52) fare = 52;
  }
  if (isDiscounted) {
    fare *= 0.8;
  }
  return Math.round(fare * 100) / 100;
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
export function calcTrain(distanceKm, trainPreference = 'svc', isDiscounted = false) {
  const fare = trainAmount(distanceKm, trainPreference, isDiscounted);
  return {
    fare,
    isRange: false,
    text: `₱${fare.toFixed(2)} (${trainPreference === 'sjt' ? 'Single Ticket' : 'SVC/Beep'})`
  };
}

/**
 * @param {number} distanceKm Leg distance in kilometers.
 * @returns {number} Minimum of the estimate range (the sorting fare).
 */
function moveItAngkasAmount(distanceKm) {
  return Math.round(50 + distanceKm * 10);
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
  const minFare = moveItAngkasAmount(distanceKm);
  const maxFare = Math.round(80 + distanceKm * 15);

  return {
    minFare,
    maxFare,
    fare: minFare, // use minimum for sorting/comparison purposes
    isRange: true,
    text: `₱${minFare} - ₱${maxFare}`,
    note: 'rough estimate, not sourced from any official rate'
  };
}

/**
 * Main calculator that routes to the specific mode.
 *
 * @param {import('./types.js').TransitLeg} leg
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @param {import('./types.js').RoutingOptions} [options] Fare preferences.
 * @returns {import('./types.js').FareResult}
 */
export function calculateLegFare(leg, isDiscounted = false, options = {}) {
  const {
    tricycleMode = 'shared',
    busPreference = 'aircon',
    trainPreference = 'svc'
  } = options;

  if (leg.mode === 'walk' || leg.fare_type === null) {
    return { fare: 0, isRange: false, text: 'Free' };
  }

  switch (leg.mode) {
    case 'jeepney':
      if (leg.fare_type === 'traditional') {
        return calcTraditionalJeep(leg.distance_km, isDiscounted);
      } else {
        return calcModernJeep(leg.distance_km, isDiscounted);
      }
    case 'tricycle':
      return calcTricycle(leg, tricycleMode);
    case 'bus':
      return calcBus(leg.distance_km, busPreference, isDiscounted);
    case 'taxi':
      return calcTaxi(leg.distance_km);
    case 'train':
      return calcTrain(leg.distance_km, trainPreference, isDiscounted);
    case 'moto_taxi':
      return calcMoveItAngkas(leg.distance_km);
    default:
      return { fare: 0, isRange: false, text: 'Free' };
  }
}

/**
 * Numeric-only counterpart of calculateLegFare: the canonical fare (minimum
 * for ranged fares) with no display text or result-object allocation.
 * Bit-identical to calculateLegFare(leg, ...).fare by construction (same
 * amount helpers). Frozen quirks preserved: walk / fare_type null = free,
 * unknown jeepney fare_type = modern, tricycle flat_fare 0 = estimate.
 *
 * @param {import('./types.js').TransitLeg} leg
 * @param {boolean} [isDiscounted] Concessionary discount eligibility.
 * @param {import('./types.js').RoutingOptions} [options] Fare preferences.
 * @returns {number}
 */
export function calcLegFareAmount(leg, isDiscounted = false, options = {}) {
  const {
    tricycleMode = 'shared',
    busPreference = 'aircon',
    trainPreference = 'svc'
  } = options;

  if (leg.mode === 'walk' || leg.fare_type === null) {
    return 0;
  }

  switch (leg.mode) {
    case 'jeepney':
      return leg.fare_type === 'traditional'
        ? traditionalJeepAmount(leg.distance_km, isDiscounted)
        : modernJeepAmount(leg.distance_km, isDiscounted);
    case 'tricycle':
      return tricycleAmount(leg, tricycleMode);
    case 'bus':
      return busAmount(leg.distance_km, busPreference, isDiscounted);
    case 'taxi':
      return taxiAmount(leg.distance_km);
    case 'train':
      return trainAmount(leg.distance_km, trainPreference, isDiscounted);
    case 'moto_taxi':
      return moveItAngkasAmount(leg.distance_km);
    default:
      return 0;
  }
}
