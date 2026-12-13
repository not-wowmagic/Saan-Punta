import { describe, it, expect } from 'vitest';
import {
  capLimitMessage,
  ALL_MODES_EXCLUDED_MESSAGE,
  ALL_MODES_EXCLUDED_TITLE
} from '../empty-state';

describe('caps empty-state copy (PR-12 slice 4)', () => {
  it('returns null when no cap is set', () => {
    expect(capLimitMessage({})).toBeNull();
    expect(capLimitMessage({ maxFare: undefined, maxWalkDistanceKm: undefined })).toBeNull();
  });

  it('names the fare limit with a peso sign', () => {
    expect(capLimitMessage({ maxFare: 50 })).toBe(
      'No routes under ₱50. Raise the limit or clear it.'
    );
    expect(capLimitMessage({ maxFare: 55.5 })).toBe(
      'No routes under ₱55.5. Raise the limit or clear it.'
    );
  });

  it('names the walking limit in km', () => {
    expect(capLimitMessage({ maxWalkDistanceKm: 2 })).toBe(
      'No routes with at most 2 km of walking. Raise the limit or clear it.'
    );
  });

  it('names both limits together, in a readable sentence', () => {
    expect(capLimitMessage({ maxFare: 50, maxWalkDistanceKm: 1.5 })).toBe(
      'No routes under ₱50 with at most 1.5 km of walking. Raise the limit or clear it.'
    );
  });

  it('carries honest fixed copy for the all-modes-excluded case', () => {
    expect(ALL_MODES_EXCLUDED_TITLE).toBe('All Modes Excluded');
    expect(ALL_MODES_EXCLUDED_MESSAGE).toBe(
      'Every transport mode is excluded, so no route can be built. Re-enable at least one mode in Fares & Transport Preferences.'
    );
  });
});
