# Testing & quality assurance

This document describes how Saan Punta is verified: the gate list and the
order it runs in, what each gate proves, and how to work with the two
specialised harnesses (the all-pairs parity goldens and the routing
benchmarks).

## The gates

`npm run check` (`scripts/pre-pr.mjs --quick`) runs the first seven steps of
this list in order and fails fast; `npm run check:full` runs all eight and
writes `PR_CHECK_REPORT.md` with per-step timings. CI runs the same commands,
split across the `quality`, `build` and `e2e` jobs.

| # | Gate | Command | What it proves |
| --- | --- | --- | --- |
| 1 | Dataset | `npm run validate:data` | `src/data/routes.json` is schema-valid and internally consistent (ids, references, modes, fare types, coordinates). Fails before anything downstream can be misled by bad data. |
| 2 | Lint | `npm run lint` | oxlint over the repo, React hooks rules enabled. Static defects only. |
| 3 | Typecheck | `npm run typecheck` | `tsc --noEmit` under `strict` with `checkJs` over the whole app surface (utils, components, App, main). |
| 4 | Unit | `npm test` | The pure-logic suite: fares, graph/engine contracts, profiles, caps, persistence, URL encoding, PWA helpers, dataset coverage. No DOM, no network. |
| 5 | Parity | `npm run test:parity` | Every ordered node pair × every routing config matches a byte-frozen golden (see below). The anti-regression wall for the engine and fare math. |
| 6 | Build | `npm run build` | The production build succeeds: React app, compact dataset asset, and service worker emitted. |
| 7 | Bundle | `npm run check:bundle-size` | Gzip budgets (CSS hard fail, JS waiver, dataset asset present). |
| 8 | E2E | `npm run test:e2e` | The built app, served by `vite preview`, behaves: Playwright against `dist/` with all external network mocked. |

`validate:data` runs first on purpose: a malformed dataset makes every later
step's failure confusing. The bundle gate runs after the build because it
measures `dist/`.

**Why the order matters.** Lint and typecheck are cheap and catch mechanical
defects before a test run's minutes are spent. Parity is deliberately placed
before the build: a fixture diff means engine or fare behaviour changed, which
is the one thing that must never slip through silently, and it is far cheaper
to read there than inside a failing e2e.

## Type checking strategy

The whole app surface (`src/utils/*`, `src/components/*`, `src/App.jsx`,
`src/main.jsx`) is checked with TypeScript's `checkJs`: types are declared as
JSDoc tags (see `src/utils/types.js`) and verified by `tsc --noEmit` under
`strict`. No `any`/`@ts-ignore`-style escape is allowed in a checked file;
`src/utils/__tests__/type-escape-guard.test.js` parses the sources and fails if
one appears. `src/sw.js` is excluded from `tsc` because it runs in
`ServiceWorkerGlobalScope`, which the app's DOM lib does not model; its
behaviour is covered by unit tests and e2e instead.

## Unit tests (Vitest)

Tests live next to the code they cover under `src/**/__tests__/*.test.js`.
They are pure-logic tests: no DOM, no network, no `localStorage` (storage is
always injected).

Current state: **44 files, 569 tests, all passing.** Lint reports **zero**
warnings.

### Fares

`src/utils/__tests__/fares.test.js` freezes current fare behaviour for every
mode: traditional and modern jeepney (base / excess / discounted, 25-centavo
rounding), tricycle (shared rate, special/solo flat fare, estimate fallback,
LGU label), bus (ordinary, aircon, discounted, 25-centavo rounding), train
(published station-pair matrices for LRT-1/LRT-2/MRT-3, SVC vs SJT, LRT-1
station-less fallback, 50% concession rules), taxi (provisional ₱65 flagdown
+ distance, 25-centavo rounding, 20% road discount), motorcycle taxi (2020
pilot matrix estimate range), walking (free) and unsupported modes (free).
`fare-hot-path.test.js` pins the numeric-only `calcLegFareAmount` against
`calculateLegFare` so the cost path and the display path cannot drift.

The expected values come from the implementation as written. If a real fare
rule changes, update the production constants **and** the tests together in a
clearly-labelled commit; never weaken a test to make a failure disappear.
Intentional quirks are asserted as-is:

- a leg with `fare_type: null` is always free, regardless of mode;
- a jeepney leg with an unrecognized fare type falls back to modern pricing;
- `flat_fare: 0` on a special tricycle leg falls back to the estimate formula.

### Engine and graph

