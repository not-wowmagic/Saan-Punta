/**
 * All-pairs golden parity harness.
 *
 * Freezes getCheapestRoute output for every ordered node pair (56 x 55 =
 * 3080 pairs, same-node excluded) across the full option matrix:
 *   - default config (omitted options = legacy pure-fare ranking),
 *   - every routing profile x discount on/off,
 *   - every fare-preference combo (tricycleMode x busPreference x
 *     trainPreference x discount, as engine accepts).
 * Engine/fare/dataset code must NOT change to make a fixture pass: any
 * diff is a parity break (see DECISIONS.md / assignment s9 rule).
 *
 * Fixture format (src/utils/__tests__/fixtures/parity/<config>.json):
 * one JSON object, keys "from>to" sorted, values a stable signature
 *   [legIds, minTotalFare, maxTotalFare, fareText, totalDistance,
 *    totalEtaMinutes, totalWalkDistance, transferCount]
 * where legIds is the ordered leg-id sequence joined by ","; a leg id
 * suffixed "^" was traversed in reverse. Unreachable pairs are null.
 * This freezes route identity plus every priced/displayed total the UI
 * derives from the winning path (fare formatting, distance, ETA, walk)
 * without snapshotting per-leg prose. (Review nit S3, round 1.)
 *
 * Regenerate goldens after an intentional, reviewed behavior change:
 *   UPDATE_PARITY=1 npx vitest run --config vitest.parity.config.js \
 *     src/utils/__tests__/parity-default.test.js        (or -profiles/-fareprefs)
 * PowerShell: $env:UPDATE_PARITY='1'; npx vitest run --config vitest.parity.config.js <file>
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import routesData from '../../data/routes.json';
import { getCheapestRoute } from '../dijkstra';
import { ROUTING_PROFILES } from '../profiles';

const legs = /** @type {import('../types.js').TransitLeg[]} */ (routesData.legs);
const nodes = /** @type {import('../types.js').TransitNode[]} */ (routesData.nodes);

/**
 * @typedef {Object} ParityConfig
 * @property {string} id
 * @property {string} file Fixture filename under fixtures/parity/.
 * @property {'default'|'profiles'|'fareprefs'|'caps'} group
 * @property {import('../types.js').RoutingOptions} options
 */

/** @type {ParityConfig[]} */
export const PARITY_CONFIGS = [
  { id: 'default', file: 'default.json', group: 'default', options: {} },
  ...Object.keys(ROUTING_PROFILES).flatMap((profileId) => [
    {
      id: `profile-${profileId}`,
      file: `profile-${profileId}.json`,
      group: /** @type {'profiles'} */ ('profiles'),
      options: { profileId: /** @type {import('../types.js').RoutingProfileId} */ (profileId) }
    },
    {
      id: `profile-${profileId}-discount`,
      file: `profile-${profileId}-discount.json`,
      group: /** @type {'profiles'} */ ('profiles'),
      options: {
        profileId: /** @type {import('../types.js').RoutingProfileId} */ (profileId),
        isDiscounted: true
      }
    }
  ]),
  ...['shared', 'special'].flatMap((tricycleMode) =>
    ['aircon', 'ordinary'].flatMap((busPreference) =>
      ['svc', 'sjt'].flatMap((trainPreference) =>
        [false, true].map((isDiscounted) => {
          const base = `farepref-${tricycleMode}-${busPreference}-${trainPreference}`;
          return {
            id: isDiscounted ? `${base}-discount` : base,
            file: `${isDiscounted ? `${base}-discount` : base}.json`,
            group: /** @type {'fareprefs'} */ ('fareprefs'),
            options: {
              tricycleMode: /** @type {'shared'|'special'} */ (tricycleMode),
              busPreference: /** @type {'aircon'|'ordinary'} */ (busPreference),
              trainPreference: /** @type {'svc'|'sjt'} */ (trainPreference),
              ...(isDiscounted ? { isDiscounted: true } : {})
            }
          };
        })
      )
    )
  )
];

