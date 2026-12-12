# Decisions log (slim lean-down, PR-01 onward)

Decisions are recorded here as they are made, with evidence. PR-01 seeds
this file; later PRs append.

## PR-01 §11 — Branch protection on `main` (2026-12-13)

Attempted once via the GitHub API (account `not-wowmagic`, scopes include
`repo`; no secrets printed or stored):

```
gh api -X PUT repos/not-wowmagic/Saan-Punta/branches/main/protection \
  --input <payload: required_status_checks {strict: true, contexts:
  ["quality", "build", "e2e"]}, enforce_admins: false,
  required_pull_request_reviews: null, restrictions: null,
  allow_force_pushes: false, allow_deletions: false>
```

Result: **success (exit 0)**. Response confirmed
`required_status_checks.strict=true` with contexts `quality`, `build`,
`e2e`; force pushes and deletions disabled; admins not enforced.
Verified independently with `GET .../branches/main/protection --jq
'.required_status_checks.contexts'` → `["quality","build","e2e"]`.
Wave-0 had found `main` unprotected (404); it is protected from PR-01
except that the three required contexts only start reporting once the
split `ci.yml` (PR-01 commit 10) runs on the PR.

## PR-01 §12 — Vercel preview-per-PR verification (2026-12-13)

Verified as far as gh/repo visibility allows (no secrets accessed):

- `vercel.json` present: `{"buildCommand": "npm run build:vercel"}`.
- `GET repos/not-wowmagic/Saan-Punta/deployments?environment=Preview`
  returns deployments created by `vercel[bot]` (GitHub App), most recent
  id `8464443730` (2026-12-11). Its status is `success` with
  `target_url` `https://saan-punta-lx665wf4y-gmawong10-5302s-projects.vercel.app`.
- Production deployments also exist via the same bot.

Conclusion: the Vercel GitHub integration is live and creates Preview
deployments for branch pushes. Preview link pattern:
`https://saan-punta-<deployment-hash>-gmawong10-5302s-projects.vercel.app`
(the exact URL is per-deployment; the PR's Vercel deployment status /
check after opening carries the PR-01 preview link, pasted into the PR
body Preview section). PR-open verification happens during babysit and
any correction is recorded here before merge.

## PR-01 lead budget decision (verbatim)

