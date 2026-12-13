/**
 * Named routing profiles for Saan Punta.
 *
 * Each profile is a plain weight configuration consumed by calculateEdgeCost
 * and the Dijkstra engine — routing policy stays data-driven with no
 * hard-coded condition chains in the algorithms themselves.
 *
 * MODE_SPEED_KMH holds rough Metro-Manila city-planning averages used only to
 * convert distance into an ETA weight component. They are tunable policy
 * defaults, NOT surveyed transport data: fares, routes, and schedules in
 * routes.json are untouched by anything in this module.
 */

/** Average speeds (km/h) feeding the ETA term of the edge-cost formula. */
export const MODE_SPEED_KMH = {
  jeepney: 15,
  bus: 18,
  train: 30,
  taxi: 22,
  moto_taxi: 25,
  tricycle: 12,
  walk: 4.5
};

/** @type {Readonly<Record<import('./types.js').RoutingProfileId, import('./types.js').RoutingProfile>>} */
export const ROUTING_PROFILES = {
  recommended: {
    id: 'recommended',
    label: 'Recommended',
    weights: { fareWeight: 1.0, timeValuePerMinute: 0.5, walkPenaltyPerKm: 4, transferPenalty: 6, stepPenalty: 0 }
  },
  pinakamura: {
    id: 'pinakamura',
    label: 'Pinakamura',
    weights: { fareWeight: 1.0, timeValuePerMinute: 0, walkPenaltyPerKm: 0, transferPenalty: 0, stepPenalty: 0 }
  },
  pinakamabilis: {
    id: 'pinakamabilis',
    label: 'Pinakamabilis',
    weights: { fareWeight: 0.05, timeValuePerMinute: 10, walkPenaltyPerKm: 8, transferPenalty: 2, stepPenalty: 0 }
  },
  'kaunting-sakay': {
    id: 'kaunting-sakay',
    label: 'Kaunting Sakay',
    weights: { fareWeight: 0.6, timeValuePerMinute: 0.25, walkPenaltyPerKm: 3, transferPenalty: 30, stepPenalty: 0 }
  },
  'kaunting-lakad': {
    id: 'kaunting-lakad',
    label: 'Kaunting Lakad',
    weights: { fareWeight: 0.5, timeValuePerMinute: 0.25, walkPenaltyPerKm: 60, transferPenalty: 3, stepPenalty: 0 }
  },
  pinakamadali: {
    id: 'pinakamadali',
    label: 'Pinakamadali',
    weights: { fareWeight: 1.0, timeValuePerMinute: 0, walkPenaltyPerKm: 0, transferPenalty: 0, stepPenalty: 100 }
  },
  'no-taxi-no-moto-taxi': {
    id: 'no-taxi-no-moto-taxi',
    label: 'No Taxi / No Moto-Taxi',
    weights: { fareWeight: 1.0, timeValuePerMinute: 0.5, walkPenaltyPerKm: 4, transferPenalty: 6, stepPenalty: 0 },
    excludedModes: ['taxi', 'moto_taxi']
  }
};

/** @type {import('./types.js').RoutingProfileId} */
export const DEFAULT_PROFILE_ID = 'recommended';

/**
 * Every transport mode the engine can traverse, in dataset order. Derived
 * from MODE_SPEED_KMH so a future mode cannot be addable to the UI but
 * unknown to validation.
 *
 * @type {readonly import('./types.js').TransportMode[]}
 */
export const ALL_MODES = Object.freeze(
  /** @type {import('./types.js').TransportMode[]} */ (Object.keys(MODE_SPEED_KMH))
);

/**
 * Effective hard mode exclusion for one search: the union of the active
 * profile's exclusions and the caller's additive `options.excludedModes`.
 * Absent/null/empty options change nothing, so legacy callers are
 * byte-identical. Unknown entries are programmer errors and throw, matching
 * the engine's profile/algorithm/ceiling validation convention; the UI only
 * ever sends the known mode list.
 *
 * @param {import('./types.js').RoutingOptions} [options]
 * @param {import('./types.js').RoutingProfile} [profile] Already-resolved profile.
 * @returns {Set<string>}
 * @throws {RangeError} When excludedModes is not an array of known modes.
 */
export function resolveExcludedModes(options = {}, profile = undefined) {
  const excluded = new Set(profile?.excludedModes ?? []);
  const configured = options.excludedModes;
  if (configured === undefined || configured === null) {
    return excluded;
  }
  if (!Array.isArray(configured)) {
    throw new RangeError(`Invalid excludedModes: ${configured}`);
  }
  for (const mode of configured) {
    if (!ALL_MODES.includes(mode)) {
      throw new RangeError(`Unknown excluded mode: ${mode}`);
    }
    excluded.add(mode);
  }
  return excluded;
}

/**
 * Normalizes an untrusted mode list (persisted prefs, share URL) to known
 * modes only, de-duplicated and in canonical dataset order. Unknown entries
 * are dropped rather than thrown: untrusted storage/URL data must never
 * crash a load, while direct engine callers keep the RangeError contract.
 *
 * @param {unknown} value
 * @returns {import('./types.js').TransportMode[]}
 */
export function sanitizeModeList(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  const provided = new Set(value);
  return ALL_MODES.filter((mode) => provided.has(mode));
}

/**
 * True when the union of the profile's exclusions and the user's list leaves
 * no traversable mode. Derived here (next to ALL_MODES) so the UI cannot
 * re-implement the subset invariant with a length comparison.
 *
 * @param {import('./types.js').TransportMode[]|undefined} excludedModes
 * @param {import('./types.js').RoutingProfile} [profile]
 * @returns {boolean}
 */
export function areAllModesExcluded(excludedModes, profile = undefined) {
  const effective = new Set([...(profile?.excludedModes ?? []), ...sanitizeModeList(excludedModes)]);
  return ALL_MODES.every((mode) => effective.has(mode));
}
/** @type {ReadonlyArray<{id: import('./types.js').RoutingProfileId, label: string}>} */
export const PROFILE_LIST = Object.values(ROUTING_PROFILES).map(({ id, label }) => ({
  id: /** @type {import('./types.js').RoutingProfileId} */ (id),
  label
}));

/** @type {import('./types.js').RoutingProfile} */
const PURE_FARE_PROFILE = {
  id: 'legacy-pure-fare',
  label: 'Pure Fare',
  weights: { fareWeight: 1.0, timeValuePerMinute: 0, walkPenaltyPerKm: 0, transferPenalty: 0, stepPenalty: 0 }
};

/**
 * Resolves a profile id to its configuration. A missing id uses the private
 * pure-fare profile so library callers keep the exact legacy ranking.
 *
 * @param {import('./types.js').RoutingProfileId|undefined} [profileId]
 * @returns {import('./types.js').RoutingProfile}
 * @throws {RangeError} When profileId is not a known routing profile.
 */
export function resolveProfile(profileId) {
  if (profileId === undefined) {
    return PURE_FARE_PROFILE;
  }
  const profile = ROUTING_PROFILES[profileId];
  if (profile === undefined) {
    throw new RangeError(`Unknown routing profile: ${profileId}`);
  }
  return profile;
}
