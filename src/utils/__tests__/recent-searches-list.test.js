import { describe, it, expect } from 'vitest';
import {
  addRecentSearch,
  sanitizeRecentSearches,
  loadRecentSearches,
  saveRecentSearches,
  recordRecentSearch,
  loadPreferences,
  savePreferences,
  RECENT_SEARCHES_STORAGE_KEY,
  RECENT_SEARCHES_SCHEMA_VERSION,
  MAX_RECENT_SEARCHES,
  PREFERENCES_STORAGE_KEY
} from '../persistence';

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map)
  };
}

const VALID = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
const pair = (from, to) => ({ from, to });

describe('addRecentSearch (pure list semantics)', () => {
  it('prepends a completed pair (newest first)', () => {
    expect(addRecentSearch([pair('a', 'b')], pair('c', 'd'), VALID)).toEqual([
      pair('c', 'd'),
      pair('a', 'b')
    ]);
  });

  it('moves an existing pair to the front instead of duplicating it', () => {
    const entries = [pair('a', 'b'), pair('c', 'd'), pair('e', 'f')];
    expect(addRecentSearch(entries, pair('c', 'd'), VALID)).toEqual([
      pair('c', 'd'),
      pair('a', 'b'),
      pair('e', 'f')
    ]);
  });

  it('caps at 5 and evicts the oldest first', () => {
    let entries = [];
    for (const [from, to] of [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e'], ['e', 'f'], ['f', 'g']]) {
      entries = addRecentSearch(entries, pair(from, to), VALID);
    }
    expect(entries).toHaveLength(MAX_RECENT_SEARCHES);
    expect(entries).toEqual([
      pair('f', 'g'),
      pair('e', 'f'),
      pair('d', 'e'),
      pair('c', 'd'),
      pair('b', 'c')
    ]);
  });

  it('only records complete pairs: rejects empty, missing, same-endpoint, and unknown-node entries', () => {
    const base = [pair('a', 'b')];
    expect(addRecentSearch(base, pair('', 'b'), VALID)).toEqual(base);
    expect(addRecentSearch(base, pair('a', ''), VALID)).toEqual(base);
    expect(addRecentSearch(base, { from: 'a' }, VALID)).toEqual(base);
    expect(addRecentSearch(base, pair('a', 'a'), VALID)).toEqual(base);
    expect(addRecentSearch(base, pair('ghost', 'b'), VALID)).toEqual(base);
    expect(addRecentSearch(base, pair('a', 'ghost'), VALID)).toEqual(base);
  });
});

describe('sanitizeRecentSearches', () => {
  it('drops malformed entries, unknown nodes, duplicates; caps at 5', () => {
    const parsed = {
      entries: [
        pair('a', 'b'),
        'garbage',
        pair('a', 'a'),
        pair('x', 'b'),
        pair('a', 'b'),
        pair('b', 'c'),
        pair('c', 'd'),
        pair('d', 'e'),
        pair('e', 'f'),
        pair('f', 'g')
      ]
    };
    expect(sanitizeRecentSearches(parsed, VALID)).toEqual([
      pair('a', 'b'),
      pair('b', 'c'),
      pair('c', 'd'),
      pair('d', 'e'),
      pair('e', 'f')
    ]);
  });

  it('returns [] for non-payload shapes', () => {
    expect(sanitizeRecentSearches(undefined)).toEqual([]);
    expect(sanitizeRecentSearches(null)).toEqual([]);
    expect(sanitizeRecentSearches({})).toEqual([]);
    expect(sanitizeRecentSearches({ entries: 'nope' })).toEqual([]);
  });
});

describe('storage round-trip and isolation', () => {
  it('record → load round-trips through injectable storage, newest first', () => {
    const storage = fakeStorage();
    recordRecentSearch(pair('a', 'b'), storage, VALID);
    recordRecentSearch(pair('c', 'd'), storage, VALID);
    recordRecentSearch(pair('a', 'b'), storage, VALID);
    expect(loadRecentSearches(storage, VALID)).toEqual([pair('a', 'b'), pair('c', 'd')]);
    const raw = JSON.parse(storage.dump()[RECENT_SEARCHES_STORAGE_KEY]);
    expect(raw.version).toBe(RECENT_SEARCHES_SCHEMA_VERSION);
  });

  it('ignores a corrupt stored list (returns [])', () => {
    const storage = fakeStorage({ [RECENT_SEARCHES_STORAGE_KEY]: '{broken!!' });
    expect(loadRecentSearches(storage, VALID)).toEqual([]);
    const wrongVersion = fakeStorage({
      [RECENT_SEARCHES_STORAGE_KEY]: JSON.stringify({ version: 99, entries: [pair('a', 'b')] })
    });
    expect(loadRecentSearches(wrongVersion, VALID)).toEqual([]);
  });

  it('drops stored pairs whose nodes no longer exist', () => {
    const storage = fakeStorage();
    saveRecentSearches([pair('a', 'b'), pair('ghost', 'b')], storage);
    expect(loadRecentSearches(storage, VALID)).toEqual([pair('a', 'b')]);
  });

  it('keeps recents and preferences independently corruptible (separate keys)', () => {
    const storage = fakeStorage();
    savePreferences(
      {
        startNode: 'a',
        destinationNode: 'b',
        isDiscounted: true,
        tricycleMode: 'special',
        busPreference: 'ordinary',
        trainPreference: 'sjt',
        profileId: 'pinakamadali'
      },
      storage
    );
    recordRecentSearch(pair('a', 'b'), storage, VALID);

    // Corrupt recents: preferences still load.
    storage.setItem(RECENT_SEARCHES_STORAGE_KEY, '###corrupt###');
    expect(loadRecentSearches(storage, VALID)).toEqual([]);
    expect(loadPreferences(storage).profileId).toBe('pinakamadali');

    // Corrupt preferences: recents still load.
    recordRecentSearch(pair('c', 'd'), storage, VALID);
    storage.setItem(PREFERENCES_STORAGE_KEY, '###corrupt###');
    expect(loadPreferences(storage).startNode).toBe('');
    expect(loadRecentSearches(storage, VALID)).toEqual([pair('c', 'd')]);
  });

  it('survives a throwing storage (record returns the would-be list, load gives [])', () => {
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {}
    };
    expect(() => recordRecentSearch(pair('a', 'b'), throwing, VALID)).not.toThrow();
    expect(loadRecentSearches(throwing, VALID)).toEqual([]);
  });
});