- `graph.test.js` - `processPath` and the legacy bounded-DFS oracle.
- `dijkstra.test.js` - the weighted engine, real-dataset parity against the
  legacy oracle for representative pairs, line-aware transfer penalties,
  walking between services, reverse traversal.
- `edge-cost.test.js` - pure-fare and named-profile cost composition.
- `k-shortest.test.js` / `k-shortest-explicit-k.test.js` - Yen's bounded
  alternatives, similarity de-duplication, the explicit-K fare-band collapse,
  transfer context across spur boundaries.
- `astar-contract.test.js` - the A* contract (admissibility proved over every
  dataset edge, parity with Dijkstra on a 23-pair × 8-profile matrix, honesty
  about which algorithm actually ran) and the Yen+A* alternative matrix.
- `yen-astar-honesty.test.js` - ban-set spur equivalence against the deleted
  graph clone (`fixtures/clone-graph-without.js`), candidate-heap pop order,
  prefix-index equality.
- `budget-ceilings.test.js` - `maxFare` / `maxWalkDistanceKm` including the
  budget-crowding counterexample that requires nondominated labels.
- `one-way-legs.test.js` - `bidirectional: false` edge expansion and the
  dataset audit of which legs are marked.
- `routing-profiles.test.js` - the seven profile definitions, step penalty,
  hard mode exclusion.
- `dataset-leg-coverage.test.js` - every ordered pair reachable, every leg
  traversed by some optimal path or alternative, with an anti-rot allowlist.

The legacy DFS oracle (`findPaths` + `getSortedRoutes`) is test-only in
`src/utils/__tests__/fixtures/legacy-dfs.js`; production routing never imports
it from `src/utils/graph.js` any more.

### Everything else

Caps and empty-state copy, persistence (preferences, recents, favorites,
schema versions, corrupted payloads, throwing storage), URL encoding/decoding,
node search ranking, geolocation wrapping, itinerary formatting, offline
banner copy, and the service worker's build inputs and runtime strategies.

## All-pairs parity harness (`npm run test:parity`)

`src/utils/__tests__/parity-harness.js` freezes `getCheapestRoute` for
**every ordered pair** of the 56 dataset nodes (56 × 55 = **3,080 pairs**,
same-node excluded) across **36 configs**:

| Group | Configs | What it covers |
| --- | ---: | --- |
| `default` | 1 | Omitted options = the legacy pure-fare ranking |
| `profiles` | 14 | Every routing profile × discount on/off |
| `fareprefs` | 16 | tricycleMode × busPreference × trainPreference × discount |
| `caps` | 5 | `maxFare` and `maxWalkDistanceKm` ceilings, alone and combined |

36 × 3,080 = **110,880 comparisons per full run.** Each golden signature is
`[legIds, minTotalFare, maxTotalFare, fareText, distance, minutes,
walkDistance, transfers]`, with `^` marking a leg traversed in reverse, so the
fixtures freeze route identity plus every priced and displayed total the UI
derives from the winning path. A pair with no route is stored as `null`; the
harness asserts every fixture holds all 3,080 keys, so a config can never
silently skip pairs.

The suite runs in its own Vitest config (`vitest.parity.config.js`) because
the transfer-aware profiles make it far slower than the unit suite; it is
excluded from `npm test`.

**The rule:** after any engine/fare/dataset PR the diff must be empty. Never
change engine, fare or dataset code to make a fixture pass - a diff is a
parity break, not a test to update.

**Regenerating goldens** (only for an intentional, reviewed behaviour change):

```bash
# POSIX
UPDATE_PARITY=1 npx vitest run --config vitest.parity.config.js src/utils/__tests__/parity-default.test.js
# PowerShell
$env:UPDATE_PARITY='1'; npx vitest run --config vitest.parity.config.js src/utils/__tests__/parity-default.test.js
```

Regenerate one file at a time (`parity-default`, `parity-profiles`,
`parity-fareprefs`, `parity-caps`), review the resulting diff line by line, and
land it in its own commit. Update mode refuses to run when `CI` is set, and
`scripts/pre-pr.mjs` strips `UPDATE_PARITY` from every child step, so a shell
variable can never turn a gate into a silent rewrite.

## Routing benchmarks (`npm run bench:routing`)

`benchmarks/routing.bench.js` measures the engines with `vitest bench`; the
results are **informational**, never a gate. `benchmarks/baseline.json` holds
the PR-01 medians for the benchmarks that existed then, and
`scripts/check-bench-regression.mjs` compares those 11 against the current
run, flagging any median more than **20 % slower** than the baseline as a
`::warning::` and in the job summary. It exits non-zero only when an input file
cannot be read. A benchmark added after PR-01 (the constrained search and the
two Yen cases) has no baseline to compare against; the script compares only
what the baseline contains and says how many it compared.

