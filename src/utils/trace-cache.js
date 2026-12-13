// Road-trace cache (PR-09 slices 4-6).
//
// Module-level Map of legKey -> [lat, lng][] persisted through the
// persistence layer under one localStorage key. Writes are debounced:
// a route fetch settles many legs at once, so persistence happens once
// per settled set, not once per segment. flush() writes immediately
// and is called on component teardown so no settled write is lost.
//
// Slice 4 ships the debounced writer over the existing payload shape
// (bare entries array, 200-entry cap); slices 5-6 add the byte cap,
// LRU touch order, and the versioned legKey+direction keys.
import { readStorageValue, writeStorageValue } from './persistence.js';
import { logger } from './logger.js';

/** @type {string} */
export const TRACE_CACHE_STORAGE_KEY = 'saan_punta_road_coords_cache';
/** @type {number} */
export const MAX_TRACE_ENTRIES = 200;
/** @type {number} */
export const TRACE_CACHE_DEBOUNCE_MS = 300;

/**
 * @typedef {Object} TraceCacheStorage
 * @property {(key: string) => string|null} getItem
 * @property {(key: string, value: string) => void} setItem
 * @property {(key: string) => void} removeItem
 */

/**
 * @param {unknown} value
 * @returns {value is [number, number][]}
 */
function isCoords(value) {
  return (
    Array.isArray(value) &&
    value.every(
      (pair) =>
        Array.isArray(pair) &&
        pair.length >= 2 &&
        typeof pair[0] === 'number' &&
        typeof pair[1] === 'number' &&
        Number.isFinite(pair[0]) &&
        Number.isFinite(pair[1])
    )
  );
}

/**
 * @param {TraceCacheStorage} [storage] Injectable storage for tests; the
 *   app default goes through utils/persistence.js.
 * @param {number} [debounceMs]
 */
export function createTraceCache(storage = undefined, debounceMs = TRACE_CACHE_DEBOUNCE_MS) {
  /** @type {Map<string, [number, number][]>} */
  const entries = new Map();
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;

  const readRaw = () =>
    storage === undefined
      ? readStorageValue(TRACE_CACHE_STORAGE_KEY)
      : storage.getItem(TRACE_CACHE_STORAGE_KEY);
  const writeRaw = (/** @type {string} */ value) => {
    if (storage === undefined) {
      if (!writeStorageValue(TRACE_CACHE_STORAGE_KEY, value)) {
        logger.warn('Failed to save road coords cache to localStorage');
      }
    } else {
      storage.setItem(TRACE_CACHE_STORAGE_KEY, value);
    }
  };

  try {
    const raw = readRaw();
    if (raw !== null) {
      const parsed = /** @type {unknown} */ (JSON.parse(raw));
      const list = Array.isArray(parsed) ? parsed : null;
      if (list !== null) {
        for (const entry of list) {
          if (Array.isArray(entry) && typeof entry[0] === 'string' && isCoords(entry[1])) {
            entries.set(entry[0], entry[1]);
          }
        }
        // Keep only the newest MAX_TRACE_ENTRIES on load.
        while (entries.size > MAX_TRACE_ENTRIES) {
          const oldest = entries.keys().next().value;
          if (oldest === undefined) break;
          entries.delete(oldest);
        }
      }
    }
  } catch (error) {
    logger.warn('Failed to load road coords cache from localStorage', error);
    entries.clear();
  }

  function flush() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    writeRaw(JSON.stringify(Array.from(entries.entries())));
  }

  function scheduleSave() {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, debounceMs);
  }

  return {
    /**
     * @param {string} key
     * @returns {[number, number][] | undefined}
     */
    get(key) {
      return entries.get(key);
    },
    /**
     * @param {string} key
     * @param {[number, number][]} coords
     */
    set(key, coords) {
      entries.delete(key);
      entries.set(key, coords);
      while (entries.size > MAX_TRACE_ENTRIES) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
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
