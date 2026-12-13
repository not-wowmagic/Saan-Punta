/**
 * Persistence layer for Saan Punta user inputs.
 *
 * This module owns ALL localStorage access in the app: components never touch
 * window.localStorage directly. Storage is injectable (any object with
 * getItem/setItem/removeItem) so tests use a fake; the default resolves to
 * window.localStorage when available and to a silent no-op otherwise (SSR /
 * no-window safe). Every operation is failure-proof: reads that throw,
 * corrupt JSON, unknown enum/profile values, and version mismatches all fall
 * back to defaults instead of crashing.
 *
 * Persisted payload (key `saan_punta_preferences`, schema version 1) holds
 * INPUTS ONLY — never derived results:
 *   { version, startNode, destinationNode, isDiscounted,
 *     tricycleMode, busPreference, trainPreference, profileId }
 * Optional inputs (maxFare, maxWalkDistanceKm, excludedModes) are written only
 * when set: absent means "no cap / no exclusions", keeping older payloads and
 * the persisted key list stable.
 */
import { DEFAULT_PROFILE_ID, ROUTING_PROFILES, sanitizeModeList } from './profiles';
import { MAX_FARE_CAP, MAX_WALK_CAP, normalizeCap } from './caps';

/** @type {string} */
export const PREFERENCES_STORAGE_KEY = 'saan_punta_preferences';
/** @type {number} */
export const PREFERENCES_SCHEMA_VERSION = 1;

/**
 * @typedef {Object} PersistedPreferences
 * @property {string} startNode Last search origin node id ('' when unset).
 * @property {string} destinationNode Last search destination node id ('' when unset).
 * @property {boolean} isDiscounted Concessionary discount toggle.
 * @property {'shared'|'special'} tricycleMode Tricycle fare mode toggle.
 * @property {'aircon'|'ordinary'} busPreference Bus class toggle.
 * @property {'svc'|'sjt'} trainPreference Train ticket toggle.
 * @property {import('./types.js').RoutingProfileId} profileId Active routing profile.
 * @property {number} [maxFare] Positive fare cap in pesos; absent = no cap.
 * @property {number} [maxWalkDistanceKm] Positive walking cap in km; absent = no cap.
 * @property {import('./types.js').TransportMode[]} [excludedModes] User-excluded modes; absent/empty = none.
 */
/** @type {PersistedPreferences} */
export const DEFAULT_PREFERENCES = {
  startNode: '',
  destinationNode: '',
  isDiscounted: false,
  tricycleMode: 'shared',
  busPreference: 'aircon',
  trainPreference: 'svc',
  profileId: DEFAULT_PROFILE_ID
};

/**
 * Storage-like contract (subset of the Web Storage API).
 *
 * @typedef {Object} StorageLike
 * @property {(key: string) => string|null} getItem
 * @property {(key: string, value: string) => void} setItem
 * @property {(key: string) => void} removeItem
 */

/** @type {StorageLike} */
const NOOP_STORAGE = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {}
};

/**
 * Resolves the ambient storage, or a silent no-op when unavailable.
 *
 * @returns {StorageLike}
 */
function defaultStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return /** @type {StorageLike} */ (window.localStorage);
    }
  } catch {
    // Access itself can throw (denied cookies/storage policies) — stay safe.
  }
  return NOOP_STORAGE;
}

/**
 * Reads a raw string value; never throws.
 *
 * @param {string} key
 * @param {StorageLike} [storage]
 * @returns {string|null}
 */
export function readStorageValue(key, storage = undefined) {
  try {
    return (storage ?? defaultStorage()).getItem(key);
  } catch {
    return null;
  }
}

/**
 * Writes a raw string value; never throws (quota/denied errors are silent).
 *
 * @param {string} key
 * @param {string} value
 * @param {StorageLike} [storage]
 * @returns {boolean} True when the value was stored.
 */
