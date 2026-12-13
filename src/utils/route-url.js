/**
 * Shareable route URLs: pure encode/decode of the search inputs that make up
 * a deep link. No DOM dependency (URLSearchParams/URL only), so this is
 * fully unit-testable.
 *
 * Query params (short names, matching URL convention):
 *   from=<nodeId>  to=<nodeId>  profile=<profileId>  discount=1|0
 *   budget=<pesos>  walk=<km>  (PR-12 fare/walk ceilings)
 *   tricycle=shared|special  bus=aircon|ordinary  train=svc|sjt
 *   exclude=<mode,mode>  route=<route signature>  (PR-12 slices 5-9)
 *
 * Precedence (enforced by the caller in App.jsx): a valid URL param wins
 * over persisted preferences; invalid/unknown/malformed params are omitted
 * by the decoder and fall through to the next source. Empty/unset inputs
 * are omitted from encoded links.
 */
import { ROUTING_PROFILES, sanitizeModeList } from './profiles';
import { MAX_FARE_CAP, MAX_WALK_CAP, normalizeCap, parseCapParam } from './caps';

/** @type {Readonly<{from: string, to: string, profile: string, discount: string}>} */
export const ROUTE_URL_PARAMS = {
  from: 'from',
  to: 'to',
  profile: 'profile',
  discount: 'discount'
};

/** Fare/walk ceiling params (PR-12 slice 2). */
/** @type {Readonly<{budget: string, walk: string}>} */
export const ROUTE_URL_CAP_PARAMS = {
  budget: 'budget',
  walk: 'walk'
};

/** Fare-preference params (PR-12 slice 5), short stable wire values. */
/** @type {Readonly<{tricycle: string, bus: string, train: string}>} */
export const ROUTE_URL_PREF_PARAMS = {
  tricycle: 'tricycle',
  bus: 'bus',
  train: 'train'
};

/** Selected-route param (PR-12 slice 7). */
/** @type {Readonly<{route: string}>} */
export const ROUTE_URL_SELECTION_PARAMS = {
  route: 'route'
};

/** User mode-exclusion param (PR-12 slice 9), comma-separated. */
/** @type {Readonly<{exclude: string}>} */
export const ROUTE_URL_MODE_PARAMS = {
  exclude: 'exclude'
};

/**
 * Every param this module encodes, in emission order. App's URL sync uses
 * this list so no param is ever forgotten or left stale in the address bar.
 *
 * @type {readonly string[]}
 */
export const ROUTE_URL_PARAM_NAMES = Object.freeze([
  ...Object.values(ROUTE_URL_PARAMS),
  ...Object.values(ROUTE_URL_CAP_PARAMS),
  ...Object.values(ROUTE_URL_PREF_PARAMS),
  ...Object.values(ROUTE_URL_MODE_PARAMS),
  ...Object.values(ROUTE_URL_SELECTION_PARAMS)
]);

/**
 * Param name → decoded field name. App uses this to drop address-bar values
 * the decoder rejected (e.g. `budget=banana`) instead of leaving a link that
 * claims state the app is not using.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const ROUTE_URL_FIELD_BY_PARAM = Object.freeze({
  [ROUTE_URL_PARAMS.from]: 'startNode',
  [ROUTE_URL_PARAMS.to]: 'destinationNode',
  [ROUTE_URL_PARAMS.profile]: 'profileId',
  [ROUTE_URL_PARAMS.discount]: 'isDiscounted',
  [ROUTE_URL_CAP_PARAMS.budget]: 'maxFare',
  [ROUTE_URL_CAP_PARAMS.walk]: 'maxWalkDistanceKm',
  [ROUTE_URL_PREF_PARAMS.tricycle]: 'tricycleMode',
  [ROUTE_URL_PREF_PARAMS.bus]: 'busPreference',
  [ROUTE_URL_PREF_PARAMS.train]: 'trainPreference',
  [ROUTE_URL_MODE_PARAMS.exclude]: 'excludedModes',
  [ROUTE_URL_SELECTION_PARAMS.route]: 'routeSignature'
});

/**
 * The shareable subset of search inputs.
 *
 * @typedef {Object} ShareableRouteParams
 * @property {string} [startNode] Origin node id.
 * @property {string} [destinationNode] Destination node id.
 * @property {import('./types.js').RoutingProfileId} [profileId] Routing profile id.
 * @property {boolean} [isDiscounted] Concessionary discount toggle.
 * @property {number} [maxFare] Positive total-fare cap in pesos.
 * @property {number} [maxWalkDistanceKm] Positive total-walk cap in km.
 * @property {'shared'|'special'} [tricycleMode] Non-default tricycle fare mode.
 * @property {'aircon'|'ordinary'} [busPreference] Non-default bus class.
 * @property {'svc'|'sjt'} [trainPreference] Non-default train ticket type.
 * @property {import('./types.js').TransportMode[]} [excludedModes] User-excluded modes.
 * @property {string} [routeSignature] Selected route identity (see routeSignature).
 */

