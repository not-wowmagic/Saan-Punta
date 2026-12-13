import { describe, it, expect } from 'vitest';
import {
  addFavorite,
  removeFavorite,
  isFavorite,
  sanitizeFavorites,
  loadFavorites,
  saveFavorites,
  FAVORITES_STORAGE_KEY,
  FAVORITES_SCHEMA_VERSION,
  MAX_FAVORITES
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

const VALID = new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l']);
const pair = (from, to) => ({ from, to });

describe('favorite pairs (saved origin-destination searches)', () => {
  it('prepends a new pair, newest first', () => {
    expect(addFavorite([pair('a', 'b')], pair('c', 'd'), VALID)).toEqual([
      pair('c', 'd'),
      pair('a', 'b')
    ]);
  });

  it('de-duplicates an already-saved pair (moves it to the front)', () => {
    const entries = [pair('a', 'b'), pair('c', 'd')];
    expect(addFavorite(entries, pair('c', 'd'), VALID)).toEqual([pair('c', 'd'), pair('a', 'b')]);
  });

  it('rejects the 11th distinct favorite instead of evicting the oldest', () => {
    const ids = [...VALID];
    let entries = [];
    for (let i = 0; i < MAX_FAVORITES; i += 1) {
      entries = addFavorite(entries, pair(ids[i], ids[i + 1]), VALID);
    }
    expect(entries).toHaveLength(MAX_FAVORITES);
    const full = addFavorite(entries, pair(ids[10], ids[11] ?? 'a'), VALID);
    expect(full).toEqual(entries);
    expect(full.some((entry) => entry.from === ids[10])).toBe(false);
  });

  it('still refreshes an existing pair when the list is full', () => {
    const ids = [...VALID];
    let entries = [];
    for (let i = 0; i < MAX_FAVORITES; i += 1) {
      entries = addFavorite(entries, pair(ids[i], ids[i + 1]), VALID);
    }
    const refreshed = addFavorite(entries, pair(ids[3], ids[4]), VALID);
    expect(refreshed).toHaveLength(MAX_FAVORITES);
    expect(refreshed[0]).toEqual(pair(ids[3], ids[4]));
  });

  it('rejects incomplete, same-endpoint, and unknown-node pairs', () => {
    const base = [pair('a', 'b')];
    expect(addFavorite(base, pair('', 'b'), VALID)).toEqual(base);
    expect(addFavorite(base, pair('a', 'a'), VALID)).toEqual(base);
    expect(addFavorite(base, pair('ghost', 'b'), VALID)).toEqual(base);
    expect(addFavorite(base, { from: 'a' }, VALID)).toEqual(base);
  });

  it('removes a pair by identity and leaves the rest in order', () => {
    const entries = [pair('a', 'b'), pair('c', 'd'), pair('e', 'f')];
    expect(removeFavorite(entries, pair('c', 'd'))).toEqual([pair('a', 'b'), pair('e', 'f')]);
    expect(removeFavorite(entries, pair('x', 'y'))).toEqual(entries);
  });

  it('isFavorite compares both endpoints', () => {
    const entries = [pair('a', 'b')];
    expect(isFavorite(entries, pair('a', 'b'))).toBe(true);
    expect(isFavorite(entries, pair('b', 'a'))).toBe(false);
    expect(isFavorite(entries, pair('a', 'c'))).toBe(false);
  });
});

describe('favorites storage', () => {
  it('sanitizes: drops malformed/unknown entries, de-dupes, caps at 10', () => {
    const ids = [...VALID];
    const entries = [
      pair(ids[0], ids[1]),
      'garbage',
      pair(ids[0], ids[0]),
      pair('ghost', ids[1]),
      pair(ids[0], ids[1]),
      ...ids.slice(2, ids.length - 1).map((id, i) => pair(id, ids[i + 3]))
    ];
    const sanitized = sanitizeFavorites({ entries }, VALID);
    expect(sanitized).toHaveLength(MAX_FAVORITES);
    expect(sanitized[0]).toEqual(pair(ids[0], ids[1]));
    expect(sanitized.filter((entry) => entry.from === ids[0] && entry.to === ids[1])).toHaveLength(1);
  });

  it('returns [] for non-payload shapes', () => {
    expect(sanitizeFavorites(undefined)).toEqual([]);
    expect(sanitizeFavorites(null)).toEqual([]);
    expect(sanitizeFavorites({})).toEqual([]);
    expect(sanitizeFavorites({ entries: 'nope' })).toEqual([]);
  });

  it('round-trips through injectable storage under its own versioned key', () => {
    const storage = fakeStorage();
    saveFavorites([pair('a', 'b'), pair('c', 'd')], storage);
    expect(loadFavorites(storage, VALID)).toEqual([pair('a', 'b'), pair('c', 'd')]);
    const raw = JSON.parse(storage.dump()[FAVORITES_STORAGE_KEY]);
    expect(raw.version).toBe(FAVORITES_SCHEMA_VERSION);
  });

  it('drops stored pairs whose nodes no longer exist', () => {
    const storage = fakeStorage();
    saveFavorites([pair('a', 'b'), pair('ghost', 'b')], storage);
    expect(loadFavorites(storage, VALID)).toEqual([pair('a', 'b')]);
  });

  it('ignores corrupt JSON and a version mismatch', () => {
    expect(loadFavorites(fakeStorage({ [FAVORITES_STORAGE_KEY]: '{broken' }), VALID)).toEqual([]);
    expect(
      loadFavorites(
        fakeStorage({ [FAVORITES_STORAGE_KEY]: JSON.stringify({ version: 99, entries: [pair('a', 'b')] }) }),
        VALID
      )
    ).toEqual([]);
  });

  it('survives a throwing storage', () => {
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {}
    };
    expect(loadFavorites(throwing, VALID)).toEqual([]);
    expect(() => saveFavorites([pair('a', 'b')], throwing)).not.toThrow();
  });
});