> Budget definition = assignment §4 literal: sum of ALL dist/assets/*.js gzip (lazy included) <100KB, CSS total <15KB. Wave0 measured (zlib gzip-9; pin script to Node zlib gzipSync DEFAULT level and record baseline with that same tool): JS total 145,808B gzip-9 (index 93,120B + RouteMap 52,688B), CSS total 11,020B (pass). Ladder estimate only ≈20–28KB saving → total-JS <100KB arithmetically unreachable parity-locked (floor ≈128KB before app growth). Therefore PR-01 ships check-bundle-size with CSS hard-fail, JS in REPORT mode (prints overage vs 100KB, exit 0) until PR-08 budget checkpoint re-evaluates ladder, then PR-15 flips to hard-fail or records §6 waiver with per-chunk numbers. Rationale: literal hard-fail from day 1 would make every PR-01..07 gate red by construction, contradicting §4 green-before-open; parity outranks budget. Keep budget constant + citation comment in script/CI. Re-measure baseline with script's exact gzip method for BASELINE.md (numbers will differ slightly from gzip-9 — that's expected, note method).

Implemented exactly: `scripts/check-bundle-size.mjs` pins Node zlib
`gzipSync` default level, JS budget constant 102,400B with the §4
citation in header + CI comments, `JS_HARD_FAIL=false` until PR-15.
Local re-measurement (default level): JS 146,326B, CSS 11,042B
(BASELINE.md).

## Wave-0 evidence (distilled; seed for PR-02..15)

Cheap claims re-verified in PR-01 by running commands (dataset counts,
lint/typecheck/test status, bundle script output); the rest is taken
from the Wave-0 audit as recorded here so later PRs do not re-audit.

### Data and tests

- Data TRUE: 56 nodes / 354 legs (`validate:data` agrees). Stale 41/316
  was at `README.md:3,14`, `TESTING.md:107`, `benchmarks/routing.bench.js:12`
  (fixed in PR-01 §13; historical annotated test titles task6/task7 left
  alone, assertions untouched).
- Tests at base: `npm test` 284/284 pass (19 files), lint PASS with
  exactly 5 `react(set-state-in-effect)` warnings (DisclaimerModal:21,
  SearchableDropdown:39,45, App:173, RouteMap:172), typecheck clean.
  Existing parity was representative pairs only (e.g. dijkstra.test 4
  pairs), not all-pairs; PR-01 §5-8 closes that.
- Bundle at base: `index.js` 334,920B raw (dataset minified JSON 73,677B
  = 22% inside it; `routes.json` 106,468B raw, min-gzip9 9,202B);
  `RouteMap.js` 167,547B; CSS index 20,040B + RouteMap (leaflet) 15,095B.
  NO dead dependencies (react-leaflet live in RouteMap.jsx only;
  puppeteer-core + @sparticuz live in prerender until PR-03; lucide 22
  icons tree-shaken live). Dead 0B assets: `src/App.css` (0 imports),
  `src/assets/hero.png` + `react.svg` + `vite.svg` (0 refs),
  `public/icons.svg` (5,055B, 0 refs, added to PR-02 list). Leaflet
  default-icon PNG wiring at RouteMap.jsx:10-24 is unused (all markers
  explicit DivIcon), est. −4–5KB gzip (PR-02, build-measured).

### Engine

- `dijkstra.js` has 3 loops (constrained 207-365 / transfer 418-526 /
  node-only 528-606) with triplicated getState/relax/reconstruct;
  fare + display text recomputed per relaxation (constrained double
  fare 321+332). `resolveProfile` is NOT per-edge in prod.
- Legacy DFS `findPaths`/`getSortedRoutes` (graph.js) is prod-dead
  (tests/bench only) but `processPath` is live; PR-06 relocates the oracle.
- Yen: `coordsById` never threaded (App.jsx:138-144 hardcodes
  `maxRoutes: 15`), A* validate-discarded at k-shortest.js:147,
  `cloneGraphWithout` per spur (hundreds of clones/query).
- Dormant: canonical constraint name is `maxWalkDistanceKm` (NOT
  `maxWalkKm`, 0 hits); `maxFare` + `maxWalkDistanceKm` are
  library-tested with zero UI/prefs/URL; `excludedModes` is profile-only;
  `algorithm: 'astar'` is prod-dormant.
- Frozen semantics preserved by PR-01 (no engine code touched): fare
  quirks (`fare_type null` = free, unknown jeepney → modern, tricycle
  `flat_fare 0` → estimate), walks preserve last service, service key
  `mode:route_name`, ordering cost→hops→generation, Yen dedupe rules,
  RangeError contracts.

### UI / CSS (fixes are PR-10/11, noted only here)

- Wave-0 screenshots: `C:\Users\Gab\AppData\Local\Temp\opencode\saan-punta-wave0-ui-audit\`
  (1440×900 + 390×844, OSRM-blocked straight-line fallback).
  CSS: 63 hex / 28 unique; `--text-muted #64748b` FAILS AA everywhere
  (3.75–4.24, needs ≥ ~5.0 on card) → PR-11; 18 JSX inline styles;
  `.input-select` dead (270-291); breakpoints only 768/1024; `100vh` not
  `dvh`; mobile `padding-bottom:72px` line 1027; Google Fonts `@import`
  at index.css:1 is render-blocking; targets mostly 22–38px < 44px.

### CI at base

- Single quality job, Node 22, `contents: read` ✓, no
  concurrency/artifacts/split jobs; `main` unprotected; no `.githooks`,
  no PR template; TESTING.md gate claims aspirational/stale. All
  addressed by PR-01 §§2-3, 9-11 except where §11/§12 above record the
  live-verification results.

## PR-01 implementation decisions

- **`test:parity` staging.** Commit 2 pointed `test:parity` at the
  existing representative parity tests (`dijkstra.test.js -t parity`)
  so every intermediate commit stayed green; commit 6 repointed it to
  `vitest.parity.config.js` (default suite) and commits 7-8 extended it
  to all 31 configs. Final state is the only state that matters.
- **Parity excluded from `npm test`.** The 3 parity suite files run via
  `vitest.parity.config.js` / `npm run test:parity`, excluded from the
  default Vitest config, because transfer-aware profiles take ~104s
  (check:full measured). This is a split, not a skip: `check`/`check:full`
  and the CI `quality` job run both steps back-to-back, and the
  representative legacy-parity tests remain inside `npm test`. No test
  was weakened, skipped, or deleted; PR-01 only adds tests/fixtures.
- **Golden signature.** `[legIds, minFare, maxFare, fareText, distance,
  totalEtaMinutes, totalWalkDistance, transferCount]`; a reversed leg id gets a `^` suffix so direction
  flips cannot hide inside an identical id sequence. Coverage is
  asserted per config (fixture keys == all 3,080 ordered pair keys and
  live-generation keys == same), so a missing pair fails loudly.
  Regeneration happens only under `UPDATE_PARITY=1` (documented in the
  harness header and TESTING.md); normal runs never write fixtures.
- **Bench baseline.** `benchmarks/baseline.json` holds vitest bench
  medians from the PR-01 baseline run; `scripts/check-bench-regression.mjs`
  flags >20% median regressions as `::warning::` + job-summary lines and
  exits 0 (informational per §4). §13 renamed the bench describe title,
  and the baseline `group` keys were renamed to match in the same
  commit (medians unchanged: same dataset/engine, only the stale label
  changed).
- **Playwright artifacts.** `playwright.config.js` gained
  `trace: 'retain-on-failure'` + `screenshot: 'only-on-failure'` so the
  CI e2e job's uploaded `test-results/` actually contains the promised
  screenshots/traces. No specs changed.
- **pre-pr spawning.** Node refuses to spawn `npm.cmd` shell-less on
  Windows (EINVAL) and `shell:true` with an args array emits DEP0190,
  so `pre-pr.mjs` spawns one shell command string built only from its
  hard-coded step table (no CLI input reaches the command).
- **Heavy commands.** The heavy-gate helper was attempted for the bench
  baseline and final gate: one ticket had expired/belonged to another
  session and one claim failed with `spawn EINVAL` (the same npm.cmd
  shell-less spawn limitation). Per assignment fallback, long commands
  then ran directly with generous timeouts and are reported with wall
  times (PR_CHECK_REPORT.md). `npm run check:full` direct result:
  all 8 steps PASS (validate 1.3s, lint 1.1s, typecheck 1.2s, unit
  291 tests 27.8s, parity 95,480 pairs 103.7s, build 2.9s, bundle 1.0s,
  e2e 15 tests 38.4s).
- **Production code untouched.** PR-01 diff touches scripts, tests and
  fixtures under `__tests__`, CI/playwright/vitest config, and docs.
  No changes to `src/utils` engine modules, components, or
  `src/data/routes.json` content.