/**
 * PR-12 capped-search goldens (NEW files only; the pre-existing default,
 * profile and farepref fixtures stay byte-frozen). Each config exercises a
 * different newly exposed engine path: a fare ceiling, a walk ceiling, both,
 * additive mode exclusion, and the union of a profile exclusion with an
 * additive one.
 *
 * @type {ParityConfig[]}
 */
const CAP_PARITY_CONFIGS = [
  {
    id: 'caps-fare',
    file: 'caps-fare.json',
    group: 'caps',
    options: { maxFare: 50 }
  },
  {
    id: 'caps-walk',
    file: 'caps-walk.json',
    group: 'caps',
    options: { maxWalkDistanceKm: 2 }
  },
  {
    id: 'caps-both',
    file: 'caps-both.json',
    group: 'caps',
    options: { maxFare: 60, maxWalkDistanceKm: 3 }
  },
  {
    id: 'caps-excluded',
    file: 'caps-excluded.json',
    group: 'caps',
    options: { excludedModes: ['tricycle'] }
  },
  {
    id: 'caps-profile-excluded',
    file: 'caps-profile-excluded.json',
    group: 'caps',
    options: { profileId: 'no-taxi-no-moto-taxi', excludedModes: ['jeepney'] }
  }
];

PARITY_CONFIGS.push(...CAP_PARITY_CONFIGS);

/**
 * @param {'default'|'profiles'|'fareprefs'|'caps'} group
 * @returns {ParityConfig[]}
 */
export function configsForGroup(group) {
  return PARITY_CONFIGS.filter((config) => config.group === group);
}

/**
 * @param {string} from
 * @param {string} to
 * @returns {string}
 */
export function pairKey(from, to) {
  return `${from}>${to}`;
}

/**
 * Every ordered pair key (same-node excluded), sorted. This is the
 * coverage contract: a fixture missing any key is a silent skip.
 *
 * @param {Array<{id: string}>} nodeList
 * @returns {string[]}
 */
export function expectedPairKeys(nodeList) {
  /** @type {string[]} */
  const keys = [];
  for (const from of nodeList) {
    for (const to of nodeList) {
      if (from.id !== to.id) {
        keys.push(pairKey(from.id, to.id));
      }
    }
  }
  return keys.sort();
}

/**
 * Stable signature of one engine result (see header for format).
 *
 * @param {import('../types.js').TransitLeg[]} legList
 * @param {string} from
 * @param {string} to
 * @param {import('../types.js').RoutingOptions} options
 * @returns {Array<string|number>|null}
 */
export function signatureFor(legList, from, to, options) {
  const result = getCheapestRoute(legList, from, to, options);
  if (result === null) {
    return null;
  }
  const legIds = result.legs
    .map((step) => (step.isReversed ? `${step.leg.id}^` : step.leg.id))
    .join(',');
  return [
    legIds,
    result.minTotalFare,
    result.maxTotalFare,
    result.fareText,
    result.totalDistance,
    result.totalEtaMinutes,
    result.totalWalkDistance,
    result.transferCount
  ];
}

/**
 * Computes the full golden object for one config over all ordered pairs.
 *
 * @param {import('../types.js').TransitLeg[]} legList
 * @param {Array<{id: string}>} nodeList
 * @param {import('../types.js').RoutingOptions} options
 * @returns {Record<string, Array<string|number>|null>}
 */
export function generateFixture(legList, nodeList, options) {
  /** @type {Record<string, Array<string|number>|null>} */
  const fixture = {};
  for (const from of nodeList) {
    for (const to of nodeList) {
      if (from.id === to.id) {
        continue;
      }
      fixture[pairKey(from.id, to.id)] = signatureFor(legList, from.id, to.id, options);
    }
  }
  /** @type {Record<string, Array<string|number>|null>} */
  const sorted = {};
  for (const key of Object.keys(fixture).sort()) {
    sorted[key] = fixture[key];
  }
  return sorted;
}

