import { describe, it, expect } from 'vitest';
import {
  routeSignature,
  findRouteIndexBySignature,
  encodeRouteParams,
  decodeRouteParams,
  ROUTE_URL_SELECTION_PARAMS,
  ROUTE_URL_PARAM_NAMES
} from '../route-url';

/** Minimal RouteResult-shaped fixtures: only legs/direction matter here. */
const routes = [
  {
    legs: [
      { leg: { id: 'leg-a' }, isReversed: false },
      { leg: { id: 'leg-b' }, isReversed: true }
    ]
  },
  {
    legs: [{ leg: { id: 'leg-c' }, isReversed: false }]
  },
  {
    legs: [
      { leg: { id: 'leg-b' }, isReversed: true },
      { leg: { id: 'leg-a' }, isReversed: false }
    ]
  }
];

describe('selected-route URL param (PR-12 slice 7)', () => {
  it('registers route= and includes it in the full param list', () => {
    expect(ROUTE_URL_SELECTION_PARAMS).toEqual({ route: 'route' });
    expect(ROUTE_URL_PARAM_NAMES).toContain('route');
  });

  it('builds a stable signature from ordered leg ids + traversal direction', () => {
    expect(routeSignature(routes[0])).toBe('leg-a,leg-b^');
    expect(routeSignature(routes[1])).toBe('leg-c');
    expect(routeSignature(routes[2])).toBe('leg-b^,leg-a');
    // Distinct leg order/direction is a distinct route identity.
    expect(routeSignature(routes[0])).not.toBe(routeSignature(routes[2]));
  });

  it('finds the matching route index, or -1 when absent/unknown', () => {
    expect(findRouteIndexBySignature(routes, 'leg-c')).toBe(1);
    expect(findRouteIndexBySignature(routes, 'leg-b^,leg-a')).toBe(2);
    expect(findRouteIndexBySignature(routes, 'ghost')).toBe(-1);
    expect(findRouteIndexBySignature(routes, '')).toBe(-1);
    expect(findRouteIndexBySignature(routes, undefined)).toBe(-1);
    expect(findRouteIndexBySignature([], 'leg-c')).toBe(-1);
  });

  it('encodes route= last and round-trips it', () => {
    const encoded = encodeRouteParams({
      startNode: 'plv',
      maxFare: 40,
      tricycleMode: 'special',
      routeSignature: 'leg-a,leg-b^'
    });
    expect(encoded).toBe('from=plv&budget=40&tricycle=special&route=leg-a%2Cleg-b%5E');
    expect(decodeRouteParams(encoded)).toEqual({
      startNode: 'plv',
      maxFare: 40,
      tricycleMode: 'special',
      routeSignature: 'leg-a,leg-b^'
    });
  });

  it('omits an empty signature and ignores absent/garbage ones', () => {
    expect(encodeRouteParams({ startNode: 'plv', routeSignature: '' })).toBe('from=plv');
    expect(decodeRouteParams('route=')).toEqual({});
    expect(decodeRouteParams('route')).toEqual({});
  });

  it('keeps a legacy link free of selection state', () => {
    expect(decodeRouteParams('from=plv&to=monumento&discount=1')).toEqual({
      startNode: 'plv',
      destinationNode: 'monumento',
      isDiscounted: true
    });
  });
});
