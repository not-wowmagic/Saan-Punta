import { describe, it, expect } from 'vitest';
import {
  encodeRouteParams,
  decodeRouteParams,
  buildShareUrl,
  ROUTE_URL_PARAMS
} from '../route-url';
import { ROUTING_PROFILES } from '../profiles';

const VALID_NODES = new Set(['plv', 'monumento', 'cubao', 'a b&c=d']);
const ALL_PROFILES = Object.keys(ROUTING_PROFILES);

describe('encodeRouteParams', () => {
  it('encodes from/to/profile/discount with the exact param names', () => {
    expect(ROUTE_URL_PARAMS).toEqual({ from: 'from', to: 'to', profile: 'profile', discount: 'discount' });
    const encoded = encodeRouteParams({
      startNode: 'plv',
      destinationNode: 'monumento',
      profileId: 'pinakamadali',
      isDiscounted: true
    });
    expect(encoded).toBe('from=plv&to=monumento&profile=pinakamadali&discount=1');
  });

  it('omits empty/unset fields and a false discount', () => {
    expect(encodeRouteParams({})).toBe('');
    expect(encodeRouteParams({ startNode: '', destinationNode: '', profileId: '', isDiscounted: false })).toBe('');
    expect(encodeRouteParams({ startNode: 'plv' })).toBe('from=plv');
  });

  it('URL-escapes special characters in ids', () => {
    const encoded = encodeRouteParams({ startNode: 'a b&c=d' });
    expect(encoded).toBe('from=a+b%26c%3Dd');
  });
});

describe('decodeRouteParams', () => {
  it('round-trips encode → decode exactly', () => {
    const input = {
      startNode: 'plv',
      destinationNode: 'monumento',
      profileId: 'pinakamadali',
      isDiscounted: true
    };
    expect(decodeRouteParams(encodeRouteParams(input), { validNodeIds: VALID_NODES })).toEqual(input);
    expect(decodeRouteParams(`?${encodeRouteParams(input)}`, { validNodeIds: VALID_NODES })).toEqual(input);
    expect(
      decodeRouteParams(new URLSearchParams(encodeRouteParams(input)), { validNodeIds: VALID_NODES })
    ).toEqual(input);
  });

  it('returns {} for absent/empty params', () => {
    expect(decodeRouteParams('')).toEqual({});
    expect(decodeRouteParams('?')).toEqual({});
    expect(decodeRouteParams(null)).toEqual({});
    expect(decodeRouteParams(undefined)).toEqual({});
    expect(decodeRouteParams('unrelated=1')).toEqual({});
  });

  it('omits an unknown profile id (falls through to persisted/default)', () => {
    expect(
      decodeRouteParams('from=plv&profile=bogus-profile', { validNodeIds: VALID_NODES })
    ).toEqual({ startNode: 'plv' });
  });

  it('omits unknown node ids when a valid set is supplied', () => {
    expect(
      decodeRouteParams('from=ghost-node&to=monumento', { validNodeIds: VALID_NODES })
    ).toEqual({ destinationNode: 'monumento' });
  });

  it('omits a malformed discount value', () => {
    expect(decodeRouteParams('discount=banana')).toEqual({});
    expect(decodeRouteParams('discount=yes')).toEqual({});
    expect(decodeRouteParams('discount=2')).toEqual({});
  });

  it('accepts discount 1/true as true and 0/false as false', () => {
    expect(decodeRouteParams('discount=1')).toEqual({ isDiscounted: true });
    expect(decodeRouteParams('discount=true')).toEqual({ isDiscounted: true });
    expect(decodeRouteParams('discount=0')).toEqual({ isDiscounted: false });
    expect(decodeRouteParams('discount=false')).toEqual({ isDiscounted: false });
  });

  it('round-trips special characters in node ids', () => {
    const encoded = encodeRouteParams({ startNode: 'a b&c=d' });
    expect(decodeRouteParams(encoded, { validNodeIds: VALID_NODES })).toEqual({ startNode: 'a b&c=d' });
  });

  it('validates profiles against the real profile set by default', () => {
    expect(decodeRouteParams('profile=no-taxi-no-moto-taxi')).toEqual({ profileId: 'no-taxi-no-moto-taxi' });
    expect(decodeRouteParams('profile=pinakamura')).toEqual({ profileId: 'pinakamura' });
    expect(ALL_PROFILES).toContain('pinakamadali');
  });
});

describe('buildShareUrl', () => {
  it('builds an absolute share URL replacing any existing query/hash', () => {
    expect(
      buildShareUrl('https://saanpunta.example/?from=old#results', {
        startNode: 'plv',
        destinationNode: 'monumento',
        profileId: 'pinakamadali',
        isDiscounted: true
      })
    ).toBe('https://saanpunta.example/?from=plv&to=monumento&profile=pinakamadali&discount=1');
  });

  it('round-trips through decodeRouteParams', () => {
    const url = buildShareUrl('http://127.0.0.1:4173/', {
      startNode: 'plv',
      destinationNode: 'cubao',
      profileId: 'kaunting-sakay',
      isDiscounted: false
    });
    const decoded = decodeRouteParams(new URL(url).search, { validNodeIds: VALID_NODES });
    // discount=false is omitted on encode → absent on decode (falls through).
    expect(decoded).toEqual({
      startNode: 'plv',
      destinationNode: 'cubao',
      profileId: 'kaunting-sakay'
    });
  });
});
