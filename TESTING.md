# Testing & Quality Assurance

This document describes how Saan Punta is tested and validated, and how to run
every quality gate locally.

## Quality gates

| Command | What it does |
| --- | --- |
| `npm run lint` | Static analysis via oxlint (React hooks rules enabled) |
| `npm run typecheck` | Strict JSDoc type checking (`tsc --noEmit`) over the `src/utils` routing layer |
| `npm run validate:data` | Schema + integrity validation of `src/data/routes.json` |
| `npm test` | Unit/regression tests via Vitest (single run) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run build` | Production Vite build |
| `npm run test:parity` | All-pairs golden parity harness (see below) |
| `npm run check:bundle-size` | Bundle-size gate over `dist/assets` (run after build) |
| `npm run check` | Quick gate: validate, lint, typecheck, test, parity, build, bundle |
| `npm run check:full` | `check` plus Playwright e2e; writes `PR_CHECK_REPORT.md` |

All gates must pass before any change is merged (`npm run check:full`
locally, `scripts/pre-pr.mjs`). GitHub Actions runs them on every push to
`main` and every pull request targeting `main`.

## Type checking strategy

The whole app surface (`src/utils/*`, `src/components/*`, `src/App.jsx`,
`src/main.jsx`) is checked with TypeScript's `checkJs`: types are declared
as JSDoc tags (see `src/utils/types.js`) and verified by `tsc --noEmit`
under `strict`, with no `any`/`@ts-ignore` escapes allowed in checked files
(enforced in CI by the guard test in `src/utils/__tests__/type-escapes-task14.test.js`).

## Unit tests (Vitest)

Tests live next to the code they cover under `src/**/__tests__/*.test.js`.
They are pure-logic tests: no DOM, no network, no localStorage.

### Fare regression tests (`src/utils/__tests__/fares.test.js`)

These **freeze current fare behavior** for every transport mode:

- traditional jeepney (base / excess / discounted)
- modern jeepney (base / excess / discounted)
- tricycle (shared rate, special/solo flat fare, estimate fallback)
- bus (ordinary, aircon, discounted)
- train LRT-1 (SVC/Beep rounding + clamps, Single Journey Ticket tiers, discounts)
- taxi (flagdown + distance; never discounted)
- motorcycle taxi (min/max estimate range)
- walking (free) and unsupported modes (fallback)

The expected values were derived from the implementation that existed when the
tests were written. If a real-world fare rule changes (e.g. an LTFRB matrix
update), update the production constants **and** these tests together in a
clearly-labeled commit — do not weaken a test to make a failure disappear.

Known quirks are intentionally asserted as-is:

- A leg with `fare_type: null` is always free, regardless of mode.
- A jeepney leg with an unrecognized fare type falls back to modern pricing.
- `flat_fare: 0` on a special tricycle leg falls back to the estimate formula.

### Graph & engine regression tests

`src/utils/__tests__/graph.test.js` pins `processPath` and the legacy
bounded-DFS oracle. The oracle (`findPaths` + `getSortedRoutes`) now lives
test-only in `src/utils/__tests__/fixtures/legacy-dfs.js` — it was moved
verbatim out of `src/utils/graph.js` in PR-06 and is imported by the
regression tests and `benchmarks/routing.bench.js`, never by production
code. `src/utils/__tests__/dijkstra.test.js` covers the unified
weighted engine (`src/utils/dijkstra.js`), including real-dataset
parity against the legacy oracle for representative node pairs, exact
line-aware transfer penalties, walking between services, and reverse
traversal. `src/utils/__tests__/edge-cost.test.js` covers pure-fare and named
profile cost composition. Finally,
`src/utils/__tests__/k-shortest.test.js` covers Yen's bounded alternatives
with similarity de-duplication, transfer context across spur boundaries, and
profile-controlled ordering. `src/utils/__tests__/astar-task5.test.js` covers the engine A* contract plus
the Yen+A* cost/alternative-set matrix; `src/utils/__tests__/yen-astar-honesty.test.js`
pins the PR-07 contract: `coordsById` threading, ban-set spur-search
equivalence against the deleted graph clone (`fixtures/clone-graph-without.js`),
candidate-heap pop order, and prefix-index equality. Shared route assertions
live in `fixtures/route-helpers.js`. Fixture graphs are small and
deterministic, covering: direct routes, transfers, no-path cases, same
origin/destination, multiple simple paths, parallel legs, bidirectional and
one-way traversal, depth caps, fare aggregation (including ranged moto-taxi
fares), and route sorting (fare ascending, then leg count).

### All-pairs parity harness (`test:parity`)

`src/utils/__tests__/parity-harness.js` freezes `getCheapestRoute` for
**every ordered pair** of the 56 dataset nodes (56 × 55 = 3,080 pairs,
same-node excluded) across 31 configs: the default (omitted options),
every routing profile × discount on/off (14), and every fare-preference
combination (tricycleMode × busPreference × trainPreference × discount,
16). Each golden signature is `[legIds, minFare, maxFare, fareText,
distance, minutes, walkDistance, transfers]` with `^` marking a
reversed leg; fixtures live in
`src/utils/__tests__/fixtures/parity/` and the harness asserts every
fixture holds all 3,080 pair keys (no silent skips). Run it with
`npm run test:parity` (separate Vitest config, excluded from `npm test`
because the transfer-aware profiles take ~2 minutes locally; see
BASELINE.md). After any engine PR the diff must be empty: never change
engine/fare/dataset code to make a fixture pass. Regenerate goldens only
for intentional, reviewed behavior changes with
`UPDATE_PARITY=1 npx vitest run --config vitest.parity.config.js <parity-test-file>`.

## Routing engine

Production routing no longer enumerates every path:

1. `src/utils/routing-graph.js` builds a directed adjacency graph once from
   `routes.json` legs (cached by array identity). Legacy legs are two-way;
   only an explicit `"bidirectional": false` makes a leg one-way.
2. `src/utils/profiles.js` defines five named policies: Recommended,
   Pinakamura, Pinakamabilis, Kaunting Sakay, and Kaunting Lakad. Library calls
   that omit `profileId` retain the original pure-fare ranking exactly; an
   unknown explicit profile id is rejected.
3. `src/utils/edge-cost.js` composes fare, estimated travel time, and walking
   distance under the active profile. It also owns the shared service-transfer
   policy used by both single-route and alternative-route searches.
4. `src/utils/dijkstra.js` runs ONE search loop for every variant. The loop
   is parameterized by a frontier key and rule: node-only for profiles with
   no transfer penalty, `(node, last service)` state for transfer-aware
   profiles, and nondominated `(cost, hops, fare, walk)` labels when
   `maxFare`/`maxWalkDistanceKm` ceilings are set. Heap order `(cost, gCost,
   hops)`, the strict improve rule (equal cost + hops never replaces),
   transfer semantics, stats counters and the single parent-chain
   reconstruction are shared by all variants. Profiles with transfer
   penalties keep arriving at the same interchange on different lines
   distinct; walking preserves the last transit service; first boarding and
   same-service continuation are not transfers. Node-only searches ignore
   `initialServiceKey`, as before. `algorithm: 'astar'` swaps the priority
   for `g + h` with the profile-derived admissible heuristic when
   coordinates are supplied; without them `h ≡ 0` and exploration is
   identical to Dijkstra.
5. `src/utils/k-shortest.js` applies Yen's algorithm over repeated spur
   searches to return up to five meaningfully-different alternatives.
   Root-path service context is passed into each spur search, and the weighted
   candidate order is preserved when results are formatted for display.
   Spur exclusions (every node before the spur node plus the deviated edges)
   are enforced at relaxation time through a ban set, so no adjacency clone
   is built; each accepted path's prefixes are indexed once for identity,
   transfer-aware score and cumulative fare/walk; candidates live in a
   min-heap ordered by `(cost, hops, generation)` instead of re-sorting the
   pool each round. Candidates are de-duplicated by a similarity signature
   built from the ordered sequence of transit lines and modes, so equivalent
   parallel legs cannot flood the UI with near-identical routes.
   `algorithm: 'astar'` with `options.coordsById` is honored by the first and
   every spur search (App still requests Dijkstra); with explicit K, equal-cost
   tie representatives may differ from Dijkstra, so a fare-band collapse can
   pick a different representative even though every returned cost is the
   same. Parity goldens are Dijkstra-based and unchanged.

The legacy DFS oracle is test-only in
`src/utils/__tests__/fixtures/legacy-dfs.js`; production routing is the
Dijkstra/Yen engine above.

Benchmarks live in `benchmarks/` and run via `npm run bench:routing`. On the
real dataset (56 nodes / 354 legs) the single-best Dijkstra query is orders
of magnitude faster than full DFS enumeration, and it scales to synthetic
grids of 1600 nodes in about a millisecond.

## Dataset validation

`npm run validate:data` runs `scripts/validate-data.mjs`, which validates
`src/data/routes.json` with Zod:

**Nodes** must have: unique non-empty `id`, non-empty `name`,
`lat` ∈ [-90, 90], `lng` ∈ [-180, 180].

**Legs** must have: unique non-empty `id`, `from`/`to` referencing existing
nodes, a supported `mode`
(`jeepney | tricycle | taxi | moto_taxi | train | walk | bus`), a known
`fare_type` (`traditional | modern | tricycle | taxi | estimate | ordinary |
aircon`, or `null`), strictly positive `distance_km`, and no self-reference
(`from === to`). Unknown/typo'd fields are rejected on both nodes and legs.

CI fails when the dataset is invalid. To check a specific file:

```bash
node scripts/validate-data.mjs path/to/routes.json
```

The validator never mutates data.

## Adding new tests

1. Place the file at `src/<area>/__tests__/<name>.test.js`.
2. Keep tests deterministic — no network calls, no timers, no randomness.
3. Fixture transit graphs should be built inline with small helper functions.
4. When freezing existing behavior that looks odd, add a short comment
   explaining it is intentional so future maintainers don't "fix" it silently.

## End-to-end tests (Playwright)

`npm run test:e2e` runs the Playwright suite in `e2e/` against the
production build (`vite preview` over `dist/` - run `npm run build` first).
OSRM and map tiles are mocked/aborted in-spec; nothing hits a live API.
The first spec (`share-link.spec.js`) covers shareable route URLs: deep-link
restore of origin/destination/profile/discount, precedence over persisted
preferences, invalid-param fall-through, and the copy-link button.
Platform capabilities are driven at the browser boundary: geolocation via
Playwright context permissions/fixes (including a denied context and a
slow-provider double), clipboard via granted permissions and `readText`.
The app's wrappers stay unit-tested with injected providers.

`offline.spec.js` (PR-14) proves the production build runs from the service
worker: it asserts the manifest parses, the worker is active, the single
versioned cache holds exactly the precache list the served worker declares,
then goes offline (`context.setOffline`), reloads, checks the reload came from
the worker (and from that cache, via a stamp written into the cached shell),
runs a cold search, and confirms the banner and the straight-line map notice
before going back online. A second test in the same file warms the app's own
trace cache online, reloads offline and proves road geometry is reused rather
than refetched. `osrmFail`/`tileFail` are flipped for that step because the
lockdown fulfils mocked hosts without a network hop. The full suite runs with
the worker registered, so it also guards against the worker breaking the
mocked-network assumptions. The worker's own strategies (5xx navigation
fallback, HTML-at-dataset-URL, `activate` cleanup) are unit-tested in
`src/utils/__tests__/sw-runtime-task14.test.js`, which loads the built worker
source into a stubbed scope - no browser, no network.

## Production build & SEO fallback

`npm run build` is a plain Vite build — no browser runs at any stage
(locally, in CI, or on Vercel, where `vercel.json` runs `npm run build`).
The crawlable artifact is `dist/index.html` straight from the build:
the `<head>` meta (title, description, keywords, author) in source
`index.html` flows through unchanged, and a `<noscript>` "About
Saan Punta" section in `<body>` carries the descriptive text for
clients that do not execute JavaScript. JS-executing clients render
the React app and never see the noscript block. Treat that block's
text as frozen SEO copy — change it only as a deliberate, reviewed
copy change, and re-check the built `dist/index.html` after any head
edit.

The build also writes `dist/sw.js` (PR-14): `src/sw.js` with its version and
precache list filled from the files just emitted. It is not part of the
`dist/assets/*.js` bundle budget (it is a worker served from the root scope);
`scripts/check-bundle-size.mjs` still gates exactly what it gated before.

## Planned

- Nothing outstanding from the original plan; extend `e2e/` as features land.
