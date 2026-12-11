import { describe, it, expect } from 'vitest';
import {
  loadPreferences,
  savePreferences,
  sanitizePreferences,
  readStorageValue,
  writeStorageValue,
  DEFAULT_PREFERENCES,
  PREFERENCES_STORAGE_KEY,
  PREFERENCES_SCHEMA_VERSION
} from '../persistence';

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

const FULL_PREFS = {
  startNode: 'plv',
  destinationNode: 'monumento',
  isDiscounted: true,
  tricycleMode: 'special',
  busPreference: 'ordinary',
  trainPreference: 'sjt',
  profileId: 'pinakamadali'
};

describe('persistence layer', () => {
  it('round-trips every persisted key through save → load', () => {
    const storage = fakeStorage();
    expect(savePreferences(FULL_PREFS, storage)).toBe(true);
    const raw = JSON.parse(storage.dump()[PREFERENCES_STORAGE_KEY]);
    expect(raw.version).toBe(PREFERENCES_SCHEMA_VERSION);
    expect(loadPreferences(storage)).toEqual(FULL_PREFS);
  });

  it('returns defaults when storage is empty', () => {
    expect(loadPreferences(fakeStorage())).toEqual(DEFAULT_PREFERENCES);
  });

  it('falls back to defaults on corrupted JSON', () => {
    const storage = fakeStorage({ [PREFERENCES_STORAGE_KEY]: '{not json!!' });
    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
    const storage2 = fakeStorage({ [PREFERENCES_STORAGE_KEY]: 'null' });
    expect(loadPreferences(storage2)).toEqual(DEFAULT_PREFERENCES);
    const storage3 = fakeStorage({ [PREFERENCES_STORAGE_KEY]: '"a string"' });
    expect(loadPreferences(storage3)).toEqual(DEFAULT_PREFERENCES);
  });

  it('discards mismatched schema versions entirely', () => {
    const storage = fakeStorage({
      [PREFERENCES_STORAGE_KEY]: JSON.stringify({ version: 999, ...FULL_PREFS })
    });
    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
    const noVersion = fakeStorage({
      [PREFERENCES_STORAGE_KEY]: JSON.stringify({ ...FULL_PREFS })
    });
    expect(loadPreferences(noVersion)).toEqual(DEFAULT_PREFERENCES);
  });

  it('rejects an unknown profile id to the default, keeping valid siblings', () => {
    const storage = fakeStorage({
      [PREFERENCES_STORAGE_KEY]: JSON.stringify({
        version: PREFERENCES_SCHEMA_VERSION,
        ...FULL_PREFS,
        profileId: 'bogus-profile'
      })
    });
    const loaded = loadPreferences(storage);
    expect(loaded.profileId).toBe(DEFAULT_PREFERENCES.profileId);
    expect(loaded.startNode).toBe('plv');
    expect(loaded.isDiscounted).toBe(true);
    expect(loaded.trainPreference).toBe('sjt');
  });

  it('sanitizes wrong-typed/out-of-range fields per-field', () => {
    const loaded = sanitizePreferences({
      startNode: 42,
      destinationNode: null,
      isDiscounted: 'yes',
      tricycleMode: 'premium',
      busPreference: 7,
      trainPreference: 'free',
      profileId: 'kaunting-sakay'
    });
    expect(loaded).toEqual({
      startNode: '',
      destinationNode: '',
      isDiscounted: false,
      tricycleMode: 'shared',
      busPreference: 'aircon',
      trainPreference: 'svc',
      profileId: 'kaunting-sakay'
    });
    expect(sanitizePreferences(undefined)).toEqual(DEFAULT_PREFERENCES);
    expect(sanitizePreferences(null)).toEqual(DEFAULT_PREFERENCES);
  });

  it('rejects unknown node ids when a valid-id set is supplied', () => {
    const valid = new Set(['plv', 'monumento']);
    const loaded = sanitizePreferences(
      { startNode: 'plv', destinationNode: 'ghost-node', profileId: 'pinakamura' },
      valid
    );
    expect(loaded.startNode).toBe('plv');
    expect(loaded.destinationNode).toBe('');
    const storage = fakeStorage();
    savePreferences({ ...FULL_PREFS, startNode: 'ghost-node' }, storage);
    expect(loadPreferences(storage, valid).startNode).toBe('');
    expect(loadPreferences(storage, valid).destinationNode).toBe('monumento');
  });

  it('handles storage throwing on read silently (defaults, no crash)', () => {
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {},
      removeItem: () => {}
    };
    expect(loadPreferences(throwing)).toEqual(DEFAULT_PREFERENCES);
    expect(readStorageValue('k', throwing)).toBeNull();
  });

  it('handles storage throwing on write silently (quota errors)', () => {
    const throwing = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {}
    };
    expect(savePreferences(FULL_PREFS, throwing)).toBe(false);
    expect(writeStorageValue('k', 'v', throwing)).toBe(false);
  });

  it('is safe with no storage at all (undefined default, node environment)', () => {
    // Vitest node env has no window: default storage must be a silent no-op.
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(savePreferences(FULL_PREFS)).toBe(true);
  });

  it('persists only inputs (no derived results in the payload)', () => {
    const storage = fakeStorage();
    savePreferences(FULL_PREFS, storage);
    const raw = JSON.parse(storage.dump()[PREFERENCES_STORAGE_KEY]);
    expect(Object.keys(raw).sort()).toEqual(
      [
        'version',
        'startNode',
        'destinationNode',
        'isDiscounted',
        'tricycleMode',
        'busPreference',
        'trainPreference',
        'profileId'
      ].sort()
    );
  });
});