Two caveats are part of the contract, not noise to explain away:

- Medians move with machine load. A flagged benchmark is a prompt to re-run,
  not a verdict; the PR body records the table either way.
- A* is only faster than Dijkstra at equal admissibility; the `recommended`
  profile's nonzero heuristic costs more per expansion than the nodes it
  saves on this dataset, which is why the baseline shows a slower A* median
  there. That is measured, not a regression.

Benchmarks import the source `routes.json` directly, exactly like the tests,
so the compact build asset cannot mask a routing change.

## Bundle budget

`scripts/check-bundle-size.mjs` measures `dist/assets/*` with Node's zlib
`gzipSync` at its **default** level - one pinned method, so numbers are
comparable across machines and PRs.

| Gate | Budget | Behaviour |
| --- | ---: | --- |
| CSS gzip total | 15,360 B (15 KB) | **Hard fail.** Never waived. |
| JS gzip total (lazy chunks included) | 102,400 B (100 KB) | **Waiver**, see below. |
| `dist/assets/dataset.json` | none | Must exist and be non-empty, otherwise the build's dataset emit broke. Reported, never gated. |

**The JS waiver.** The total counts the lazy Leaflet chunk, and the budget was
set for the whole JS payload. PR-08 measured every rung of the reduction
ladder and exhausted it: `react-leaflet` removed, `lucide-react` replaced by
inline SVGs taken from its own icon data, and lazy-loading the modal and the
dropdown declined on UX grounds (a compliance notice that waits on a chunk
fetch, and a primary input that waits on one, are worse than the bytes). The
initial `index` chunk is under 100 KB on its own; the lazy map chunk carries
the total over.

The decision is therefore a **documented waiver, not a silent pass**: the
constant `JS_HARD_FAIL = false` and a comment citing DECISIONS.md live in
`scripts/check-bundle-size.mjs`, the report prints the exact per-chunk
numbers, and the PR that last touched the budget records the arithmetic. CSS
stays a hard fail. See [DECISIONS.md](DECISIONS.md) for the measured rungs and
their savings.

## Hooks

`.githooks/pre-push` runs `node scripts/pre-pr.mjs --quick` - the same seven
steps as `npm run check` - so a red quick gate blocks the push. Enable it once
per clone:

```bash
git config core.hooksPath .githooks
```

It is a convenience, not the authority: CI runs the same commands on every PR
and on every push to `main`, and branch protection requires the `quality`,
`build` and `e2e` jobs.

## Routing engine

Production routing does not enumerate paths:

1. `src/utils/routing-graph.js` builds a directed adjacency graph once from the
   `routes.json` legs (cached by array identity). Legs are two-way by default;
   only an explicit `"bidirectional": false` makes one one-way.
2. `src/utils/profiles.js` defines the seven named policies. A call that omits
   `profileId` keeps the original pure-fare ranking exactly; an unknown
   explicit profile id is rejected with `RangeError`.
3. `src/utils/edge-cost.js` composes fare, estimated travel time and walking
   distance under the active profile, and owns the shared service-transfer
   policy used by both single-route and alternative-route searches.
4. `src/utils/dijkstra.js` runs **one** search loop for every variant,
   parameterized by its frontier key and rule: node-only for profiles with no
   transfer penalty, `(node, last service)` state for transfer-aware profiles,
   and nondominated `(cost, hops, fare, walk)` labels when `maxFare` /
   `maxWalkDistanceKm` ceilings are set. Heap order, the strict improve rule,
   transfer semantics, stats counters and parent-chain reconstruction are
   shared by all variants. `algorithm: 'astar'` swaps the priority for `g + h`
   with the profile-derived admissible heuristic when coordinates are
   supplied; without them `h = 0` and exploration is identical to Dijkstra.
5. `src/utils/k-shortest.js` applies Yen's algorithm over repeated spur
   searches. Root-path service context is passed into each spur search, spur
   exclusions are enforced at relaxation time through a ban set (no adjacency
   clone), accepted-path prefixes are indexed once, and candidates live in a
   min-heap ordered by `(cost, hops, generation)`. Candidates are
   de-duplicated by a similarity signature built from the ordered sequence of
   transit lines and modes.

The legacy DFS oracle is test-only (`src/utils/__tests__/fixtures/legacy-dfs.js`)
and exists to prove the engine did not change behaviour; it is never imported
by production code.

## End-to-end tests (Playwright)

