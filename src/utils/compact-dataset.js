/**
 * Compact tuple codec for the transit dataset.
 *
 * Source of truth stays `src/data/routes.json` (validated by
 * `npm run validate:data`). At build time the Vite plugin
 * (`vite.config.js`) emits this compact form as `dist/assets/dataset.json`;
 * the app fetches it lazily and expands it back here, so no dataset keys
 * or values are embedded in the JS bundle.
 *
 * Compact shape: `{ v: 1, nodes: [...], legs: [...] }` where each entry is
 * a tuple (field order):
 *   node: [id, name, lat, lng]
 *   leg:  [id, from, to, mode, route_name, distance_km, fare_type, notes,
 *          flat_fare, bidirectional]
 *
 * Presence is preserved exactly. JSON has no "absent" marker inside an
 * array, so absent slots use sentinels outside each field's valid domain:
 *   - route_name / fare_type: absent -> `false` (valid values are
 *     string|null, and an explicit null keeps its "free/unset" meaning)
 *   - notes / flat_fare / bidirectional: absent -> `null` (valid values
 *     are string / number / boolean respectively, so e.g. `flat_fare: 0`
 *     and `bidirectional: false` stay distinct from absent; the dataset
 *     validator only ever emits `bidirectional: false`, but the codec
 *     preserves `true` if present)
 * Trailing absent slots among the last three leg fields are trimmed;
 * the decoder treats a missing index as absent. `_comment` is dropped
 * from the shipped asset (source-only documentation) and is not
 * reconstructed by the decoder. The decoder validates every slot's
 * type/domain and throws TypeError on a corrupt/stale payload instead
 * of routing on bad data.
 */

/** Built asset path relative to the app base (dist/assets/dataset.json, fetched as `${BASE_URL}assets/dataset.json`). */
export const DATASET_ASSET_PATH = 'assets/dataset.json';

/**
 * @param {{nodes: import('./types.js').TransitNode[], legs: import('./types.js').TransitLeg[]}} source
 * @returns {{v: 1, nodes: Array<[string, string, number, number]>, legs: Array<Array<string | number | boolean | null>>}}
 */
export function compactDataset(source) {
  return {
    v: 1,
    nodes: source.nodes.map((node) => [node.id, node.name, node.lat, node.lng]),
    legs: source.legs.map((leg) => {
      /** @type {Array<string | number | boolean | null>} */
      const tuple = [
        leg.id,
        leg.from,
        leg.to,
        leg.mode,
        'route_name' in leg ? (leg.route_name ?? null) : false,
        leg.distance_km,
        'fare_type' in leg ? (leg.fare_type ?? null) : false,
        leg.notes ?? null,
        leg.flat_fare ?? null,
        leg.bidirectional ?? null
      ];
      while (tuple.length > 7 && tuple[tuple.length - 1] === null) {
        tuple.pop();
      }
      return tuple;
    })
  };
}

/**
 * Expands a compact dataset back into `{ nodes, legs }` deep-equal to the
 * source objects (minus the source-only `_comment`). Throws TypeError on
 * a malformed payload so a bad/stale asset fails loudly instead of
 * routing on corrupt data.
 *
 * @param {unknown} compact Parsed compact-dataset JSON.
 * @returns {{nodes: import('./types.js').TransitNode[], legs: import('./types.js').TransitLeg[]}}
 */
export function expandDataset(compact) {
  if (compact === null || typeof compact !== 'object') {
    throw new TypeError('expandDataset: payload is not an object');
  }
  const { v, nodes, legs } = /** @type {{v?: unknown, nodes?: unknown, legs?: unknown}} */ (compact);
  if (v !== 1 || !Array.isArray(nodes) || !Array.isArray(legs)) {
    throw new TypeError('expandDataset: malformed compact dataset (expected {v: 1, nodes[], legs[]})');
  }
  return {
    nodes: nodes.map((tuple) => {
      if (!Array.isArray(tuple) || tuple.length !== 4) {
        throw new TypeError('expandDataset: malformed node tuple');
      }
      const [id, name, lat, lng] = tuple;
      if (typeof id !== 'string' || typeof name !== 'string' || typeof lat !== 'number' || typeof lng !== 'number') {
        throw new TypeError('expandDataset: malformed node tuple field types');
      }
      return { id, name, lat, lng };
    }),
    legs: legs.map((tuple) => {
      if (!Array.isArray(tuple) || tuple.length < 7 || tuple.length > 10) {
        throw new TypeError('expandDataset: malformed leg tuple');
      }
      const [id, from, to, mode, routeName, distanceKm, fareType, notes, flatFare, bidirectional] = tuple;
      if (
        typeof id !== 'string' ||
        typeof from !== 'string' ||
        typeof to !== 'string' ||
        typeof mode !== 'string' ||
        !(routeName === null || routeName === false || typeof routeName === 'string') ||
        typeof distanceKm !== 'number' ||
        !(fareType === null || fareType === false || typeof fareType === 'string') ||
        (notes !== undefined && notes !== null && typeof notes !== 'string') ||
        (flatFare !== undefined && flatFare !== null && typeof flatFare !== 'number') ||
        (bidirectional !== undefined && bidirectional !== null && typeof bidirectional !== 'boolean')
      ) {
        throw new TypeError('expandDataset: malformed leg tuple field types');
      }
      /** @type {import('./types.js').TransitLeg} */
      const leg = {
        id,
        from,
        to,
        mode: /** @type {import('./types.js').TransportMode} */ (mode),
        distance_km: distanceKm
      };
      if (routeName !== false) {
        leg.route_name = /** @type {string | null} */ (routeName);
      }
      if (fareType !== false) {
        leg.fare_type = /** @type {import('./types.js').FareType | null} */ (fareType);
      }
      if (typeof notes === 'string') {
        leg.notes = notes;
      }
      if (typeof flatFare === 'number') {
        leg.flat_fare = flatFare;
      }
      if (typeof bidirectional === 'boolean') {
        leg.bidirectional = bidirectional;
      }
      return leg;
    })
  };
}