/**
 * Diffs a live fixture against golden. Returns human-readable mismatches
 * (capped) plus coverage gaps; empty lists mean diff-empty parity.
 *
 * @param {Record<string, unknown>} expected
 * @param {Record<string, unknown>} actual
 * @returns {{missing: string[], extra: string[], mismatched: string[]}}
 */
export function diffFixture(expected, actual) {
  const expectedKeys = Object.keys(expected);
  const actualKeys = new Set(Object.keys(actual));
  const missing = expectedKeys.filter((key) => !actualKeys.has(key)).sort();
  const extra = Object.keys(actual)
    .filter((key) => !(key in expected))
    .sort();
  /** @type {string[]} */
  const mismatched = [];
  for (const key of expectedKeys) {
    if (!(key in actual)) {
      continue;
    }
    if (JSON.stringify(expected[key]) !== JSON.stringify(actual[key])) {
      mismatched.push(`${key}: golden=${JSON.stringify(expected[key])} live=${JSON.stringify(actual[key])}`);
      if (mismatched.length >= 20) {
        break;
      }
    }
  }
  return { missing, extra, mismatched };
}

/**
 * Serializes a fixture as valid JSON, one pair per line for readable diffs.
 *
 * @param {Record<string, unknown>} fixture
 * @returns {string}
 */
export function serializeFixture(fixture) {
  const lines = Object.keys(fixture)
    .sort()
    .map((key) => ` ${JSON.stringify(key)}:${JSON.stringify(fixture[key])}`);
  return `{\n${lines.join(',\n')}\n}\n`;
}

/**
 * Registers one all-pairs golden test per config. In UPDATE_PARITY mode
 * the test regenerates the fixture file instead of comparing (used only
 * for intentional, reviewed goldens updates; never in CI gates).
 *
 * @param {Array<{config: ParityConfig, fixture: Record<string, unknown>}>} entries
 */
export function runParitySuite(entries) {
  const expectedKeys = expectedPairKeys(nodes);
  // Strictly '1': any other value (incl. '0'/'false' leaking from a
  // developer shell through pre-pr) must run the comparison, not a rewrite.
  const updateMode = process.env.UPDATE_PARITY === '1';
  describe('all-pairs parity (golden fixtures)', () => {
    for (const { config, fixture } of entries) {
      it(
        `${config.id}: all ${expectedKeys.length} pairs match golden`,
        () => {
          const startedAt = performance.now();
          const live = generateFixture(legs, nodes, config.options);
          const elapsedMs = Math.round(performance.now() - startedAt);
          console.log(`parity ${config.id}: ${expectedKeys.length} pairs in ${elapsedMs}ms`);
          // The live generation itself must cover every pair.
          expect(Object.keys(live).sort(), `${config.id} live coverage`).toEqual(expectedKeys);

          if (updateMode) {
            if (process.env.CI) {
              throw new Error('UPDATE_PARITY=1 refused when CI is set: goldens are regenerated locally only, never in a gate.');
            }
            const target = new URL(`./fixtures/parity/${config.file}`, import.meta.url);
            writeFileSync(target, serializeFixture(live));
            console.log(`parity ${config.id}: fixture regenerated (${config.file})`);
            return;
          }

          // Coverage: no silent skips - fixture must hold every pair.
          expect(Object.keys(fixture).sort(), `${config.id} fixture coverage`).toEqual(expectedKeys);

          const diff = diffFixture(fixture, live);
          expect(diff.missing, `${config.id} missing pairs`).toEqual([]);
          expect(diff.extra, `${config.id} extra pairs`).toEqual([]);
          expect(diff.mismatched, `${config.id} signature mismatches`).toEqual([]);
        },
        180_000
      );
    }
  });
}
