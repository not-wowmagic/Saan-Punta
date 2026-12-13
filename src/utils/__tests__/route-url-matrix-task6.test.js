import { describe, it, expect } from 'vitest';
import { decodeRouteParams, encodeRouteParams } from '../route-url';
import shareLinks from './fixtures/share/links.json';

const VALID_NODES = new Set(['plv', 'monumento', 'cubao', 'recto']);

describe('share URL exhaustive matrix (PR-12 slice 6)', () => {
  const singles = [
    ['from=plv', { startNode: 'plv' }],
    ['to=monumento', { destinationNode: 'monumento' }],
    ['profile=pinakamadali', { profileId: 'pinakamadali' }],
    ['discount=1', { isDiscounted: true }],
    ['discount=0', { isDiscounted: false }],
    ['budget=50', { maxFare: 50 }],
    ['walk=2', { maxWalkDistanceKm: 2 }],
    ['tricycle=special', { tricycleMode: 'special' }],
    ['bus=ordinary', { busPreference: 'ordinary' }],
    ['train=sjt', { trainPreference: 'sjt' }],
    ['exclude=bus,walk', { excludedModes: ['bus', 'walk'] }],
    ['route=leg-1,leg-2%5E', { routeSignature: 'leg-1,leg-2^' }]
  ];

  it.each(singles)('decodes %s alone', (query, expected) => {
    expect(decodeRouteParams(query, { validNodeIds: VALID_NODES })).toEqual(expected);
  });

  const combos = [
    ['from=plv&to=monumento', { startNode: 'plv', destinationNode: 'monumento' }],
    ['budget=50&walk=1.5', { maxFare: 50, maxWalkDistanceKm: 1.5 }],
    [
      'tricycle=special&bus=ordinary&train=sjt',
      { tricycleMode: 'special', busPreference: 'ordinary', trainPreference: 'sjt' }
    ],
    [
      'from=plv&to=monumento&discount=1&budget=20&walk=1&tricycle=shared&bus=aircon&train=svc',
      {
        startNode: 'plv',
        destinationNode: 'monumento',
        isDiscounted: true,
        maxFare: 20,
        maxWalkDistanceKm: 1,
        tricycleMode: 'shared',
        busPreference: 'aircon',
        trainPreference: 'svc'
      }
    ],
    [
      'exclude=taxi,walk&route=leg-1%2Cleg-2%5E',
      { excludedModes: ['taxi', 'walk'], routeSignature: 'leg-1,leg-2^' }
    ]
  ];

  it.each(combos)('decodes combo %s', (query, expected) => {
    expect(decodeRouteParams(query, { validNodeIds: VALID_NODES })).toEqual(expected);
  });

  it('is order-independent and accepts leading ? / URLSearchParams', () => {
    const shuffled =
      'train=sjt&walk=2&from=plv&tricycle=special&budget=45.5&to=monumento&bus=ordinary&discount=1&profile=pinakamadali';
    const expected = {
      startNode: 'plv',
      destinationNode: 'monumento',
      profileId: 'pinakamadali',
      isDiscounted: true,
      maxFare: 45.5,
      maxWalkDistanceKm: 2,
      tricycleMode: 'special',
      busPreference: 'ordinary',
      trainPreference: 'sjt'
    };
    expect(decodeRouteParams(shuffled, { validNodeIds: VALID_NODES })).toEqual(expected);
    expect(decodeRouteParams(`?${shuffled}`, { validNodeIds: VALID_NODES })).toEqual(expected);
    expect(decodeRouteParams(new URLSearchParams(shuffled), { validNodeIds: VALID_NODES })).toEqual(expected);
  });

  const garbage = [
    'profile=bogus',
    'discount=banana',
    'budget=banana',
    'budget=0',
    'budget=-4',
    'walk=NaN',
    'walk=0',
    'walk=10000',
    'budget=1e3',
    'budget=0x10',
    'tricycle=premium',
    'bus=coach',
    'train=free',
    'from=ghost-node',
    'to=ghost-node'
  ];

  it.each(garbage)('omits invalid value in %s without throwing', (query) => {
    expect(decodeRouteParams(query, { validNodeIds: VALID_NODES })).toEqual({});
  });

  it('never throws on malformed query strings', () => {
    const inputs = ['', '?', '&&&', '=', 'from=%', 'from=%E0%A4%A', 'budget=1e', 'walk=.', '\u0000=1', 'from'];
    for (const input of inputs) {
      expect(() => decodeRouteParams(input)).not.toThrow();
    }
  });

  it('encodes only the supported fields, in the stable order', () => {
    expect(
      encodeRouteParams({
        startNode: 'plv',
        destinationNode: 'monumento',
        profileId: 'pinakamura',
        isDiscounted: true,
        maxFare: 20,
        maxWalkDistanceKm: 1,
        tricycleMode: 'special',
        busPreference: 'ordinary',
        trainPreference: 'sjt',
        excludedModes: ['bus'],
        routeSignature: 'leg-a,leg-b^'
      })
    ).toBe(
      'from=plv&to=monumento&profile=pinakamura&discount=1&budget=20&walk=1&tricycle=special&bus=ordinary&train=sjt&exclude=bus&route=leg-a%2Cleg-b%5E'
    );
  });
});

describe('share-link fixtures round-trip exactly (PR-12 slices 6 + 11)', () => {
  it.each(shareLinks)('$name decodes and re-encodes as recorded', ({ query, decoded, encoded }) => {
    const live = decodeRouteParams(query, { validNodeIds: VALID_NODES });
    expect(live).toEqual(decoded);
    expect(encodeRouteParams(live)).toBe(encoded);
    // Encoding is stable through a decode/encode cycle (a shared link is stable).
    const once = encodeRouteParams(live);
    expect(encodeRouteParams(decodeRouteParams(once, { validNodeIds: VALID_NODES }))).toBe(once);
  });
});
