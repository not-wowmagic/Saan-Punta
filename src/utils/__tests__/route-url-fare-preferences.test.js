import { describe, it, expect } from 'vitest';
import {
  encodeRouteParams,
  decodeRouteParams,
  buildShareUrl,
  ROUTE_URL_PARAM_NAMES,
  ROUTE_URL_PREF_PARAMS
} from '../route-url';

const VALID_NODES = new Set(['plv', 'monumento']);

describe('share URL fare preferences (PR-12 slice 5)', () => {
  it('registers short stable names and includes them in the full param list', () => {
    expect(ROUTE_URL_PREF_PARAMS).toEqual({ tricycle: 'tricycle', bus: 'bus', train: 'train' });
    for (const name of ['tricycle', 'bus', 'train']) {
      expect(ROUTE_URL_PARAM_NAMES).toContain(name);
    }
  });

  it('encodes non-default fare preferences only', () => {
    expect(
      encodeRouteParams({
        startNode: 'plv',
        tricycleMode: 'special',
        busPreference: 'ordinary',
        trainPreference: 'sjt',
        maxFare: 40
      })
    ).toBe('from=plv&budget=40&tricycle=special&bus=ordinary&train=sjt');
    expect(
      encodeRouteParams({
        startNode: 'plv',
        tricycleMode: 'shared',
        busPreference: 'aircon',
        trainPreference: 'svc'
      })
    ).toBe('from=plv');
  });

  it('round-trips every fare preference through encode → decode', () => {
    const input = {
      startNode: 'plv',
      destinationNode: 'monumento',
      tricycleMode: 'special',
      busPreference: 'ordinary',
      trainPreference: 'sjt'
    };
    expect(decodeRouteParams(encodeRouteParams(input), { validNodeIds: VALID_NODES })).toEqual(input);
  });

  it('accepts both wire forms for each fare preference', () => {
    expect(decodeRouteParams('tricycle=special')).toEqual({ tricycleMode: 'special' });
    expect(decodeRouteParams('tricycle=shared')).toEqual({ tricycleMode: 'shared' });
    expect(decodeRouteParams('bus=ordinary')).toEqual({ busPreference: 'ordinary' });
    expect(decodeRouteParams('bus=aircon')).toEqual({ busPreference: 'aircon' });
    expect(decodeRouteParams('train=sjt')).toEqual({ trainPreference: 'sjt' });
    expect(decodeRouteParams('train=svc')).toEqual({ trainPreference: 'svc' });
  });

  it('omits unknown/garbage fare-preference values (fall through, never throw)', () => {
    expect(decodeRouteParams('tricycle=premium&bus=coach&train=free')).toEqual({});
    expect(decodeRouteParams('tricycle=&bus=&train=')).toEqual({});
    expect(decodeRouteParams('tricycle=SPECIAL&bus=Aircon&train=SJT')).toEqual({});
    expect(decodeRouteParams('tricycle=special&bus=coach', { validNodeIds: VALID_NODES })).toEqual({
      tricycleMode: 'special'
    });
  });

  it('keeps the legacy four-param link decoding exactly as before', () => {
    expect(
      decodeRouteParams('from=plv&to=monumento&profile=pinakamura&discount=0', {
        validNodeIds: VALID_NODES
      })
    ).toEqual({
      startNode: 'plv',
      destinationNode: 'monumento',
      profileId: 'pinakamura',
      isDiscounted: false
    });
  });

  it('builds a full share link carrying prefs + caps and decodes it back', () => {
    const input = {
      startNode: 'plv',
      destinationNode: 'monumento',
      profileId: 'pinakamadali',
      isDiscounted: true,
      tricycleMode: 'special',
      busPreference: 'ordinary',
      trainPreference: 'sjt',
      maxFare: 45.5,
      maxWalkDistanceKm: 2
    };
    const url = buildShareUrl('https://saanpunta.example/', input);
    expect(decodeRouteParams(new URL(url).search, { validNodeIds: VALID_NODES })).toEqual(input);
  });
});
