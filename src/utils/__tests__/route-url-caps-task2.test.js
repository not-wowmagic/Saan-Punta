import { describe, it, expect } from 'vitest';
import {
  encodeRouteParams,
  decodeRouteParams,
  buildShareUrl,
  ROUTE_URL_PARAM_NAMES,
  ROUTE_URL_CAP_PARAMS
} from '../route-url';
import { MAX_FARE_CAP, MAX_WALK_CAP } from '../caps';

const VALID_NODES = new Set(['plv', 'monumento', 'cubao']);

describe('share URL caps: budget=/walk= (PR-12 slice 2)', () => {
  it('registers the short param names and exposes the full param list', () => {
    expect(ROUTE_URL_CAP_PARAMS).toEqual({ budget: 'budget', walk: 'walk' });
    for (const name of ['from', 'to', 'profile', 'discount', 'budget', 'walk']) {
      expect(ROUTE_URL_PARAM_NAMES).toContain(name);
    }
  });

  it('encodes set caps with the short names, in a stable order', () => {
    expect(
      encodeRouteParams({
        startNode: 'plv',
        destinationNode: 'monumento',
        profileId: 'pinakamadali',
        isDiscounted: true,
        maxFare: 55.5,
        maxWalkDistanceKm: 1.8
      })
    ).toBe('from=plv&to=monumento&profile=pinakamadali&discount=1&budget=55.5&walk=1.8');
  });

  it('omits caps when unset or invalid, keeping legacy links byte-identical', () => {
    expect(encodeRouteParams({ startNode: 'plv' })).toBe('from=plv');
    expect(
      encodeRouteParams({ startNode: 'plv', maxFare: 0, maxWalkDistanceKm: -2 })
    ).toBe('from=plv');
    expect(
      encodeRouteParams({ startNode: 'plv', maxFare: MAX_FARE_CAP + 1, maxWalkDistanceKm: MAX_WALK_CAP + 1 })
    ).toBe('from=plv');
  });

  it('round-trips both caps through encode → decode', () => {
    const input = { startNode: 'plv', destinationNode: 'cubao', maxFare: 42.25, maxWalkDistanceKm: 2.5 };
    expect(decodeRouteParams(encodeRouteParams(input), { validNodeIds: VALID_NODES })).toEqual(input);
  });

  it('decodes numeric text, including decimals and the documented boundaries', () => {
    expect(decodeRouteParams('budget=50')).toEqual({ maxFare: 50 });
    expect(decodeRouteParams('walk=1.25')).toEqual({ maxWalkDistanceKm: 1.25 });
    expect(decodeRouteParams(`budget=${MAX_FARE_CAP}&walk=${MAX_WALK_CAP}`)).toEqual({
      maxFare: MAX_FARE_CAP,
      maxWalkDistanceKm: MAX_WALK_CAP
    });
    // '+' in a query string decodes to a space, so this is the plain "12.5".
    expect(decodeRouteParams('budget=+12.5')).toEqual({ maxFare: 12.5 });
  });

  it('ignores malformed/out-of-range caps without throwing or half-applying', () => {
    for (const query of [
      'budget=banana',
      'budget=',
      'budget=0',
      'budget=-5',
      'budget=NaN',
      'budget=Infinity',
      'budget=1e309',
      `budget=${MAX_FARE_CAP + 0.01}`,
      'walk=0',
      'walk=-1',
      'walk=',
      'walk=abc',
      `walk=${MAX_WALK_CAP + 0.01}`
    ]) {
      expect(decodeRouteParams(query)).toEqual({});
    }
    expect(decodeRouteParams('from=plv&budget=banana&walk=2', { validNodeIds: VALID_NODES })).toEqual({
      startNode: 'plv',
      maxWalkDistanceKm: 2
    });
  });

  it('leaves a legacy four-param link decoding exactly as before', () => {
    const legacy = 'from=plv&to=monumento&profile=pinakamadali&discount=1';
    expect(decodeRouteParams(legacy, { validNodeIds: VALID_NODES })).toEqual({
      startNode: 'plv',
      destinationNode: 'monumento',
      profileId: 'pinakamadali',
      isDiscounted: true
    });
  });

  it('buildShareUrl carries both caps and drops unrelated query/hash', () => {
    const url = buildShareUrl('https://saanpunta.example/?from=old#results', {
      startNode: 'plv',
      maxFare: 30,
      maxWalkDistanceKm: 3
    });
    expect(url).toBe('https://saanpunta.example/?from=plv&budget=30&walk=3');
    expect(decodeRouteParams(new URL(url).search, { validNodeIds: VALID_NODES })).toEqual({
      startNode: 'plv',
      maxFare: 30,
      maxWalkDistanceKm: 3
    });
  });
});
