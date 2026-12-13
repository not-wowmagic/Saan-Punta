import { describe, it, expect } from 'vitest';
import {
  loadPreferences,
  savePreferences,
  sanitizePreferences,
  DEFAULT_PREFERENCES,
  PREFERENCES_STORAGE_KEY,
  PREFERENCES_SCHEMA_VERSION
} from '../persistence';
import { resolveConstraints } from '../edge-cost';

/** In-memory fake implementing the StorageLike contract. */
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

const BASE_PREFS = {
  startNode: 'plv',
  destinationNode: 'monumento',
  isDiscounted: false,
  tricycleMode: 'shared',
  busPreference: 'aircon',
  trainPreference: 'svc',
  profileId: 'recommended'
};

describe('persistence: fare and walk caps (PR-12 slice 1)', () => {
  it('defaults carry no caps (absent means unconstrained)', () => {
    expect(DEFAULT_PREFERENCES.maxFare).toBeUndefined();
    expect(DEFAULT_PREFERENCES.maxWalkDistanceKm).toBeUndefined();
    expect(loadPreferences(fakeStorage())).toEqual(DEFAULT_PREFERENCES);
  });

  it('round-trips both caps through save → load', () => {
    const storage = fakeStorage();
    const prefs = { ...BASE_PREFS, maxFare: 55.5, maxWalkDistanceKm: 1.8 };
    expect(savePreferences(prefs, storage)).toBe(true);
    expect(loadPreferences(storage)).toEqual(prefs);
  });

  it('keeps the persisted payload minimal: no cap keys when unset, both when set', () => {
    const storage = fakeStorage();
    savePreferences(BASE_PREFS, storage);
    const withoutCaps = JSON.parse(storage.dump()[PREFERENCES_STORAGE_KEY]);
    expect(Object.keys(withoutCaps)).not.toContain('maxFare');
    expect(Object.keys(withoutCaps)).not.toContain('maxWalkDistanceKm');

    savePreferences({ ...BASE_PREFS, maxFare: 30, maxWalkDistanceKm: 2 }, storage);
    const withCaps = JSON.parse(storage.dump()[PREFERENCES_STORAGE_KEY]);
    expect(withCaps.version).toBe(PREFERENCES_SCHEMA_VERSION);
    expect(withCaps.maxFare).toBe(30);
    expect(withCaps.maxWalkDistanceKm).toBe(2);
  });

  it('ignores invalid persisted caps instead of throwing, keeping valid siblings', () => {
    const invalidFares = ['50', -5, 0, null, 100001, Number.NaN, Number.POSITIVE_INFINITY];
    for (const maxFare of invalidFares) {
      const loaded = sanitizePreferences({ ...BASE_PREFS, maxFare });
      expect(loaded.maxFare).toBeUndefined();
      expect(loaded.startNode).toBe('plv');
      expect(loaded.profileId).toBe('recommended');
    }
    const invalidWalks = ['2', -1, 0, 1001, Number.POSITIVE_INFINITY, {}];
    for (const maxWalkDistanceKm of invalidWalks) {
      const loaded = sanitizePreferences({ ...BASE_PREFS, maxWalkDistanceKm });
      expect(loaded.maxWalkDistanceKm).toBeUndefined();
      expect(loaded.maxFare).toBeUndefined();
      expect(loaded.startNode).toBe('plv');
      expect(loaded.profileId).toBe('recommended');
    }
    const storage = fakeStorage({
      [PREFERENCES_STORAGE_KEY]: JSON.stringify({
        version: PREFERENCES_SCHEMA_VERSION,
        ...BASE_PREFS,
        maxFare: -3,
        maxWalkDistanceKm: 4
      })
    });
    const loaded = loadPreferences(storage);
    expect(loaded.maxFare).toBeUndefined();
    expect(loaded.maxWalkDistanceKm).toBe(4);
    expect(loaded.destinationNode).toBe('monumento');
  });

  it('accepts the documented boundary values', () => {
    const loaded = sanitizePreferences({ ...BASE_PREFS, maxFare: 100000, maxWalkDistanceKm: 1000 });
    expect(loaded.maxFare).toBe(100000);
    expect(loaded.maxWalkDistanceKm).toBe(1000);
    const tiny = sanitizePreferences({ ...BASE_PREFS, maxFare: 0.01, maxWalkDistanceKm: 0.01 });
    expect(tiny.maxFare).toBe(0.01);
    expect(tiny.maxWalkDistanceKm).toBe(0.01);
  });

  it('pins the engine difference: 0 is a real ceiling at the library layer, while prefs treat 0 as unset', () => {
    // Engine contract (resolveConstraints): 0 is a valid non-negative ceiling.
    expect(resolveConstraints({ maxFare: 0 })).toEqual({ maxFare: 0, maxWalkDistanceKm: Number.POSITIVE_INFINITY });
    // Preferences/UI semantics: empty or 0 means "no cap"; only positive values persist.
    const noCaps = sanitizePreferences({ ...BASE_PREFS, maxFare: 0, maxWalkDistanceKm: 0 });
    expect(noCaps.maxFare).toBeUndefined();
    expect(noCaps.maxWalkDistanceKm).toBeUndefined();
  });
});
