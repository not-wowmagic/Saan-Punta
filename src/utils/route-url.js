/**
 * Shareable route URLs: pure encode/decode of the search inputs that make up
 * a deep link. No DOM dependency (URLSearchParams/URL only), so this is
 * fully unit-testable.
 *
 * Query params (short names, matching URL convention):
 *   from=<nodeId>  to=<nodeId>  profile=<profileId>  discount=1|0
 *
 * Precedence (enforced by the caller in App.jsx): a valid URL param wins
 * over persisted preferences; invalid/unknown/malformed params are omitted
 * by the decoder and fall through to the next source. Empty/unset inputs
 * are omitted from encoded links.
 */
import { ROUTING_PROFILES } from './profiles';

/** @type {Readonly<{from: string, to: string, profile: string, discount: string}>} */
export const ROUTE_URL_PARAMS = {
  from: 'from',
  to: 'to',
  profile: 'profile',
  discount: 'discount'
};

/**
 * The shareable subset of search inputs.
 *
 * @typedef {Object} ShareableRouteParams
 * @property {string} [startNode] Origin node id.
 * @property {string} [destinationNode] Destination node id.
 * @property {import('./types.js').RoutingProfileId} [profileId] Routing profile id.
 * @property {boolean} [isDiscounted] Concessionary discount toggle.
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
  return decoded;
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
