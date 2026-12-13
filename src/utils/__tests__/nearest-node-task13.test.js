import { describe, it, expect } from 'vitest';
import {
  NEAREST_STOP_THRESHOLD_METERS,
  describeNearestStop,
  findNearestNode,
  haversineMeters
} from '../nearest-node';

const NODES = [
  { id: 'plv', name: 'Pamantasan ng Lungsod ng Valenzuela (PLV)', lat: 14.6993, lng: 120.9754 },
  { id: 'val_city_hall', name: 'Valenzuela City Hall', lat: 14.6812, lng: 120.9763 },
  { id: 'monumento', name: 'Monumento (Caloocan)', lat: 14.6574, lng: 120.9842 }
];

describe('haversineMeters', () => {
  it('is zero for the same point', () => {
    expect(haversineMeters({ lat: 14.6993, lng: 120.9754 }, { lat: 14.6993, lng: 120.9754 })).toBe(0);
  });

  it('measures PLV to Valenzuela City Hall at roughly 2.01 km', () => {
    const meters = haversineMeters({ lat: 14.6993, lng: 120.9754 }, { lat: 14.6812, lng: 120.9763 });
    expect(meters).toBeGreaterThan(1990);
    expect(meters).toBeLessThan(2040);
  });

  it('is symmetric and handles antipodal points without NaN', () => {
    const a = { lat: 14.6993, lng: 120.9754 };
    const b = { lat: -14.6993, lng: -59.0246 };
    expect(haversineMeters(a, b)).toBeCloseTo(haversineMeters(b, a), 6);
    expect(Number.isFinite(haversineMeters({ lat: 90, lng: 0 }, { lat: -90, lng: 180 }))).toBe(true);
  });
});

describe('findNearestNode', () => {
  it('returns null when there are no nodes', () => {
    expect(findNearestNode([], { lat: 14.6993, lng: 120.9754 })).toBeNull();
  });

  it('picks the closest node with its distance', () => {
    const nearest = findNearestNode(NODES, { lat: 14.6997, lng: 120.9756 });
    expect(nearest?.node.id).toBe('plv');
    expect(nearest?.distanceMeters).toBeCloseTo(haversineMeters({ lat: 14.6997, lng: 120.9756 }, NODES[0]), 6);
  });

  it('keeps dataset order on an exact tie (stable, deterministic)', () => {
    const tie = [
      { id: 'first', name: 'First', lat: 0, lng: 0.001 },
      { id: 'second', name: 'Second', lat: 0, lng: -0.001 }
    ];
    expect(findNearestNode(tie, { lat: 0, lng: 0 })?.node.id).toBe('first');
  });
});

describe('describeNearestStop (threshold + honest copy)', () => {
  it('snaps only within the documented 500 m radius', () => {
    expect(NEAREST_STOP_THRESHOLD_METERS).toBe(500);
  });

  it('within the radius: names the stop and the metered distance', () => {
    const result = describeNearestStop({ node: NODES[0], distanceMeters: 120.4 });
    expect(result).toEqual({
      withinThreshold: true,
      message: 'Closest stop: Pamantasan ng Lungsod ng Valenzuela (PLV), 120 m away.'
    });
  });

  it('exactly on the threshold still snaps (inclusive)', () => {
    const result = describeNearestStop({ node: NODES[0], distanceMeters: 500 });
    expect(result.withinThreshold).toBe(true);
  });

  it('beyond the radius: says there is no stop near you and gives the honest distance', () => {
    const result = describeNearestStop({ node: NODES[1], distanceMeters: 2013.6 });
    expect(result).toEqual({
      withinThreshold: false,
      message:
        'No stops near you. The closest stop is Valenzuela City Hall, 2.0 km away. Choose a stop manually.'
    });
  });

  it('uses meters below one kilometer in the miss copy', () => {
    const result = describeNearestStop({ node: NODES[2], distanceMeters: 640 });
    expect(result.message).toBe(
      'No stops near you. The closest stop is Monumento (Caloocan), 640 m away. Choose a stop manually.'
    );
  });

  it('decides on the printed whole metres, so "500 m away" never refuses to snap', () => {
    const snaps = describeNearestStop({ node: NODES[0], distanceMeters: 500.4 });
    expect(snaps.withinThreshold).toBe(true);
    expect(snaps.message).toContain(', 500 m away.');
    const misses = describeNearestStop({ node: NODES[0], distanceMeters: 500.6 });
    expect(misses.withinThreshold).toBe(false);
    expect(misses.message).toContain('501 m away');
  });
});