export function writeStorageValue(key, value, storage = undefined) {
  try {
    (storage ?? defaultStorage()).setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates one candidate field value against its allowed set.
 *
 * @template T
 * @param {unknown} value
 * @param {readonly T[]} allowed
 * @param {T} fallback
 * @returns {T}
 */
function pickAllowed(value, allowed, fallback) {
  return typeof value === 'string' && allowed.includes(/** @type {T} */ (value))
    ? /** @type {T} */ (value)
    : fallback;
}

/**
 * Sanitizes an untrusted parsed payload into valid preferences; every field
 * falls back independently, so one bad key never discards the rest. When
 * `validNodeIds` is supplied, origin/destination must be members (unknown
 * ids, e.g. from a renamed node, fall back to unset).
 *
 * @param {unknown} parsed
 * @param {ReadonlySet<string>} [validNodeIds]
 * @returns {PersistedPreferences}
 */
export function sanitizePreferences(parsed, validNodeIds = undefined) {
  const source =
    parsed !== null && typeof parsed === 'object' ? /** @type {Record<string, unknown>} */ (parsed) : {};
  /** @type {readonly import('./types.js').RoutingProfileId[]} */
  const profileIds = /** @type {readonly import('./types.js').RoutingProfileId[]} */ (
    Object.keys(ROUTING_PROFILES)
  );
  /**
   * @param {unknown} value
   * @returns {string}
   */
  const nodeId = (value) =>
    typeof value === 'string' && (validNodeIds === undefined || validNodeIds.has(value))
      ? value
      : '';
  const excludedModes = sanitizeModeList(source.excludedModes);
  return {
    startNode: nodeId(source.startNode),
    destinationNode: nodeId(source.destinationNode),
    isDiscounted: source.isDiscounted === true,
    tricycleMode: pickAllowed(source.tricycleMode, ['shared', 'special'], 'shared'),
    busPreference: pickAllowed(source.busPreference, ['aircon', 'ordinary'], 'aircon'),
    trainPreference: pickAllowed(source.trainPreference, ['svc', 'sjt'], 'svc'),
    profileId: pickAllowed(source.profileId, profileIds, DEFAULT_PROFILE_ID),
    maxFare: normalizeCap(source.maxFare, MAX_FARE_CAP),
    maxWalkDistanceKm: normalizeCap(source.maxWalkDistanceKm, MAX_WALK_CAP),
    excludedModes: excludedModes.length === 0 ? undefined : excludedModes
  };
}

/**
 * Loads persisted preferences. Missing/corrupt/version-mismatched payloads
 * and throwing storage all yield defaults (per-field validated otherwise).
 *
 * @param {StorageLike} [storage]
 * @param {ReadonlySet<string>} [validNodeIds] Known node ids to validate origin/destination against.
 * @returns {PersistedPreferences}
 */
export function loadPreferences(storage = undefined, validNodeIds = undefined) {
  const raw = readStorageValue(PREFERENCES_STORAGE_KEY, storage);
  if (raw === null) {
    return { ...DEFAULT_PREFERENCES };
  }
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      /** @type {{version?: unknown}} */ (parsed).version !== PREFERENCES_SCHEMA_VERSION
    ) {
      return { ...DEFAULT_PREFERENCES };
    }
    return sanitizePreferences(parsed, validNodeIds);
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/**
 * Persists the current input preferences. Never throws.
 *
 * @param {PersistedPreferences} preferences
 * @param {StorageLike} [storage]
 * @returns {boolean} True when stored.
 */
export function savePreferences(preferences, storage = undefined) {
  const payload = JSON.stringify({
    version: PREFERENCES_SCHEMA_VERSION,
    ...sanitizePreferences(preferences)
  });
  return writeStorageValue(PREFERENCES_STORAGE_KEY, payload, storage);
}

/* ------------------------------------------------------------------ */
/* Recent searches                                                    */
/*                                                                    */
/* Stored under a SEPARATE versioned key from preferences so that     */
/* corrupting one payload cannot wipe the other. Shape:               */
/*   { version: 1, entries: [{ from, to }, ...] }  (newest first)     */
/* ------------------------------------------------------------------ */

/** @type {string} */
export const RECENT_SEARCHES_STORAGE_KEY = 'saan_punta_recent_searches';
/** @type {number} */
export const RECENT_SEARCHES_SCHEMA_VERSION = 1;
/** @type {number} */
export const MAX_RECENT_SEARCHES = 5;

/**
 * One completed origin→destination search.
 *
 * @typedef {Object} RecentSearchEntry
 * @property {string} from Origin node id.
 * @property {string} to Destination node id.
 */

/**
 * @param {unknown} value
 * @param {ReadonlySet<string>|undefined} validNodeIds
 * @returns {RecentSearchEntry|null} The entry when complete and valid, else null.
 */
function sanitizeRecentEntry(value, validNodeIds) {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  const { from, to } = /** @type {{from?: unknown, to?: unknown}} */ (value);
  if (typeof from !== 'string' || typeof to !== 'string' || from === '' || to === '' || from === to) {
    return null;
  }
  if (validNodeIds !== undefined && (!validNodeIds.has(from) || !validNodeIds.has(to))) {
    return null;
  }
  return { from, to };
}

/**
 * Sanitizes an untrusted parsed recents payload: drops malformed/incomplete
 * or unknown-node entries, de-duplicates (first/newest occurrence wins),
 * and caps at MAX_RECENT_SEARCHES.
 *
 * @param {unknown} parsed
 * @param {ReadonlySet<string>} [validNodeIds]
 * @returns {RecentSearchEntry[]}
 */
export function sanitizeRecentSearches(parsed, validNodeIds = undefined) {
  const rawEntries =
    parsed !== null && typeof parsed === 'object' && Array.isArray(/** @type {{entries?: unknown}} */ (parsed).entries)
      ? /** @type {{entries: unknown[]}} */ (parsed).entries
      : [];
  /** @type {RecentSearchEntry[]} */
  const sanitized = [];
  const seen = new Set();
  for (const raw of rawEntries) {
    const entry = sanitizeRecentEntry(raw, validNodeIds);
    if (entry === null) {
      continue;
    }
    const key = `${entry.from}->${entry.to}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    sanitized.push(entry);
    if (sanitized.length >= MAX_RECENT_SEARCHES) {
      break;
    }
  }
  return sanitized;
}

/**
 * Pure list update: prepends a completed search, moving an existing pair to
 * the front instead of duplicating it, and evicts beyond the cap. Invalid
 * entries (incomplete, same endpoints, unknown nodes) leave the sanitized
 * list unchanged.
 *
 * @param {RecentSearchEntry[]} entries
 * @param {RecentSearchEntry} entry
 * @param {ReadonlySet<string>} [validNodeIds]
 * @returns {RecentSearchEntry[]}
 */
export function addRecentSearch(entries, entry, validNodeIds = undefined) {
  const existing = sanitizeRecentSearches({ entries }, validNodeIds);
  const clean = sanitizeRecentEntry(entry, validNodeIds);
  if (clean === null) {
    return existing;
  }
  const rest = existing.filter((e) => !(e.from === clean.from && e.to === clean.to));
  return [clean, ...rest].slice(0, MAX_RECENT_SEARCHES);
}

/**
 * Loads recent searches. Missing/corrupt/version-mismatched payloads and
 * throwing storage all yield an empty list.
 *
 * @param {StorageLike} [storage]
 * @param {ReadonlySet<string>} [validNodeIds]
 * @returns {RecentSearchEntry[]}
 */
export function loadRecentSearches(storage = undefined, validNodeIds = undefined) {
  const raw = readStorageValue(RECENT_SEARCHES_STORAGE_KEY, storage);
  if (raw === null) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      /** @type {{version?: unknown}} */ (parsed).version !== RECENT_SEARCHES_SCHEMA_VERSION
    ) {
      return [];
    }
    return sanitizeRecentSearches(parsed, validNodeIds);
  } catch {
    return [];
  }
}

/**
 * Persists recent searches (sanitized). Never throws.
 *
 * @param {RecentSearchEntry[]} entries
 * @param {StorageLike} [storage]
 * @returns {boolean} True when stored.
 */
export function saveRecentSearches(entries, storage = undefined) {
  const payload = JSON.stringify({
    version: RECENT_SEARCHES_SCHEMA_VERSION,
    entries: sanitizeRecentSearches({ entries })
  });
  return writeStorageValue(RECENT_SEARCHES_STORAGE_KEY, payload, storage);
}

/**
 * Records one completed search into storage and returns the new list.
 * Load-modify-save keeps dedupe/move-to-front/cap in one place.
 *
 * @param {RecentSearchEntry} entry
 * @param {StorageLike} [storage]
 * @param {ReadonlySet<string>} [validNodeIds]
 * @returns {RecentSearchEntry[]}
 */
export function recordRecentSearch(entry, storage = undefined, validNodeIds = undefined) {
  const next = addRecentSearch(loadRecentSearches(storage, validNodeIds), entry, validNodeIds);
  saveRecentSearches(next, storage);
  return next;
}

/* ------------------------------------------------------------------ */
/* Favorite pairs (PR-13)                                             */
/*                                                                    */
/* Deliberately a THIRD versioned key so corrupting one payload can   */
/* never wipe the others. Shape:                                   */
/*   { version: 1, entries: [{ from, to }, ...] }  (newest first)     */
/* A favorite is a saved origin-destination PAIR, not a node: the     */
/* saved thing a commuter re-runs is a journey, and unpinning one     */
/* pair must not remove another pair that shares an endpoint.         */
/* ------------------------------------------------------------------ */

/** @type {string} */
export const FAVORITES_STORAGE_KEY = 'saan_punta_favorites';
/** @type {number} */
export const FAVORITES_SCHEMA_VERSION = 1;
/** @type {number} */
export const MAX_FAVORITES = 10;

/**
 * A saved origin→destination search.
 *
 * @typedef {Object} FavoriteEntry
 * @property {string} from Origin node id.
 * @property {string} to Destination node id.
 */

/**
 * One entry when it is a complete, distinct, known-node pair; else null.
 *
 * @param {unknown} value
 * @param {ReadonlySet<string>|undefined} validNodeIds
 * @returns {FavoriteEntry|null}
 */
function sanitizeFavoriteEntry(value, validNodeIds) {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  const { from, to } = /** @type {{from?: unknown, to?: unknown}} */ (value);
  if (typeof from !== 'string' || typeof to !== 'string' || from === '' || to === '' || from === to) {
    return null;
  }
  if (validNodeIds !== undefined && (!validNodeIds.has(from) || !validNodeIds.has(to))) {
    return null;
  }
  return { from, to };
}

/**
 * Sanitizes an untrusted favorites payload: drops malformed/incomplete and
 * unknown-node entries, de-duplicates (first occurrence wins), caps at
 * MAX_FAVORITES.
 *
 * @param {unknown} parsed
 * @param {ReadonlySet<string>} [validNodeIds]
 * @returns {FavoriteEntry[]}
 */
export function sanitizeFavorites(parsed, validNodeIds = undefined) {
  const rawEntries =
    parsed !== null && typeof parsed === 'object' && Array.isArray(/** @type {{entries?: unknown}} */ (parsed).entries)
      ? /** @type {{entries: unknown[]}} */ (parsed).entries
      : [];
  /** @type {FavoriteEntry[]} */
  const sanitized = [];
  const seen = new Set();
  for (const raw of rawEntries) {
    const entry = sanitizeFavoriteEntry(raw, validNodeIds);
    if (entry === null) {
      continue;
    }
    const key = `${entry.from}->${entry.to}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    sanitized.push(entry);
    if (sanitized.length >= MAX_FAVORITES) {
      break;
    }
  }
  return sanitized;
}

/**
 * True when the exact pair is already saved (direction matters).
 *
 * @param {FavoriteEntry[]} entries
 * @param {FavoriteEntry} entry
 * @returns {boolean}
 */
export function isFavorite(entries, entry) {
  return entries.some((saved) => saved.from === entry.from && saved.to === entry.to);
}

/**
 * Pure list update: prepends the pair, moving an existing one to the front
 * instead of duplicating it. A full list REFUSES a new pair (returns the
 * list unchanged) rather than silently evicting an older saved favorite;
 * re-saving an existing pair still refreshes it. Invalid pairs are no-ops.
 *
 * @param {FavoriteEntry[]} entries
 * @param {FavoriteEntry} entry
 * @param {ReadonlySet<string>} [validNodeIds]
 * @returns {FavoriteEntry[]}
 */
export function addFavorite(entries, entry, validNodeIds = undefined) {
  const existing = sanitizeFavorites({ entries }, validNodeIds);
  const clean = sanitizeFavoriteEntry(entry, validNodeIds);
  if (clean === null) {
    return existing;
  }
  const rest = existing.filter((e) => !(e.from === clean.from && e.to === clean.to));
  if (rest.length === existing.length && existing.length >= MAX_FAVORITES) {
    return existing;
  }
  return [clean, ...rest].slice(0, MAX_FAVORITES);
}

/**
 * Pure list update: removes the exact pair, preserving the order of the rest.
 *
 * @param {FavoriteEntry[]} entries
 * @param {FavoriteEntry} entry
 * @returns {FavoriteEntry[]}
 */
export function removeFavorite(entries, entry) {
  return entries.filter((saved) => !(saved.from === entry.from && saved.to === entry.to));
}

/**
 * Loads favorites. Missing/corrupt/version-mismatched payloads and throwing
 * storage all yield an empty list.
 *
 * @param {StorageLike} [storage]
 * @param {ReadonlySet<string>} [validNodeIds]
 * @returns {FavoriteEntry[]}
 */
export function loadFavorites(storage = undefined, validNodeIds = undefined) {
  const raw = readStorageValue(FAVORITES_STORAGE_KEY, storage);
  if (raw === null) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      /** @type {{version?: unknown}} */ (parsed).version !== FAVORITES_SCHEMA_VERSION
    ) {
      return [];
    }
    return sanitizeFavorites(parsed, validNodeIds);
  } catch {
    return [];
  }
}

/**
 * Persists favorites (sanitized). Never throws.
 *
 * @param {FavoriteEntry[]} entries
 * @param {StorageLike} [storage]
 * @returns {boolean} True when stored.
 */
export function saveFavorites(entries, storage = undefined) {
  const payload = JSON.stringify({
    version: FAVORITES_SCHEMA_VERSION,
    entries: sanitizeFavorites({ entries })
  });
  return writeStorageValue(FAVORITES_STORAGE_KEY, payload, storage);
}
