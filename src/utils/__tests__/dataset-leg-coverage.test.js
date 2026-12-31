import { describe, it, expect } from 'vitest';
import { buildRoutingGraph } from '../routing-graph';
import { dijkstraSearch } from '../dijkstra';
import { findRouteAlternatives } from '../k-shortest';
import routesData from '../../data/routes.json';

const legs = routesData.legs;
const nodeIds = routesData.nodes.map((n) => n.id);
const graph = buildRoutingGraph(legs);

// Unreachable ordered pairs are allowlisted here ("from->to" -> reason).
// Currently empty: the production graph is strongly connected (3080/3080).
const REACHABILITY_ALLOWLIST = {};

// Legs covered by neither the optimal sweep nor the k-shortest passes,
// each with its dominator on the same segment (leg id + fare/speed metrics).
// The coverage sweeps never enable the concession discount, so dominance
// reasons are for regular (non-discounted) fares; conceded taxi fares are
// lower but still slower than the faster moto_taxi alternative.
// Anti-rot: equality with the computed uncovered set is asserted, so a new
// uncovered leg, a vanished allowlisted leg, or an allowlisted leg becoming
// covered all fail this suite.
const LEG_COVERAGE_ALLOWLIST = {
  'leg-28': 'Bus leg priced identically to leg-27: bus pricing follows busPreference (default aircon, ignores fare_type), and both share distance/speed/line signature (Malanday - Monumento Bus|bus) - deterministic tie-order loser to leg-27 in every profile, never returned.',
  'leg-30': 'Bus leg priced identically to leg-29: bus pricing follows busPreference (default aircon, ignores fare_type), and both share distance/speed/line signature (VGC - Monumento Bus|bus) - deterministic tie-order loser to leg-29 in every profile, never returned.',
  'leg-36': 'Modern jeepney strictly dominated by traditional leg-35 on the same segment (8.2km, 15km/h): higher fare, identical speed/service.',
  'leg-43': 'Modern jeepney strictly dominated by traditional leg-42 on the same segment (5.7km, 15km/h): higher fare, identical speed/service.',
  'leg-66': 'Modern jeepney strictly dominated by traditional leg-65 on the same segment (10.4km, 15km/h): higher fare, identical speed/service.',
  'leg-70': 'Modern jeepney strictly dominated by traditional leg-69 on the same segment (malanday_term - karuhatan_junc, 4.2km, 15km/h): higher fare, identical speed/service.',
  'leg-109': 'Modern jeepney strictly dominated by traditional leg-108 on the same segment (recto - cubao, 7.2km, 15km/h): higher fare, identical speed/service.',
  'leg-175': 'Taxi strictly dominated by moto_taxi leg-162 on the same segment (up_diliman - cubao, 5.5km): higher minimum fare and slower (22 < 25 km/h); also beaten by jeepney leg-139.',
  'leg-229': 'Modern jeepney strictly dominated by traditional leg-228 on the same segment (sm_fairview - sm_north, 14.5km, 15km/h): higher fare, identical speed/service.',
  'leg-235': 'Modern jeepney strictly dominated by traditional leg-234 on the same segment (sm_fairview - cubao, 17.5km, 15km/h): higher fare, identical speed/service.',
  'leg-238': 'Modern jeepney strictly dominated by traditional leg-237 on the same segment (novaliches_term - sm_north, 12km, 15km/h): higher fare, identical speed/service.',
  'leg-254': 'Moto_taxi min fare is dominated by jeepney leg-241 on the same segment (ust - qc_circle, 11km): fare-dominated; under fastest profiles rail routings beat the direct moto leg end-to-end (sweep-verified never optimal or in staged alternatives).',
  'leg-259': 'Taxi strictly dominated by moto_taxi leg-250 on the same segment (sm_fairview - cubao, 17.5km): higher minimum fare and slower (22 < 25 km/h).',
  'leg-262': 'Taxi strictly dominated by moto_taxi leg-253 on the same segment (novaliches_term - cubao, 15km): higher minimum fare and slower (22 < 25 km/h).',
  'leg-263': 'Taxi strictly dominated by moto_taxi leg-254 on the same segment (ust - qc_circle, 11km): higher minimum fare and slower (22 < 25 km/h).',
  'leg-274': 'Moto_taxi min fare is dominated by aircon bus leg-266 on the same segment (meycauayan - moa, 28.5km): fare-dominated; under fastest profiles Monumento rail routings beat the direct moto leg end-to-end (sweep-verified never optimal or in staged alternatives).',
  'leg-277': 'Moto_taxi min fare is dominated by aircon bus leg-269 on the same segment (meycauayan - gil_puyat, 22km): fare-dominated; under fastest profiles Monumento rail routings beat the direct moto leg end-to-end (sweep-verified never optimal or in staged alternatives).',
  'leg-279': 'Taxi strictly dominated by moto_taxi leg-274 on the same segment (meycauayan - moa, 28.5km): higher minimum fare and slower (22 < 25 km/h).',
  'leg-282': 'Taxi strictly dominated by moto_taxi leg-277 on the same segment (meycauayan - gil_puyat, 22km): higher minimum fare and slower (22 < 25 km/h).',
  'leg-287': 'Modern jeepney strictly dominated by traditional leg-286 on the same segment (ust - dlsu, 6.2km, 15km/h): higher fare, identical speed/service.',
  'leg-290': 'Modern jeepney strictly dominated by traditional leg-289 on the same segment (sm_fairview - up_diliman, 11.5km, 15km/h): higher fare, identical speed/service.',
  'leg-310': 'Taxi strictly dominated by moto_taxi leg-302 on the same segment (ust - dlsu, 6.2km): higher minimum fare and slower (22 < 25 km/h).'
};

