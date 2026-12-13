import { describe, it, expect } from 'vitest';
import {
  encodeRouteParams,
  decodeRouteParams,
  ROUTE_URL_MODE_PARAMS,
  ROUTE_URL_PARAM_NAMES
} from '../route-url';
import { ALL_MODES } from '../profiles';

const VALID_NODES = new Set(['plv', 'monumento']);

describe('share URL excluded modes (PR-12 slice 9)', () => {
  it('registers exclude= and includes it in the full param list', () => {
    expect(ROUTE_URL_MODE_PARAMS).toEqual({ exclude: 'exclude' });
    expect(ROUTE_URL_PARAM_NAMES).toContain('exclude');
  });

  it('encodes the list in canonical mode order and omits empty lists', () => {
    expect(encodeRouteParams({ startNode: 'plv', excludedModes: ['walk', 'bus', 'bus'] })).toBe(
      'from=plv&exclude=bus%2Cwalk'
    );
    expect(encodeRouteParams({ startNode: 'plv', excludedModes: [] })).toBe('from=plv');
    expect(encodeRouteParams({ startNode: 'plv', excludedModes: ['flying'] })).toBe('from=plv');
  });

  it('decodes a valid comma list, dropping unknown/blank entries', () => {
    expect(decodeRouteParams('exclude=bus,train')).toEqual({ excludedModes: ['bus', 'train'] });
    expect(decodeRouteParams('exclude=walk,bus,walk')).toEqual({ excludedModes: ['bus', 'walk'] });
    expect(decodeRouteParams('exclude=bus,flying')).toEqual({ excludedModes: ['bus'] });
    expect(decodeRouteParams('exclude=,bus,')).toEqual({ excludedModes: ['bus'] });
    expect(decodeRouteParams('exclude=')).toEqual({});
    expect(decodeRouteParams('exclude=flying')).toEqual({});
  });

  it('round-trips every mode and a representative subset', () => {
    const all = decodeRouteParams(encodeRouteParams({ excludedModes: [...ALL_MODES] }));
    expect(all).toEqual({ excludedModes: [...ALL_MODES] });
    const some = { startNode: 'plv', excludedModes: ['taxi', 'tricycle', 'walk'] };
    expect(decodeRouteParams(encodeRouteParams(some), { validNodeIds: VALID_NODES })).toEqual(some);
  });

  it('leaves legacy links untouched and tolerant of garbage', () => {
    expect(decodeRouteParams('from=plv&to=monumento')).toEqual({
      startNode: 'plv',
      destinationNode: 'monumento'
    });
    expect(() => decodeRouteParams('exclude=%%%%')).not.toThrow();
  });
});
