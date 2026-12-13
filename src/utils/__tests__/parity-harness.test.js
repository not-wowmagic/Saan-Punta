import { describe, expect, it } from 'vitest';
import routesData from '../../data/routes.json';
import {
  PARITY_CONFIGS,
  configsForGroup,
  diffFixture,
  expectedPairKeys,
  generateFixture,
  serializeFixture,
  signatureFor
} from './parity-harness';

function mkLeg(id, from, to, extra = {}) {
  return {
    id,
    from,
    to,
    mode: 'jeepney',
    route_name: `Line ${id}`,
    distance_km: 4,
    fare_type: 'traditional',
    ...extra
  };
}

describe('parity harness config matrix', () => {
  it('covers default + every profile x discount + fare-pref matrix + caps (36 configs)', () => {
    expect(configsForGroup('default')).toHaveLength(1);
    expect(configsForGroup('profiles')).toHaveLength(14);
    expect(configsForGroup('fareprefs')).toHaveLength(16);
    expect(configsForGroup('caps')).toHaveLength(5);
    expect(PARITY_CONFIGS).toHaveLength(36);
  });

  it('has unique config ids and fixture filenames', () => {
    expect(new Set(PARITY_CONFIGS.map((c) => c.id)).size).toBe(PARITY_CONFIGS.length);
    expect(new Set(PARITY_CONFIGS.map((c) => c.file)).size).toBe(PARITY_CONFIGS.length);
  });

  it('expects 56 x 55 ordered pairs (same-node excluded) on the real dataset', () => {
    const keys = expectedPairKeys(routesData.nodes);
    expect(keys).toHaveLength(56 * 55);
    expect(keys).not.toContain('plv>plv');
    expect(keys).toContain('plv>monumento');
    expect(keys).toContain('monumento>plv');
  });
});

describe('parity harness signature + coverage on a synthetic graph', () => {
  const legs = [mkLeg('ab', 'A', 'B'), mkLeg('bc', 'B', 'C')];
  const nodes = [{ id: 'A' }, { id: 'B' }, { id: 'C' }];

  it('records leg sequence, fares, fare text, distance, minutes, walk and transfers', () => {
    // A->C: two traditional jeep legs at 4km = 14 + 14, one transfer.
    expect(signatureFor(legs, 'A', 'C', {})).toEqual(['ab,bc', 28, 28, '₱28.00', 8, 32, 0, 1]);
    expect(signatureFor(legs, 'C', 'A', {})?.[0]).toBe('bc^,ab^');
  });

  it('records null for unreachable pairs instead of skipping them', () => {
    expect(signatureFor(legs, 'A', 'NOWHERE', {})).toBeNull();
    const fixture = generateFixture(legs, nodes, {});
    expect(Object.keys(fixture).sort()).toEqual(expectedPairKeys(nodes));
  });

  it('flags missing, extra and mismatched pairs (no silent skips)', () => {
    const golden = generateFixture(legs, nodes, {});
    const tampered = { ...golden, 'A>C': ['ab', 14, 14, 16, 0] };
    delete tampered['C>A'];
    tampered['A>A'] = null;

    const diff = diffFixture(golden, tampered);
    expect(diff.missing).toEqual(['C>A']);
    expect(diff.extra).toEqual(['A>A']);
    expect(diff.mismatched).toHaveLength(1);
    expect(diff.mismatched[0]).toContain('A>C');
  });

  it('serializes to valid JSON with one pair per line', () => {
    const fixture = generateFixture(legs, nodes, {});
    const serialized = serializeFixture(fixture);
    expect(JSON.parse(serialized)).toEqual(fixture);
    expect(serialized.trim().split('\n')).toHaveLength(Object.keys(fixture).length + 2);
  });
});