function optionsFor(profileId) {
  return profileId ? { profileId } : {};
}

function neighborsOf(nodeId) {
  const out = new Set();
  for (const leg of legs) {
    if (leg.from === nodeId) out.add(leg.to);
    if (leg.to === nodeId) out.add(leg.from);
  }
  return [...out];
}

describe('dataset coverage', () => {
  it('every ordered node pair is reachable in the production graph', () => {
    const started = Date.now();
    const unreachable = [];
    for (const a of nodeIds) {
      for (const b of nodeIds) {
        if (a !== b && dijkstraSearch(graph, a, b) === null) {
          unreachable.push(`${a}->${b}`);
        }
      }
    }
    console.log(`reachability: ${nodeIds.length * (nodeIds.length - 1)} pairs in ${Date.now() - started}ms`);
    expect(unreachable.sort()).toEqual(Object.keys(REACHABILITY_ALLOWLIST).sort());
  }, 30000);

  it('every leg is traversed by an optimal path (inverse sweep) or a k-shortest alternative', () => {
    const started = Date.now();
    const coveredOptimal = new Set();
    const coveredForwardOneWay = new Set();
    const reverseViolations = [];

    const markResult = (result) => {
      if (!result) return;
      for (const edge of result.edges) {
        coveredOptimal.add(edge.leg.id);
        if (edge.leg.bidirectional === false) {
          if (edge.direction === 'forward') {
            coveredForwardOneWay.add(edge.leg.id);
          } else {
            reverseViolations.push(edge.leg.id);
          }
        }
      }
    };

    // Pass 1 — fast inverse sweep (node-only profiles): one Dijkstra per
    // ordered pair under pure-fare (omitted) and Pinakamadali; mark every
    // leg on each returned optimal path.
    for (const profileId of [undefined, 'pinakamadali']) {
      for (const a of nodeIds) {
        for (const b of nodeIds) {
          if (a !== b) markResult(dijkstraSearch(graph, a, b, optionsFor(profileId)));
        }
      }
    }
    // Sweep B — transfer-aware profiles are ~10x costlier per search, so
    // they run only on leg-endpoint pairs (all five) and single-hop pairs
    // (recommended/pinamabilis), where a leg can become optimal only under
    // transfer/time/walk penalties. Cartesian pairs are already covered
    // for node-only profiles by sweep A.
    const endpointPairs = new Set();
    const singleHopPairs = new Set();
    for (const leg of legs) {
      endpointPairs.add(`${leg.from}->${leg.to}`);
      endpointPairs.add(`${leg.to}->${leg.from}`);
      for (const u of neighborsOf(leg.from).filter((x) => x !== leg.to)) {
        singleHopPairs.add(`${u}->${leg.to}`);
      }
      for (const v of neighborsOf(leg.to).filter((x) => x !== leg.from)) {
        singleHopPairs.add(`${leg.from}->${v}`);
      }
    }
    for (const pairKey of endpointPairs) {
      const [a, b] = pairKey.split('->');
      if (a === b) continue;
      for (const profileId of ['recommended', 'pinakamabilis', 'kaunting-sakay', 'kaunting-lakad', 'no-taxi-no-moto-taxi']) {
        markResult(dijkstraSearch(graph, a, b, optionsFor(profileId)));
      }
    }
    for (const pairKey of singleHopPairs) {
      const [a, b] = pairKey.split('->');
      if (a === b) continue;
      for (const profileId of ['recommended', 'pinakamabilis']) {
        markResult(dijkstraSearch(graph, a, b, optionsFor(profileId)));
      }
    }
    expect(reverseViolations).toEqual([]);
    const sweepMs = Date.now() - started;

    // Passes 2–3 — k-shortest alternatives for legs no optimal path uses.
    // Candidate ODs: leg endpoints and one-hop-beyond neighbours.
    // Pass 2: ONE default-K pass. Pass 3: ONE single-hop explicit-K pass.
    const coveredKOnly = new Set();
    const kCache = new Map();
    const kAlternatives = (a, b, profileId, explicitK) => {
      const key = `${a}->${b}|${profileId ?? 'omitted'}|${explicitK ? 'K15' : 'Kdef'}`;
      if (!kCache.has(key)) {
        const routes = findRouteAlternatives(legs, a, b, false, {
          ...optionsFor(profileId),
          ...(explicitK ? { maxRoutes: 15 } : {})
        });
        kCache.set(
          key,
          routes.map((r) =>
            r.legs.map((s) => ({ id: s.leg.id, fromNode: s.fromNode, toNode: s.toNode }))
          )
        );
      }
      return kCache.get(key);
    };

    // Measured budget trim: default-K pass keeps the three main profiles on
    // endpoints and pure-fare on single-hop pairs; the explicit-K pass is
    // single-hop only, pure-fare + fastest, capped at 8 pairs per leg.
    // Legs still uncovered after these passes are allowlisted below with
    // same-segment dominance reasons.
    const passes = [
      {
        name: 'default-K endpoints (3 profiles) + single-hop (pure fare)',
        explicitK: false,
        profiles: [undefined, 'recommended', 'pinakamabilis'],
        singleHopProfiles: [undefined],
        odsFor: (leg, preds, succs) => [
          [leg.from, leg.to],
          [leg.to, leg.from],
          ...preds.map((u) => [u, leg.to]),
          ...succs.map((v) => [leg.from, v])
        ]
      },
      {
        name: 'single-hop explicit-K (pure fare + fastest, capped)',
        explicitK: true,
        profiles: [undefined, 'pinakamabilis'],
        cap: 8,
        odsFor: (leg, preds, succs) => [
          ...preds.map((u) => [u, leg.to]),
          ...succs.map((v) => [leg.from, v])
        ]
      }
    ];

    for (const pass of passes) {
      const passStart = Date.now();
      let callsBefore = kCache.size;
      for (const leg of legs) {
        if (coveredOptimal.has(leg.id) || coveredKOnly.has(leg.id)) continue;
        const preds = neighborsOf(leg.from).filter((x) => x !== leg.to);
        const succs = neighborsOf(leg.to).filter((x) => x !== leg.from);
        const ods = pass.odsFor(leg, preds, succs).slice(0, pass.cap ?? Infinity);
        for (let odIndex = 0; odIndex < ods.length; odIndex++) {
          const [a, b] = ods[odIndex];
          if (a === b) continue;
          const profiles =
            odIndex >= 2 && pass.singleHopProfiles ? pass.singleHopProfiles : pass.profiles;
          let hit = false;
          for (const profileId of profiles) {
            const alt = kAlternatives(a, b, profileId, pass.explicitK).find((steps) =>
              steps.some((st) => st.id === leg.id)
            );
            if (alt) {
              hit = true;
              if (leg.bidirectional === false) {
                const step = alt.find((st) => st.id === leg.id);
                if (step.fromNode === leg.from && step.toNode === leg.to) {
                  coveredForwardOneWay.add(leg.id);
                } else {
                  reverseViolations.push(leg.id);
                }
              }
              break;
            }
          }
          if (hit) {
            coveredKOnly.add(leg.id);
            break;
          }
        }
      }
      console.log(
        `k-pass[${pass.name}]: ${Date.now() - passStart}ms, newCalls=${kCache.size - callsBefore}, kOnly=${coveredKOnly.size}`
      );
      callsBefore = kCache.size;
      void callsBefore;
    }
    console.log(
      `coverage: sweep ${sweepMs}ms, k-passes total ${Date.now() - started}ms, kCache=${kCache.size}, optimal=${coveredOptimal.size}, kOnly=${coveredKOnly.size}`
    );

    const uncovered = legs
      .map((l) => l.id)
      .filter((id) => !coveredOptimal.has(id) && !coveredKOnly.has(id))
      .sort();
    expect(uncovered).toEqual(Object.keys(LEG_COVERAGE_ALLOWLIST).sort());
    for (const [id, reason] of Object.entries(LEG_COVERAGE_ALLOWLIST)) {
      expect(typeof reason === 'string' && reason.trim().length > 0, id).toBe(true);
      expect(legs.some((l) => l.id === id), id).toBe(true);
    }
    expect(coveredOptimal.size + coveredKOnly.size + uncovered.length).toBe(legs.length);

    // One-way legs: each covered, and proven used forward (reverse use is
    // impossible in the production graph; violations asserted empty above
    // for optimal sweeps, endpoint direction checked for k-only coverage).
    const oneWayLegs = legs.filter((l) => l.bidirectional === false);
    expect(oneWayLegs).toHaveLength(8);
    expect(reverseViolations).toEqual([]);
    for (const leg of oneWayLegs) {
      expect(coveredOptimal.has(leg.id) || coveredKOnly.has(leg.id), leg.id).toBe(true);
      expect(coveredForwardOneWay.has(leg.id), leg.id).toBe(true);
    }
  }, 120000);
});
