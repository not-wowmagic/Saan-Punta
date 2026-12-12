import { describe, it, expect } from 'vitest';
import { compactDataset, expandDataset } from '../compact-dataset';
import routesData from '../../data/routes.json';

// PR-04 encoding proof: the compact tuple form emitted at build time
// must expand back to objects deep-equal to the source dataset
// (nodes/legs), preserving every field's presence exactly —
// fare_type:null (free) vs absent, flat_fare:0 vs absent,
// bidirectional:false vs absent, route_name:null vs absent.

describe('compactDataset/expandDataset round-trip', () => {
  it('real dataset: expand(compact(source)) strict-equals source nodes/legs', () => {
    const expanded = expandDataset(compactDataset(routesData));
    expect(expanded).toStrictEqual({ nodes: routesData.nodes, legs: routesData.legs });
  });

  it('drops the source-only _comment from the shipped form', () => {
    const compact = compactDataset(routesData);
    expect(compact).not.toHaveProperty('_comment');
    expect(expandDataset(compact)).not.toHaveProperty('_comment');
  });

  it('preserves presence distinctions on a synthetic dataset', () => {
    const synth = {
      nodes: [
        { id: 'a', name: 'Alpha', lat: 14.6, lng: 121.0 },
        { id: 'b', name: 'Beta', lat: 14.7, lng: 121.1 }
      ],
      legs: [
        // All optionals absent (route_name, fare_type, notes, flat_fare, bidirectional).
        { id: 's1', from: 'a', to: 'b', mode: 'walk', distance_km: 0.4 },
        // Explicit nulls: fare_type null = free walk; route_name null.
        { id: 's2', from: 'a', to: 'b', mode: 'walk', route_name: null, distance_km: 0.4, fare_type: null, notes: 'Walk it.' },
        // flat_fare 0 is meaningful (present zero vs absent) and notes present.
        { id: 's3', from: 'a', to: 'b', mode: 'tricycle', route_name: 'TODA', distance_km: 1.2, fare_type: 'tricycle', notes: '', flat_fare: 0 },
        // notes absent but flat_fare present: internal null placeholder.
        { id: 's4', from: 'b', to: 'a', mode: 'tricycle', route_name: null, distance_km: 1.2, fare_type: 'tricycle', flat_fare: 35 },
        // One-way marker present, no flat_fare (trailing null kept before false).
        { id: 's5', from: 'a', to: 'b', mode: 'train', route_name: 'LRT-1', distance_km: 3.1, fare_type: 'ordinary', bidirectional: false },
        // Explicit bidirectional:true preserved (validator never emits it today, codec must not collapse it to absent).
        { id: 's6', from: 'a', to: 'b', mode: 'bus', route_name: 'EDSA Carousel', distance_km: 4.0, fare_type: 'aircon', bidirectional: true }
      ]
    };
    expect(expandDataset(compactDataset(synth))).toStrictEqual(synth);
  });

  it('throws TypeError on malformed payloads instead of returning corrupt data', () => {
    expect(() => expandDataset(null)).toThrow(TypeError);
    expect(() => expandDataset('nope')).toThrow(TypeError);
    expect(() => expandDataset({ v: 2, nodes: [], legs: [] })).toThrow(TypeError);
    expect(() => expandDataset({ nodes: [], legs: [] })).toThrow(TypeError);
    expect(() => expandDataset({ v: 1, nodes: [['only-id']], legs: [] })).toThrow(TypeError);
    expect(() => expandDataset({ v: 1, nodes: [], legs: [['short']] })).toThrow(TypeError);
    // Wrong-typed slots must throw, never cast through or silently drop.
    expect(() => expandDataset({ v: 1, nodes: [['a', 'Alpha', 'bad', 121.0]], legs: [] })).toThrow(TypeError);
    expect(() => expandDataset({ v: 1, nodes: [[42, 'Alpha', 14.6, 121.0]], legs: [] })).toThrow(TypeError);
    expect(() =>
      expandDataset({ v: 1, nodes: [], legs: [['x', 'a', 'b', 'walk', null, 'far', null]] })
    ).toThrow(TypeError);
    expect(() =>
      expandDataset({ v: 1, nodes: [], legs: [['x', 'a', 'b', 'walk', 123, 1, null]] })
    ).toThrow(TypeError);
    expect(() =>
      expandDataset({ v: 1, nodes: [], legs: [['x', 'a', 'b', 'walk', null, 1, null, 42]] })
    ).toThrow(TypeError);
    expect(() =>
      expandDataset({ v: 1, nodes: [], legs: [['x', 'a', 'b', 'tricycle', null, 1, 'tricycle', null, 'free']] })
    ).toThrow(TypeError);
    expect(() =>
      expandDataset({ v: 1, nodes: [], legs: [['x', 'a', 'b', 'bus', null, 1, 'aircon', null, null, 'yes']] })
    ).toThrow(TypeError);
    // Over-long tuples are malformed too (legs are 7..10 slots).
    expect(() =>
      expandDataset({ v: 1, nodes: [], legs: [['x', 'a', 'b', 'walk', null, 1, null, null, null, null, 'extra']] })
    ).toThrow(TypeError);
  });
});
