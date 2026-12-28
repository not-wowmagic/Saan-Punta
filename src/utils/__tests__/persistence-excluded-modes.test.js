import { describe, it, expect } from 'vitest';
import { sanitizePreferences, savePreferences, loadPreferences, DEFAULT_PREFERENCES, PREFERENCES_STORAGE_KEY } from '../persistence';
import { ALL_MODES } from '../profiles';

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

const BASE = {
  startNode: 'plv',
  destinationNode: 'monumento',
  isDiscounted: false,
  tricycleMode: 'shared',
  busPreference: 'aircon',
  trainPreference: 'svc',
  profileId: 'recommended'
};

describe('persistence: excluded modes (PR-12 slice 9)', () => {
  it('defaults to no user exclusions', () => {
    expect(ALL_MODES).toEqual(['jeepney', 'bus', 'train', 'taxi', 'moto_taxi', 'tricycle', 'walk']);
    expect(DEFAULT_PREFERENCES.excludedModes).toBeUndefined();
    expect(sanitizePreferences(BASE).excludedModes).toBeUndefined();
  });

  it('round-trips a mode list in canonical dataset order', () => {
    const storage = fakeStorage();
    const prefs = { ...BASE, excludedModes: ['train', 'bus', 'train'] };
    savePreferences(prefs, storage);
    expect(loadPreferences(storage)).toEqual({ ...BASE, excludedModes: ['bus', 'train'] });
  });

  it('drops unknown/non-string entries and ignores a non-array payload', () => {
    expect(sanitizePreferences({ ...BASE, excludedModes: ['bus', 'flying', 7, null] }).excludedModes).toEqual([
      'bus'
    ]);
    expect(sanitizePreferences({ ...BASE, excludedModes: 'bus' }).excludedModes).toBeUndefined();
    expect(sanitizePreferences({ ...BASE, excludedModes: null }).excludedModes).toBeUndefined();
    expect(sanitizePreferences({ ...BASE, excludedModes: [] }).excludedModes).toBeUndefined();
    expect(sanitizePreferences({ ...BASE, excludedModes: ['nope'] }).excludedModes).toBeUndefined();
  });

  it('keeps the payload minimal: key omitted when empty, present when set', () => {
    const storage = fakeStorage();
    savePreferences({ ...BASE, excludedModes: [] }, storage);
    const empty = JSON.parse(storage.dump()[PREFERENCES_STORAGE_KEY]);
    expect(Object.keys(empty)).not.toContain('excludedModes');

    savePreferences({ ...BASE, excludedModes: ['walk'] }, storage);
    const set = JSON.parse(storage.dump()[PREFERENCES_STORAGE_KEY]);
    expect(set.excludedModes).toEqual(['walk']);
  });

  it('tolerates every mode being excluded (state is valid; the UI explains it)', () => {
    const storage = fakeStorage();
    savePreferences({ ...BASE, excludedModes: [...ALL_MODES] }, storage);
    expect(loadPreferences(storage).excludedModes).toEqual([...ALL_MODES]);
  });
});
