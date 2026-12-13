// Road-trace cache (PR-09 slices 4-6).
//
// Module-level Map of legKey -> [lat, lng][] persisted through the
// persistence layer under one localStorage key. Writes are debounced:
// a route fetch settles many legs at once, so persistence happens once
// per settled set, not once per segment. flush() writes immediately
// and is called on component teardown so no settled write is lost.
//
// Slice 4 ships the debounced writer over the existing payload shape
// (bare entries array, 200-entry cap); slice 5 adds the byte cap and
// LRU touch order; slice 6 (below) versions the payload as
// {version: 2, entries} and keys entries by legKey+direction.
import { readStorageValue, writeStorageValue } from './persistence.js';
import { logger } from './logger.js';

/** @type {string} */
export const TRACE_CACHE_STORAGE_KEY = 'saan_punta_road_coords_cache';
/** @type {number} */
export const MAX_TRACE_ENTRIES = 200;
// ponytail: 256 KiB serialized cap. Typical entry is ~0.5-2 KB of
// coordinates, so the 200-entry cap binds first; the byte cap only
// bites on pathologically long geometries. 256 KiB stays far below
// the ~5 MB localStorage quota shared with prefs/recents (both tiny).
/** @type {number} */
export const MAX_TRACE_BYTES = 262144;
/** @type {number} */
export const TRACE_CACHE_DEBOUNCE_MS = 300;
/** @type {number} */
export const TRACE_CACHE_SCHEMA_VERSION = 2;

/**
 * Stable directional cache key for one route step: leg id + traversal
 * direction + resolved from/to order. Forward and reverse traversals
 * of the same leg are distinct entries (their geometries run opposite
 * ways), and the same step always derives the same key.
 *
 * @param {{leg: {id: string, from: string, to: string}, fromNode: string, toNode: string}} step
 * @returns {string}
 */
export function legCacheKey(step) {
  const direction = step.fromNode === step.leg.from && step.toNode === step.leg.to ? 'fwd' : 'rev';
  return `${step.leg.id}|${direction}|${step.fromNode}|${step.toNode}`;
}

/**
 * Stored coords are `[lat, lng]` pairs; require at least 2 points with
 * finite in-range values (same sanity bar as the OSRM helper), so
 * corrupt persisted geometry is dropped and refetched.
 *
 * @param {unknown} value
 * @returns {value is [number, number][]}
 */
function isCoords(value) {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    value.every(
      (pair) =>
        Array.isArray(pair) &&
        pair.length >= 2 &&
        typeof pair[0] === 'number' &&
        typeof pair[1] === 'number' &&
        Number.isFinite(pair[0]) &&
        Number.isFinite(pair[1]) &&
        pair[0] >= -90 && pair[0] <= 90 &&
        pair[1] >= -180 && pair[1] <= 180
    )
  );
}

/**
 * Serialized size of one `[key, coords]` entry (the eviction unit).
 *
 * @param {string} key
 * @param {[number, number][]} coords
 * @returns {number}
 */
function entryBytes(key, coords) {
  return JSON.stringify([key, coords]).length;
}

/**
 * @param {Object} [options]
 * @param {import('./persistence.js').StorageLike} [options.storage]
 *   Injectable storage for tests; all access still goes through the
 *   persistence layer's never-throw helpers.
 * @param {number} [options.debounceMs]
 * @param {number} [options.maxEntries]
 * @param {number} [options.maxBytes]
 */
export function createTraceCache(options = {}) {
  const {
    storage = undefined,
    debounceMs = TRACE_CACHE_DEBOUNCE_MS,
    maxEntries = MAX_TRACE_ENTRIES,
    maxBytes = MAX_TRACE_BYTES
  } = options;
  /** @type {Map<string, [number, number][]>} */
  const entries = new Map();
  /** @type {number} Sum of entryBytes over the map (LRU order = Map order). */
  let totalBytes = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** @type {boolean} True when in-memory entries differ from persisted ones. */
  let dirty = false;

  /** Evicts least-recently-used entries (Map head) until both caps hold. */
  function evictOverflow() {
    while (entries.size > 0 && (entries.size > maxEntries || totalBytes > maxBytes)) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      totalBytes -= entryBytes(oldest, entries.get(oldest) ?? []);
      entries.delete(oldest);
    }
  }

  // persistence.js owns ALL localStorage access (never-throw helpers),
  // including for injected test storage.
  const readRaw = () => readStorageValue(TRACE_CACHE_STORAGE_KEY, storage);
  const writeRaw = (/** @type {string} */ value) => {
    if (!writeStorageValue(TRACE_CACHE_STORAGE_KEY, value, storage)) {
      logger.warn('Failed to save road coords cache to localStorage');
    }
  };

  try {
    const raw = readRaw();
    if (raw !== null) {
      const parsed = /** @type {unknown} */ (JSON.parse(raw));
      // Schema v2 only. Anything else (the pre-PR-09 bare-array format
      // included) is invalidated cleanly rather than mis-keyed under
      // the new legKey+direction scheme; OSRM refetch recovers entries.
      const list =
        parsed !== null &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        /** @type {{version?: unknown}} */ (parsed).version === TRACE_CACHE_SCHEMA_VERSION &&
        Array.isArray(/** @type {{entries?: unknown}} */ (parsed).entries)
          ? /** @type {{entries: unknown[]}} */ (parsed).entries
          : null;
      if (list === null) {
        logger.warn('Invalidating outdated road coords cache (schema change)');
      } else {
        for (const entry of list) {
          if (Array.isArray(entry) && typeof entry[0] === 'string' && isCoords(entry[1])) {
            const previous = entries.get(entry[0]);
            if (previous) totalBytes -= entryBytes(entry[0], previous);
            entries.delete(entry[0]);
            entries.set(entry[0], entry[1]);
            totalBytes += entryBytes(entry[0], entry[1]);
          }
        }
        evictOverflow();
      }
    }
  } catch (error) {
    logger.warn('Failed to load road coords cache from localStorage', error);
    entries.clear();
    totalBytes = 0;
  }

  function flush() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    // Teardown flushes run on every route change; without changes
    // since the last write there is nothing to persist.
    if (!dirty) {
      return;
    }
    dirty = false;
    writeRaw(
      JSON.stringify({ version: TRACE_CACHE_SCHEMA_VERSION, entries: Array.from(entries.entries()) })
    );
  }

  function scheduleSave() {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, debounceMs);
  }

  return {
    /**
     * Reads and touches: a hit becomes most-recently-used, so repeated
     * reads protect an entry from eviction.
     *
     * @param {string} key
     * @returns {[number, number][] | undefined}
     */
    get(key) {
      const coords = entries.get(key);
      if (coords !== undefined) {
        entries.delete(key);
        entries.set(key, coords);
      }
      return coords;
    },
    /**
     * @param {string} key
     * @param {[number, number][]} coords
     */
    set(key, coords) {
      const bytes = entryBytes(key, coords);
      // One entry larger than the whole budget is never retained; it
      // also must not flush out healthy entries first.
      if (bytes > maxBytes) {
        return;
      }
      const previous = entries.get(key);
      if (previous) totalBytes -= entryBytes(key, previous);
      entries.delete(key);
      entries.set(key, coords);
      totalBytes += bytes;
      evictOverflow();
      dirty = true;
      scheduleSave();
    },
    flush,
    /** @returns {number} */
    size() {
      return entries.size;
    }
  };
}

/** App-wide singleton (loaded once at module init, like the old cache). */
export const traceCache = createTraceCache();
