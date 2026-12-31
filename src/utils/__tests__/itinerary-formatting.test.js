import { describe, it, expect } from 'vitest';
import { formatItinerary } from '../itinerary';

const nodesById = {
  a: { id: 'a', name: 'Alpha Terminal', lat: 0, lng: 0 },
  b: { id: 'b', name: 'Beta Junction', lat: 0, lng: 0 },
  c: { id: 'c', name: 'Gamma Market', lat: 0, lng: 0 }
};

function leg(overrides) {
  return {
    leg: { mode: 'jeepney', route_name: 'Alpha - Gamma', distance_km: 3.2, fare_type: 'traditional' },
    fromNode: 'a',
    toNode: 'b',
    isReversed: false,
    fareDetails: { fare: 13, isRange: false, text: '₱13.00' },
    distance: 3.2,
    etaMinutes: 12.4,
    ...overrides
  };
}

const route = {
  legs: [
    leg({}),
    leg({
      leg: { mode: 'walk', route_name: null, distance_km: 0.4, fare_type: null },
      fromNode: 'b',
      toNode: 'c',
      fareDetails: { fare: 0, isRange: false, text: 'Free' },
      distance: 0.4,
      etaMinutes: 5
    })
  ],
  totalDistance: 3.6,
  minTotalFare: 13,
  maxTotalFare: 13,
  isRange: false,
  fareText: '₱13.00',
  legCount: 2,
  transferCount: 1,
  totalEtaMinutes: 17.4,
  totalWalkDistance: 0.4
};

describe('formatItinerary (plain-text clipboard payload)', () => {
  it('writes a stable, human-readable itinerary', () => {
    expect(
      formatItinerary({
        route,
        nodesById,
        startNode: 'a',
        destinationNode: 'c',
        isDiscounted: false,
        profileLabel: 'Pinakamadali'
      })
    ).toBe(
      [
        'Saan Punta — commute itinerary',
        'Alpha Terminal → Gamma Market',
        'Fare: ₱13.00 · 3.6 km · ~18 min · 1 transfer',
        'Walk: 0.4 km',
        'Profile: Pinakamadali',
        '',
        '1. Jeepney (Alpha - Gamma)',
        '   Alpha Terminal → Beta Junction',
        '   3.2 km · ~13 min · ₱13.00',
        '',
        '2. Walk',
        '   Beta Junction → Gamma Market',
        '   0.4 km · ~5 min · Free',
        '',
        'Fares are estimates, not official quotes.'
      ].join('\n')
    );
  });

  it('adds the concessionary note only when the discount is active', () => {
    const discounted = formatItinerary({
      route,
      nodesById,
      startNode: 'a',
      destinationNode: 'c',
      isDiscounted: true
    });
    expect(discounted).toContain('Discount: concessionary discount applied (20% road, 50% rail).');
    expect(discounted).not.toContain('Profile:');
    expect(
      formatItinerary({ route, nodesById, startNode: 'a', destinationNode: 'c', isDiscounted: false })
    ).not.toContain('Discount:');
  });

  it('omits the walk line when the route has no walking distance', () => {
    const noWalk = { ...route, totalWalkDistance: 0, transferCount: 0, legs: [leg({})] };
    const text = formatItinerary({
      route: noWalk,
      nodesById,
      startNode: 'a',
      destinationNode: 'c',
      isDiscounted: false
    });
    expect(text).not.toContain('Walk:');
    expect(text).toContain('· Direct');
  });

  it('falls back to node ids when a name is unknown (never fabricates a name)', () => {
    const text = formatItinerary({
      route,
      nodesById,
      startNode: 'ghost',
      destinationNode: 'c',
      isDiscounted: false
    });
    expect(text.split('\n')[1]).toBe('ghost → Gamma Market');
  });

  it('contains no URL, no storage key, and no HTML markup', () => {
    const text = formatItinerary({
      route,
      nodesById,
      startNode: 'a',
      destinationNode: 'c',
      isDiscounted: true
    });
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toContain('saan_punta_');
    expect(text).not.toMatch(/<[a-z]/i);
  });
});