/** @type {readonly import('./types.js').RoutingProfileId[]} */
const ALL_PROFILE_IDS = /** @type {readonly import('./types.js').RoutingProfileId[]} */ (
  Object.keys(ROUTING_PROFILES)
);

/**
 * Encodes shareable inputs into a query string (no leading '?'). Empty
 * origin/destination/profile are omitted; discount is emitted as `1` only
 * when true (absent means "not specified", which lets precedence fall
 * through to persisted preferences on decode).
 *
 * @param {ShareableRouteParams} params
 * @returns {string}
 */
export function encodeRouteParams(params) {
  const search = new URLSearchParams();
  if (params.startNode) {
    search.set(ROUTE_URL_PARAMS.from, params.startNode);
  }
  if (params.destinationNode) {
    search.set(ROUTE_URL_PARAMS.to, params.destinationNode);
  }
  if (params.profileId) {
    search.set(ROUTE_URL_PARAMS.profile, params.profileId);
  }
  if (params.isDiscounted === true) {
    search.set(ROUTE_URL_PARAMS.discount, '1');
  }
  const maxFare = normalizeCap(params.maxFare, MAX_FARE_CAP);
  if (maxFare !== undefined) {
    search.set(ROUTE_URL_CAP_PARAMS.budget, String(maxFare));
  }
  const maxWalk = normalizeCap(params.maxWalkDistanceKm, MAX_WALK_CAP);
  if (maxWalk !== undefined) {
    search.set(ROUTE_URL_CAP_PARAMS.walk, String(maxWalk));
  }
  if (params.tricycleMode === 'special') {
    search.set(ROUTE_URL_PREF_PARAMS.tricycle, 'special');
  }
  if (params.busPreference === 'ordinary') {
    search.set(ROUTE_URL_PREF_PARAMS.bus, 'ordinary');
  }
  if (params.trainPreference === 'sjt') {
    search.set(ROUTE_URL_PREF_PARAMS.train, 'sjt');
  }
  const excludedModes = sanitizeModeList(params.excludedModes);
  if (excludedModes.length > 0) {
    search.set(ROUTE_URL_MODE_PARAMS.exclude, excludedModes.join(','));
  }
  if (params.routeSignature) {
    search.set(ROUTE_URL_SELECTION_PARAMS.route, params.routeSignature);
  }
  return search.toString();
}

/**
 * Parses a discount param value. Only `1`/`true`/`0`/`false` are valid;
 * anything else is malformed and yields undefined (ignored).
 *
 * @param {string|null} value
 * @returns {boolean|undefined}
 */
function parseDiscount(value) {
  if (value === '1' || value === 'true') {
    return true;
  }
  if (value === '0' || value === 'false') {
    return false;
  }
  return undefined;
}

/**
 * Parses one closed-set enum param; unknown/absent values yield undefined.
 *
 * @param {string|null} value
 * @param {readonly string[]} allowed
 * @returns {string|undefined}
 */
function parseAllowed(value, allowed) {
  return value !== null && allowed.includes(value) ? value : undefined;
}

/**
 * Decodes a query string into the valid shareable fields present. Unknown
 * node ids (when a valid set is supplied), unknown profile ids, and
 * malformed discount values are omitted — never thrown, never half-applied
 * beyond the valid fields.
 *
 * @param {string|URLSearchParams|null|undefined} search Query string with or without leading '?', or URLSearchParams.
 * @param {{validNodeIds?: ReadonlySet<string>, validProfileIds?: readonly string[]}} [options]
 * @returns {ShareableRouteParams} Only the valid fields that were present.
 */