`npm run test:e2e` runs the suite in `e2e/` against the production build
(`vite preview` over `dist/`, so run `npm run build` first, which `check:full`
does). Every spec installs `e2e/support/network.js`, a catch-all route handler
registered before navigation: same-origin requests continue, OSRM is fulfilled
with fixed geometry, map tiles are fulfilled with a 1×1 PNG, and any other
external host is recorded and aborted - specs assert that list stays empty, so
nothing reaches a live API and a leaked request fails the test.

Current state: **79 tests in 16 files**, all passing.

What the suite covers, by surface:

| Surface | Specs |
| --- | --- |
| Search journey and result rendering | `journey.spec.js` |
| Share links and deep-link restore | `share-link.spec.js`, `full-share.spec.js` |
| Swap endpoints | `swap.spec.js` |
| Fare preferences (tricycle/bus/train/discount) priced live | `fare-preferences.spec.js` |
| Fare and walk caps | `caps.spec.js` |
| Mode exclusions | `mode-exclusions.spec.js` |
| Routing profiles | `journey.spec.js`, `mode-exclusions.spec.js` |
| Route selection and URL restore | `route-selection.spec.js` |
| Collapsed badges / expanded guide | `collapsed-badges.spec.js` |
| Recent searches | `recent-searches.spec.js` |
| Saved trips, recents curation, copy, print, location, node search | `missed-features.spec.js` |
| Map, tiles/OSRM failure notices, legend, disclaimer, dropdown | `map-interactions.spec.js` |
| Keyboard, focus, target sizes, reduced motion | `keyboard-journey.spec.js` |
| Dataset load failure and recovery | `dataset-failure.spec.js` |
| Offline PWA (shell, dataset, trace cache) | `offline.spec.js` |
| Fare list single scroll region, dismissible disclaimer footer | `pr18-fare-list-footer.spec.js` |

`offline.spec.js` proves the production build really runs from the service
worker: it asserts the manifest parses, the worker is active, the single
versioned cache holds exactly the precache list the served worker declares,
then goes offline (`context.setOffline`), reloads, checks the reload came from
the worker and from that cache (via a stamp written into the cached shell),
runs a cold search, and confirms the banner and the straight-line map notice
before going back online. A second test warms the app's own trace cache online,
reloads offline and proves road geometry is reused rather than refetched.

The worker's own strategies (5xx navigation fallback, HTML-at-dataset-URL,
`activate` cleanup) are unit-tested in `service-worker-runtime.test.js`, which loads the
*built* worker source into a stubbed scope - no browser, no network.

## Dataset validation

`npm run validate:data` runs `scripts/validate-data.mjs`, which validates
`src/data/routes.json` with Zod.

**Nodes** need a unique non-empty `id`, a non-empty `name`, `lat` in
[-90, 90] and `lng` in [-180, 180].

**Legs** need a unique non-empty `id`, `from`/`to` referencing existing nodes,
a supported `mode` (`jeepney | bus | tricycle | taxi | moto_taxi | train |
walk`), a known `fare_type` (`traditional | modern | ordinary | aircon |
tricycle | taxi | estimate`, or `null`), a strictly positive `distance_km`, and
no self-reference (`from === to`). Unknown or typo'd fields are rejected on
both nodes and legs, so a silent typo cannot become a silently ignored field.

The validator never mutates data. To check a specific file:

```bash
node scripts/validate-data.mjs path/to/routes.json
```

## Adding new tests

1. Put the file at `src/<area>/__tests__/<name>.test.js` and name it for the
   behaviour it pins, not the ticket that asked for it.
2. Keep tests deterministic: no network, no timers, no randomness.
3. Build fixture graphs inline with small helper functions.
4. When freezing behaviour that looks odd, add a short comment saying it is
   intentional, so a future maintainer does not "fix" it silently.

## Production build and the SEO fallback

`npm run build` is a plain Vite build - no browser runs at any stage locally,
in CI or on Vercel (where `vercel.json` runs `npm run build`). The crawlable
artifact is `dist/index.html` straight from the build: the `<head>` meta in
source `index.html` flows through unchanged, and a `<noscript>` "About Saan
Punta" section carries the descriptive text for clients that do not execute
JavaScript. Treat that block's text as frozen SEO copy; change it only as a
deliberate, reviewed copy change, and re-check the built `dist/index.html`
after any head edit.

The build also writes `dist/sw.js`: `src/sw.js` with its version and precache
list filled from the files just emitted. It is not part of the
`dist/assets/*.js` budget (it is a worker served from the root scope), and the
bundle gate still measures exactly what it measured before.