export function decodeRouteParams(search, options = {}) {
  /** @type {ShareableRouteParams} */
  const decoded = {};
  if (search === null || search === undefined) {
    return decoded;
  }
  const params =
    search instanceof URLSearchParams
      ? search
      : new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const validNodes = options.validNodeIds;
  const validProfiles = options.validProfileIds ?? ALL_PROFILE_IDS;

  const from = params.get(ROUTE_URL_PARAMS.from);
  if (from && (validNodes === undefined || validNodes.has(from))) {
    decoded.startNode = from;
  }
  const to = params.get(ROUTE_URL_PARAMS.to);
  if (to && (validNodes === undefined || validNodes.has(to))) {
    decoded.destinationNode = to;
  }
  const profile = params.get(ROUTE_URL_PARAMS.profile);
  if (profile && validProfiles.includes(profile)) {
    decoded.profileId = /** @type {import('./types.js').RoutingProfileId} */ (profile);
  }
  const discount = parseDiscount(params.get(ROUTE_URL_PARAMS.discount));
  if (discount !== undefined) {
    decoded.isDiscounted = discount;
  }
  const maxFare = parseCapParam(params.get(ROUTE_URL_CAP_PARAMS.budget), MAX_FARE_CAP);
  if (maxFare !== undefined) {
    decoded.maxFare = maxFare;
  }
  const maxWalkDistanceKm = parseCapParam(params.get(ROUTE_URL_CAP_PARAMS.walk), MAX_WALK_CAP);
  if (maxWalkDistanceKm !== undefined) {
    decoded.maxWalkDistanceKm = maxWalkDistanceKm;
  }
  const tricycleMode = parseAllowed(params.get(ROUTE_URL_PREF_PARAMS.tricycle), ['shared', 'special']);
  if (tricycleMode !== undefined) {
    decoded.tricycleMode = /** @type {'shared'|'special'} */ (tricycleMode);
  }
  const busPreference = parseAllowed(params.get(ROUTE_URL_PREF_PARAMS.bus), ['aircon', 'ordinary']);
  if (busPreference !== undefined) {
    decoded.busPreference = /** @type {'aircon'|'ordinary'} */ (busPreference);
  }
  const trainPreference = parseAllowed(params.get(ROUTE_URL_PREF_PARAMS.train), ['svc', 'sjt']);
  if (trainPreference !== undefined) {
    decoded.trainPreference = /** @type {'svc'|'sjt'} */ (trainPreference);
  }
  const excludeParam = params.get(ROUTE_URL_MODE_PARAMS.exclude);
  if (excludeParam !== null) {
    const excludedModes = sanitizeModeList(excludeParam.split(',').map((part) => part.trim()));
    if (excludedModes.length > 0) {
      decoded.excludedModes = excludedModes;
    }
  }
  const routeSignatureParam = params.get(ROUTE_URL_SELECTION_PARAMS.route);
  if (routeSignatureParam) {
    decoded.routeSignature = routeSignatureParam;
  }
  return decoded;
}

/**
 * Stable identity of one computed route: ordered leg ids plus a '^' marker
 * on reversed traversals (the same convention as the parity fixture
 * signatures). Chosen over the list index (DECISIONS.md, PR-12 slice 7):
 * the index is config-dependent (a cap, profile or dataset change reorders
 * results and silently points at a different route), while the signature
 * survives reloads and only fails to match when the route itself is gone.
 *
 * @param {import('./types.js').RouteResult} route
 * @returns {string}
 */
export function routeSignature(route) {
  return route.legs
    .map((step) => `${step.leg.id}${step.isReversed ? '^' : ''}`)
    .join(',');
}

/**
 * Index of the route whose signature matches, or -1 when the signature is
 * absent/unknown (caller keeps the default selection).
 *
 * @param {import('./types.js').RouteResult[]} routes
 * @param {string|undefined} signature
 * @returns {number}
 */
export function findRouteIndexBySignature(routes, signature) {
  if (!signature) {
    return -1;
  }
  return routes.findIndex((route) => routeSignature(route) === signature);
}

/**
 * Builds a shareable URL from a base URL and the current inputs. Any
 * existing query/hash on the base is replaced (the link encodes exactly the
 * given inputs).
 *
 * @param {string} baseUrl Absolute URL (typically origin + pathname).
 * @param {ShareableRouteParams} params
 * @returns {string}
 */
export function buildShareUrl(baseUrl, params) {
  const url = new URL(baseUrl);
  url.search = encodeRouteParams(params);
  url.hash = '';
  return url.toString();
}
