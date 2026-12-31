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

## PR-02 — Dead weight (2026-12-13)

Branch `slim/pr02-dead-weight` from `origin/main` (`da4e359`). Every
deletion below was re-proven by fresh `git grep` over
`src+e2e+scripts+benchmarks+configs+index.html` at edit time (0 refs),
not taken from Wave-0 alone.

- **Slice 1** `src/App.css` deleted: 0 imports anywhere, 0 bundle effect.
- **Slice 2** `src/assets/hero.png` deleted (13,057B, 0 refs).
- **Slice 3** `src/assets/react.svg` + `src/assets/vite.svg` deleted
  (0 refs); separate commit deletes `public/icons.svg` (5,055B
  Vite-template sprite, 0 refs in src/index.html/configs, copied to dist
  but never requested) — Wave-0-found extension beyond the original list.
- **Slice 4 (CSS batch 1)** `.input-select` + `.input-select:focus`
  removed from `src/index.css`: 0 refs; no `<select>` element exists in
  any JSX.
- **Slice 5 (CSS batch 2)** `.custom-map-marker`, `.marker-inner-dot`,
  `.bg-success` removed: 0 refs; superseded by SVG DivIcon pins.
  Kept deliberately: `.bg-primary`/`.bg-danger` (live in RouteMap
  popups), Leaflet runtime classes (`.leaflet-bar`, `.leaflet-popup-*`),
  dynamic `mode-*` template classes (RouteList builds `mode-` +
  `step.leg.mode`). Undefined JSX classes (`mb-3`, `text-xs`,
  `option-label`, … per Wave-0) are missing definitions, not dead CSS —
  untouched, left for PR-10.
- **Slice 6** Leaflet default-icon PNG wiring removed from
  `RouteMap.jsx` (imports of `marker-icon.png`/`marker-icon-2x.png`/
  `marker-shadow.png`, `DefaultIcon`, `L.Marker.prototype.options.icon`
  assignment): the sole `<Marker>` site always passes an explicit
  DivIcon (`markerIcon`, default `GENERIC_MARKER_ICON`), so the default
  icon never renders. Measured with `scripts/check-bundle-size.mjs`:
  RouteMap JS gzip 52,890B → 47,388B (−5,502B) at slice-6 build; total
  JS 146,326B → 140,822B then. Final shipped numbers (after slice-7
  logger, +14B): RouteMap 47,402B (−5,488B), index 93,434B (−2B), JS
  total 140,836B (−5,490B), CSS 10,742B (−300B from slices 4–5; budget
  PASS), `routes.json` gzip unchanged 10,270B. e2e marker polling in
  `check:full` passed (15/15).
- **Slice 7** Silent-safe logger `src/utils/logger.js`
  (`logger.warn(...)` forwards to `console.warn` only when
  `import.meta.env.DEV`): production silent, dev warns — decided here;
  never log secrets/PII. All 4 prod `console.*` sites (all
  `console.warn`, all in `RouteMap.jsx`: localStorage load/save cache +
  2 OSRM fetch failures) replaced. No test asserts console behavior
  (only `console.log` diagnostics in `__tests__`, untouched). No new
  dependency; no existing logger pattern existed.
- **Slice 8 — deps: ZERO deletions, no commit.** Fresh per-dep grep
  (src+configs+scripts+e2e+benchmarks) evidence:

  | dep | live evidence |
  | --- | --- |
  | `react` | `src/main.jsx`, App/components, tests |
  | `react-dom` | `src/main.jsx` (`createRoot`) |
  | `leaflet` | `RouteMap.jsx` import + `e2e/journey.spec.js` polls DOM `.leaflet-marker-icon` |
  | `react-leaflet` | `RouteMap.jsx` only (single-file live until PR-08 rung 2) |
  | `lucide-react` | App, DisclaimerModal, RouteList, RouteMap, RouteSearch, SearchableDropdown, constants |
  | `zod` | `scripts/validate-data.mjs` (tooling-live) |
  | `puppeteer-core` | `scripts/prerender.mjs` (live until PR-03) |
  | `@sparticuz/chromium` | `scripts/prerender.mjs` (live until PR-03) |
  | `@playwright/test` | all `e2e/*.spec.js` + `playwright.config.js` |
  | `@vitejs/plugin-react` | `vite.config.js` |
  | `vite` | configs, scripts, tests, `src/vite-env.d.ts` |
  | `vitest` | all `__tests__`, configs, `benchmarks/routing.bench.js` |
  | `typescript` | `tsconfig.json` + `typecheck` script (tsc consumes it; no import needed) |
  | `oxlint` | `scripts/pre-pr.mjs` lint step |
  | `@types/leaflet` | JSDoc `import('leaflet')` types in `RouteMap.jsx` |
  | `@types/react`, `@types/react-dom` | type packages consumed by tsc/JSX checking via `tsconfig.json` (tooling-live; zero imports expected) |

  Every dep has ≥1 live ref or is a tsc/tooling-consumed package, so
  slice 8 makes no fake commit (per assignment).
- **Slice 9** `engines.node >=22` added to `package.json` (CI pins 22;
  local Node 24 satisfies it).
- **Slice 10** `version` `0.0.0` → `1.0.0`.
- **Heavy-gate helper:** ticket wait/claim was attempted; the
  reservation expired in-queue behind another session
  (`phase2-041probe`) and claim returned "Reservation expired or
  belongs to another session". Per the PR-01 fallback precedent, the
  small build/bundle commands ran directly; `check:full` runs direct
  with a generous timeout and its wall times land in
  `PR_CHECK_REPORT.md`.
- **Invariants held:** `routes.json` untouched (frozen), fare math
  untouched, no test weakened/deleted/changed, no layout/function
  change (dead code + logger only), lint still exactly the 5
  pre-existing `react(set-state-in-effect)` warnings (PR-08), npm only.
  Parity: `npm run test:parity` PASS inside `check:full` (95,480 pairs,
  diff-empty — the harness asserts fixture-vs-live signatures, and this
  diff touches no engine/fixture/route file).

## PR-03 — Prerender replacement (2026-12-13)

Branch `slim/pr03-prerender-replacement` from `origin/main` (`314e724`).
Small builds ran directly per the PR-01/PR-02 heavy-helper precedent
(helper queues behind other sessions; wall times reported): baseline
capture (plain build + bundle gate + local prerender) 12.4s wall.

- **Slice 1 — static fallback in `index.html`.** `scripts/prerender.mjs`
  read in full (221 lines): the only content it ever injected was the
  `<noscript data-prerender-fallback>` "About Saan Punta" block
  (lines 72-80) into the serialized React DOM; the head (title,
  description, keywords, author) always came from source `index.html`.
  There is **no OG/Twitter/JSON-LD anywhere**: grep over `src/` = 0,
  grep over a fresh locally-prerendered `dist/index.html` (`og:` /
  `twitter:` / `ld+json`) = 0, and the live production HTML head
  (fetched 2026-12-13, asset hashes matching this tree) likewise has
  none. The slice title assumes such tags exist; they do not, so the
  frozen-function equivalent is the noscript block text-identical as
  committed source with the head unchanged. Inventing OG/JSON-LD
  would add new tags/copy (no `og:image` asset exists in `public/`)
  and break the "no material diff" invariant — deliberately not
  added; any future OG/JSON-LD is its own PR with its own copy call.
  The stable-`<h1>` wait in prerender was snapshot timing only (it
  serialized the DOM once `<h1>Saan Punta</h1>` from `App.jsx` stopped
  changing); a static file needs no timing equivalent — JS-executing
  crawlers render the live app, no-JS clients see the noscript block,
  exactly the prerendered page's noscript semantics.
- **Slice 1 old-vs-new diff verdict** (programmed compare: local
  prerendered capture 63,273B vs new plain build 1,816B):
  meta description/keywords/author and `<title>` strings identical;
  noscript text identical (raw inner differs only by indentation and
  CRLF); `og:`/`twitter:`/`ld+json` counts old=0 new=0. Allowed,
  explained diffs — (1) the serialized React DOM inside `#root` is
  absent from the plain build (the point of this PR; JS clients still
  render the identical app live); (2) `<head>` `modulepreload` +
  RouteMap stylesheet links exist only in the prerendered snapshot
  (inserted by the browser/React at runtime, then serialized; a plain
  build's browser inserts them on load — no crawl semantics);
  (3) the inert noscript marker attribute (`data-prerender-fallback`,
  whose only consumer was prerender's double-inject guard, deleted in
  slice 3) is not carried over — dropped entirely in the review wave
  below (initially renamed, then removed as vestigial);
  (4) HTML-serializer whitespace/entity forms. No other diff.
- **Bundle before** (same capture run, `check-bundle-size.mjs`
  method): JS 140,836B (index 93,434B + RouteMap 47,402B), CSS
  10,742B — matches PR-02 final.
- **Slice 2 — plain Vercel build.** `vercel.json` `buildCommand`:
  `npm run build:vercel` → `npm run build`. `package.json` scripts
  `prerender` and `build:vercel` removed (both existed only for the
  browser prerender). Pre-removal grep for `prerender|build:vercel`:
  hits only in `package.json`, `vercel.json`, `scripts/prerender.mjs`
  itself (slice 3), the `src/main.jsx` comment (slice 5), and
  historical DECISIONS lines; `.github/workflows/ci.yml`, `TESTING.md`,
  `README.md`, and the other `scripts/*` files have zero refs. The
  Vercel preview deployment on this plain build (checked at babysit)
  is the real-world proof of this slice.
- **Slice 3 — `scripts/prerender.mjs` deleted** (221 lines;
  puppeteer-core + `@sparticuz/chromium` linux path + local
  Chrome/Edge candidates). Its only unique content (the noscript
  block) lives in `index.html` since slice 1; the static-server,
  stable-`<h1>` wait, and verify-reload machinery were snapshot
  mechanics with no static counterpart needed.
- **Slice 4 — `puppeteer-core` removed** (`npm uninstall
  puppeteer-core`; `package.json` + lockfile in this commit, pure
  deletions: 1 line + 776 lock lines, its `@puppeteer/*` subtree
  included; zero other version churn in the diff).
- **Slice 5 — `@sparticuz/chromium` removed** (`npm uninstall
  @sparticuz/chromium`; pure deletions again: 1 line + 251 lock
  lines). Same commit rewords the now-stale `src/main.jsx` comment
  ("prerendered snapshot" → "`#root` already has children"); the
  `replaceChildren()` behavior is unchanged (dead in a plain build
  where `#root` ships empty, kept as a harmless guard). Post-slice
  grep for `puppeteer|sparticuz|prerender|build:vercel` over
  `src/`, `e2e/`, `scripts/`, `benchmarks/`, `.github/`, root configs
  (`package.json`, lockfile, `vercel.json`, vite/vitest/playwright
  configs, `index.html`): **zero hits**; repo-wide the only hits are
  DECISIONS.md historical lines and this PR-03 log (allowed).
- **Slice 6 — CI build job: verified-no-change, no commit.** The
  `build` job in `.github/workflows/ci.yml` is already browser-free:
  checkout → setup-node 22 → `npm ci` → `npm run build` →
  bundle-size gate → upload report. No browser install, no
  prerender step exists to remove (the Playwright Chromium install
  lives only in the separate `e2e` job, untouched). Per slice
  instructions no fake commit was made for this slice.
- **Slice 7 — robots/sitemap: verified, no fix.** `public/robots.txt`
  (`User-agent: *`, `Allow: /`, `Sitemap:
  https://saan-punta.vercel.app/sitemap.xml`) allows all crawling and
  points at the canonical prod sitemap; `public/sitemap.xml` lists
  exactly the root route `https://saan-punta.vercel.app/` (SPA
  single-route; share-link query variants are not sitemap entries),
  `lastmod 2026-11-02`, monthly, priority 1.0. Both files match what
  production serves at those URLs byte-for-byte (fetched
  2026-12-13). Nothing provably broken → no fix commit.
- **Slice 8 — docs.** `TESTING.md` gains a "Production build & SEO
  fallback" section (plain Vite build, no browser anywhere; head meta
  + noscript block in source `index.html` are the crawlable artifact;
  block text frozen). TESTING.md had zero prerender references to
  replace (grep-verified). `README.md` swept for
  `prerender|build:vercel`: zero refs → unchanged, no fake edit.
- **Delivery gate.** Heavy helper `wait "pr03-checkfull"` attempted;
  queued behind another session (`phase3-044`) without admission, so
  `npm run check:full` ran direct per the PR-01/PR-02 precedent:
  **PASS, 8/8 steps, 180.1s wall** (validate 1.6s, lint 1.1s with
  exactly the 5 pre-existing `react(set-state-in-effect)` warnings,
  typecheck 1.7s, unit 291 tests 30.5s, parity 31 tests / 95,480
  pairs 100.0s diff-empty, build 2.5s, bundle 0.8s, e2e 15/15
  40.6s). Bundle after = before exactly: JS 140,836B, CSS 10,742B
  (identical chunk hashes; devDeps-only change as expected).
- **Review wave.** Standards axis: no hard violations; two
  Speculative-Generality smells accepted and fixed — the dead
  `replaceChildren()` guard in `src/main.jsx` deleted (its only
  purpose was clearing prerendered snapshots; plain-build `#root`
  always ships empty) and the vestigial noscript marker attribute
  dropped (plain `<noscript>`). Spec axis: slice-1 reading judged
  faithful (zero OG in, zero out); "verbatim" wording softened to
  text-identical above (attribute/indentation differ, text does
  not). Sol-loop R1: APPROVE, no findings (full-diff verified,
  lockfile parse 82 packages removed / 0 added, grep-zero, dist
  noscript intact after plain build). Re-gate after fixes:
  `check:full` PASS 8/8 direct, 265.7s wall (validate 1.8s, lint
  1.4s same 5 pre-existing warnings, typecheck 2.0s, unit 291 tests
  51.3s, parity 95,480 pairs 156.6s diff-empty, build 4.5s, bundle
  1.7s, e2e 15/15 44.6s). Final bundle: JS 140,819B (index 93,418B +
  RouteMap 47,401B), CSS 10,742B — delta vs PR-02 final: JS −17B,
  CSS 0B. Final plain `dist/index.html` 1,795B; diff-check vs the
  prerendered capture still: meta/title identical, noscript text
  identical, og/twitter/ld+json 0=0.
- **Pre-push hook flake (push attempt 1).** The `.githooks/pre-push`
  `check` run failed once at `astar-task5.test.js` sampled-triples
  test: Vitest 5,000ms timeout hit at 5,793ms (CPU-bound sampling:
  4 profiles × 3 goals × Dijkstra + all-edges consistency), while the
  same suite passed 291/291 in both `check:full` runs above and the
  file passes isolated (17/17, tests 4.22s). This PR touches no
  engine/test code; diagnosed environmental (concurrent sessions —
  gate wall times already varied ~1.8×). No test change made
  (out of PR-03 scope); push retried.

## PR-04 — Dataset compaction (2026-12-13)

Branch `slim/pr04-dataset-compaction` from `origin/main` (`f14099b`).
Heavy helper: direct runs per the PR-01/PR-02/PR-03 precedent (helper
queues behind other sessions; wall times reported in the PR body).

- **Slice 1 — baseline measured now** (`npm run build` from a clean
  `dist/`, then `scripts/check-bundle-size.mjs`, Node zlib `gzipSync`
  default level — the same pinned method as BASELINE.md and the bundle
  gate): JS total 140,819B gzip (index 93,418B raw 334,879B + RouteMap
  47,401B), CSS total 10,742B (PASS, hard gate), `src/data/routes.json`
  raw 106,468B / gzip 10,270B (report-only). Matches the PR-03 final
  numbers exactly. The dataset's share of the index chunk, measured the
  same way: minified JSON (`JSON.stringify` of the parsed source, i.e.
  what Vite embeds in `index-*.js`) = 73,642 raw / 9,385B gzip
  (73,642 counts UTF-16 code units; as UTF-8 bytes the minified
  source is 73,677B — the figure the slice-7 bench script reports;
  gzip is over the UTF-8 bytes either way, and without `_comment`
  the minified text is 73,510 chars / 9,302B gzip). That embedded
  minified JSON is the chunk share this PR
  removes from JS; the Wave-0 pre-PR-02 figure was 73,677B minified.
  Expected after: index JS drops by roughly that gzip amount once the
  dataset ships as a separately fetched `.json` asset instead.
- **Slice 2 — encoding** (`src/utils/compact-dataset.js`):
  `{v: 1, nodes, legs}` of tuples — node `[id, name, lat, lng]`; leg
  `[id, from, to, mode, route_name, distance_km, fare_type, notes,
  flat_fare, bidirectional]`. Presence preserved exactly via
  out-of-domain sentinels (absent `route_name`/`fare_type` → `false`,
  valid domain string|null; absent `notes`/`flat_fare`/`bidirectional`
  → `null`, valid domains string/number/false), with trailing absent
  tail slots trimmed. So `fare_type: null` (free), `route_name: null`,
  `flat_fare: 0`, `bidirectional: false`, and absent optionals all
  round-trip distinctly; the decoder throws `TypeError` on malformed
  payloads (version/shape/tuple arity) instead of routing on corrupt
  data. `_comment` is dropped from the shipped asset and kept in the
  source (documentation, not data — decided here). Rejected:
  dictionary/int-index encoding of modes and node references (gzip
  already collapses the repeats; the saving is ~1–2KB at the cost of
  decoder coupling to the node table order), and shipping the dataset
  as a lazy JS chunk via `import()` (still counted as `*.js` by the
  budget gate — defeats the purpose).
- **Slice 3 — Vite wiring** (`vite.config.js` compact-dataset plugin):
  `generateBundle` emits `dist/assets/dataset.json` (fixed unhashed
  name — the app fetches a stable `BASE_URL`-relative URL with no
  define/injection machinery; accepted ceiling: no cache-busting on
  dataset-only changes, upgrade path is hashed emit + injected URL if
  that ever matters). Dev `configureServer` middleware serves the same
  path read-fresh per request. Deliberately NO preview middleware:
  `vite preview` serves `dist/`, so e2e against preview genuinely
  proves the emitted asset — a preview handler could mask a broken
  emit. `scripts/check-bundle-size.mjs` now lists `dist/assets/*.json`
  (raw+gzip, same zlib method), keeps the source measurement line, and
  hard-fails when no `.json` asset exists (plugin-emit regression
  guard); JS/CSS gates unchanged — dataset bytes reported, not gated.
  Proven at slice time: clean-dist build emits the asset; dev and
  preview both serve HTTP 200 `application/json` (v1, 56 nodes /
  354 legs); Vitest (which merges this config) unaffected.
- **Slice 4 — lazy load** (`src/App.jsx`, sole owner, no parallel
  edits): static `routes.json` import removed; fetch +
  `expandDataset` with `AbortController`; hydration happens once in
  the load continuation (persisted prefs validated against loaded ids,
  valid URL params win, recents filtered by loaded ids,
  `lastSavedPrefsKey` pre-seeded with the merged prefs). Persistence
  and URL-sync effects gate on `hydrated`, so mount/loading never
  overwrites stored prefs and never rewrites a deep link (the first
  post-hydration URL run is the pre-existing mount-skip). Loading and
  failure render the same shell (header + disclaimer banner/modal)
  with existing `status-placeholder`/`glass-card` classes — no
  `index.css` change, no new deps, no disabled-prop threading into
  `RouteSearch`/`SearchableDropdown` (controls simply render after
  load; Playwright auto-waits). Fetch failure decision: honest alert
  card (`role="alert"`, existing error pattern) + "Reload page"
  button (`window.location.reload()`, existing `primary-btn`) —
  straight-line, no in-app retry state machine, no crash.
  Same-origin fetch is untouched by `e2e/support/network.js` (local
  hosts continue), and preview serves the dist asset.
- **Slice 5 — round-trip test** (`compact-dataset.test.js`, 4 tests):
  `expand(compact(source))` strict-equals source `{nodes, legs}` for
  the real dataset; `_comment` absent from shipped/expanded forms;
  synthetic presence cases (absent vs explicit nulls vs `flat_fare: 0`
  vs `bidirectional: false` vs empty notes, internal-null placeholder);
  malformed payloads throw. Existing tests still import the source
  JSON directly, unchanged. Parity goldens untouched (delivery gate
  re-runs `test:parity` diff-empty against them).
- **Slice 6 — validate unchanged:** `scripts/validate-data.mjs` and
  the `validate:data` invocation are untouched; `git diff origin/main`
  is empty for both that script and `src/data/routes.json`
  (byte-for-byte frozen, verified at delivery).
- **Slice 7 — parse-cost bench** (`benchmarks/dataset-load.mjs`,
  informational): baseline `JSON.parse` of minified source medians
  0.39–0.45ms vs PR-04 parse-compact + `expandDataset` 0.27–0.45ms
  (3 runs, n=200; fetch excluded) — no regression, the smaller payload
  offsets the expand loop; sub-millisecond absolute either way.
  Routing bench semantics unchanged (`routing.bench.js` still imports
  the source; CI compares its medians to the PR-01 baseline as before).
- **Slice 8 — README:** data-pipeline subsection added (source of
  truth, validate-on-source, build-time compact transform, runtime
  fetch+expand, asset location).
- **Slice 9 — sizes before/after** (check-bundle-size method, final
  build, after review-wave fixes): JS total 140,819B → 131,836B gzip
  (−8,983B; index 93,418B → 84,434B, RouteMap 47,401B → 47,402B),
  CSS 10,742B → 10,742B (PASS,
  unchanged; `index.css` untouched), dataset as emitted asset
  46,817B raw / 8,492B gzip (was: embedded minified 73,677B bytes /
  9,385B gzip inside the index JS; source file 106,468B / 10,270B
  report-only both before and after). Transfer honesty: the bytes are
  still shipped — now as a separately fetched `.json` (JS + dataset
  gzip 140,328B vs 140,819B JS-only before, i.e. roughly neutral
  overall, slightly better thanks to tuple key removal). The win
  claimed is the JS-budget reduction above; JS total is still over
  the 100KB budget (REPORT mode per the PR-01 lead decision; PR-08
  re-evaluates, PR-15 flips or waives). Nothing is hidden: the gate
  prints the dataset asset alongside JS/CSS on every run. Raw JS
  (same runs, for completeness): index 334,879B → 270,635B, RouteMap
  161,212B → 161,212B, total 496,091B → 431,847B.
- **Review wave (sol-loop R1 + code-review Standards/Spec).**
  Standards: 0 hard violations. Sol-loop R1 CHANGES with 2 shoulds +
  1 nit, Spec axis 3 latent items — all fixed in one follow-up commit:
  (1) bundle gate now requires a non-empty asset actually named
  `dataset.json` (any-`.json` check could pass a renamed/empty emit
  while the app fetch 404s); (2) `expandDataset` validates every
  slot's type/domain (node 4 slots, leg 7–10 slots; wrong-typed slots
  throw `TypeError` instead of casting through or silently dropping
  to absent) with wrong-type test cases; (3) dev middleware matches
  the base-prefixed asset path (`config.base`, shared
  `DATASET_ASSET_PATH` constant now used by the plugin and App fetch);
  (4) codec preserves `bidirectional: true` explicitly (decoder sets
  any boolean slot; validator still only emits `false` today) with a
  synthetic round-trip case; (5) slice-1 minified raw annotated
  chars-vs-bytes (73,642 chars = 73,677 UTF-8 bytes) and slice-9 raw
  JS sizes added above. Cheap Standards fixes taken with them:
  `prefsKey` reuses the `PersistedPreferences` typedef, bench `next`
  renamed/`samples` param removed. Declined as judgement calls:
  load-phase discriminated-union refactor and placeholder-component
  extraction (deferred to the PR-10 UI pass; current branches are
  e2e-proven and flat), and a positional `LegTuple` typedef (module
  header documents the layout; decoder casts remain for `unknown`
  input regardless). Re-gate + sol-loop R2 after the fix commit.
- **Delivery note — local e2e port:** `127.0.0.1:4173` was occupied
  during this PR by an unrelated DevStack `vite preview` (verified by
  process command line; not killed). Local e2e evidence therefore ran
  via a temporary alt-port mirror config (41737, deleted uncommitted);
  CI runs the repo config on the standard port and is authoritative.

## PR-05 — Fare hot path (2026-12-13)

Branch `slim/pr05-fare-hot-path` from `origin/main` (`185d16f`). Heavy
helper: direct runs per the PR-01..PR-04 precedent (helper queues behind
other sessions; wall times in the PR body). Files with a single owner
(`fares.js`, `edge-cost.js`, `dijkstra.js`, `k-shortest.js`) were edited
sequentially; no subagents were used. The review wave reshaped the first
two slices (single dispatch table, pricer closure) before delivery.

- **Slice 5 first (dependency order) — numeric split.** `fares.js` now has
  ONE mode dispatch table (`FARE_RULES`): each entry pairs a numeric
  `amount` with its `display` wrapper, and both `calculateLegFare` and the
  new numeric `calcLegFareAmount(leg, isDiscounted, options)` go through
  it. A mode added to the table is priced and displayed by both paths, so
  they cannot drift; the numeric path runs only the amount half (no
  `toFixed`, no template strings, no result object). The frozen quirks are
  per-entry comments and are pinned by tests: `fare_type === null` free
  (even for paid modes), unknown jeepney `fare_type` → modern, tricycle
  `flat_fare 0` → estimate, ranged moto-taxi uses its minimum. `excessFare`
  is the shared base+per-km+discount shape for both jeepney classes and
  both bus classes, with the rate constants named and grouped per class.
  Formatting quirk noted honestly: the old wrappers formatted
  `(Math.round(fare*100)/100).toFixed(2)` on the raw value while returning
  the rounded value; the new wrappers format the already-rounded value.
  The two strings are identical for every reachable input (the rounding is
  idempotent) and parity + fares/edge-cost tests enforce it.
  One input class does change, deliberately: the display wrappers now
  normalize `isDiscounted` with `=== true` (as the engine and the
  fingerprint already did), so a non-boolean truthy flag such as `1` no
  longer discounts `calculateLegFare`/`calcBus`/`calcTrain`/
  `calcTraditionalJeep` where base discounted it. Every real caller (UI,
  tests, URL parsing, parity harness) passes booleans, and `RoutingOptions`
  types the flag as boolean; normalizing is what keeps display and search
  on one rule. Recorded because the "display text unchanged" invariant is
  about reachable inputs.
  Mode dispatch uses an own-property lookup (`ruleFor`), so a leg whose
  mode is an Object.prototype key (`constructor`, `toString`) keeps the
  frozen "unsupported modes are free" result instead of crashing on an
  inherited non-rule; both such modes are in the frozen-quirk test table.
- **Slice 1 — `fareOptionsFingerprint(options, profile?)`.** JSON tuple of
  the fare-affecting inputs: discount (`=== true`, same normalization as
  the amount path), the three mode preferences (`??` defaults, same as the
  amount path), plus the resolved profile identity/weights/excludedModes
  when a profile object is supplied (else the `profileId` string — never
  resolved here, so the fingerprint cannot throw or reorder validation).
  Today's fare amount does not read the profile; recording it is required
  by the PR-05 spec and buys forward-compat at a bounded cost (one cache
  entry per profile instead of one shared entry, and switching profiles
  re-prices each leg once). `algorithm`, `maxFare`, `maxWalkDistanceKm`,
  `maxRoutes` are excluded — proven by test. JSON encoding keeps field
  boundaries unambiguous for arbitrary strings.
- **Slice 2 — per-leg cache + pricer.** `WeakMap<legObject,
  Map<fingerprint, amount>>` at module scope in `edge-cost.js`, reached
  through `makeFarePricer(options, profile)`: the pricer computes the
  fingerprint and the normalized leg options ONCE, and per-edge work is a
  WeakMap lookup (no caller-supplied key, so a mismatched fingerprint is
  impossible; no fresh options object per edge). Identity-keyed, never
  id-keyed: a test builds two synthetic legs with the same id and
  different `distance_km` and proves they price independently (18 vs 14).
  Growth: dataset legs are expanded once and never mutated; entries die
  with their leg object; each leg's inner map only grows by fingerprints
  actually used on it, bounded by the profiles/preferences a session can
  select — it cannot outlive the dataset.
- **Slice 3 — per-search pricing.** `dijkstraSearch` builds one pricer per
  search plus a `Map<edge, cost>` memo for the composed edge cost; the
  constrained, transfer-aware and node-only loops share them through a
  `pricing` object. `calculateEdgeCost` gained an optional precomputed
  `fareAmount` (0 honored, so free legs stay free). The constrained
  variant previously computed each leg's fare twice per relaxation
  (`calculateLegFareAmount` + `calculateEdgeCost`); now once per leg per
  search. `getEdgeTransition`, `initialServiceKey` and the penalty stay
  per-relaxation because they depend on the label's service state.
- **Slice 4 — resolved-profile threading.** Prod call-site audit
  (`git grep` over `src`, excluding `__tests__`): every
  `calculateEdgeCost`, `scoreEdgeSequence`, `calculateLegFareAmount` and
  `accumulateEdgeResources` call passes a resolved profile.
  `findRouteAlternatives` keeps its first-statement `resolveProfile`
  (throw order preserved) and passes the resolved object into
  `scoreEdgeSequence` (new optional 4th arg), `accumulateEdgeResources`
  and the per-spur fare band. Decision: `dijkstraSearch` keeps resolving
  internally instead of taking an 8th positional — each Yen spur resolves
  once per search (a map lookup, not per edge) and threading it would grow
  an already-long private signature for no measurable win; the RangeError
  ordering therefore stays exactly where it was. The `calculateEdgeCost`
  fallback remains for external/test callers that omit a profile,
  documented per the assignment's fallback clause.
- **Slice 8 — zero-caller deletions.** Every exported fare/edge-cost
  helper was re-grepped over `src`, `e2e`, `benchmarks`, `scripts`.
  `calculateEdgeFareDetails` had 0 callers after the numeric split (its
  only two call sites were replaced in slice 5) — deleted in its own
  commit with the grep in the commit body, together with the now-unused
  `calculateLegFare` import in `edge-cost.js`. Everything else has a live
  caller: `calcTraditionalJeep`/`calcModernJeep`/`calcTricycle`/`calcBus`/
  `calcTaxi`/`calcTrain`/`calcMoveItAngkas`/`calculateLegFare`
  (fares.test, graph.js processPath), `calcLegFareAmount` (hot-path tests,
  `calculateLegFare`), `calculateLegFareAmount`/`makeFarePricer` (dijkstra,
  edge-cost, tests), `calculateEdgeCost`/`scoreEdgeSequence`/
  `accumulateEdgeResources`/`minCostPerKm`/`haversineKm`/
  `calculateLegMinutes`/`resolveConstraints`/`getEdgeTransition`/
  `calculateLegWalkDistance`/`HEURISTIC_SAFETY` (engine + tests).
- **Slice 6 — bench.** The existing bench had no case for the changed
  path, so `benchmarks/routing.bench.js` gained two: constrained Dijkstra
  with wide ceilings (full label-correcting loop) and Yen `k=5` on the
  real dataset. Existing entries untouched; new keys are ignored by
  `check-bench-regression.mjs` (it iterates the baseline entries).
  Machine noise was severe (concurrent sessions; base medians within one
  bench varied 2-3x), so the measurement is interleaved: base (`185d16f`
  plus the new bench file) then head, back to back, three consecutive
  pairs on the delivery tree. Medians (ms), the three per-pair paired
  deltas, and the head spread:

  | bench (real dataset) | base | head | per-pair deltas | median |
  | --- | --- | --- | --- | --- |
  | constrained (maxFare/maxWalk) | 1.579 | 0.657 | -36.6, -57.2, -58.6 | -57.2% |
  | yen alternatives (k=5) | 11.304 | 6.612 | -10.9, -43.2, -41.5 | -41.5% |
  | dijkstra single best | 0.131 | 0.065 | -48.9, -50.5, -50.9 | -50.5% |
  | astar (recommended, h>0) | 0.708 | 0.432 | -29.1, -39.0, -60.6 | -39.0% |

  Claim: the constrained search — where the double fare computation was
  removed — is ~2.4x faster (median -57%); Yen is ~1.7x (median -42%,
  one pair only -11%); the unconstrained paths roughly halve because the
  composed edge cost is now computed once per edge per search. An earlier
  five-pair interleave on the pre-review tree (before the pricer closure)
  measured -53% constrained / -18% Yen, so the direction is consistent
  across runs and trees. Head samples still spread (constrained
  0.650-1.001ms; Yen 6.125-10.720ms), so these are medians of a noisy
  machine, not tight confidence intervals. Warm-cache repeated queries
  benefit most; a cold single query pays one fingerprint build. No
  regression flag: nothing got slower by >20% in the delivery run, and
  the CI bench job compares against the PR-01 baseline as before.

- **Not in this PR.** `scoreEdgeSequence` re-prices the whole root per
  spur (O(j) per spur) and `cloneGraphWithout` clones per spur — both
  PR-07 scope; recorded, not touched.
- **Invariants.** Fare amounts and display text unchanged (parity 95,480
  pairs diff-empty, goldens byte-untouched: `git diff origin/main` on the
  parity fixtures is empty); transfer counting, ordering, dedupe and
  RangeErrors unchanged; `routes.json` untouched; no existing test
  deleted, weakened or edited (new tests live in
  `fare-hot-path.test.js` and count actual fare evaluations: one per leg
  on the first search, zero on a repeat, exactly one per leg per
  constrained search, one per leg across all Yen spurs; plus a sweep over
  every dataset leg in three preference sets); npm only.
- **Bundle delta** (same method as every earlier PR, final build): JS total
  131,836B → 132,204B gzip (+368B; index 84,434 → 84,802, RouteMap
  47,402 unchanged), CSS 10,742B unchanged (PASS), dataset asset
  8,492B gzip unchanged. The cache/dispatch code adds a small amount; the
  numeric split and the deleted helper removed some. Reported, not hidden.
- **Review wave.** sol-loop R1 APPROVE (4 nits), R2 APPROVE (2 nits),
  R3 APPROVE (1 formatting nit); rounds 2-3 re-verified base-vs-head
  equality independently (all dataset legs, every profile/edge/pref
  combination, 0 diffs; prototype-key modes identical to base). Standards
  axis: no hard violations after fixes; Spec axis: core behavior correct,
  gaps were test strength and per-edge fingerprint rebuilding. Fixed in
  follow-up commits: counted cache tests, dataset-wide fare sweep, single
  `FARE_RULES` table, `makeFarePricer`, own-property mode lookup, bench
  median correction, frozen-quirk annotations. Declined with evidence:
  profile in the fingerprint (spec requirement 1), `dijkstraSearch`
  resolving per spur (map lookup, not per edge).


## PR-06 — Engine dedupe (2026-12-13)

Branch `slim/pr06-engine-dedupe` from `origin/main` (`065c9ed`, PR-05
merged). Files with a single owner (`graph.js`, `dijkstra.js`, the oracle
importers) were edited sequentially; `dijkstra.js` was never edited in
parallel. No subagents touched files. Heavy helper not used (it queues behind
other sessions): gates and benches ran directly, wall times in the PR body.

- **Slices 1-3 — legacy oracle out of production.** `graph.js` now exports
  only `processPath` (prod-live through `dijkstra.js` and `k-shortest.js`).
  `findPaths` + `getSortedRoutes` moved to
  `src/utils/__tests__/fixtures/legacy-dfs.js`. The executable bodies are
  unchanged from `065c9ed:src/utils/graph.js` (scripted comparison is
  identical); the fixture adds a module header, re-roots the JSDoc
  `import('./types.js')` paths to `'../../types.js'`, and the writer stripped
  trailing whitespace on three JSDoc lines. `graph.test.js`'s header was
  reworded to describe the fixture (no assertion lines changed), and its
  `processPath` cases still import `../graph`. All seven test importers and
  `benchmarks/routing.bench.js` point at the fixture; no assertion line
  changed (`git diff ... | grep '^[+-].*expect'` is empty) and benchmark
  group/name keys are unchanged, so `benchmarks/baseline.json` still matches.
- **Slices 4-7 — one parameterized loop.** `dijkstra.js` has one `search()`
  loop. A state encoder supplies the frontier key (node id, or interned
  `(node, last service)`); the frontier rule is best `(cost, hops)` per state
  for unconstrained searches, or nondominated `(cost, hops, fare, walk)`
  labels per state under ceilings. Everything else is shared: heap compare
  `(priority cost, gCost, hops)`, relaxed-edge loop, exclusion, transfer
  pricing, stats counters, destination break, and one parent-chain
  reconstruction (`edges.reverse()`). The strict improve rule is unchanged:
  equal cost + hops does not replace (first discovery wins); the constrained
  dominance rule is unchanged (`fare <= && walk <= && (cost < || = & hops
  <=)`). Node-only searches still ignore `initialServiceKey`; walking still
  preserves the last service; first boarding and same-service continuation
  are still free.
  Deleted duplicate blocks: the entire transfer-state inline loop and its
  `bestStateCost`/`bestStateHops` maps; the entire node-only inline loop and
  its `bestCost`/`bestHops` maps; the three predecessor representations
  (label `parent`+`edge` fields, `previousState` Map, `prevEdge` Map); the
  three reconstruction walks; the two `getState` closures; and constrained
  search's separate label + heap-entry pair (the admitted node is the heap
  entry). One representation means one mutable object plays both label and
  heap entry, so `SearchNode.cost` is documented as HEAP PRIORITY ONLY:
  admission, dominance and improve checks read `gCost`, and `cost` is
  assigned only at acceptance. A future dominance read of `.cost` would
  silently break optimality; the typedef says so explicitly.
- **Commit coherence.** Slices 4-7 are one mechanical rewrite and landed as
  one commit; splitting them would leave intermediate trees with duplicated
  loops and no reviewable final state. Slices 8-9 are evidence and
  measurement, recorded here and in the PR body rather than code commits.
  Slices 1-3 and 10-11 are their own commits.
- **Deliberately separate.** `processPath` stays the single pricing/
  display aggregator (the oracle imports it). The constrained admit rule
  stays a small closure because it is a different algorithm, not a duplicate.
  `k-shortest.js` is untouched, including `cloneGraphWithout` and the Yen
  ordering (PR-07 scope). The heap, heuristic builder, algorithm resolver and
  fare/cost pricers are reused as-is.
- **Rejected abstraction levels (ponytail).** No strategy classes or
  `Frontier` interface: the first version used frontier objects, measured
  10-20% slower on unconstrained hot paths, and was replaced by two inline
  frontier rules inside the one loop. No graph-library extraction, no
  `Reconstructor` helper, no test-fixture framework: the oracle is a plain
  module. The constrained adjacency itself was not generalized further —
  labels exist only because nondominated prefixes are required. State keys
  are interned objects, not composite strings: strings re-allocated and
  re-hashed per relaxation and measured worse for transfer-aware searches.
- **Parity evidence.** `npm run test:parity`: 31 configs × 3,080 ordered
  pairs = 95,480 signatures, diff-empty; goldens byte-untouched
  (`git diff 065c9ed..HEAD -- src/utils/__tests__/fixtures/parity` empty).
  Extra belt-and-braces: a raw engine dump of every pair × 16 search configs
  (default, all 7 profiles, A*, A* + profile, maxFare, maxWalk, both
  together, discount, plus a transfer-service initial key), all 31 display
  signature configs, and 182 sampled Yen pairs × 3 option sets (leg ids,
  directions, exact `totalCost`, fareText, transferCount) is byte-identical
  base vs head: SHA256 `89B7FED299B4395905F6D4778722D662DE95C3AF45EBDF672EB4E2F424FD9CEF`.
  Unit suite 328/328; `routes.json` untouched.
- **Bench (base `065c9ed` vs head, same machine, 6 interleaved A/B/B/A
  vitest runs; medians of run medians, spread min-max):**

  | bench | base | head | delta | base spread | head spread |
  | --- | --- | --- | --- | --- | --- |
  | legacy DFS (real) | 92.757 | 102.970 | +11.0% | 85.7-119.5 | 92.0-167.0 |
  | dijkstra single best | 0.076 | 0.096 | +26.8% | 0.066-0.125 | 0.067-0.129 |
  | astar (recommended) | 0.544 | 0.700 | +28.7% | 0.431-0.986 | 0.422-1.042 |
  | astar (h=0) | 0.085 | 0.100 | +17.7% | 0.067-0.129 | 0.069-0.143 |
  | constrained | 1.037 | 0.752 | -27.4% | 0.656-2.058 | 0.658-1.489 |
  | yen k=5 | 8.359 | 7.504 | -10.2% | 5.911-15.228 | 5.974-10.748 |
  | 15x15 near dijkstra | 0.019 | 0.019 | +2.4% | 0.017-0.029 | 0.016-0.030 |
  | 15x15 deep dijkstra | 0.433 | 0.338 | -21.9% | 0.306-0.608 | 0.308-0.811 |
  | 40x40 dijkstra | 4.484 | 3.717 | -17.1% | 3.445-7.549 | 3.420-7.780 |
  | 40x40 astar (h=0) | 5.632 | 3.705 | -34.2% | 3.439-6.925 | 3.368-6.886 |
  | 40x40 astar (recommended) | 10.294 | 8.273 | -19.6% | 6.698-15.587 | 6.754-11.534 |

  The table above is the FINAL head (measured after the fix below), 6
  A/B/B/A pairs. The host was noisy — spreads overlap in every row — so the
  >20% rows were investigated with an in-process A/B that imports the
  `065c9ed` engine beside the head engine and alternates them. It found one
  real overhead this PR had introduced: the shared candidate computed the A*
  heuristic for rejected candidates, not only accepted ones; priority is now
  computed at acceptance. After that fix, two in-process runs give medians:
  40x40 dijkstra 0/+8%, 40x40 A* +13/-15%, real dijkstra +8/+5%, real
  recommended -6/+5%, A* recommended -3/-5%. Constrained is the one
  consistent residual: in-process medians +42/+19%; a cleaner 14-process
  one-engine probe gives min +2.2%, 10-trimmed mean +5.0%, median +15%.
  Plausible cause (not isolated): every accepted arrival, unconstrained too,
  is now a full `SearchNode` (`parent`/`edge`/`fare`/`walk`/`alive`) instead
  of the old small per-variant heap payload, so constrained's larger heaps
  touch more memory per sift. Splitting payload shapes again would undo the
  single-representation requirement (slices 6-7), so it stays, documented.
  Absolute head numbers are still well below the PR-01 baseline (constrained
  1.578ms, 40x40 7.418ms, 40x40 A* 15.789ms), so CI's
  >20%-vs-baseline flag is not expected.
- **Line counts.** `dijkstra.js` 666 → 541 (-125, -18.8%); `graph.js`
  187 → 100 (-87, -46.5%); production engine total 853 → 641 (-212). The
  relocated oracle adds 109 test-only lines; whole PR diff including docs
  and tests: 502 insertions / 437 deletions.
- **Bundle delta.** JS total 132,204B → 131,773B gzip (-431B; index
  84,802 → 84,373, RouteMap 47,402 → 47,400), CSS 10,742B unchanged (PASS),
  dataset 8,492B unchanged. The dedupe removes JS as expected.
- **Gate / e2e port note.** `npm run check:full` passed 7/8 steps; `test:e2e`
  failed only because port 4173 was occupied by a foreign preview (the same
  DevStack race the lead warned about; no listener of ours). E2E was rerun
  with a temporary alt-port config (4273, untracked, deleted after) against
  the same production build: 15/15 passed in 35.9s. Verified the 4173
  listener was foreign (PID/port check) and never killed anything. CI e2e on
  4173 remains authoritative.
- **Invariants.** `routes.json` and goldens untouched; no test deleted,
  weakened or edited (only import paths + graph.test.js header); no new
  dependency (npm only); stats shape unchanged; RangeError precedence
  unchanged; bundle measured with the repo script.
- **Review wave.** sol-loop R1 on `065c9ed..HEAD` (single reviewer, session
  default model): APPROVE, no findings. Two-axis code review on the same
  diff: Standards found two documentation inaccuracies (the parity harness
  does not import the oracle; the review-wave slot was a placeholder) and one
  trailing blank line at EOF — all fixed. Its judgement nits were declined
  with reasons: `search()` keeps ten positional parameters (single internal
  caller; types distinguish `stats` from `initialServiceKey`, so typecheck
  catches transposition; the old constrained loop had eleven) and
  `SearchNode` deliberately carries `nodeId`/`serviceKey`/`state` (one
  monomorphic representation is slice 6; the duplication is the cost of not
  branching on state shape per access). Spec axis confirmed the slices and
  preservation. Actionable points: (a) commit granularity — rationale
  recorded above; (b) the raw dump was a one-off verification, not a
  committed script — method recorded here and in the PR body, same precedent
  as PR-05's review sweeps, with the byte-frozen goldens remaining the gate;
  (c) the parity goldens do not forward ceilings/A*/`initialServiceKey`
  (true at base) — the raw dump covers those options and adding all-pairs
  constrained/A* golden configs is a follow-up (goldens are byte-frozen
  here); (d) the bench table is post-fix and the residual constrained delta
  is explained above. Post-approval fixes are comments/docs/EOF only — no
  behavior change, so no extra sol-loop round.
- **Not in this PR.** `cloneGraphWithout` per-spur cloning and
  `scoreEdgeSequence` root re-pricing stay PR-07; `processPath` extraction
  stays; no further splitting of the single loop without measured need. The
  parity harness forwarding constrained/A* options would add golden configs
  (a fixture rewrite) and is a later test-infra change, not this dedupe.

## PR-07 - Yen + A* honesty (2026-12-13)

Branch `slim/pr07-yen-astar` from `51ce6a8`. Slices are atomic commits; the
lead-assigned regression check came first and produced no code change.

### Lead task: verify PR-06's single-query "regressions"

**Verdict: no real regression. The reported +26.8% (dijkstra single best) and
+28.7% (astar recommended) were noise at microsecond scale, not a PR-06
overhead.** No fix commit was needed; the evidence is below and measured on
base `065c9ed` vs PR-06 head `51ce6a8`.

Method (differential loop, `diagnosing-bugs` phase 1-2): one node process per
leg, each importing one engine snapshot (base worktree at `065c9ed` vs
current tree), warming, then timing every call with `performance.now()`.
Pairs are interleaved A/B/B/A (and H/B/B/H on odd pairs), `PAIRS=8`, so
machine drift cancels; a separate in-process A/B/B/A run (`PAIRS=6`, both
engines loaded side by side) cross-checks. Reported per bench: median of all
calls, 10%-trimmed mean, and the IQR of the 16 (or 12) per-process medians.

| bench | base ms | head ms | median delta | trimmed delta | IQR base | IQR head |
| --- | --- | --- | --- | --- | --- | --- |
| real dijkstra single best | 0.0580 | 0.0589 | +1.6% | +5.3% | 0.0576-0.0614 | 0.0584-0.0666 |
| real astar (recommended) | 0.4244 | 0.4081 | -3.8% | -5.9% | 0.4191-0.4309 | 0.4013-0.4307 |
| real astar (h=0) | 0.0588 | 0.0601 | +2.2% | +0.5% | 0.0584-0.0640 | 0.0587-0.0647 |
| real dijkstra constrained | 0.6765 | 0.6846 | +1.2% | -9.5% | 0.6168-0.7923 | 0.6134-0.7686 |
| 40x40 dijkstra | 3.6360 | 3.6773 | +1.1% | +3.0% | 3.2762-4.1155 | 3.1538-4.1963 |
| 40x40 astar (h=0) | 4.3672 | 3.8161 | -12.6% | -6.1% | 3.6471-5.0743 | 3.5348-4.3502 |

The in-process run agreed within noise except 40x40 dijkstra (+15.8% median
there, +1.1% process-level), which is why the process-isolated run is the
reported one. Every IQR overlaps or the head is faster; nothing reaches 20%.
PR-06's own residual constrained +15% did not reproduce (trimmed -9.5%).

Cause isolation (V8 inspector CPU profiles, 100µs sampling, same work):
base real dijkstra `dijkstraSearch` 45.7% self, `edgeCostFor` 18.9%, fare
pricer closure 13.7%, GC 4.6%; head real `search` 45.7%, `edgeCostFor` 17.5%,
fare closure 13.3%, GC 6.7%. 40x40: base 50.8/16.2/19.4/2.1 GC; head
50.2/16.4/19.0/2.1. The unified loop simply moved the frame name; total
sampled time was not higher for head (real 1.59s vs 1.90s, 40x40 2.51s vs
2.56s). No new hot spot exists, so nothing was "fixed" to chase noise. The
micro-benchmark spread (min-max >2x) is the real finding; CI's >20%-vs-
baseline flag remains informational.

### Decisions

- **coordsById is an option, not a positional argument.** `RoutingOptions`
  gains optional `coordsById: Map<id,{lat,lng}>`; App memoizes it beside
  `nodesById` and passes it into `findRouteAlternatives`. A seventh
  positional parameter would have been less discoverable and more fragile
  than the options object every other routing knob already uses; omitting it
  is fully backward compatible (h ≡ 0).
- **App stays on Dijkstra.** A* is opt-in (`algorithm:'astar'` + coords).
  Production route identity and ordering therefore keep matching the frozen
  Dijkstra goldens exactly. Enabling A* in App would change tie
  representatives (see below) for no user-visible benefit; the capacity is
  wired and proven, not switched on.
- **A* is now honest, including its tie behaviour.** `findRouteAlternatives`
  passes `coordsById` to the first and every spur search, and the shared
  pricing memo, so the heuristic is actually used. A* preserves optimal
  costs (admissible/consistent h, proven dataset-wide), but among equal-cost
  alternatives it can pick a different tie representative than Dijkstra.
  With no explicit K (signature-only dedupe) the alternative set and cost
  sequence are identical; with explicit K the fare-band collapse can pick a
  different representative for an equal-cost tie, so 10/160 sampled
  pair/profile combinations returned a different equal-cost set while all
  160 cost sequences matched exactly. This is the assignment's permitted
  tie-order shift; goldens are Dijkstra and do not cover Yen+A*.
- **The old "astar is accepted-and-ignored" assertion was replaced, not
  weakened.** It froze behaviour the assignment asked to wire honestly. The
  new assertions are stronger: no-coords Yen+A* is still byte-identical to
  Dijkstra; 8 pairs x 8 profiles compare the exact internal cost sequence
  (and, without explicit K, the full alternative multiset); a synthetic
  equal-cost fixture proves the heuristic changes both the first search's
  and a spur search's tie choice while costs and the alternative set stay
  identical; A* is proven to pop and relax strictly fewer nodes on a
  cross-city pair; and admissibility is machine-checked on every dataset
  edge for every profile plus every ordered pair (recommended).
- **Ban sets replicate the clone exactly.** The deleted `cloneGraphWithout`
  omitted banned node buckets and filtered edges whose reference or
  destination was banned. `dijkstraSearch` now takes
  `{nodes, edges}` and applies the same filters before the examined-edge
  counter and relaxation; the start node's bucket is skipped when banned.
  The ban node set is grown incrementally per spur (froms of the root
  prefix), and the reference oracle test compares paths, costs and stats
  against a verbatim copy of the old clone over real spur states, with
  constraints and with A*.
- **Prefix index keeps floating-point order.** `indexPath` computes, once per
  accepted path, the key/signature/score/fare/walk of every prefix using the
  same `total + (edgeCost + transitionCost)` grouping and edge order as
  `scoreEdgeSequence`/`accumulateEdgeResources`, so candidate costs and
  bands stay bit-identical (asserted with exact equality, not `closeTo`).
- **Candidate heap keeps the old total order.** `CandidateHeap` uses the
  identical `(totalCost, hops, seq)` comparator; `seq` is unique, so heap
  pops match the old full sort exactly. Exported only for the ordering test.
- **Shared pricing across spur searches.** All spur searches differ only in
  remaining ceilings, which do not participate in edge cost, so one pricer +
  cost memo is exact. Measured separately from the structural slices: Yen
  K=15 median 47.79ms -> 40.11ms (-16.1%) in that round; the final combined
  K=15 gain across clean rounds is 12-23% (bench section).
- **No new dependency, npm only; no test deleted or weakened.** `routes.json`
  and goldens untouched.

### Bench (interleaved A/B/B/A; base `51ce6a8` vs final head)

Primary run (8 pairs, fresh process per leg, K=15):

| case | base median | head median | median delta | trimmed delta | leg-median IQR base | leg-median IQR head |
| --- | --- | --- | --- | --- | --- | --- |
| yen k=15 recommended + coords | 61.15 | 47.31 | -22.6% | -16.2% | 48.25-69.29 | 44.33-57.77 |
| yen k=5 recommended | 6.791 | 6.730 | -0.9% | -1.2% | 6.475-8.044 | 5.695-8.765 |

The host is noisy, so the same change was measured three ways. K=15 medians:
-16.1% / -17.3% trimmed (6 pairs, process A/B), -11.6% / -11.9% trimmed with
leg-median IQRs 47.63-51.29 vs 41.58-46.28 (in-process A/B, both engines
loaded), and -22.6% / -16.2% trimmed (8 pairs, process A/B). One host-loaded
round showed -0.8% / -7.7% while absolute times ran ~65ms, which is why
per-round absolutes are not comparable across rounds. Honest read: K=15 is
12-23% faster in clean rounds; K=5 swings from -6.7% to +0.6% (no reliable
change). The mechanism - no per-spur clone, one shared pricing memo,
prefix indexing, candidate heap - is what changed; the machine is the noise.

A CI-style `npm run bench:routing` after the change gave Yen K=5 8.04ms and
K=15 63.45ms; the first run flagged 40x40 dijkstra at +25.9% vs the PR-01
baseline, and the immediate rerun cleared it (4.96ms vs 7.42ms baseline). No
baseline median is >20% in the second run. Bench is informational.

### Parity, raw dump, bundle, gates

- `npm run test:parity`: 3 files / 31 configs / 95,480 pair signatures,
  diff-empty. Goldens byte-frozen:
  `git diff 51ce6a8..HEAD -- src/utils/__tests__/fixtures/parity` empty, and
  `git diff 51ce6a8..HEAD -- src/data/routes.json` empty.
- Raw dump vs base `51ce6a8` (the PR-06 child's method, reused): 16 engine
  configs x 3,080 ordered pairs = 49,280 rows byte-identical (SHA256
  `b356fe81b8fc9b3264b0b886b8b2554e00131e3a827892b7a1b9394c8d8a347a`); 9
  preserved Yen configs x 382 pairs = 3,438 rows byte-identical (SHA256
  `4983c73667237cdab13bd362455088759bb0a0762f85fad30ef542487224b37f`),
  including exact `totalCost`-derived display fields, leg ids and directions.
- `cloneGraphWithout` is gone from production: `grep -rn
  cloneGraphWithout src` has zero hits (the only copy is the test oracle).
- A*: admissibility checked on every dataset edge x every profile setting and
  on all 3,080 ordered pairs; the synthetic tie fixture proves the heuristic
  reaches both the first and spur searches.
- Bundle (gzip, repo script): JS 131,773 -> 132,044 B (+271B; index
  84,373 -> 84,643, RouteMap 47,400 -> 47,401); CSS 10,742 B unchanged
  (PASS); dataset 8,492 B unchanged (separate asset).
- Unit suite: 342/342 pass (23 files), up from 328. Lint: the same exactly
  five pre-existing `react(set-state-in-effect)` warnings. Typecheck clean.
- `npm run check:full`: 8/8 PASS (validate 1.7s, lint 1.3s, typecheck 1.5s,
  unit 30.2s, parity 67.0s, build 3.2s, bundle 1.2s, e2e 37.9s). The first
  e2e attempt hit the recurring foreign-4173-preview race: 13 tests passed,
  then two reloads got `ERR_CONNECTION_REFUSED` as that server died
  mid-run. No listener remained; nothing was ours to kill. The immediate
  rerun with the port free started the repo's own preview and passed 15/15.
  CI e2e on 4173 remains authoritative.

### Review wave

- **sol-loop R1** on `51ce6a8..HEAD` (session default model): **APPROVE**.
  One nit: `poppedNodes` increments before the ban check. Declined: every
  edge into a banned node is filtered, so a banned node is never pushed, and
  Yen never bans the spur start; the clone-equivalent result/counter is also
  now covered by a test that bans the spur start and the destination
  explicitly. Recorded as a follow-up (move the counter after the check if a
  future caller bans its own start).
- **code-review, Standards axis:** fixed the real duplication by extracting
  `MinHeap` (comparator-driven, shared by dijkstra and Yen) and
  `makeEdgePricing` (shared by dijkstra, Yen and the prefix test); replaced
  the 9th/10th `dijkstraSearch` positionals with one `SearchContext`;
  added `EdgePricing`/`CoordsById` typedefs; moved the clone oracle and
  route helpers into `__tests__/fixtures/`; added the missing `astar-task5`
  test-suite note; trimmed the App comment. Declined: collapsing the
  remaining eight `dijkstraSearch` parameters (the public engine API is
  base-frozen, call sites are few and types disambiguate, and the assignment
  is not a signature refactor) and removing test-only exports
  (`indexPath`, `compareYenCandidates`, `joinEdgeKeys` - the assignment
  requires those tests, and `__tests__/fixtures/` cannot reach a private
  helper).
- **code-review, Spec axis:** fixed the partial ban-set oracle (now bans
  multiple real edges, matching the multi-deviation production sets, plus
  banned-start/end cases) and the latent empty-side candidate-key
  divergence (`joinEdgeKeys`, with a direct test). Declined: committing the
  interleaved A/B harness or raw-dump script - they span two engine
  snapshots outside the repo, the assignment says to reuse the PR-06 child's
  method, and PR-06's review already accepted method + hashes in DECISIONS;
  a render-level App assertion (no DOM test stack; e2e covers the rendered
  app and the default engine ignores coords by design); removing the
  lead-assigned regression section (it was the explicit first task).
- **sol-loop R2** on the fixes (`cd68923..6f0078e`): **APPROVE**, one
  resolved note plus two nits - self-referential heap expectation (now an
  inline comparator) and no test for the empty-side key (now
  `joinEdgeKeys` with direct cases). Nits fixed without another round.
- **Test runtime.** Per-edge `expect()` calls in the dataset-wide proofs were
  replaced with violation collection plus one assertion; the Yen+A* matrix
  was trimmed to 6 pairs x 8 profiles. Unit suite is 342 tests in ~22s wall
  (was 339 / ~28s with the heavier loops). No assertion was removed: the A*
  pruning check became a property (never more pops/relaxations than
  Dijkstra across all pairs x profiles) plus a strict witness.

## PR-08 - React slimming (2026-12-13)

Branch `slim/pr08-react-slimming` from `origin/main` (`9f8c52d`, PR-07
merged). Fully unattended per assignment: antislop active in DURING mode
by session override (the assignment forbids asking and forbids redesign;
pixel-preserving relocation only, so R-37 direction is the existing
dark-glass identity, unchanged). Heavy helper not used (queues behind
other sessions; direct runs per the PR-01..PR-07 precedent, port 4173
foreign-occupied by another session's `.pr10-shots.mjs` preview - verified
by process command line, never killed; local e2e/screenshots ran on
temporary alt-port 41737 config, deleted uncommitted; CI authoritative).

- **Slice 1 - direct-Leaflet wrapper.** New `src/components/LeafletMap.jsx`
  owns map init/teardown (`map.remove()`), tile layer (same URL +
  attribution), polyline/marker layer group with `bindPopup` HTML,
  fitBounds (padding [50,50], maxZoom 15, animate 1.2s - now keyed on
  bounds VALUES via JSON key; the old updater refit every render on fresh
  array identity, same params, no repeated animation), and lock toggles
  (dragging/touchZoom/doubleClickZoom/tap, scrollWheelZoom untouched as
  before). RouteMap builds popup HTML reproducing the old JSX markup and
  classes exactly, with dataset text HTML-escaped. Pins (DivIcon SVGs),
  OSRM fetch/cache, legend, and lock button stay in RouteMap. Container
  inline style became `.leaflet-map-container` in index.css (identical
  values). Journey e2e + map screenshot pixel-equivalent. JS gzip
  132,044 -> 130,690 (-1,354B; react-leaflet code already tree-shaken out
  once unimported, modules 2,090 -> 2,051).
- **Slice 2 - react-leaflet deleted.** `npm uninstall react-leaflet`
  (package.json + lock, same commit). Zero import sites remain.
- **Slice 3 - lazy Leaflet CSS verified, no code change.** leaflet.css
  imports in LeafletMap (lazy RouteMap chunk only): RouteMap CSS chunk
  15,095B raw carries every `.leaflet-container`/`.leaflet-pane` rule;
  index CSS contains only the app's own pre-existing `.leaflet-bar` /
  `.leaflet-popup-*` overrides (src/index.css), zero leaflet.css rules.
  No FOUC in journey/screenshots.
- **Slices 4-5 - Lucide measured, replaced.** Method: per-icon module
  sizes from `node_modules/lucide-react/dist/esm/icons/*.mjs` (resolved
  aliases Train->tram-front, AlertTriangle->triangle-alert,
  Unlock->lock-open, Link2->link-2; 22 files raw 14,979B, gzip-sum
  8,974B unminified + createLucideIcon gzip 461B), then a bundle probe
  (Vite lib build, react external, repo gzip method): lucide 22-icon
  bundle raw 11,537B / gzip 4,062B vs hand-rolled factory+data generated
  from lucide's own `__iconData` nodes raw 4,790B / gzip 1,735B. Saving
  2,327B gzip probe (-57%), 1,945B in the app bundle (JS 130,690 ->
  128,745 at that commit). Material measured win, so replaced: new
  `src/components/icons.jsx` (one factory, lucide default attributes,
  size/strokeWidth/className/style - the only props used anywhere),
  7 import sites repointed, `lucide-react` uninstalled. Evidence header
  in icons.jsx. Per-icon gzip (module-level): Route 396, Bus 504,
  Train 460, Car 501, Bike 398, Footprints 517, Zap 419,
  AlertTriangle 439, Lock 384, Unlock 404, ArrowRight 355, Info 366,
  Lightbulb 434, ArrowUpDown 389, GraduationCap 460, Settings 463,
  ChevronDown 329, ChevronUp 331, Link2 398, Check 325, Search 363,
  X 339.
- **Slice 6 - memoization.** RouteSearch: `dropdownOptions` useMemo
  [nodes] (was rebuilt per render), `recentName` useCallback
  [nodeNameById] (map was already memoized). SearchableDropdown:
  `selectedOption` [options,value], `filteredOptions` [options,query],
  `handleSelect` useCallback [onChange]. RouteMap legend: module-level
  LEGEND_ITEMS from MODE_COLORS (computed once, no per-render work).
- **Slices 7-8 - one reducer, prefsKey deleted.** The seven persisted
  inputs plus `selectedRouteIndex` (8 fields) consolidate into
  `prefsReducer` in App.jsx; `SET_PREFS`/`HYDRATE` reset selection to 0
  inside the reducer (the old reset effect is gone - that warning with
  it). Dataset load, recents, and disclaimer keep separate useStates
  (distinct lifecycles, not persisted inputs - smallest correct
  consolidation). `lastSavedPrefsKey` JSON hack replaced by field-wise
  `samePrefs` compare against a ref holding the last saved object;
  `savePreferences` payload and storage key byte-identical, persistence
  tests green unmodified. RouteSearch/RouteList setter prop types
  narrowed from `Dispatch<SetStateAction<T>>` to `(value: T) => void`
  (all call sites pass plain values).
- **Slice 9 - lint zero.** Five warnings cleared at root cause:
  DisclaimerModal derives `isOpen` (override ?? !dismissed, storage read
  in lazy initializer - no effect, no closed->open flash); SearchableDropdown
  query/highlight resets move into `closeDropdown` + input onChange
  handlers (Escape/Tab/outside-click/select all close through one path);
  RouteMap derives `legCoordinates` (empty route -> {}, fetched state set
  only after await, `active` cancellation unchanged; stale-coords-during-
  fetch behavior preserved exactly); App via slice 7. One justified
  suppression: `react/only-export-components` on the icons factory -
  correct by construction (every export is a factory-built component;
  the rule cannot see through the factory call; static set, dev-HMR only).
  `npm run lint` exits clean, zero warnings.
- **Slice 10 - RouteSearch styles to CSS.** Recent-searches container/
  row/chip, share-link button, and the clipboard textarea (was imperative
  `style.position/opacity`, now `.clipboard-textarea`) move to index.css
  classes with identical values; 44px chip min-height preserved inside
  the class. Slice-11 CSS (warning icon classes) landed in the same
  index.css commit (shared file, noted in the slice-11 commit body).
- **Slice 11 - RouteList styles to CSS.** Warning icons use
  `.warning-inline-icon`; the Lightbulb's hardcoded `#f59e0b` becomes
  `var(--accent-warning)` (same value, index.css token) via
  `.icon-warning-color`. `animationDelay` stays inline by decision:
  per-item dynamic data (`rIdx * 0.05s`) no static class can express.
- **Slice 12 - alias + copy.** `routes = allRoutes` alias and
  `totalRoutesCount` prop deleted: they were always equal, so
  "Showing top X of Y" was dead copy that never rendered. Heading now
  states `routes.length` - the count Yen returned under `maxRoutes: 15`,
  i.e. shown == available. Rendered text identical to before. Journey
  e2e strengthened (no assertion existed on this copy): heading must
  equal `Available Route Options (<rendered card count>)`.
- **Slice 13 - BUDGET CHECKPOINT.** Final build (repo script method,
  Node zlib gzipSync default; numbers after the review-wave fixes
  below): JS total 128,911B (index 82,841B + RouteMap 46,070B), CSS
  total 10,906B PASS (hard gate, < 15,360B), dataset asset 8,492B gzip
  (reported, unchanged). Deltas vs base 132,044B JS / 10,742B CSS: JS
  -3,133B (rung 2 react-leaflet -1,354B; rung 5 lucide inline -1,945B
  in-bundle; slices 6-12 + review fixes net +166B), CSS
  +164B (new classes, still PASS with 4,454B headroom). Rung 6 lazy
  modal/dropdown EVALUATED + DECLINED (measured in review wave): Vite
  lib probes (react external) give DisclaimerModal bundle gzip 4,828B
  and SearchableDropdown 4,332B INCLUDING shared deps (persistence,
  icons) that stay in the index chunk either way, so lazy savings are
  strictly smaller than those upper bounds - and even the full upper
  bounds leave the total ~21KB over budget. Declined on UX grounds,
  not size: DisclaimerModal auto-opens for new users (lazy delays the
  compliance notice behind a chunk fetch + Suspense gap on first
  paint), and SearchableDropdown is the primary input control in both
  search fields (lazy makes first interaction wait on a chunk).
  RouteMap/Leaflet is already the lazy chunk. Arithmetic: 128,911B is
  still OVER the
  102,400B (100KB) budget by 26,511B. The index chunk alone
  (82,841B) is under budget; total-JS counts the lazy Leaflet chunk per
  §4 literal. No remaining ladder rung reaches 100KB total without
  removing Leaflet or React (out of scope) - floor is structural.
  **§6 WAIVER DECISION: JS stays in explicit REPORT mode**
  (`JS_HARD_FAIL=false`, constant + citation in
  `scripts/check-bundle-size.mjs` header/comments updated to cite this
  checkpoint) until PR-15 makes the final hard-fail-or-waiver call with
  per-chunk numbers. CSS hard-fail untouched. No dataset bytes hidden,
  no extension tricks (dataset.json reported on every gate run).
- **Remaining inline styles (deliberate inventory).** RouteList
  `animationDelay` (dynamic), RouteMap legend `backgroundColor`/
  `borderColor` (MODE_COLORS data values), DisclaimerModal
  `color: var(--accent-warning)` token style, App status-placeholder
  `height: 100%` x3. Slices 10-11 scope was RouteSearch/RouteList;
  the rest are data-driven or single-token values left as-is.
- **Screenshots.** Before (base `9f8c52d`) + after at 1440x900 and
  390x844 for home, searched route with map, prefs open, dropdown open,
  disclaimer modal - `.github/pr-assets/pr08-{before,after}-*.png`,
  captured with the e2e network lockdown (mocked tiles/OSRM) so
  before/after are directly comparable. Intended pixel diffs: none
  (heading text renders identically; icon SVG geometry/attrs are
  lucide's own). Measured: all five desktop shots byte-identical;
  mobile shots differ by 11-288px (System.Drawing pixel count, bbox
  around the map zoom control) - proven capture-timing noise, since
  two same-build reruns differ by 876px, more than the cross-version
  mobile diff. Visual inspection of both mobile searched shots: identical.
- **Invariants.** `routes.json` + parity goldens byte-frozen (untouched
  paths); fares/ordering/dedupe untouched (parity diff-empty in gate);
  no test deleted or weakened (one e2e assertion strengthened, one spec
  added in review wave); npm only; zero new runtime deps (two removed:
  react-leaflet, lucide-react); same dark-glass layout at both viewports.
- **Review wave (five parallel read-only subagents).** UI/screenshot
  axis PASS (desktop pixel-identical; mobile within noise; one latent
  nit declined: icons factory forwards only size/strokeWidth/className/
  style - every current call site uses only those). Standards axis: no
  hard violations; fixed its cheap points (single node.type branch for
  icon+badge; boundsKey deps comment in oxlint form - the earlier
  eslint-form suppression was in fact honored by oxlint), declined
  Message Chains (migrated pattern) and setter/data-clump observations
  (prop-interface seam; PersistedPreferences shape). Spec axis findings
  dispositioned: react-leaflet deletion is its own commit containing
  exactly package.json+lock (the "same commit" requirement); index-CSS
  `.leaflet-*` rules are pre-existing app overrides (zero leaflet.css
  rules measured - core selectors count 0 in index chunk); fitBounds
  value-keying keeps params, desktop shots byte-identical; heading
  count is routes returned by the configured Yen search (maxRoutes 15),
  locked by the strengthened e2e. Fixed for real: dropdown highlight
  now resets only on query change (exact old semantics), disclaimer
  storage read uses the old Boolean truthiness, rung-6 declined with
  measured probe numbers above. Test axis PASS on integrity (zero test
  lines removed; counts unchanged; frozen paths clean) with five
  [should] coverage gaps on changed mechanisms - closed by new
  `e2e/map-interactions.spec.js` (marker popup survives lock toggle,
  polyline popup content, disclaimer lifecycle, dropdown Enter/Escape,
  selection reset). Sol-loop R1 CHANGES: S1 [should] layer
  clear-and-rebuild closed open popups on lock toggle/OSRM arrival -
  fixed by keyed in-place reconciliation in LeafletMap
  (setLatLngs/setStyle/setIcon/bindPopup; marker `id` is the reconcile
  key, answering the Standards dead-field note); S2 no-op SET_PREFS
  guard; S3 useCallback-stable setters - all fixed. S4 (drop slice-6
  useCallbacks as dead memoization) DECLINED: slice 6 explicitly
  mandated them, cost is two lines, identities are ready for any
  future memo boundary. Re-gate after fixes: `check:full` PASS 8/8
  (validate 1.2s, lint 0.9s zero warnings, typecheck 1.0s, unit 342
  21.6s, parity 47.1s diff-empty, build 1.5s, bundle 1.0s, e2e 20/20
  42.8s). Bundle final: JS 128,911B, CSS 10,906B PASS, dataset 8,492B.

## PR-09 — Map hardening (2026-12-13)

Branch `slim/pr09-map-hardening` from `origin/main` (`972479f`, PR-08
merged). Wave-0 claims re-verified against the tree before editing:
OSRM direct+proxy fetch with per-leg 5s timeouts in `RouteMap.jsx`,
200-entry Map cache with per-segment `localStorage` writes, legend
of 7 hand-inlined rows, lock default from one-shot `innerWidth`,
legend hidden <=768px by CSS, `e2e/support/network.js` mocking both
OSRM hosts. Heavy helper not used (queues behind other sessions,
PR-01..PR-08 precedent): gates ran direct with wall times in the PR
body. Port 4173 was free during screenshot/gate runs (verified
LISTENING owner before every start; only my own vite preview was
ever stopped). antislop active: during (session override via the
PR-09 assignment; no saved preference file exists).

- **Slice 1 — `src/utils/osrm.js`.** `buildOsrmUrl(from, to)` plus
  `fetchOsrmCoords(from, to, {signal, timeoutMs, fetchImpl})`
  returning `{status:'ok', coords}` | `{status:'failed', reason}` |
  `{status:'aborted'}` and never rejecting. Validation: `code ===
  'Ok'`, geometry present, >= 2 points, every `[lng, lat]` finite and
  in range. Caller signal and the 5,000ms timeout compose into one
  internal AbortController; caller abort wins over timeout in the
  result classification. 11 unit tests.
- **Slice 2 — proxy fallback deleted.** RouteMap consumes the helper
  directly; both URL constants and the retry block are gone, as is
  the proxy-host branch in `e2e/support/network.js`. Repo grep for
  the proxy host outside this file: 0. Failures log once per leg
  (`logger.warn` with reason) and draw the existing straight-line
  fallback: one path, no partial states (walk legs never fetch).
- **Slice 3 — abort on route change.** One AbortController per
  active route in the fetch effect; cleanup aborts it (route change
  and unmount), aborted results never call setState, and the prior
  `active` flag is replaced by the signal check. Aborts are
  unit-proven in `osrm.test.js` (pre-aborted, mid-flight, timeout);
  the RouteMap wiring is code-proven only: e2e cannot distinguish
  one leg's fixed mock geometry from another's by pixels, so no
  seeded e2e asserts staleness. Logged ceiling, accepted.
- **Slice 4 — `src/utils/trace-cache.js` + debounced writes.** The
  module-level Map leaves RouteMap; `createTraceCache({storage,
  debounceMs, maxEntries, maxBytes})` owns load/persist with
  injectable storage. `set()` schedules one write 300ms after the
  last set (a settled route = one write, not one per segment);
  `flush()` writes now and cancels the timer, called from the fetch
  cleanup and a dedicated unmount effect. Payload and 200 cap
  unchanged at this slice. 7 unit tests (round-trip, coalescing,
  flush/cancel, legacy load, corrupt JSON, caps).
- **Slice 5 — byte-capped LRU.** `get()` touches (Map delete+set to
  MRU); `set()` evicts from the Map head until entries <= 200 AND
  summed `JSON.stringify([key, coords])` bytes <= 262,144 (256 KiB).
  Rationale for 256 KiB: a typical entry is ~0.5-2 KB of coordinates,
  so the 200 cap binds first; the byte cap only bites on
  pathologically long geometries, and 256 KiB stays far below the
  ~5 MB localStorage quota shared with the tiny prefs/recents
  payloads. An entry larger than the whole budget is never retained
  and does not flush healthy entries trying. Caps are enforced on
  load too. Unit tests: touch order, refresh-on-set, byte eviction,
  oversized-entry rejection.
- **Slice 6 — keys + schema v2.** `legCacheKey(step)` =
  `leg.id|direction|fromNode|toNode`, direction from comparing the
  resolved from/to against `leg.from`/`leg.to` (`fwd`/`rev`); forward
  and reverse traversals are distinct entries. Fetched coords in
  RouteMap are keyed by the same function, so rendered geometry per
  segment is unchanged. Persisted payload is now `{version: 2,
  entries}` under the same storage key. Migration decision: v1
  payloads (including the pre-PR-09 bare array) are invalidated
  cleanly on load (warn-logged empty start) rather than re-keyed,
  because old keys cannot be split back into leg/from/to reliably
  (leg ids contain `-`) and a mis-keyed geometry is worse than an
  OSRM refetch. This supersedes slice 5's keep-readable payload for
  the final shipped state; slice 5's commit kept v1 readable.
- **Slice 7 — legend from MODE_COLORS.** Rows are generated by
  iterating `Object.entries(MODE_COLORS)` (single color source),
  ordered by an explicit mode order list with the shipped short
  labels (`Bus`, `MC Taxi`, ...; `MODE_LABELS` wording deliberately
  not adopted, it would change visible text). Walk is the one
  dashed special case, derived as `mode === 'walk'`. Swatch color
  arrives via a per-row `--legend-color` custom property consumed
  by `.legend-line` CSS; the old inline `backgroundColor`/
  `borderColor` styles and `.border-dashed` rule are deleted.
  Visual identity proof: desktop before/after screenshots at
  1440x900 were byte-identical (identical SHA-256) at slice-7 time
  in both lock states. The review wave then raised the legend
  background alpha 0.65 -> 0.88 for WCAG AA text contrast over
  light tiles (measured ~2.17:1 before; see review-wave bullet),
  so final after-shots differ only in that card darkness: same
  layout, labels, order, and swatch colors.
- **Slice 8 — matchMedia lock.** Default lock derives from a
  `matchMedia('(max-width: 768px)')` listener (change events on
  resize/orientation), replacing the one-shot `innerWidth` read.
  Precedence: viewport default (locked narrow, unlocked wide)
  applies until the user clicks the lock button; the explicit
  choice (`userLockOverride`) then wins across resizes for the
  session. Button gains `aria-pressed` and a `:focus-visible`
  ring. E2E proves default tracking plus override survival across
  desktop->mobile->desktop crossings.
- **Slice 9 — failure notice.** `LeafletMap` surfaces `tileerror`/
  `tileload` through ref-held callbacks (init-once layer always
  calls the latest handler). RouteMap shows a small chip under the
  zoom controls (top-left; clear of lock top-right, legend
  bottom-left, attribution bottom-right) when tiles fail ("Some
  map tiles failed to load."; copy widened in the review wave so
  partial failures stay truthful) and/or OSRM fails for the active
  route ("Road routing unavailable. Showing straight lines between
  stops."). The OSRM half is keyed to the exact `RouteResult` that
  failed, so it clears on the next successful settle and never
  shows on a different route; dismissal is keyed to the failure
  signature (text + failing route) and re-arms only when the
  signature changes (a late OSRM settle cannot un-dismiss a tiles
  notice the user already closed; tile recovery re-arms). Tile
  failure is per batch, not per tile: Leaflet's layer `load`
  quiescence decides (errored batch keeps the notice, clean batch
  clears it), so partial failure cannot flap on event races.
  44px dismiss target, always-mounted `role="status"` +
  `aria-live="polite"` region (chip styling only while showing),
  no animation (reduced-motion safe by construction), card
  background at 0.88 alpha so white text holds AA over light
  tiles. E2E drives both failures through
  `e2e/support/network.js` per-request flags (`osrmFail`,
  `tileFail`, read live so tests can flip mid-flight): OSRM notice
  + straight-line point-count proof + settle-observed clear +
  switch-back + mobile width, tile notice + clean-batch clear +
  dismiss with focus return, combined notice, generated legend
  with computed swatch colors and dashed walk swatch.
- **Review wave (2026-12-13).** Sol-loop R1 CHANGES (S1 tile batch
  semantics, S2 abort-during-body classification in `osrm.js` —
  real bug, now unit-tested, S3 dirty-checked flush, S4 redundant
  unmount flush deleted (fetch cleanup covers every `set()` path),
  S5 e2e settle-observed clear, S6 `isCoords` range/point-count
  tightening) + Standards axis (hard: trace-cache injectable
  storage now goes through `persistence.js` never-throw helpers
  and reuses its `StorageLike` type; minor: e2e JSDoc moved onto
  the function) + Spec axis (legend no longer drops unlabeled
  modes: label falls back `LEGEND_LABELS -> MODE_LABELS -> mode`,
  unknown modes sort last; dismissal route-keyed; flush dirty
  check) + UI axis (legend alpha 0.65 -> 0.88 for AA, lock button
  44px min-height and `aria-pressed` dropped (its flipping action
  label already conveys state; pressed+label-change contradicted),
  focus halo, dismiss returns focus to the lock button, notice at
  84px with `pointer-events:none` except the dismiss button,
  reduced-motion gating for lock transforms, always-mounted live
  region) + Test axis (constants pinned 200/262144/5000ms,
  trailing-edge debounce, load-time eviction, json-throw and
  body-stream abort/timeout branches, computed legend colors,
  straight-line `L`-count proof, combined-notice e2e). Declined
  with evidence: legend's three enumerations (MODE_COLORS keys +
  labels + order) stay — slice 7 requires iterating MODE_COLORS
  with byte-frozen visible labels/order, so presentation lists
  are inherent; a new mode now renders gracefully via fallback
  labels instead of needing all three edits to appear at all.
  Screenshot hash-identity claim superseded by the legend-alpha
  AA fix above (after-shots recaptured).
- **Bundle delta** (final build after the review wave,
  `check-bundle-size` method): JS 128,911B -> 130,350B (+1,439B;
  index 82,841B -> 82,843B, RouteMap 46,070B -> 47,507B: the two
  new modules + notice/lock wiring), CSS 10,906B -> 11,135B
  (+229B, PASS vs 15,360B budget), dataset asset unchanged
  8,492B. JS stays in REPORT mode under the PR-08 §6 waiver
  (`JS_HARD_FAIL=false` untouched; PR-15 makes the final call).
  Local final gate: `npm run check` PASS 7/7 plus the full e2e
  suite via a temporary alt-port Playwright config (41737,
  deleted uncommitted) because 127.0.0.1:4173 was occupied by an
  unrelated `preview-headers.mjs` server (PID verified, never
  killed); CI runs the repo config on the standard port and is
  authoritative. The tile e2e initially drove batches with zoom
  clicks and flaked once under full-suite load (a click lost
  during the fitBounds animation); it now drags the map to force
  batches deterministically and passed the full suite locally
  (25/25) after hardening.
- **Invariants.** `routes.json`, parity goldens, engine, fares and
  ordering untouched (`git diff` on those paths empty at delivery);
  no existing test weakened (network mock gained flags, assertions
  unchanged; new tests only added); no new runtime deps.
- **Screenshots.** `.github/pr-assets/pr09-*.png`: before (base
  `972479f`) and after at 1440x900 (unlocked, locked, OSRM-fail
  notice, tile-fail notice) and 390x844 (locked default, OSRM-fail,
  tile-fail). After-shots recaptured after the review-wave legend
  alpha fix (see slice 7 amendment).

## PR-10 — Designer system (2026-12-13)

Branch `slim/pr10-designer-system` from `origin/main` (`bc5b31c`).
Same layout, same dark glass identity: tokens, spacing, type,
alignment, states, motion, a11y only. No engine/data/test-assertion
changes (`routes.json` + parity goldens byte-frozen). Screenshots
in `.github/pr-assets/pr10-{before,after}-*.png` (1440x900 and
390x844: disclaimer modal, home, dropdown open, searched+trace,
prefs open, route cards scrolled; plus 480x900 and 1024x768 homes).
Before set captured on the base build, after set on the final
build, same harness (Playwright + system Chrome, OSRM fixed
geometry, 1x1 tiles; fonts live for the before set).

- **Slice 1 — hex consolidation.** Every hex outside `:root` now
  resolves to a token: `--surface-input #0f172a`, `--surface-raised
  #1e293b`, `--border-strong #334155`, `--bg-deep #090d16`,
  `--text-inverse #ffffff`, `--bg-card-solid` (alias of input),
  `--overlay-solid`, mode aliases (`--mode-jeepney/train/tricycle/
  moto` alias the existing accent tokens; `--mode-bus #db2777`,
  `--mode-taxi #dc2626`, `--mode-walk #9ca3af` are new), and the
  seven badge text tints + moto warning tint as tokens. Values
  identical, so rendering is pixel-identical (modulo the minifier's
  hex shortening). RGBA alpha tints (e.g. `rgba(59,130,246,0.15)`)
  stay as triples: they are alpha variants of the accent/mode
  tokens, and tokenizing each alpha would cost more bytes than it
  saves. `#94a3b8` remains once, in a comment.
- **Slice 2 — spacing grid.** `--space-1..10` = 4/8/12/16/20/24/32/
  40px; every padding/margin/gap declaration is on the grid.
  Outlier snaps (nearest step; max 6px, the primary-button vertical
  padding 14px -> 8px): 6px -> 8px (16 sites:
  gaps in footer/labels/badges/strip/legend/routing/prefs, terms
  margin, notice padding, dropdown list offset, clear margin);
  10px -> 8px (search icon margin, dropdown option padding
  vertical) and -> 12px (prefs content margin-top); 14px -> 12px
  (dropdown control padding, disclaimer list gap) and -> 24px in
  `14px 28px` primary-button padding (14->8 vertical via space-2,
  28->24 horizontal); 18px -> 20px (disclaimer bullet indent);
  28px -> 24px (modal footer margin); 3px -> 4px (segmented row
  padding/gap); 2px -> 4px (meta/popup chip vertical padding,
  with 6->8 horizontal). Exempt by design (geometry, not spacing):
  1px borders, toggle knob 3px inset/18px size, focus shadow
  widths, shadow blur radii, radio-like 2px connector. The swap
  row's -6px margin survived this slice and was removed in slice 6.
- **Slice 3 — type scale.** `--text-2xs .65 / xs .75 / sm .85 /
  md .95 / lg 1.2 / xl 1.4 / 2xl 1.5rem`. Mapping (43 decls):
  .65->2xs exact, .7->xs (+0.8px), .75->xs exact, .8->sm (+0.8px),
  .85->sm exact, .9->md (+0.8px), .95->md exact, 1rem->md (-0.8px),
  1.1->lg (+1.6px), 1.2->lg exact, 1.25->lg (-0.8px), 1.4->xl
  exact, 1.5->2xl exact. Max shift 1.6px (status headings).
- **Slice 4 — fonts measured, system stack chosen.** Used faces
  after consolidation (grep of font-weight/font-family sites):
  Inter 400/500/600/700 + Outfit 600/700/800 (Inter 300, Outfit
  400/500 loaded but unused). Google latin woff2 per face (the
  self-host option (a), fetched 2026-12-13):

  | face | latin woff2 raw |
  | --- | --- |
  | Inter 400/500/600/700 (each) | 48,368B |
  | Outfit 600/700/800 (each) | 32,292B |
  | **(a) used-face total (7)** | **290,348B** |
  | (a-alt) original 10-face request | 403,300B |
  | **(b) system stack** | **0B added** |

  woff2 is already compressed (gzip-9 of the same files sums to
  289,901B, so transfer ≈ raw). Decision rule = bytes: (b) wins.
  Stacks: sans `system-ui, -apple-system, 'Segoe UI', Roboto,
  'Helvetica Neue', Arial, sans-serif`; display leads with
  'Avenir Next' (geometric where present) then Segoe UI/system-ui.
  `@import` deleted (grep fonts.googleapis in src+e2e = 0; the e2e
  lockdown font mock branch was removed with it, assertions
  unchanged). The pin SVG font-family follows suit. Rendering
  change is deliberate and visible in the before/after sets
  (Outfit/Inter -> Segoe UI on the capture machine).
- **Slice 5 — split.** `src/styles/{tokens,base,layout,components,
  map,modal}.css`, `index.css` = import manifest in pre-split
  cascade order. Breakpoint rules moved to their owning file;
  animations to base (unique selectors). Proof: built-CSS rule
  multiset identical pre/post (207 rules; only the minifier's
  `width<=` syntax on relocated media rules differs).
- **Slice 6 — control scale.** `--control-h 44px`,
  `--control-h-sm 36px`. Dropdown 50px -> 44px (-6px intended);
  swap 36px tokenized; clear button gains 36px min hit area inside
  the 44px control; discount label, prefs toggle, pref pills,
  dropdown options, primary button on scale. Swap negative-margin
  hack deleted: the flex column gap spaces the row; panel grows
  12px (intended, the two -6px overlaps gone).
- **Slice 7 — recents/share.** Chip row wraps (flex-wrap) instead
  of horizontal scroll; chips keep 44px via `--control-h`. A
  screenshot-review fix wrapped the label in
  `.recent-search-chip-text` (bare text nodes cannot shrink as
  flex items, so long labels clipped instead of ellipsizing).
  Share button: 44px min-height + flex-centred icon/text.
- **Slice 8 — route cards.** Card = flex column on one
  `--space-3` gap (header margin-bottom and expanded margin-top
  removed; expanded-divider gap 16px -> 12px intended). Fare,
  stat badges, step fare, meta items: `tabular-nums`. Stats row
  wraps right-aligned. Selected state gains an inset 3px accent
  bar (shape cue, no layout shift) beside the border tint.
- **Slice 9 — timeline.** Marker column `flex: 0 0 24px` (axis can
  no longer shrink when card content is wide);
  `align-items: stretch` explicit so the connector runs
  continuously through wrapped cards; info card `min-width: 0`;
  header/routing/meta rows wrap; fare/meta tabular.
- **Slice 10 — legend/lock.** Legend items are a 16px-swatch grid
  (wrapped rows align). Legend `max-width` reserves the
  attribution zone: base `100% - 24px - 200px`, 1024px override
  `- 240px` (the 200px reserve grazed the attribution in the 1024
  screenshot; fixed and re-verified). Lock offsets/min-height on
  tokens. Legend colors still arrive from JS `MODE_COLORS` via
  `--legend-color` (single source; CSS fallbacks now also tokens).
- **Slice 11 — dvh + footer.** `height: 100vh` + `100dvh` on the
  app container; modal max-heights paired likewise (vh base +
  dvh under `@supports`, which is what makes the fallback survive
  the minifier — see review wave). Mobile
  `padding-bottom: 72px` deleted -> `--space-4`: the disclaimer
  footer is an in-flow flex row, so nothing ever overlaid the
  sidebar; the padding is now plain scroll breathing room. Footer
  bottom padding is `max(12px, env(safe-area-inset-bottom))`.
  Footer-in-flow verified at 390x844 (footer bottom == container
  bottom == viewport height; sidebar scrolls internally).
- **Slice 12 — breakpoints.** Exactly 480/768/1024 media tiers
  (the 1400px caps govern 1440; no dead 1440 block added). 480
  refinements only where tight: header/footer padding, search
  panel + route card padding, modal padding. 768 lock-default
  and legend hiding unchanged.
- **Slice 13 — blur + transparency.** `--blur-lg/md/sm =
  16/12/10px` tokenize all 7 backdrop sites. At <=768px each
  owning file halves them: glass 16->8, header 10->4, notice
  10->4, lock 12->6, overlay 12->6 (legend is hidden on mobile).
  `prefers-reduced-transparency: reduce` swaps glass/legend/
  notice/lock/header/overlay to solid tokens with backdrop off;
  the block lives after the imports in `index.css` (wins on
  source order, no `!important`).
  **Minifier finding (probe-verified):** LightningCSS drops the
  standard `backdrop-filter` declaration when `-webkit-backdrop-
  filter` follows it in the same rule (pre-existing for glass-card
  and lock; it silently breaks standard-only engines). All dual
  declarations are now `-webkit-` first, standard second; built
  CSS verified to carry both. Verification needed CDP media
  emulation: this headless Chrome defaults
  `prefers-reduced-transparency` to reduce, so the default arm
  (blur 16/10/12/10, translucent bgs) was confirmed via
  `Emulation.setEmulatedMedia`, the reduce arm computed-style
  `none` + solid `rgb()` backgrounds. After-screenshots were
  re-captured with no-preference emulation for the same reason.
- **Slices 14-15 — focus/scrollbars/motion.** `--focus-ring: 2px
  solid var(--accent-primary)` on `:focus-visible` globally
  (keyboard-only). Contrast measured with the antislop-human
  checker: 4.85:1 on `--surface-input`, 3.68:1 on white tiles
  (WCAG non-text 3:1 pass on both). The 0x0 discount checkbox
  carries its ring on the slider via sibling selector; map
  buttons keep their dark halo on the token; the pref-btn-only
  ring was deleted. The dropdown text input keeps `outline: none`
  with the control's `.is-open` ring as its replacement (documented
  in base.css). Scrollbars: `scrollbar-width: thin` +
  `scrollbar-color` tokens everywhere, WebKit thumb/hover tokens,
  same 8px gutter (no layout shift). Motion: toggle .4s -> .3s
  token, entrance animations .4s -> .3s; global
  `prefers-reduced-motion` kill-switch (duration/delay ~0,
  `!important` intentional) after the imports; the old
  lock-only reduced-motion block was deleted into it. Computed
  probe under emulation: transition/animation durations 1e-05s.
- **Inline styles / dead hooks.** App's three
  `style={{height:'100%'}}` -> `.status-placeholder--fill`;
  DisclaimerModal's `style={{color: var(--accent-warning)}}` ->
  `.warning-icon-svg` (dead `.warning-icon` rule deleted).
  Undefined classes resolved: `text-xs`, `mt-1`,
  `popup-legs-info` defined for map popups (they previously
  inherited 16px); `option-label` defined (ellipsis);
  `mb-3`, `status-warning`, `status-error` usages removed (icon
  color classes already carry those states; `.text-xs` still
  loses to `.status-placeholder p` specificity there, unchanged).
  Deliberately remaining inline styles: RouteList
  `animationDelay` stagger (per-card data the CSS cannot express;
  the reduced-motion kill-switch zeroes its delay) and RouteMap's
  `--legend-color` custom property (the MODE_COLORS bridge).
  Class audit post-change: no undefined JSX classes outside
  Leaflet runtime / dynamic `mode-*` / state modifiers.
- **Intended pixel diffs (enumerated).** Font family change
  (slice 4, everywhere text renders); absorbed type sizes
  (+-0.8px, max 1.6px); spacing snaps (max 6px per site, list
  above); motion retimed to the <=300ms cap (entrance animations
  and toggle .4s -> .3s); previously-undefined popup hooks now
  sized (text-xs 16px inherited -> 12px token; option-label
  ellipsizes); dropdown 50->44px; swap row +12px panel height; pref
  pills/prefs toggle +~3-5px min-heights; clear button hit area
  (transparent, no box change); share button 33->44px; recent
  chips wrap vs scroll; route-card expanded gap 16->12px and
  fare gap +4px; selected-card inset bar; 480px padding trims;
  mobile blur halves (subtle over dark surfaces); focus ring
  (keyboard only, invisible in screenshots); modal/drawer heights
  in dvh (identical in capture). Unintended diffs found by
  screenshot review and fixed before delivery: centered chip
  clipping, 1024 legend/attribution graze, minifier backdrop
  drop (above). C2 batch diff vs before-set measured 4.76%
  (1440 home) / 10.79% (390 home) pixels changed at threshold 8,
  eyeballed clean (text re-rendering from absorbed sizes).
- **Invariants.** No engine/data changes; parity goldens and
  `routes.json` untouched; no test assertions changed (the e2e
  lockdown lost its now-dead font-mock branch only); no new
  runtime deps; lint zero; CSS gzip 11,135B -> 12,041B (PASS under
  the 15KB hard budget), JS gzip 130,350B -> 130,318B (REPORT-mode
  waiver unchanged). Gate: `npm run check:full` PASS 8/8
  (validate, lint, typecheck, unit, parity 95,480 diff-empty,
  build, bundle, e2e 25/25). One earlier e2e attempt failed with
  ERR_CONNECTION_REFUSED when the preview server died under
  concurrent machine load (zero assertion failures); the retry
  and the full re-run both passed 25/25.
- **Review wave (sol-loop + code-review).** Sol-loop R1 CHANGES
  (1 should, 3 nits), all fixed: S1 the global :focus-visible ring
  also drew on the 0x0 discount checkbox (stray ring at the knob);
  the input's outline is now suppressed next to the slider rule,
  with the slider ring as replacement. S2 `.glass-card:hover`
  shadow beat the selected-card inset bar on hover; an
  `.active-route-card:hover` rule now retains the shape cue. S3
  the vh/dvh fallback pairs were collapsed to dvh-only by the
  minifier (verified in built CSS: no `100vh`/`80vh` shipped);
  fixed properly in the code-review wave below by gating dvh
  behind `@supports`, after which built CSS carries both. S4
  final bundle numbers recorded in the invariants bullet.
  Sol-loop R2: APPROVE (all four ids resolved, S1/S2 verified in
  built CSS and in-browser computed styles).
- **Code-review wave dispositions.** Standards: commit-message
  convention fixed by rewording the three slices that omitted
  measured gzip numbers (slice 10 CSS 11,645B, slice 11 11,671B,
  slice 12 11,713B) and numbering the inline-styles commit;
  token comment/blur block reordered, notice offsets tokenized,
  transparency selector lists merged. Declined with reasons:
  unused `--mode-*` mirror tokens kept (slice-1 single-source
  mirror; legend fallbacks consume jeepney/walk), badge rgba
  alpha triples kept (color-mix rewrite would raise the engine
  baseline for zero visual gain), mobile blur halves stay
  literals (verified computed values; calc division adds
  minifier risk for no reader gain). Spec: RouteMap's hardcoded
  `#3b82f6` polyline fallback now reads `MODE_COLORS.jeepney`;
  forced-colors gets a 2px Highlight border cue (box-shadow is
  stripped there); spacing "max 4px" claim corrected to 6px;
  intended-diffs list gained the motion retiming and the
  undefined-hook definitions. Declined with reasons: no 1440
  media block (slice 12 normalizes breakpoint *values* and asks
  to verify the 1400px cap, which governs 1440 without a tier);
  route cards/dropdown options stay non-focusable here (slice 8
  assigns card semantics to PR-11; listbox options are
  operable via the input's arrow/Enter handling, and the global
  ring covers cards once focusable); legend/lock evidence is
  the full-frame searched-trace captures at both widths (legend
  row + lock button visible), 480/1024 frames are layout-sanity
  homes per slice 16. UI/a11y/tests axis: no must-fix; fold
  shifts at 390/480 are internal-scroll movement (content lives
  in scroll regions, footer never covered), timeline axis is
  code-verified (no matrix frame expands a card at 390 —
  route-cards-scrolled crops at the mode strip in both sets).

## PR-11 — Accessibility & semantics (2026-12-13)

Branch `slim/pr11-a11y` from `origin/main` (`5065fe3`, PR-10 merged).
Single-owner sequential slices (App.jsx/index.css/components); no
parallel file edits. Skills loaded: sol-loop (mandatory pre-push),
ponytail (native dialog/combobox patterns over JS machinery),
antislop core + human + layoutmobile, accessibility-audit,
playwright-best-practices, file-pr, babysit-pr, code-review.

- **Antislop mode:** no saved preference exists on this machine
  (`%APPDATA%\antislop\settings.json` absent). The assignment is
  fully unattended (never ask), so the mode defaults to DURING for
  this PR and is logged here instead of asked. No design direction
  was needed: PR-10 tokens/identity are preserved; this PR changes
  semantics, contrast steps, target sizes, and focus visibility only.
- **accessibility-audit method:** the audit skill delegates to
  `accessibility-scan` / `accessibility-inspect` sub-skills, which are
  not installed in this environment (missing skill -> manual per
  assignment). No axe dependency was added (no-new-deps invariant;
  declined and logged here). Evidence instead: programmatic WCAG
  luminance computation over every text/background pair on actual
  (composited) surfaces, keyboard traces in the new e2e spec, DOM
  semantics inspection, and rendered-size probes at 1440/390. The
  per-criterion WCAG 2.2 AA report is in the PR body.
- **Wave-0 re-audit verdicts vs PR-10 main:** DisclaimerModal (no
  dialog semantics) CONFIRMED unfixed; combobox ARIA CONFIRMED
  absent; route-card keyboard access CONFIRMED absent; copy-button
  aria-live misuse CONFIRMED; pref-group labels CONFIRMED partial
  (only Routing Profile labelled); contrast tokens CONFIRMED
  unchanged (`--text-muted #64748b`); target sizes PARTIALLY fixed by
  PR-10 (`--control-h` existed but most controls still used the 36px
  step, disclaimer link ~14px, Leaflet zoom 30px); reduced motion
  PARTIALLY fixed by PR-10 (global CSS kill-switch present in
  `index.css`; the JS-driven Leaflet flight remained).
- **Slice 1 — route radios.** Radiogroup container, roving-tabindex
  radio cards (chosen over `<button>` because cards contain block
  detail markup; role=radio on the existing div keeps markup valid
  and mouse selection behavior unchanged — click additionally moves
  focus to the card, which Safari needs since it does not focus divs
  on click; Standards review corrected the earlier stronger claim).
  Arrows wrap and move selection
  with focus; Home/End; Enter/Space select. PR-10 inset-bar selected
  cue kept.
- **Slice 2 — modal.** Native `<dialog>` + `showModal()` chosen over a
  hand-rolled trap (top layer, `::backdrop`, inert background, focus
  restore are native). Esc/backdrop-click dismiss for the SESSION
  only (`sessionDismissed` state) and never write the acceptance key:
  consent remains the explicit Accept click, so an unaccepted visitor
  is prompted again next load (honest semantics, verified by storage
  assertion in e2e). Initial focus on Accept; opener recorded with a
  fallback restore. First load has no opener element: focus lands at
  the page top. The a11y review suggested moving it to the start
  field; declined after probing — focusing a combobox opens its
  option list over the destination field, which is worse than the
  page top, and a non-consent modal's departure needs no next action
  hint. Scroll lock is the native modal inertness over the whole
  background (wheel/keyboard cannot reach the now-scrollable sidebar
  behind the dialog; asserted by sidebar-coordinate wheel + inert
  background-focus probes in e2e), with the app
  shell's own `overflow:hidden` body behind it.
  Screenshot review caught the UA `fit-content` shrink-to-fit
  top-left placement (slice 9 fix: explicit `width/height:auto`).
- **Slice 3 — combobox.** Full APG combobox/listbox wiring
  (activedescendant + stable option ids, listbox labelled by the
  visible field label via new label ids, Home/End/PageUp/PageDown,
  `scrollIntoView({block:'nearest'})`, instant in all cases (smooth
  made hover-highlight jump; instant is trivially reduced-motion
  safe), polite empty-state status on an always-mounted region).
  Mouse/typing paths untouched.
- **Slice 4 — live regions.** Debounced (300ms) sr-only status owned
  by App (always mounted, so zero-results and same-location branches
  announce too — hoisted from RouteList in review) announces count +
  endpoints + selected route (endpoint names included so same-count
  re-searches re-announce). Copy button
  loses `aria-live` and its static aria-label (visible text is now
  the name; fixes label-in-name); a sibling polite status announces
  copied/failed. Existing share e2e locator updated to the visible
  name + status assertion (intent preserved).
- **Slice 5 — contrast.** WCAG relative-luminance computation over
  composited actual surfaces (card rgba over page gradient ends,
  input, raised, list, meta wash, popup on white, legend 0.88 over
  white tile). Script kept ephemeral; numbers below are the record.

  | pair (text on surface) | before | after |
  | --- | --- | --- |
  | `--text-muted` on page `#020617` | 4.24 FAIL | 6.54 |
  | `--text-muted` on page deep `#090d16` | 4.08 FAIL | 6.30 |
  | `--text-muted` on card composite (worst) | 3.87 FAIL | 5.96 |
  | `--text-muted` on input `#0f172a` | 3.75 FAIL | 5.79 |
  | `--text-muted` on raised `#1e293b` | 3.07 FAIL | 4.74 |
  | `--text-muted` on dropdown list `#0b1329` | 3.87 FAIL | 5.97 |
  | `--text-muted` on preferences wash | 4.00 FAIL | 6.17 |
  | `--text-muted` on meta-item wash | 3.62 FAIL | 5.58 |
  | popup muted line on white | 4.76 (old token) | 7.58 (`--text-on-light`) |
  | white on active pill `#3b82f6` | 3.68 FAIL | 5.17 (`#2563eb` step) |
  | white on primary button light end | 3.68 FAIL | 5.17 / 6.70 (deep end) |
  | white on popup badge blue | 3.68 FAIL | 5.17 |
  | white on popup badge red | 3.76 FAIL | 4.83 (`#dc2626` step) |
  | selected option blue on tint wash | 4.16 FAIL | 8.49 (light tint text) |
  | `--border-strong` vs card/input/raised (1.4.11) | 1.78/1.72/1.41 FAIL | 3.87/3.75/3.07 (all edges pass) |
  | white toggle knob on checked track (1.4.11) | 2.54 FAIL | 3.77 (deep green step) |
  | popup moto warning amber on white | 2.15 FAIL | 5.02 (`--warning-on-light`, review-wave fix) |

  `--text-muted #64748b -> #8494ab`: no single value passes both the
  darkest raised surface and the white popup (luminance windows are
  disjoint), so the popup line uses the new `--text-on-light #475569`.
  Already-passing pairs re-verified unchanged: secondary text
  (5.71-7.18), accent link on page (5.28-5.48), step fares (7.50),
  all seven mode-badge tints (5.94-10.02), taxi/moto warnings
  (9.46/13.75), legend over worst-case tile (4.92), focus ring vs
  surfaces (3.68-5.00, non-text). The `--border-strong` token first
  landed at #52657d (outside edges ~3:1, inside edges 2.45-2.99); the
  review wave raised it to #64748b so every adjacent pair clears 3:1
  (raised 3.07 / input 3.75 / card 3.87), closing 1.4.11 for control
  boundaries. Remaining 1.4.11 undetermineds are recorded in the PR
  report (scrollbar thumb, map polyline/pin graphics over tiles).
- **Slice 6 — targets.** Before values are code-derived from PR-10
  CSS (36px step = `--control-h-sm`); after values are measured with
  a Playwright probe at 1440 and 390 (every row identical at both
  widths except full-width rows):

  | control | before (h) | after measured |
  | --- | --- | --- |
  | swap button | 36 | 44x44 |
  | clear (x) button | 36 | 44x44 |
  | dropdown option | 36 | 44 (h) |
  | preferences toggle | 36 | 44 (h) |
  | pref pills (all groups) | 36 | 44 (h) |
  | View Details link | ~14 | 44 (h) x 90.6 |
  | Leaflet zoom in/out | 30 | 44x44 |
  | Leaflet popup close | ~18 | 44x44 |
  | map lock | 44 | 44 (107.9-122.3 w) |
  | discount switch | label 44, visual 44x24 | unchanged (label is the target; visual clears 24px minimum) |
  | recent chip / share / search control / modal Accept / notice dismiss | 44 | 44 (unchanged, verified) |

  The 36px `--control-h-sm` token had no remaining users after the
  pass and is deleted. Exceptions with rationale: map pins (34px)
  clear the WCAG 2.5.8 24px minimum and are spaced map objects;
  Leaflet attribution is inline text (inline-link exception);
  non-interactive badges/chips are not targets.
- **Slice 7 — reduced motion.** PR-10 CSS kill-switch verified to
  cover fades/slides/rotate/translate/stagger/pin-scale (e2e
  emulation asserts computed durations collapse). `fitBounds` now
  fits instantly under `prefers-reduced-motion` via a live
  matchMedia ref that never refits on toggle alone. Dropdown
  `scrollIntoView` behavior is motion-aware (slice 3).
- **Slice 8 — names audit.** Every control's accessible name:
  start/destination comboboxes (visible `<label for>`); clear-x
  (`aria-label`); swap (`aria-label`); recent chips (descriptive
  `aria-label` inside a labelled group); preferences toggle (visible
  text + `aria-expanded/controls`); Routing Profile + Tricycle/Bus/
  Train pills (visible text + group label + `aria-pressed`);
  discount checkbox (wrapping label + native checked state — an
  sr-only on/off span was tried and removed in the sol-loop R1 review:
  it renamed the control on toggle while the native checked state
  already announces it); share button (visible text + sibling status);
  route radios (group label + checked/posinset, name from content);
  map lock (visible action text + `aria-pressed`); notice dismiss
  (`aria-label`); Leaflet zoom/popup-close (explicit `aria-label`s
  set by LeafletMap); View Details (`aria-label`); modal Accept
  (visible text); icon factory hides all decorative SVGs in one
  place. No control is left name-less.
- **Slice 9 — keyboard e2e + screenshot finds.** New
  `e2e/keyboard-journey.spec.js` (modal lifecycle, tab-order
  subsequence header->controls->cards->map->footer, combobox keys,
  pills, radios, share, reduced-motion emulation, 390px target
  probe) with focus-state screenshots at 1440/390. Screenshot review
  caught two real defects fixed in-slice: dialog shrink-to-fit
  placement, and keyboard-focused route cards off-screen when
  preferences are expanded (sidebar scrolls as one column on desktop
  as it already did on mobile; card stack keeps a 240px floor +
  internal scroll). Chrome modal Tab cycling includes the dialog
  element as a stop (button -> dialog stop -> button; background
  never focused) — the trap assertion encodes exactly that.
- **Local e2e port:** `127.0.0.1:4173` is occupied by a foreign
  `node scripts/preview-headers.mjs` (PID verified, script absent
  from this repo; NOT killed). Local e2e evidence therefore ran via
  a temporary alt-port mirror config (41737, deleted uncommitted)
  per the PR-04 precedent; CI runs the repo config on the standard
  port and is authoritative.
- **Bundle delta** (`check-bundle-size.mjs` method, final build):
  JS total 130,318B -> 131,399B gzip (+1,081B; index 83,736B +
  RouteMap 47,663B), CSS total 12,121B -> 12,277B gzip (+156B;
  index 5,906B + Leaflet 6,371B) PASS (< 15,360B hard gate), dataset
  asset unchanged 8,492B gzip. JS remains in REPORT-mode waiver
  (PR-01 lead decision; PR-15 hard-fail-or-waive call).
- **Invariants:** `routes.json` byte-untouched, parity goldens
  untouched (no engine/fixture diff), no test weakened (two locator/
  assertion updates where markup semantics changed: share-button
  name, closed-dialog visibility), no new runtime or dev dependencies,
  lint zero. Intended screenshot diffs are limited to: muted-text and
  border lightening, darker active-pill/primary-button/badge fills,
  selected-option text tint, taller pref rows/swap/clear/View
  Details footer, larger Leaflet zoom buttons, visible focus rings
  (new on cards), and the sidebar scroll container change. Everything
  else is layout-identical.

## PR-12 - Expose dormant engine (caps + share prefs + route selection)

Base `2ffbca1` (PR-11 merged). Eleven slices, one commit per slice (plus a
copy fix in slice 4), branch `slim/pr12-dormant-engine`.

### Decisions (recorded before implementation where they shaped tests)

- **D1 - Cap domain and "unset" representation.** `maxFare` /
  `maxWalkDistanceKm` live in `PersistedPreferences` as optional positive
  numbers. Unset is `undefined`: omitted from the stored JSON (legacy
  payload keys stay byte-stable) and passed to the engine as absent.
  Accepted domain is `(0, 100000]` pesos and `(0, 1000]` km, constants in
  `src/utils/caps.js` shared by persistence, URL and the UI so the three can
  never drift. Invalid persisted values are ignored per field (no throw).
  UI semantics: empty input means "no cap"; `0` is never a usable cap.
  Persistence and URLs ignore it (fall back to unconstrained), while the
  panel flags it as invalid instead of silently clearing the cap - a zero
  budget is never what a commuter means to type, and silence would hide the
  mistake. All three layers round accepted values to cents, so a restored
  link can never show a value the panel itself calls invalid (review fix:
  `budget=0.004` used to restore as an invalid draft). The ENGINE contract is
  untouched: direct library callers still get
  `resolveConstraints({ maxFare: 0 }).maxFare === 0` (pinned by a test).
  Bounds rationale: ₱100,000 is ~2 orders of magnitude above the most
  expensive curated route; 1,000 km is far beyond any walking total in a
  Metro-Manila commute; both stop `1e309`/absurd input classes.
- **D2 - URL thresholds.** `budget=` / `walk=` accept plain trimmed decimal
  text (`12`, `12.5`; no sign, exponent, hex or thousands separator), finite,
  `> 0` after rounding to cents, within the same bounds. Values are rounded
  to cents on decode so they always agree with the panel's validator. `NaN`,
  `Infinity`, `0`, negatives, empty, malformed and oversized values are
  omitted by the decoder (fall through to persisted prefs, then defaults).
  Encoded only when set. Links without the params decode exactly as before.
- **D3 - Share encoding keeps the legacy "omitted means fall through"
  philosophy.** `tricycle=special`, `bus=ordinary`, `train=sjt`,
  `exclude=mode,mode`, `budget=`, `walk=`, `route=` are emitted only when
  non-default/set; defaults are not encoded. Unknown wire values are omitted
  on decode (never thrown), so an older/newer link degrades to persisted
  prefs or defaults instead of failing. `discount=0` remains omitted on
  encode for the same reason it always was.
- **D4 - Selected route is a leg signature, not an index.**
  `route=` carries `legId[^],legId[^],...` (ordered legs, `^` = reversed),
  the same identity convention the parity fixtures use. Tradeoff: the index
  is simpler but config-dependent - adding a cap, changing profile or
  updating the dataset reorders results and would silently select a
  different route; the signature either matches the same route or fails
  visibly (no selection). Applied once after results settle; unknown /
  absent keeps the default first route. Writes use the existing
  `history.replaceState` sync (no new history entries), so no debounce is
  needed: replaceState cannot spam history.
- **D5 - `options.excludedModes` validation follows engine convention.**
  Effective exclusion = `union(profile.excludedModes, options.excludedModes)`.
  Absent/null/empty is byte-identical (all-pairs test). Unknown modes and
  non-arrays throw `RangeError` for direct API callers, matching profile,
  algorithm, K and ceiling validation; validation runs before the
  endpoint/same-node early returns, so an invalid list throws even for
  unroutable input. Untrusted persisted/URL lists are
  sanitized (deduped, canonical order, unknown dropped) before they reach the
  engine. The A* heuristic still uses profile-only exclusions: that minimum is
  over a superset of traversable modes, so it remains admissible when the
  option removes a cheaper mode.
- **D6 - Mode toggles show effective state; profile exclusions are
  disclosed and locked.** Pressed = the mode is excluded by the user OR the
  active profile. A mode the profile already excludes is pressed AND
  disabled, with a note naming the profile and the modes, so it cannot be
  mistaken for a toggle that works and the UI never persists a useless user
  exclusion. Effective state is the union, and the all-modes empty state is
  derived from that union (profile exclusions count), not from the user's
  list length. Excluding all seven modes is a valid persisted state and gets
  dedicated empty-state copy plus a working "Re-enable all modes" action.

### Empty-state copy (final text)

- Fare only: `No routes within ₱50. Raise the limit or clear it.`
- Walk only: `No routes with at most 2 km of walking. Raise the limit or clear it.`
- Both: `No routes within ₱50 with at most 1.5 km of walking. Raise the limit or clear it.`
- All modes: `Every transport mode is excluded, so no route can be built. Re-enable the modes you can use.`
  (heading `All Modes Excluded`, action `Re-enable all modes`).
- Caps heading `No Routes Within Limits`, action `Clear limits`.
  One helper (`src/utils/empty-state.js`) feeds both the visible card and
  App's `role=status` live region.
- The fare wording is "within" because the engine prunes only fares above
  the ceiling (inclusive cap). When a capped search is empty, the app runs one
  uncapped probe with the same profile/modes: if that probe finds routes, the
  cap is the proven cause and the specific card + `Clear limits` action are
  shown; if it also finds nothing, exclusions/network are to blame and the
  generic "No Routes Found" copy is used. This keeps the caps case reachable
  even when exclusions are active (review fix) without misattributing a
  mode-caused zero.
- Both empty-state actions move focus to the first restored route card, so
  keyboard users are not dropped on `<body>` when the button unmounts.
- Cap inputs commit after a 450ms idle (or immediately on blur/Enter), so
  typing "45" no longer flashes a ₱4 cap or announces a bogus zero-route
  state; invalid text explains itself once the user pauses, and the error is
  a `role=alert`.

### Share format table

| param | wire value | emitted | decoded | legacy behaviour |
| --- | --- | --- | --- | --- |
| `from` / `to` | node ids | when set | valid ids only (when a set is supplied) | unchanged |
| `profile` | profile id | when set | known ids only | unchanged |
| `discount` | `1` | only when true | `1/true` -> true, `0/false` -> false | unchanged (0 stays omitted on encode) |
| `budget` | positive pesos, plain decimal | when set | finite `(0,100000]` after cent rounding, else omitted | absent |
| `walk` | positive km, plain decimal | when set | finite `(0,1000]` after cent rounding, else omitted | absent |
| `tricycle` | `special` | non-default only | `shared|special` | absent |
| `bus` | `ordinary` | non-default only | `aircon|ordinary` | absent |
| `train` | `sjt` | non-default only | `svc|sjt` | absent |
| `exclude` | comma list | non-empty only | known modes, deduped, canonical order | absent |
| `route` | leg signature | when a route is selected | matched against current results; unknown -> none | absent |

Legacy proof: `src/utils/__tests__/fixtures/share/links.json` freezes three
legacy links (full, no-discount, discount=0), the two old single-param
cases, and the PR-12 full link; `route-url-task10.test.js` is untouched and
still green. The exhaustive matrix adds per-param, combo, shuffled-order,
garbage/oversized and malformed-query cases.

### TDD seams

Pure seams got failing tests first: cap normalization/validation
(`caps.js`), persistence round-trip/invalid/0 semantics, URL cap/pref/mode/
selection encode-decode, route signature matching, engine exclusion union,
and empty-state copy. Component behaviour (ARIA, 44px, focus/keyboard,
inline errors, live announcements, persistence across reload, full-share
restore) is covered by Playwright specs that were run against the local
match-port preview before the gate.

### Parity extension

Five NEW all-pairs configs (`caps-fare` maxFare 50, `caps-walk` walk 2,
`caps-both` 60/3, `caps-excluded` no tricycle, `caps-profile-excluded`
no-taxi profile + no jeepney) at 3080 pairs each. Suite total is now 36
configs / 110,880 comparisons. The pre-existing default, profile and
farepref fixtures were not regenerated or edited (git diff empty for
`default.json`, `profile-*.json`, `farepref-*.json`); only new `caps-*.json`
files exist.

### Invariants

`src/data/routes.json` byte-untouched. No fare/ordering/dedupe change on
existing configs (proven by untouched goldens and the absent/empty
byte-identical engine test). Engine RangeError contracts preserved including
`maxFare: 0`. No test weakened: `route-url-task10.test.js` and the parity
fixtures are unmodified; the only config edits are additive test-discovery
entries for the new parity file. No new dependencies. Lint zero.

### Local e2e port

`127.0.0.1:4173` was again held by the foreign
`node scripts/preview-headers.mjs` process (PID 29708 verified via
`Win32_Process`; script absent from this repo). Not killed. Local e2e ran
through a temporary `playwright.pr12.config.js` mirror on port 41737
(deleted before commit), per the PR-04/PR-11 precedent; CI runs the repo
config on the standard port and is authoritative.

### Review wave (sol-loop + standards/spec/UI/test reviewers)

Two should-level defects and several smaller ones were found and fixed
before push:

- Effective all-modes detection now uses
  `areAllModesExcluded(userList, profile)` (profile exclusions count), so
  "No Taxi / No Moto-Taxi" + the other five toggles shows the all-modes state
  instead of generic copy.
- The caps empty-state card is shown only when an uncapped probe proves the
  cap filtered an otherwise available route; a mode-caused zero keeps the
  generic copy. Both visible copy and the live region share the same rule.
- `options.excludedModes` is validated before the endpoint/same-node early
  returns, matching every other engine option.
- Cap precision is one domain: all layers round to cents, so
  `budget=0.004` no longer restores as an invalid draft; URL wire text is
  plain decimal only; the panel accepts thousands separators because its
  error text prints them.
- Cap inputs commit after a 450ms idle or on blur/Enter (no partial-value
  flashes or bogus announcements); the inline error is `role=alert`.
- Profile-excluded mode toggles render pressed AND disabled (effective
  state), with the note; empty-state actions move focus to the first
  restored route.
- Empty-state copy uses "within ₱X" (inclusive ceiling), "Re-enable the
  modes you can use", and the action is "Clear limits".
- Share fixtures/matrix now cover `exclude=` and `route=`; capped goldens
  carry an independent property check (fares within the ceiling, walk within
  the ceiling, excluded modes absent) so a regeneration cannot bake in a cap
  bug; URL-over-prefs precedence, localStorage persistence without the URL,
  and stale-route-param removal each have a test.

### Screenshots

`.github/pr-assets/pr12-before-*` (base 2ffbca1) and `pr12-after-*` at
1440x900 and 390x844: prefs panel empty/valid/invalid, mode toggles,
caps empty state, all-modes empty state, profile-exclusion note, restored
full share (prefs) and restored selection (route list). Same capture steps
and network lockdown as the e2e helper.

## PR-13 — Missed features: saved trips, recents curation, copy, print, location, node search (2026-12-13)

### Wave-0 absence proof (re-run before implementing)

- favorites / pinned trips: `rg -i "favorite|pin" src e2e` had zero
  feature hits (only map pin markers in `RouteMap.jsx`).
- geolocation: `getCurrentPosition` / `geolocation` had zero hits in
  `src` and `e2e`.
- print: `window.print` / `@media print` had zero hits in `src`.
- itinerary copy: only the share-link copy existed; no itinerary payload.
- recents: a chip row with one-tap re-run and a 5-entry cap existed
  (`recent-searches-task11.test.js`), but no per-chip delete and no
  clear-all. The gap was curation, not persistence, so slice 3 covered
  remove + confirmed clear-all instead of re-implementing recents.

### Storage schemas

- `saan_punta_favorites` — `{ version: 1, entries: [{ from, to }, ...] }`
  (newest first, cap 10). Third independent key, so corrupting favorites
  cannot touch preferences or recents and vice versa.
- `saan_punta_recent_searches` — unchanged
  (`{ version: 1, entries: [{ from, to }] }`, cap 5). Curation writes the
  same sanitized payload `loadRecentSearches` already validates.
- `saan_punta_preferences` v1 and the trace cache v2 are untouched.

### Decisions (with reasons)

- **A favorite is a pair, not a node.** The thing a commuter re-runs is a
  journey; unpinning "PLV → Monumento" must not remove
  "PLV → Cubao". Pair identity is ordered (from,to).
- **The 11th favorite is refused, never evicted.** Silently deleting a
  trip the user chose to keep is worse than saying the list is full; the
  UI announces "Saved trips are full (10). Remove one to save another."
  The data-layer `addFavorite` still refreshes an existing pair's position
  when a caller saves one again; the UI toggle unpins a pressed pair
  instead, so that branch is only reachable from a future bulk add.
- **Favorites are labelled "Saved trips".** "Favorite" reads as a
  starred POI; the stored object is a saved commute. Chip labels stay
  "A → B" like recents, with a separate 44 px remove button.
- **Recents removal is per chip; clear-all uses the native confirm.**
  One destructive action gets one honest question; no snackbar/undo
  redesign. Declining leaves storage untouched. After a chip or the row
  unmounts, focus moves to the search panel itself, never to the start
  combobox: focusing that input opens its listbox (onFocus), which would
  leave the user inside an open dropdown after a removal.
  Both curation paths (recents and saved trips) move UI state only after
  storage accepts the write; a blocked write (quota/denied) keeps the chip
  and announces that the browser blocked storage.
- **Print is light-on-white.** Ink economy beats brand fidelity in a
  different medium; the map is dropped (tiled map is not paper content),
  controls/preferences/hints are hidden, cards avoid page breaks.
- **Location snap radius is 500 m (inclusive).** ~6-7 minutes of walking,
  a usual "walk to the stop" tolerance, and small enough that a snap
  never teleports a commuter across a river or expressway. The radius
  compares the same whole-metre distance the copy prints, so "500 m away"
  always snaps and a miss starts at 501 m. Beyond it the app names the
  true nearest stop and its true distance and fills nothing.
- **The filled field is the start when empty, else the destination.**
  One request fills one endpoint; it never overwrites both.
- **No fabricated fixes.** `getCurrentPosition` only returns the
  platform fix, validates it (finite, in range) and maps failures to
  denied / unavailable / timeout / unsupported with distinct copy; its
  own watchdog settles even if a provider never calls back.
- **Node ranking tiers: exact > prefix > word-start > substring, tiebreak
  = dataset order.** The dataset is curated geographically; alphabetical
  order would reshuffle familiar stops for no gain. Matching is
  case-insensitive and diacritic-insensitive (NFD + combining-mark
  strip); unknown characters are kept, not dropped.
- **One clipboard helper.** The share-link copy and the itinerary copy
  share `utils/clipboard.js` (async Clipboard API, then the textarea +
  execCommand fallback).
- **No route-result change.** Node ranking is dropdown-only; the engine,
  fares and parity goldens are untouched.

### Skipped, with reason

- **Stop aliases / alternate names** (e.g. "Monumento" vs "Monumento
  Terminal"): inventing synonyms or landmarks not present in the dataset
  would fabricate transit facts. Skipped; the diacritic/case matcher and
  ranking improve the real names only.
- **City groupings / regions in search**: no city field exists in
  `routes.json`; deriving one would be unverifiable. Skipped.
- **Schedules / real-time arrivals**: no schedule data in the dataset;
  out of scope and not fakeable. Skipped.
- **Diacritic demo against real data**: `routes.json` has no non-ASCII
  node names (verified), so diacritic equivalence is unit-tested with
  synthetic names and the e2e/screenshot shows the honest empty state for
  an accented query plus the ranking order change. The dataset was not
  edited.
- **Undo snackbar for recents**: larger interaction redesign for one
  destructive action. Native confirm chosen and logged.
- **Static map fallback in print**: a static map would add an asset and
  is not readable at paper scale; the map is hidden instead.
- **Evict-oldest favorite cap**: rejected above; refusal is the logged
  behaviour.

### TDD seams and tests

Pure seams first: favorites add/remove/sanitize/round-trip, itinerary
formatter (verbatim text), geolocation wrapper (injected provider),
haversine/nearest/threshold copy, normalize + rank. Component behaviour
(chips, pressed states, 44 px targets, live announcements, print media,
clipboard payload, geolocation granted/denied/miss, ranked dropdown) is
covered by Playwright with platform-level mocks.

## PR-14 - PWA / offline (2026-12-13)

Branch `slim/pr14-pwa` from `62b04b0`. Nine slices; the decisions below are
recorded as implemented, with the evidence that settled each one.

### Manifest (slice 1)

`public/manifest.webmanifest`, linked from `index.html`:
name, short_name, description, lang `en`, `start_url`/`scope` `/`,
`display: standalone`, `background_color`/`theme_color` `#020617` (the
`--bg-primary` token, no new colour invented), and one icon: the existing
`public/favicon.svg` at `sizes: "any"`, `purpose: "any"`.

- **Maskable skipped, not faked.** The artwork is a 512x512 circle that
  already fills its canvas; a maskable icon needs an inset safe zone, which
  would mean drawing a new padded variant. None was drawn. Consequence:
  Android installs with the `any` icon and may letter-box it instead of
  cropping to the platform shape. Add a padded 512 PNG when real artwork
  exists.
- Validation: the offline e2e spec fetches `/manifest.webmanifest`, asserts
  HTTP 200, asserts the full parsed object (name, display, lang, start_url,
  scope, both colours, icon list), and the worker precaches it so the
  manifest itself works offline.

### Service worker build (slice 2)

Hand-written `src/sw.js`; no workbox, no plugin package, no new dependency.
`vite.config.js` gets a small `service-worker` plugin whose `closeBundle`
writes `dist/sw.js` using `scripts/sw-build.mjs`.

- **Precache list = the emitted directory**, not a prediction: every file the
  build writes at any depth - today `index.html`, `manifest.webmanifest`,
  `favicon.svg`, `robots.txt`, `sitemap.xml` and the four hashed JS/CSS files
  plus `dataset.json` under `assets/` - except `sw.js` itself. Listing every
  entry rather than naming files or filtering extensions means a future
  emitted image or font, or a `public/` subdirectory Vite copies to the dist
  root, is precached instead of silently missing offline. Consequence,
  accepted: editing `robots.txt` or `sitemap.xml` bumps the version and
  evicts the app cache, so a SEO-only edit costs every returning visitor one
  re-download of the shell. Both files are ~80 B and change rarely; an
  allowlist would reintroduce the "new file ships uncached" hole this exists
  to close, so the list stays complete.
- **First attempt failed, measured.** A `generateBundle` version built the
  list from the rollup bundle and missed the extracted CSS assets (Vite's
  CSS post plugin emits them later in the same phase). The offline reload
  fetched `/index.html` from the worker and then failed both the module
  script and the stylesheet with `net::ERR_FAILED` (precache held the
  previous build's CSS name). `closeBundle` + reading the written files
  fixed it; the offline spec asserts the cached paths include
  `/assets/index-*.js`, `/assets/index-*.css` and `/assets/RouteMap-*.js`.
- **Version = content hash.** SHA-256 over the worker source, then the
  emitted bytes of every precached file framed by its path and length, then
  the precache list; truncated to 12 hex, injected as `const VERSION`. A
  dataset-only or manifest-only change keeps its filename but still bumps the
  version, so the cache can never be stale under an unchanged name.
  - Framing matters, and was a bug here before review found it: hashing the
    raw bytes with no separators lets a change that moves bytes across a file
    boundary hash identically (`"abc"` + `"def"` vs `"abcdef"` + `""`), which
    keeps the previous cache name and serves stale content forever. Path and
    length per file is the fix (`sw-build-task14.test.js` pins it).
  - The worker source is in the hash too, so editing `src/sw.js` without
    touching `dist` still produces a new version instead of reusing a cache
    name over changed worker bytes.
  - Paths sort by codepoint, not `localeCompare`: the default locale would
    let two machines derive two versions from identical bytes, and every
    deploy would evict every user's cache.
  - Covered by `src/utils/__tests__/sw-build-task14.test.js` (deterministic,
    bumps on content, rename, boundary move, worker-source change and new
    asset; no placeholder left; non-root base) and cross-checked in e2e: the
    cache contents must equal the `PRECACHE` array of the `sw.js` the preview
    actually serves, and the cache key must equal `saan-punta-<VERSION>`.
- **Navigation falls back on a failed status too**, not only on a thrown
  fetch: a 5xx or a captive-portal page would otherwise replace a working
  cached app with an error page.
- **Hand-written over a plugin** because the worker is ~150 lines (101 of
  code) with four policies; workbox's precache manifest plugins would add a
  dependency to express the same rules, and this project keeps runtime deps
  at 3.
- `src/sw.js` is excluded from `tsc` (it runs in `ServiceWorkerGlobalScope`,
  which the DOM lib does not model: `install`/`activate`/`fetch` are not
  window events). The guard test in `type-escapes-task14.test.js` parses
  `tsconfig.json` as strict JSON, so the exclusion line stays
  machine-parseable - a JSON comment broke that test once and was removed.

### Cache policy (slices 2-3)

| What | How | Lifetime |
| --- | --- | --- |
| `/index.html` (shell) | precached at install; navigations are network-first with this as fallback | replaced only by the next version's `activate` |
| `manifest.webmanifest`, `favicon.svg` | precached, served cache-first | same |
| hashed `assets/*.js`, `*.css` (4 files) | precached, served cache-first | same |
| `assets/dataset.json` | precached, then network-first with cache fallback | refreshed in place on every online load that returns `content-type: json`; copy survives offline |
| OSRM geometry | **not** in the worker; the app's existing trace cache (200 entries / 262,144 B, localStorage, schema-invalidated) stays the single cache | existing policy |
| map tiles | **not** intercepted; network only | none |

- **OSRM is not cached twice.** The app already stores road geometry across
  reloads with explicit caps and invalidation (`src/utils/trace-cache.js`).
  An SW layer would duplicate that store with a second, different eviction
  rule, and - measured while wiring this - SW-initiated fetches are invisible
  to Playwright's `page.route`, so an SW OSRM cache would let the e2e
  network lockdown miss a live external call. Offline behaviour is therefore
  the shipped one: recompute locally, and where geometry is absent draw the
  straight-line fallback with the map notice.
- **Tiles are network-only.** Caching tiles means unbounded volume with no
  quota control, and stale tiles are worse than the existing "Some map tiles
  failed to load." notice.
- **Navigation success is not written back into the cache.** Caching the
  network's HTML under an old worker would pair new HTML with assets that
  worker never precached; the precached shell is the only shell for that
  version.
- **Cache lookups go by URL string, not by the request object** (documented
  at `cachedFirst`). The preview server sends `Vary: Origin`; `cache.addAll`
  stores entries without an `Origin` header while module-script and
  stylesheet requests carry one, so request-object matching missed and the
  offline reload failed with `net::ERR_FAILED`. Matching `request.url` is
  the fix and works with or without the header.

### Update strategy (slice 5)

**No `skipWaiting`, no `clients.claim`.** A new worker installs and
precaches the complete next version, then waits until no page from the old
version is open; `activate` deletes every other `saan-punta-*` cache.

- Rationale: this is a single-page app with in-memory route and map state.
  Immediate takeover can pair an old document with new chunks or delete a
  cache a live page is still reading. Waiting costs one extra visit and no
  UI at all - no "update available" chip, no CSS budget, no reload the user
  did not ask for.
- Honest limit: the transition cannot be forced from an e2e run without
  serving a second worker file (page-level routing does not intercept the
  worker script fetch). Coverage is the version-derivation unit spec, the
  e2e cache-contents/`PRECACHE` cross-check against the served `sw.js`, the
  install/activate unit spec (`sw-runtime-task14.test.js`, which loads the
  real worker source and proves `activate` deletes `saan-punta-old` while
  keeping its own cache), and the install/activate code being the standard
  cache-version swap. Manual check: two sequential `npm run build` runs
  produce different `VERSION` constants (unit-tested) and the old cache is
  deleted on the first visit after the old tab closes.

### Registration (slice 6)

`src/main.jsx`: register `${BASE_URL}sw.js` on `window.load` only when
`import.meta.env.PROD && 'serviceWorker' in navigator`; failures are
swallowed (offline support is optional, the app is not). Dev unregisters any
registration on the origin, defensively: dev (:5173) and preview (:4173) are
different origins, so this only matters when a production worker was ever
served on the dev origin (a preview started on the dev port, a previous
local experiment) - then a cached shell would mask every edit. Both paths
swallow failures with an empty catch, so production never logs and dev does
not either; no logger call is involved.

### Offline banner (slice 4)

`src/components/OfflineBanner.jsx`, rendered between the header and the
dashboard: a status strip with an inline `Offline` chip and one sentence -
"Search, fares and saved trips still work. Road routing and map tiles need
a connection." Wording stays inside what `navigator.onLine` actually
reports (no network interface) and names both the working and the degraded
parts instead of a generic "you are offline".

- `role="status" aria-live="polite"`; the region stays mounted with empty
  content online, so text changes are announced. It clears on the `online`
  event, and the now-hidden region carries "Back online. Road routing and
  map tiles are available again." for six seconds so a screen-reader user is
  told the connection returned (the disappearing strip cannot say that).
- **Content present at insertion is not announced**, so the first commit
  renders the region empty and a mount effect fills it one commit later. A
  cold offline load is exactly the case that would otherwise be silent: the
  strip's text is already known at first render, and if the dataset then
  fails to load, `searchAvailable` never flips, so no later mutation occurs
  and a screen-reader user hears nothing at all - in the one state the banner
  exists for.
- The search clause is gated on `searchAvailable` (App passes
  `dataset !== null`), so the strip never claims search works directly above
  the app's own "Couldn't load route data" alert. On an offline reload the
  strip therefore mounts while the cached dataset is still loading, then
  completes - a second real region update.
- Complements, not duplicates, the PR-09 map notice: the banner is global
  and about capability, the map notice lives inside the map, fires only
  after tiles/OSRM actually failed, and names the straight-line fallback.
  The two do not share a sentence.
- No animation, so reduced motion needs no override. Hidden in print
  (`print.css`).
- The strip is in flow, so its mount/unmount resizes the map panel. Leaflet
  only re-reads its size on window resize, so `LeafletMap` now observes its
  own container (`ResizeObserver` -> `invalidateSize({ pan: false })`);
  without it the band Leaflet gained or lost stayed blank until a pan/zoom.
- Contrast on the strip as it composites over the page gradient: chip
  `#f59e0b` 7.2-8.1:1, body `--text-primary` 14.9-16.7:1 (review-measured
  range; earlier comment claimed 8.4/17 and was corrected).
- CSS: 13,067 B -> 13,154 B of the 15,360 B hard gate (banner + chip).
- `<meta name="theme-color" content="#020617">` added in `index.html`
  alongside the manifest link: Safari ignores the manifest and would
  otherwise paint a white URL bar over the dark shell.

### Tests (slice 7)

`e2e/offline.spec.js` holds two tests. The first (43 assertions) proves the
production build really runs from the worker: manifest 200 + full parse;
worker active in scope `/`; exactly one cache, and its contents equal the
`PRECACHE` array of the `sw.js` the preview serves; the cached shell is
stamped in the cache, then storage is cleared and the offline reload is
asserted `fromServiceWorker()` true *with the stamp present*, so the reload
came from that cache and not from a still-reachable server; the strip is
visible with its copy while the dataset loads; a cold A->B search computes
locally (₱36.49 top fare); the map notice reports road routing unavailable
and the straight-line fallback while tiles fail; back online clears the
strip and attaches the "Back online." announcement; no page errors; no
unmocked external request.

The second test (10 assertions) proves the OSRM decision empirically: it
warms the trace cache with one online OSRM pass, waits for the debounced
cache writes to settle, keeps the geometry but drops the saved search, then
reloads offline and repeats the search. The map must still report the failed
tiles but *not* "Road routing unavailable", and the cached entry count must
be unchanged - road geometry was reused, nothing was refetched or lost.

The external hosts are still fulfilled by the shared lockdown, so
`osrmFail`/`tileFail` are flipped at the offline step to stand in for
"unreachable" (same mechanism as `map-interactions.spec.js`).
Full suite is 62 tests and stays green with the worker registered.

Unit coverage for the worker itself: `sw-build-task14.test.js` (version
derivation: content, rename, cross-file boundary, worker source, new asset,
non-root base) and `sw-runtime-task14.test.js`, which loads the *built*
worker source into a stubbed scope and executes the branches the e2e never
reaches - a 5xx navigation falling back to the cached shell, an HTML error
page not replacing the cached dataset, `activate` deleting the old cache and
keeping its own, and non-GET/cross-origin/unlisted requests left untouched.

### Backend spike (slice 9, no code)

If this product had a backend, offline mode would need:

1. **A routing service** (OSRM/GraphHopper/Valhalla on a Philippines graph)
   with a versioned graph, a latency/SLA target and an update cadence.
2. **An authoritative fare API** - the LTFRB matrix with effective dates,
   served versioned, plus an admin surface for corrections. Today the fare
   matrix is code and data in the repo.
3. **Accounts and auth** for saved trips that follow a commuter across
   devices (email/OAuth, session handling, sync and conflict resolution),
   which also means storing personal trip history.
4. **A tile agreement or self-hosted tiles**, since public OSM tile usage
   has no volume guarantee, plus secrets management, rate limiting,
   monitoring and a monthly bill.

It is out of scope on purpose: the assignment forbids secrets, accounts and
paid services; the parity goldens compare the local engine against frozen
fixtures and must stay byte-frozen, while a remote router changes results
whenever its graph updates; and a fare API would put a network dependency in
front of the one thing that must work offline. Nothing was added - zero
code, zero services, zero keys.

### Review wave (PR-14)

Two axes ran in parallel subagents (Spec; tests/service-worker), both on the
session model, then sol-loop on the review fixes.

- **Spec axis: APPROVE-WITH-NITS, no blockers.** Every one of the nine scope
  items present. Its real output was stale prose: the precache list omitted
  `robots.txt`/`sitemap.xml`, the seed description named "four unhashed
  files", the test counts said one test / 61 in the suite, the worker was
  "~120 lines", and README framed the dev unregister as cleaning up a
  preview (different origins - it is defensive). All corrected above.
- **Tests/service-worker axis: APPROVE-WITH-NITS, no blockers.** Found
  defects the Spec axis could not see, and proved them with node one-liners
  against the real module:
  - the version seed concatenated raw bytes with no framing, so
    `"abc"+"def"` and `"abcdef"+""` hashed identically - a real content
    change could reuse the previous cache name;
  - `public/` subdirectories copied to the dist root were neither precached
    nor hashed (today's `public/` is flat, so latent);
  - `localeCompare` with no locale made version derivation depend on the
    host's ICU, so two machines could disagree on identical bytes;
  - a cold offline load announced nothing (content present at insertion);
  - the e2e trace-count baseline was read before the 300 ms debounce
    settled.
- **sol-loop round 1 (inline-capable reviewer, session model): APPROVE**,
  nine findings, two `should`:
  - `requestAnimationFrame` is paused in a hidden tab, so an offline load in
    a background tab showed a visible strip with no text and announced
    nothing until focus. Now a zero-delay timeout.
  - `registerServiceWorker` assumed a container; on an origin without
    `navigator.serviceWorker` the call threw synchronously inside the load
    handler, where the empty catch could not see it. Returns early now, and
    registers immediately when the module runs after `readyState ===
    'complete'` (no load event left to wait for).
  - Nits fixed: `base`/`datasetUrl` are filled into the worker so they are in
    the version hash; the precache placeholder is replaced with a function
    (a replacement string would let `$&` in a shipped path corrupt the
    emitted tokens); e2e test 2 now waits for the drawing, asserts the whole
    notice text, polls the trace count, and compares per-host OSRM/tile
    counters (non-enumerable, so no existing spec's `toEqual` changes).
- **Declined nit, with reason:** matching a query-bearing URL against the
  precache (`PRECACHE.includes(url.pathname)` drops the query). Every built
  reference is emitted query-free - verified in `dist/index.html`:
  `/assets/index-*.js`, `/assets/index-*.css`, no `?v=`. A query-tolerant
  match would accept any `?v=` variant of a precached asset, a
  cache-poisoning surface for a request this app never makes. Follow-up if
  campaign-tagged asset URLs ever appear.
- **Round 2: APPROVE on the fix commit**, verified inline: two consecutive
  `npm run build` runs produce the same `VERSION` (determinism), the emitted
  `PRECACHE` equals the dist listing exactly (10/10, `sw.js` excluded,
  codepoint-sorted, no placeholders), and the S9 decline is supported by the
  emitted HTML above.
- **Process note:** the first reviewer dispatch died
  (`Invalid openkodo/chat-completions stream event`) and the plan's in-flight
  limit fired twice during this PR; the review was completed in-context
  instead. Nothing about the verdict depends on it - every claim above is
  backed by a command output or a file line.

### Deliberately skipped

- Maskable icon (would require new artwork) - see above.
- `skipWaiting`/"update available" prompt - waiting activates on the next
  visit with no UI.
- SW caches for OSRM or tiles - duplicate eviction, lockdown blind spot,
  unbounded tile volume.
- Workbox or a precache plugin - a dependency for ~150 lines already
  written.
- Root-file allowlist for the precache (only shell/manifest/favicon) -
  `robots.txt` and `sitemap.xml` are precached instead, and a SEO-only edit
  costs returning visitors one shell re-download. Re-adding an allowlist
  would let a future `public/` file ship uncached, which is the worse
  failure.
- True worker-version transition in e2e - not reachable without serving a
  second worker script; covered by unit spec + cache cross-check.
- No new runtime or dev dependency was added; npm scripts and CI are
  unchanged.

## PR-15 - Closeout: tests, docs, hard gates (2026-12-28)

The final PR of the run. It changes documentation, test filenames, test
coverage and the bundle-gate policy - and nothing else. `src/data/routes.json`,
the parity goldens, engine code and fare code are untouched (proved in
slice 11).

### Slice 1-2 - test names and e2e gaps

**Every `*-taskN.test.js` is gone: 32 files renamed, not the 13 the
assignment listed.** The glob matches 32 (`Get-ChildItem -Filter '*task*.test.js'`
under `src/utils/__tests__` returns 32). A rule that leaves 19 of them behind
is not the rule, so all 32 were renamed:

| Old | New |
| --- | --- |
| `profiles-task1` | `routing-profiles` |
| `persistence-caps-task1` | `persistence-caps` |
| `route-url-caps-task2` | `route-url-caps` |
| `constraints-task3` | `budget-ceilings` |
| `caps-input-task3` | `cap-input-validation` |
| `k-shortest-k-task4` | `k-shortest-explicit-k` |
| `empty-state-task4` | `caps-empty-state-copy` |
| `astar-task5` | `astar-contract` |
| `route-url-prefs-task5` | `route-url-fare-preferences` |
| `dataset-expansion-task6` | `dataset-edsa-corridor` |
| `route-url-matrix-task6` | `route-url-matrix` |
| `directionality-task7` | `one-way-legs` |
| `route-url-selection-task7` | `route-url-route-selection` |
| `rail-completion-task8` | `rail-network-completion` |
| `engine-excluded-modes-task8` | `engine-excluded-modes` |
| `persistence-task9` | `persistence-schema` |
| `persistence-modes-task9` | `persistence-excluded-modes` |
| `route-url-modes-task9` | `route-url-excluded-modes` |
| `route-url-task10` | `route-url-encoding` |
| `recent-searches-task11` | `recent-searches-list` |
| `route-badges-task12` | `route-badge-totals` |
| `favorites-task13` | `saved-trips` |
| `geolocation-task13` | `geolocation-wrapper` |
| `itinerary-task13` | `itinerary-formatting` |
| `nearest-node-task13` | `nearest-stop-snapping` |
| `node-search-task13` | `node-search-ranking` |
| `offline-banner-task14` | `offline-banner-copy` |
| `service-worker-task14` | `service-worker-registration` |
| `sw-build-task14` | `service-worker-build` |
| `sw-runtime-task14` | `service-worker-runtime` |
| `type-escapes-task14` | `type-escape-guard` |
| `dataset-coverage-task15` | `dataset-leg-coverage` |

**Assertions are provably untouched.** `git diff -M` on the rename commit
shows 32 files changed, **0 insertions, 0 deletions** for 28 of them. Four
files changed exactly one line each, and those four lines are `describe()`
titles that named the historical task:

- `describe('profile definitions (Task 1)')` -> `('profile definitions')`
- `describe('Task 6 dataset expansion (41->44 nodes, 316->336 legs)')` ->
  `('EDSA corridor expansion')` (that title was also the last stale 41/316
  in the repo)
- `describe('Task 8 rail completion counts')` -> `('rail network completion counts')`
- `describe('dataset coverage (Task 15)')` -> `('dataset coverage')`

No `it()` title changed, no assertion changed, no test added or removed. The
suite is **44 files / 569 tests before and after**.

**Three e2e gaps, each a named missing assertion - not filler.**

| Gap | Why nothing covered it | New spec |
| --- | --- | --- |
| The swap button | Every prior spec touched `.swap-btn` only to measure its 44 px target or its reduced-motion transition. Nothing proved it swaps anything. | `e2e/swap.spec.js` |
| Fare-class pricing | `full-share.spec.js` asserted the URL param and the pressed state of tricycle/bus/train, so a UI that wrote the param and ignored it would have passed. | `e2e/fare-preferences.spec.js` |
| Dataset load failure | App's `datasetError` branch (the only recovery affordance in the app) had no end-to-end coverage at all. | `e2e/dataset-failure.spec.js` |

The swap spec asserts both inputs trade values, the URL follows, the search
re-runs and a reload restores the swapped pair. The fare-preference spec pins
the top-card fare on **both sides** of each toggle - tricycle shared 36.00 ->
special 29.00 on `plv->novaliches_term`, bus aircon 36.49 -> ordinary 33.25 on
`plv->sm_north`, train SVC 38.00 -> SJT 28.00 on `shaw_blvd->buendia_mrt`, and
the discount toggle 36.49 -> 29.19 - plus the URL write and the param removal
when a default is restored. The dataset spec fulfils a 503 once, asserts the
alert (search surface absent, no offline claim), clicks "Reload page" and
proves a working, priced search comes back.

**Coverage matrix (surface x spec), with the additions marked:**

| Surface | Specs |
| --- | --- |
| Search journey, result rendering | `journey` |
| Share links, deep-link restore | `share-link`, `full-share` |
| Swap endpoints | **`swap` (new)** |
| Caps + mode + selection + full-share | `caps`, `mode-exclusions`, `route-selection`, `full-share` |
| Favorites / recents / itinerary / geo / print | `missed-features`, `recent-searches` |
| Keyboard journey, focus, targets | `keyboard-journey` |
| Map, tiles/OSRM notices, disclaimer, dropdown | `map-interactions` |
| Badges | `collapsed-badges` |
| Fare-class pricing | **`fare-preferences` (new)** |
| Dataset failure + recovery | **`dataset-failure` (new)** |
| Offline PWA | `offline` |

e2e: **62 -> 68 tests**, 12 -> 15 files. Full suite green locally and in CI.

### Slice 3-4 - README and TESTING rewritten to the code

Both documents were rewritten after reading the code, not the previous docs.
Corrections worth naming because the old text was wrong:

- Seven routing profiles, not five (the old TESTING.md said five while
  `PROFILES` had seven since PR-12).
- The README had no bus row in the fare table and no train clamp values; both
  are now read from `FARE_RULES` in `src/utils/fares.js`.
- The parity harness is **36 configs / 110,880 comparisons** (default 1 +
  profiles 14 + fareprefs 16 + caps 5), not the 31/95,480 the old TESTING.md
  claimed - the caps group landed in PR-12 and the doc was never updated.
- Lint is **zero warnings**, not the "5 pre-existing" the old files claimed.
- Unit suite is **569 tests**, not 291.
- The command table matches `package.json` exactly.
- Every `*-taskN.test.js` reference inside both docs (and inside
  `src/sw.js`'s comment) now names the renamed file.

### Slice 5 - the budget decision (§6)

**Decision: CSS stays a hard fail; JS keeps a documented waiver, made
explicit and enforced.**

Per-chunk numbers, measured by `scripts/check-bundle-size.mjs` (Node zlib
`gzipSync`, default level):

| Asset | Raw | Gzip |
| --- | ---: | ---: |
| `index-*.js` (initial) | 292,029 | **89,883** |
| `RouteMap-*.js` (lazy) | 160,429 | **47,711** |
| **JS total** | **452,458** | **137,594** |
| `index-*.css` | 34,698 | 6,783 |
| `RouteMap-*.css` | 15,095 | 6,371 |
| **CSS total** | **49,793** | **13,154** |
| `dataset.json` (separately fetched) | 46,817 | 8,492 |

Arithmetic: 137,594 - 102,400 = **35,194 B over**. Initial chunk: 102,400 -
89,883 = **12,517 B under**. Leaflet alone is 42,706 B gzip = **89.5 %** of
the lazy chunk.

Ladder rungs, in the order attempted, with measured savings:

| Rung | Change | Saving | Status |
| --- | --- | ---: | --- |
| 1 | `react-leaflet` -> direct Leaflet wrapper | -1,354 B | done (PR-08) |
| 2 | `lucide-react` -> inline SVGs from its own icon data | -1,945 B | done (PR-08) |
| 3 | lazy `DisclaimerModal` | <= -4,828 B | declined (auto-opens as the compliance modal) |
| 4 | lazy `SearchableDropdown` | <= -4,332 B | declined (primary input control) |
| 5 | remove Leaflet | -42,706 B | out of scope (that is the map) |

Rungs 3 and 4 are **upper bounds** (each was probed with React external, so
the real saving is smaller because shared deps stay in the index chunk).
Applying both bounds to today's total leaves 128,434 B - still 26,034 B over.
**Rung 5 is the only rung whose arithmetic closes the budget, and it does so
by deleting a shipped feature.** No rung is left unexplored; the floor is
structural.

What changed in the script, so the waiver is defensible rather than a shrug:

- The header now states the final decision, the per-chunk numbers, Leaflet's
  share of the lazy chunk, and the whole ladder table above, in the file
  next to the constant.
- **A new `INITIAL_CHUNK_HARD_FAIL`: the claim that carries the waiver ("the
  index chunk alone is under budget") is now itself a hard failure.** Proved
  by injecting a 200,083 B incompressible `index-*.js` into `dist/assets` -
  the gate exited 1 naming that chunk - then removing it.
- The verdict prints the per-chunk breakdown and the initial-chunk number
  beside the total instead of a generic overage line.
- CSS hard fail untouched, dataset-asset check untouched, no extension
  renamed, no bytes hidden.

### Slice 6 - branch protection re-attempted

`gh api repos/not-wowmagic/Saan-Punta/branches/main/protection` -> required
status checks `quality`, `build`, `e2e`, `strict: true`. Nothing had drifted.
The PUT was still re-issued once as instructed; it returned the same three
contexts with `strict: true`, `allow_force_pushes: false`,
`allow_deletions: false`. Verbatim result:

```
{"contexts":["quality","build","e2e"],"deletions":false,"forcePush":false,"strict":true}
```

### Slice 7 - final bench vs the PR-01 baseline

`npm run bench:routing`, two full runs back to back (medians move with machine
load, so the table quotes both and the comparison uses the **worse** of the
two - the honest direction). `scripts/check-bench-regression.mjs` output:

```
No benchmark median regressed >20% vs PR-01 baseline (11 compared).
```

| Benchmark | Baseline | Run 1 | Run 2 | Worst | Delta |
| --- | ---: | ---: | ---: | ---: | ---: |
| real dataset: legacy bounded DFS | 232.372 | 150.077 | 87.731 | 150.077 | -35.4% |
| real dataset: dijkstra single best | 0.267 | 0.060 | 0.059 | 0.060 | -77.7% |
| real dataset: astar (recommended, h>0) | 1.578 | 0.433 | 0.421 | 0.433 | -72.5% |
| real dataset: astar (omitted profile, h=0) | 0.227 | 0.064 | 0.064 | 0.064 | -71.6% |
| 15x15 near: legacy DFS | 0.214 | 0.109 | 0.165 | 0.165 | -22.7% |
| 15x15 near: dijkstra | 0.041 | 0.015 | 0.023 | 0.023 | -43.4% |
| 15x15 deep: legacy DFS | 0.136 | 0.074 | 0.072 | 0.074 | -45.5% |
| 15x15 deep: dijkstra | 1.025 | 0.294 | 0.329 | 0.329 | -67.9% |
| 40x40 (1600 nodes): dijkstra | 7.418 | 3.472 | 4.369 | 4.369 | -41.1% |
| 40x40: astar (h=0) | 10.018 | 3.496 | 4.947 | 4.947 | -50.6% |
| 40x40: astar (recommended, h=0) | 15.789 | 7.033 | 7.305 | 7.305 | -53.7% |
| real dataset: dijkstra constrained | (new) | 0.746 | 0.657 | 0.746 | new |
| real dataset: yen k=5 | (new) | 5.402 | 5.773 | 5.773 | new |
| real dataset: yen k=15, coords threaded | (new) | 62.122 | 48.265 | 62.122 | new |

Three benchmarks are new because their code did not exist at baseline
(constrained search is PR-06's unified loop; the two Yen benches are PR-07's
honest alternative measurement).

**Honesty about the deltas.** These are not all attributable to the PRs. The
baseline was measured on 2026-12-13 on the same machine and Node version, but
the biggest apparent win - legacy DFS 232 ms -> 87-150 ms - is test-only code
that no PR touched, so that spread is machine/thermal noise, not a
regression or an improvement. The reliable signal is the direction: nothing
regressed >20%, and the real engine improvements that did land are structural
and separately evidenced - PR-05's fare cache (numeric-only `calcLegFareAmount`,
one fare computation per leg instead of two plus display formatting per
relaxation) and PR-07's Yen rewrite (ban-set spurs instead of a graph clone per
spur, cached prefixes, candidate heap). The dijkstra single-best median
(0.267 -> 0.060 ms) is consistent with PR-05 on the hot path.

### Slice 8 - final screenshot set

16 assets under `.github/pr-assets/pr15-*`: home, searched route with map
trace, preferences with a fare + walk cap and Taxi excluded, location dropdown
with a query, disclaimer modal, route cards with the selected card expanded,
the offline strip after a real offline reload, and the print layout (full
page). Both 1440x900 and 390x844. Captured from the production build with the
shared e2e network lockdown, so tiles and OSRM are mocked identically to CI and
no live API is touched. The capture harness was a temporary spec and is
deleted; the committed PNGs are the only product.

### Slice 9 - baseline archived

`BASELINE.md` -> `docs/BASELINE.md` (git mv, evidence intact). The title and a
leading block now mark it **archived/historical**, pin it to commit `7b530c5`
on 2026-12-13, and point at this section for the final numbers. No figure was
edited. References updated in `scripts/check-bench-regression.mjs` and the PR
template.

### Totals

| Metric | Baseline (PR-01) | Final (PR-15) |
| --- | ---: | ---: |
| Unit test files / tests | 23 / 291 | 44 / 569 |
| Parity configs / comparisons | 31 / 95,480 | 36 / 110,880 |
| e2e tests / files | 15 / 4 | 68 / 15 |
| Lint warnings | 5 | 0 |
| JS gzip total | 146,326 B | 137,594 B (waiver) |
| Initial JS chunk gzip | 93,436 B | 89,883 B (hard fail, PASS) |
| CSS gzip total | 11,042 B | 13,154 B (hard fail, PASS) |
| Dataset asset gzip | in bundle | 8,492 B, separate |

Parity stayed **diff-empty** through every engine PR; the goldens are
byte-frozen and this PR does not touch them.

### Model and process lessons

- **In-flight request limit.** Two sessions were killed mid-work by the
  machine's in-flight cap before this PR. The response here: run sol-loop
  inline in the owning context instead of dispatching it, and allow at most
  one narrow subagent at a time. Every review round in this PR was done
  in-context for that reason.
- **Review in the context that has the evidence.** A reviewer with the diff
  but not the command output re-derives claims; the owner already has the
  measurements. Inline review was faster and better grounded, not just
  cheaper.
- **Test names are documentation.** 32 files named after the ticket that
  requested them aged into noise the moment the tickets stopped existing;
  nothing in the suite said what any of them pinned.
- **A waiver that is not enforced drifts.** The old JS waiver only printed
  a number. Enforcing the initial chunk is what makes "the total is over but
  the first load is not" a claim the build checks instead of a sentence in a
  comment.
- **Docs drift silently and then mislead.** TESTING.md said 31 configs while
  the harness had 36, and 5 lint warnings while lint was clean. Both were
  true once.

### Remaining work

**None known.** Every slice of the assignment is delivered, every gate is
green, and the one deliberately open item is the budget itself:

- **JS total gzip is 35,194 B over the 100 KB budget, under a waiver.** This is
  not "work left undone" - it is a closed decision with arithmetic (slice 5).
  Closing it for real requires removing the Leaflet map or cutting ~35 KB of
  app code; neither is in scope, and the ladder has no unexplored rung.
- No test is skipped, no assertion weakened, no `test.skip`/`describe.skip`
  exists in the suite.
- No runtime dependency was added in this PR. npm only.


## PR-16 - Automatic dataset retry (2026-12-31)

The bug came from the live site, not from the suite: on a production cold
load the compact dataset fetch failed (once in five fresh loads for the
lead), the app went straight to "Couldn't load route data", and the only
recovery on offer was `window.location.reload()` - a full page reload that
throws away the URL, the selections and the scroll position. One attempt, one
terminal state, no way back without losing state.

### Retry schedule: 3 retries at 400 ms / 1.2 s / 3 s

Chosen, then justified by what the failure is:

- 400 ms covers the realistic transient: a dropped keep-alive connection, a
  CDN edge that answered one request with a 5xx, a momentary tunnel.
- Total added wait is 4.6 s. Under the ~5 s point where a visitor starts
  assuming the page is broken, and well inside the e2e suite's 60 s test
  timeout (a spec that has to watch the full budget stay has headroom).
- Three retries is the standard transparent-recovery budget for an idempotent
  GET of a small immutable asset. Past ~4 attempts the success rate for a
  single-host blip stops improving and the spinner just lasts longer.
- The asset is ~47 KB JSON, so retrying is cheap on both ends. That is what
  makes a 3-retry budget defensible here at all.

**Retried:** network errors (fetch rejection), and 408/429/5xx.
**Not retried:** other 4xx (a 404/403 is a deployment or permissions fault;
repeating it only delays the honest error), aborts, and a body that will not
parse or expand (a proxy's HTML error page can arrive as 200 - that is a
failed attempt, but the app must never hydrate it).

**Stop conditions:** the component unmounts (AbortController aborts the
attempt in flight, the backoff sleep is abandoned, and an aborted result
never paints an error state); the input that drives the effect changes (the
effect re-runs, aborting the old attempt - today the only input is the mount
itself plus the manual retry id); a non-retryable status arrives; the budget
is spent.

### Offline: spend no retry, but still make the first attempt

The first version of this PR skipped the fetch entirely when
`navigator.onLine` was false. The existing offline e2e caught it immediately
(`offline.spec.js`, both tests): the service worker answers the dataset from
its precache while offline (PR-14), so `onLine === false` does **not** mean
the request must fail, and skipping it broke the offline startup that already
worked. Corrected rule:

- attempt 1 always runs, cache or not;
- every **retry** at a dead interface waits for the `online` event instead of
  a timer, inside the same bounded budget, cleaned up on unmount;
- if the connection drops during a backoff, the policy re-notifies with a
  null delay and the card switches to "Offline - waiting to reconnect" rather
  than claiming a timer retry it is not doing.

The service worker was not touched. No second copy of the dataset is fetched.

### Honest UI: two distinct states, no invented progress

- **Retrying:** "Connection trouble - retrying..." + "The transit network did
  not respond. Trying again automatically." Offline: "Offline - waiting to
  reconnect".
- **Gave up:** the existing wording, unchanged, plus "Try again" (in place)
  beside the kept "Reload page" (hard fallback).
- No retry count is ever shown. The app cannot know it: a retry is skipped
  while offline and abandoned on unmount, so "attempt 2 of 4" would be a fib.
  The e2e spec asserts the copy contains no `attempt N of M`.
- State changes go to a second polite live region (`#dataset-status-live`);
  the give-up card keeps its `role="alert"` and announces itself, so the live
  region deliberately stays empty there (two announcements is noise).
- A border spinner carries the busy states. It is killed by the global
  `prefers-reduced-motion` rule in `index.css` like every other animation,
  and the copy alone still distinguishes the states without it.

### Recovery in place

"Try again" bumps a `loadAttemptId` state that is a dependency of the load
effect. The effect is otherwise unchanged, so recovery re-runs the **exact**
first-load path: URL deep-link precedence, persisted preferences, recents,
favorites, a pending route signature - applied once. Hydration is claimed by
a ref exactly once, so StrictMode's double effect still cannot apply it twice
and a stale attempt cannot win after a newer one. Nothing navigates, so the
URL, history and scroll position survive; the e2e asserts this with a stamp
on `window` that a real navigation would destroy.

### TDD evidence

The retry e2e spec was written and run against the unfixed build (`main`,
`cd1a87c`) before the app was touched: all four tests failed. The first one -
one intercepted 503, then recovery - failed at
`expect(page.locator('#start-node-select')).toBeVisible()` with the element
never appearing: the app sat in the terminal error card forever, and the
request count showed exactly one dataset request. That is the live bug
reproduced locally, and it is what the new spec turns green.

`dataset-failure.spec.js` had to be re-based, and this is recorded rather than
quietly edited: its setup failed the dataset **once** and expected the alert.
After this PR a single failure is a recovered load, so the spec now fails
every request until the reload is requested and asserts the alert is reached
by *spending the budget* (exactly 4 requests) - a stronger claim than before.
Nothing it asserted was dropped.

### Measured numbers

| Metric | main (cd1a87c) | this PR | Gate |
| --- | ---: | ---: | --- |
| Initial JS chunk gzip | 89,883 B | 90,970 B | 102,400 B hard (PASS, -11,430) |
| CSS gzip total | 13,154 B | 13,255 B | 15,360 B hard (PASS, -2,105) |
| JS gzip total | 137,594 B | 138,680 B | 102,400 B, documented waiver |
| Unit tests | 569 | 606 (+37) |  |
| e2e tests | 68 | 74 (+6) |  |

The retry costs +1,087 B in the initial chunk (policy, state machine, copy,
the panels moved into a component, the two extra buttons). It stays 11,430 B
under the hard gate, and the +101 B of CSS stays 2,105 B under.

Frozen surfaces: `src/data/routes.json`, the parity goldens, the parity
harness and the engine are untouched - `git diff main` on all of them is
empty. No test deleted, none weakened. No runtime dependency added.

### Local e2e port

`127.0.0.1:4173` is again held by a foreign process (PID 6512, not this
repo's) and was not killed. Per the PR-04/PR-11/PR-12 precedent, local e2e ran
through a temporary mirror config on an alternate port; it is deleted before
the commit and appears in no commit. CI runs the repo config on the standard
port and is authoritative. One full local run also collided with a second run
on the same alternate port (a fare-preferences reload test failed with a
browser-context ENOENT); it passed on re-run in isolation and in the clean
full run below, so it was harness contention, not the change.

### Gate

`npm run check:full`, all 8 steps PASS: validate 1.4 s, lint 1.2 s, typecheck
1.1 s, unit 25.5 s, parity 49.1 s, build 1.9 s, bundle 0.9 s, e2e 191.5 s
(74 passed). Lint zero. Run through the temporary port mirror; CI re-runs it
on the repo config.

## PR-17: December 2026 fares and date labels

**Sources checked 31 December 2026.** Road: LTFRB fare guides effective
28 September 2026 (rates reported by PTV News, Inquirer, Philstar, Rappler;
25-centavo rounding rule from the guides, verified cell-by-cell against the
printed 4/5/6/7/10 km rows for all four urban road modes). Rail: LRMC fare
matrix page (official SVC and SJT matrix images, effective 2 April 2025);
LRTA Tickets and Fares page (official 2026 discounted 50% SVC and SJT matrix
images, effective 23 March 2026, plus the standard 2023 matrices); DOTr-MRT3
official `discounted-fare-matrix.pdf`; LRMC Single Journey Ticket 50%
Discount Fare Matrix for Students (effective 20 June 2025, official LRMC
image mirrored by Philippine Beaches/Topgear/Spot — P25→P13, P35→P18,
P55→P28, whole-peso half-up); LRMC/LRTA/DOTr/PCO announcements for
the 50% student/senior/PWD rail concession (20 Jun / 16 Jul 2025) and the
23 Mar 2026 across-the-board LRT-2/MRT-3 discount. Motorcycle taxi: 2020
Metro Manila pilot matrix (P50 first 2 km, P10/km to 7 km, P15/km beyond,
1.5x surge cap; Manila Bulletin/GMA/Rappler/DOTr pilot guidelines). Tricycle:
LGU-regulated (RA 7160); Valenzuela Ord. 1334 s. 2026 and Caloocan 2026
ordinance rows remain unverified.

### What changed

- **Road rounding:** `roundToNearest25` (half-up, nearest 25 centavos) now
  applies to PUJ, city bus and taxi after any 20% discount, matching the
  printed guides (e.g. 4 km traditional jeep ₱14.00 / ₱11.25; modern ₱17.00 /
  ₱13.50; ordinary bus 6 km ₱17.50, 7 km ₱20.00, 10 km ₱27.50 / ₱22.00;
  aircon bus 10 km ₱33.00 / ₱26.25). The four constants already matched the
  28 Sep 2026 rates and were unchanged.
- **Regular taxi:** flag-down ₱45 → **₱65** (provisional), ₱13.50/km kept;
  ₱2.00/min travel time is not modelled because legs carry no time component.
  The 20% road concession now applies to taxi too (was frozen as
  never-discounted). Network length is rounded to 25 centavos.
- **Rail station-pair matrices:** added symmetric route+pair lookup tables
  keyed by route_name and unordered dataset node pair, sourced from the
  published matrices. Every one of the 43 train legs resolves via the table
  (test pins all 43 × SVC/SJT × regular/discounted; reversed pair symmetric).
  LRT-1 distance formula did **not** reproduce the matrix for the dataset
  pairs (e.g. Recto–Central dataset 1.8 km → formula 19 vs matrix 18; Vito
  Cruz–Gil Puyat 0.6 km → formula 17 vs matrix 18), so the matrix is used and
  the formula remains only a station-less fallback with corrected clamps
  [17,52] SVC and round-up-to-₱5 [20,55] SJT. LRT-2 and MRT-3 tables hold
  the current 50%-for-all fares (no end date announced, continuing Dec 2026).
- **Rail concessions:** LRT-1 students/seniors/PWD get a separate 50% off
  (was 20% on the distance formula). LRT-1 Single Journey Ticket concessions
  follow the official LRMC discounted matrix: whole-peso half-up rounding
  (P20→P10, P25→P13, P35→P18, P55→P28); the SVC/beep concession stays an exact
  50% (P19→P9.50) because no official LRMC SVC concession matrix could be
  located and beep's FAQ states the 50% is deducted automatically (the
  TrainsPh JSON carries only a −50% modifier, no rounding rule — reviewer
  claim of whole-peso SVC rounding was not reproducible from a primary
  source). LRT-2 and MRT-3 concessions do not stack
  with the across-the-board 50% fare — concession = same half fare. MRT-3
  SVC and SJT are identical (P6/P8/P10/P12/P14 bands); LRT-2 differs
  (e.g. Recto–Cubao ₱11.50 beep / ₱13 SJT; Recto–Antipolo ₱16.50 / ₱18).
  LRT-1 dataset pairs include Monumento–Recto ₱24/₱25 (concession ₱12/₱13),
  Recto–Central ₱18/₱20 (concession ₱9/₱10), Vito Cruz–Gil Puyat ₱18/₱20
  (concession ₱9/₱10). Anchor pairs added for
  tests: LRT-2 Recto–Antipolo; MRT-3 North–Taft ₱14, Cubao–Ayala ₱10,
  Taft–Ayala ₱6. Dataset alias `intramuros` → Central for LRT-1 per leg-81
  note ("Central Terminal (Intramuros)"); `recto` maps to D. Jose on LRT-1
  and Recto on LRT-2; `taft_edsa` maps to EDSA on LRT-1 and Taft Avenue on
  MRT-3; `cubao` maps to Araneta-Cubao/Cubao per line.
- **Motorcycle taxi:** existing range (₱50+₱10/km to ₱80+₱15/km) differed
  from the pilot matrix, so switched to the benchmark: base ₱50 first 2 km +
  ₱10/km to 7 km + ₱15/km beyond, range to 1.5x surge cap, whole pesos
  (3 km: ₱60–₱90; 10 km: ₱145–₱218). Note now says estimate only, not an
  official 2026 rate, actual fare is the in-app quote. Not discounted.
- **Tricycle:** shared/special math unchanged; both notes now
  "LGU-regulated; varies by city/zone — estimate". No official 2026 LGU row
  was verified for Valenzuela or Caloocan.
- **Copy/date labels:** every "March 2026" label replaced. Road "Effective
  28 September 2026" (taxi provisional); rail "as of December 2026"
  (LRT-2/MRT-3 50% since 23 Mar 2026; LRT-1 effective 2 Apr 2025); footer
  "LTFRB road fares effective 28 September 2026; rail fares as of December
  2026". Updated DisclaimerBanner, DisclaimerModal (also tricycle LGU and MC
  taxi wording), index.html noscript, README disclaimer/fare table, TESTING,
  RouteList taxi/MC warnings, RouteSearch discount subtitle/terms
  ("20% off road / 50% off rail", applies to taxis too), and the itinerary
  discount line ("20% road, 50% rail"). RouteSearch subtitle reads
  "Students, Seniors & PWDs: 20% off road, 50% off LRT-1" with terms noting
  LRT-2/MRT-3 are already 50% off for everyone and do not stack.
  `.toggle-switch` got `flex-shrink: 0`
  so the longer discount subtitle cannot squeeze the 44px target at 390px
  (caught by the keyboard-journey target-size e2e).
- **Out of scope/unverified:** routes.json untouched. No TNVS car mode exists
  in the app, so TNVS tiers were not added. Taxi travel-time charge not
  modelled. LRT-1 tables cover the dataset pairs plus alias (not the full
  25-station grid); LRT-2/MRT-3 cover every dataset pair plus anchors.
  Valenzuela/Caloocan tricycle 2026 active rows unverified and left as
  local estimates.

### Tests, e2e and goldens

- `fares.test.js` rewritten for December 2026 (48 tests): printed rounding
  table for PUJ/modern/bus, taxi, rail matrices, all 43 dataset train legs
  (SVC/SJT/regular/discounted/reversed), anchor pairs, concession stacking,
  MC taxi pilot range, tricycle/MC labels.
- Updated expected fares in engine/graph/edge-cost/budget/k-shortest tests
  and e2e (36.49→36.50, discount 29.19→29.00, pinakamadali 34.60→34.50,
  train e2e moved to LRT-2 Recto→Cubao 11.50→13.00 because MRT-3 SVC/SJT are
  now identical, cubao→ayala now MRT-3 leg-100/101). k-shortest explicit-K
  same-band fixture uses 4.1 km (₱14.25 → band 14) to preserve its intent
  under 25c rounding. Legacy-DFS representative parity pair
  sm_fairview→intramuros replaced by sm_fairview→recto because the new cheapest
  route is 7 legs (beyond the legacy depth-5 cap): old leg-67,7,77,78 ₱62.50
  → new leg-289,285,189,96,89,75,78 ₱59.75. `dataset-leg-coverage`
  allowlist updated from 16 to 21 legs (newly uncovered modern jeepneys
  dominated by same-segment traditional legs: 43, 70, 109, 229, 287).
- **Parity goldens regenerated deliberately** (`UPDATE_PARITY=1`) for all 36
  fixtures: 110,880 pair entries total, 98,031 changed. Route identity
  (`legIds`) changed on 54,572 entries (expected from lower rail fares and
  25c rounding; where legIds are unchanged, distance/ETA/walk/transfer fields
  have 0 diffs); fare fields changed on 97,968. Default config: 2,632 / 3,080
  entries changed, 1,716 ranking changes. Fixed-ceiling configs gained
  reachable pairs as fares fell (caps-both +674, caps-fare +750 null →
  reachable); the other 34 fixtures had no reachability changes. Examples:
  anonas→ayala old leg-352^,110,105 → new leg-352^,100,101 (MRT-3);
  cubao→ayala old EDSA Carousel leg-104,105 → MRT-3 leg-100,101 ₱16.
- Unit tests: 47 files, 614 tests (was 606); e2e 74 tests; screenshots
  `pr17-{before,after}-{modal,footer,prefs}-{1440x900,390x844}.png` in
  `.github/pr-assets/`.

## PR-18 — Fare list single scroll region + compact dismissible disclaimer footer (2027-01-01)

Base `a62072c` (PR-17 merged). Branch `fix/pr18-fare-list-footer`.

### Decisions

- **Fare list root cause.** `.sidebar-panel` is a flex column with
  `height:100%; overflow-y:auto`; `.routes-list-container` had
  `flex:1; min-height:15rem; overflow:hidden` and `.routes-cards-stack` had
  `flex:1; min-height:0; overflow-y:auto`. On 1440x900 the sidebar's client
  height is 695px while its content is 978px: the 240px PR-11 floor pushed
  the list container below the panel fold (top 851, panel bottom 808), and
  the stack inside was only 220px tall with 2,020px of cards. Two nested
  scroll regions (sidebar + stack) made wheel/touch/keyboard land in a
  220px peephole clipped by the panel. Measured before: 13 cards, stack
  `overflow-y:auto`, `scrollHeight 2020`, `clientHeight 220`, last card at
  y 2775 (far outside the 900px viewport); after: sidebar is the single
  scroller (`scrollHeight 2778`, `clientHeight 703`), stack `overflow-y:
  visible`, list `flex:1 0 auto`, last card fully reachable and clickable.
- **Fix.** `.routes-list-container` is `flex: 1 0 auto` (no shrink, natural
  content height) with the 240px `min-height` floor kept as the PR-11
  collapse guard; `.routes-cards-stack` drops `flex`, `min-height:0`,
  `overflow-y:auto` and padding. The sidebar remains the one scroll region
  on desktop and mobile (its existing `overflow-y:auto` and mobile 60%
  height are unchanged), so the search controls, preferences, and all cards
  scroll as one column. Header/search markup, preferences behavior, map
  panel, and the footer-in-flow layout are untouched. Print already sets
  `.sidebar-panel { overflow: visible }`.
- **Footer compact + dismiss.** `DisclaimerBanner` now renders a compact
  one-line estimate note ("Fares are estimates. Road fares LTFRB 28 Sep
  2026; rail as of Dec 2026."), a 44px X button
  (`#btn-dismiss-disclaimer`, `aria-label="Dismiss fare disclaimer"`,
  global `:focus-visible` ring) and the existing `#btn-reopen-disclaimer`
  (`View Details`). Dismissal writes
  `saan_punta_disclaimer_footer_dismissed = 'true'` through
  `readStorageValue`/`writeStorageValue` (failure-proof: quota/private-mode
  errors are silent and the note still hides for the session; reload
  restores it). After dismissal the footer keeps a compact `Fare info`
  button with the same `#btn-reopen-disclaimer` id opening the full
  disclaimer modal, so the notice is never orphaned; focus moves to it when
  the X unmounts. The modal still holds the full legal text and the
  attribution; print hides the X. The full footnote copy in the modal and
  the date labels are unchanged (PR-17).
- **Tests.** New `e2e/pr18-fare-list-footer.spec.js` (5 tests): one scroll
  region + wheel + keyboard (PageDown + Home/End) reach the last card fully
  visible/clickable at 1440x900 and 390x844; footer compact <=72px, X >=44px
  with 2px focus ring, dismissal persists across reload, View Details opens
  the modal, storage refusal hides for the session and returns on reload.
  All 5 fail on main a62072c before the fix (stack `overflow-y:auto`; no
  dismiss button). No existing test was weakened or deleted; full e2e suite
  now 79 tests in 16 files. Unit suite unchanged (47 files, 614 tests);
  routes.json, fare math, and parity goldens untouched.
- **Review nits (sol-loop R1, no blockers/shoulds).** Cross-tab storage
  event sync is declined: dismissal persists across reloads in the same
  browser profile (single-tab UI preference, like the accepted-modal flag)
  and a storage event listener is not needed for the reported case. Stack
  `padding-right` removal is deliberate: the sidebar owns the scrollbar
  gutter (`padding-right: var(--space-1)` + 8px scrollbar) and the after
  screenshots show comfortable card breathing room. Sidebar comment updated
  to match the single-scroller architecture; the footer spec now asserts
  the View Details -> Fare info label/aria-label swap explicitly.
- **Screenshots.** `.github/pr-assets/pr18-before-{1440x900,390x844}.png`
  (main a62072c, list clipped in the 220px nested stack with the big
  footnote) and `pr18-after-{1440x900,390x844}.png` plus
  `pr18-after-{1440x900,390x844}-dismissed.png` (single scroller, last card
  fully visible, compact footer with X; dismissed state keeps Fare info).


## PR-19 — Static, photo-rich route map (2027-01-01)

Base `5a6f6a3` (PR-18 merged). Branch `feat/pr19-static-photo-map`.
Closes the PR-15 §6 JS-total waiver and the last rung of the bundle-budget
ladder: Leaflet is gone, replaced by a static route map with nearby
Wikimedia Commons photos. User request: "map glow-up with location photos";
accepted trade-off: "no pan/zoom, no map lock, no legend, no interactive leg
tracing" (the only rung left that brings total JS under 100 KiB gzip).

### Decisions

- **Tile provider: OSM standard tiles, not CARTO.** Checked
  `https://carto.com/basemaps` on 2027-01-01: CARTO Basemaps now require an
  API key (`?key=YOUR_KEY`, key requested by e-mail) even for the free tier,
  which violates the no-API-keys constraint. OSM standard tiles
  (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`) are keyless, free and
  allow a handful of tiles per view with visible attribution; chosen, with
  the required "© OpenStreetMap contributors" link
  (`https://www.openstreetmap.org/copyright`, target `_blank`,
  `rel="noopener noreferrer"`). The light OSM tiles are dark-filtered in CSS
  (`invert(1) hue-rotate(180deg) brightness(0.85) contrast(1.05)
  saturate(0.75)`) to sit in the dark-glass palette.
- **Tile usage terms respected.** Fixed 3x3 tile grid (`GRID_COLS=3`,
  `GRID_ROWS=3`, 256px tiles; at most 16 images when mosaic edges cut edge
  tiles) around the route bbox; one request batch per route view, no prefetch,
  no pan/zoom tile churn, URL-keyed React `<img>` elements (browser cache
  friendly). On tile error the whole mosaic unmounts immediately (no further
  requests for that route) and selecting another route retries once.
- **Static map geometry (pure JS).** `src/utils/static-map.js` holds the
  Web Mercator math (`mercatorX/Y`, `computeBounds`), layout
  (`computeStaticMapLayout`: integer zoom fit to the cover-cropped visible
  mosaic area with 8% padding, centered tile-aligned-free origin so the route
  center is always the container center), `buildTileUrl`, `projectPoint`,
  `buildPolylinePath`, `resolveTileMode`, `buildMapNotice`,
  `describeMapLabel`. `RouteMap.jsx` measures its viewport with
  `ResizeObserver` and renders plain `<img>` tiles positioned in CSS pixels
  plus an inline SVG overlay (`viewBox 0 0 width height`) drawing the route
  with mode colors (`MODE_COLORS`), dashed walk legs, a dark casing for
  contrast, and A/B/T SVG pin markers. SVG overlay is vector-crisp at any
  DPR; OSM standard tiles have no @2x variant, and tile-doubling on retina
  was declined deliberately to keep the per-view tile count small.
- **OSRM road geometry kept.** The debounced OSRM fetch, `AbortController`,
  trace cache, straight-line fallback and 350ms debounce are ported unchanged;
  the map traces the actual OSRM path and falls back to straight lines with
  the same honest notice (`Road routing unavailable. Showing straight lines
  between stops.`).
- **Tile/schematic fallback.** First tile `onError` switches the map to
  schematic mode: broken `<img>` elements are removed, a stylized dark SVG/CSS
  grid background renders, and the route overlay still draws from
  coordinates. Short notice: `Map tiles unavailable. Showing a route
  schematic.` Failure is keyed to route identity, so changing route retries
  tiles. Attribution chip is hidden when tiles are hidden (no OSM data shown).
- **Removed by the accepted trade-off (dead code too):** `leaflet` and
  `@types/leaflet` uninstalled (`package.json` + `package-lock.json`, 27 lines
  removed); `src/components/LeafletMap.jsx` deleted; `leaflet/dist/leaflet.css`
  import gone; Leaflet/popup/legend/lock/notice-dismiss CSS deleted from
  `src/styles/map.css` (347 → 246 lines); `Lock`/`Unlock` icon exports removed;
  lock/matchMedia state, popup HTML builders, legend data, lock button,
  dismiss control removed. No pan/zoom, no map lock, no legend, no
  interactive leg tracing.
- **Location photos: Wikimedia Commons geosearch.** `src/utils/commons-photos.js`
  builds `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggscoord=lat|lng&ggsradius=400&ggslimit=8&ggsnamespace=6&prop=coordinates|imageinfo&iiprop=url|extmetadata|mime&iiextmetadatafilter=Artist|LicenseShortName|ObjectName|Credit&iiurlwidth=320&format=json&formatversion=2&origin=*`
  (no key, CORS `origin=*`). Key stops are start, destination and up to two
  transfers (max 4 stops = max 4 API calls); per stop max 2 photos; total max
  6. Filters: actual photographs only (`image/jpeg|png|webp`, not SVG);
  free-license allowlist (CC0/Public domain/PD/CC BY/CC BY-SA/GFDL, rejecting
  NC/ND/non-free/fair use); haversine distance <= 400 m, nearest first;
  requires https thumb + description URLs. Metadata is rendered as text:
  HTML tags stripped/entities decoded from Artist/Credit; no third-party HTML
  injection (`stripHtml`). Every card shows thumbnail (`loading="lazy"`,
  real alt text naming the stop + title), place name, author + license
  attribution, and is a link to the Commons file page (`target="_blank"`
  `rel="noopener noreferrer"`). In-memory cache keyed by stop lat/lng (max 32
  entries) + 450ms debounce + `AbortController` on route change/unmount;
  offline skips fetching; empty/error/offline silently hides the strip (no
  error toast).
- **Map a11y semantics.** `<figure class="map-figure" aria-labelledby="map-caption">`
  with `<figcaption id="map-caption" class="sr-only">` naming start → destination
  (or network overview) and A/B/T marker meaning; SVG is aria-hidden
  (decorative beside the named figure); tiles `alt=""`; photo strip is an
  `<aside aria-labelledby>`; attribution link is a real link (only focusable
  element in the map) — no focusable dead controls, no keyboard traps.
  Contrast (token hex on chip/card base): attribution link #f8fafc on
  #020617 19.3:1, attribution text #94a3b8 7.9:1, photo credit 7.0:1 on
  #0f172a, muted source 5.8:1.
- **Layout/design kept.** Same map panel place (desktop right column, mobile
  top 40%), dark glass card/padding; photo strip added inside the map card
  below the map (desktop equal-width cards capped at 190px, max 6; mobile
  compact horizontal 210px filmstrip with 48px thumbs). No redesign.

### Bundle numbers (Node zlib gzipSync default level)

| Asset | main 5a6f6a3 | this PR |
| --- | ---: | ---: |
| `index-*.js` (initial) | 298,864 raw / **92,251 B** gzip | 298,470 raw / **92,090 B** gzip |
| `RouteMap-*.js` (lazy) | 160,429 raw / **47,711 B** gzip | 16,826 raw / **6,927 B** gzip |
| **JS total** | **139,962 B** (over 37,562 B) | **99,017 B (PASS, 3,383 B under)** |
| `index-*.css` | 35,764 raw / 6,916 B gzip + RouteMap CSS 15,095 raw / 6,371 B gzip | 34,011 raw / **6,773 B** gzip (single file) |
| **CSS total** | **13,287 B** | **6,773 B (PASS)** |
| `dataset.json` (reported) | 46,817 raw / 8,492 B gzip | 46,817 raw / 8,492 B gzip |

`scripts/check-bundle-size.mjs`: `JS_HARD_FAIL = true`, stale waiver
arithmetic/rung table removed from header, final measured numbers recorded;
total JS, initial JS, CSS and dataset-asset check are all hard fails. PR-15
§6 waiver is closed (README/TESTING/CI comments updated). No new runtime or
dev dependencies (net removal: 25 lockfile lines).

### Test changes (each changed/removed and why)

- **New unit tests** (44): `static-map.test.js` (23: Mercator, bounds, tile
  URLs/wrap, layout fit both landscape + portrait, tile grid cap, single/empty
  points, polyline path mapping + straight fallback, tile/schematic state,
  notice text, label/attribution text); `commons-photos.test.js` (21:
  haversine, URL params incl. no key, HTML strip, free-license allowlist,
  radius/neighbor filtering, mime filtering, per-stop cap, malformed payloads,
  attribution format, key-stop selection, fetch cache/abort/failure/empty
  cache, parallel merge + dedupe + total cap). Unit suite 47 files/614 tests
  → 49 files/658 tests.
- **`e2e/map-interactions.spec.js`** (rewritten for static map):
  - Removed: "marker popup shows node details and survives a lock toggle"
    (popups + lock button removed), "polyline popup shows leg distance and
    fare" (popups removed), "legend renders all seven modes" (legend removed
    by accepted trade-off), "lock default follows viewport width" (lock
    removed), old drag-based "tile failure shows the map notice, clears on a
    clean batch, then dismisses" (no pan/zoom tile batches, no dismiss
    control).
  - Added: static map renders tiles (<=16) + OSRM SVG path + A/B markers +
    figure caption + attribution link + no dead controls; tile failure hides
    broken images, shows schematic + notice, geometry stays, route change
    retries tiles (including returning to a previously failed route); photo
    strip renders Commons photos with visible author + license attribution,
    links (`rel=noopener noreferrer`, `target=_blank`), lazy alt text and
    filters non-free/SVG/out-of-radius entries; photo strip hides gracefully
    when Commons fails; failed photo thumbnails are hidden (no broken-image
    icon) while card attribution remains; photo strip not requested offline.
  - Updated: OSRM failure test now asserts static map selectors and straight
    2-point path (1 `L`); tile + OSRM combined notice wording. Kept unchanged:
    disclaimer lifecycle, dropdown keyboard, route-selection reset.
  - e2e becomes 79 tests in 16 files (unchanged count vs main: 5 obsolete
    Leaflet tests removed — 4 here + the keyboard fitBounds control test —
    5 static-map/photo tests added, 1 old tile test rewritten).
- **`e2e/keyboard-journey.spec.js`**: removed lock/zoom matchers from tab
  order and the map-lock keyboard block (controls removed); removed the two
  Leaflet `fitBounds` reduced-motion tests (`reduced motion: ... JS
  preference is seen` + `motion control` positive control) because there is
  no JS map animation any more — CSS reduced-motion assertions kept and
  extended to photo card transitions; target-size probe drops lock/zoom/popup
  close rects and asserts a photo card >= 44px plus zero map controls;
  marker selector updated to `.map-marker`. Nothing unrelated weakened.
- **`e2e/journey.spec.js`**: Leaflet container/path/marker selectors →
  `.map-viewport`, `.map-route-line`, `.map-marker` (same assertions).
- **`e2e/offline.spec.js`**: notice wording (`Map tiles unavailable` /
  `schematic`), schematic mode + zero broken tile `<img>` + visible route
  line + photo strip absent offline; `.leaflet-overlay-pane path` →
  `.map-route-line`; trace-cache test still asserts no OSRM refetch and tile
  attempts > online baseline.
- **`e2e/support/network.js`**: added Wikimedia Commons API mock (fixed
  formatversion=2 payload with 2 free photos + 1 non-free + 1 SVG + 1
  out-of-radius), `upload.wikimedia.org`/`thumb.wikimedia.org` thumbnail
  mocks, `commonsFail`/`photoImageFail` flags and `commons`/`photos` counters;
  tile host stays `tile.openstreetmap.org`.

### Screenshots (`.github/pr-assets/`)

- `pr19-before-1440x900.png`, `pr19-before-390x844.png` — Leaflet map on main
  `5a6f6a3` (captured after build with shared network lockdown).
- `pr19-after-1440x900.png`, `pr19-after-390x844.png` — production build
  against live OSM tiles and live Commons API (real photos: PLV
  `Judgefloro · CC0`, SM North & Monumento `Ralff Nestor Nacor · CC BY-SA
  4.0`); shows static dark-filtered route map, A/T/B markers, visible
  "© OpenStreetMap contributors" attribution, photo strip with visible
  author + license text and links.
- `pr19-after-schematic-1440x900.png` — mocked tile + OSRM + Commons failure:
  schematic grid, straight-line route, A/T/B markers, combined notice, no
  broken images, photo strip hidden.

### Verification

- `npm run check:full`: **PASS 8/8** after the review-wave fixes (validate
  1.0s, lint 0.8s, typecheck 1.0s, unit 49 files/658 tests 22.3s, parity
  4 files/41 tests 38.5s, build 1.5s, bundle 0.8s, e2e 79/79 192.2s).
  Bundle gate with JS hard fail ON: JS total 99,017 B (PASS), initial index
  92,090 B (PASS), CSS 6,773 B (PASS), dataset 8,492 B.
- Live-site check: production build preview loaded live OSM standard tiles
  and live MediaWiki Commons geosearch (no lockdown), returning real
  attributed photos; screenshots above.
- Frozen surfaces untouched: `src/data/routes.json`, `src/utils/fares.js`,
  parity goldens/harness, engine — `git diff 5a6f6a3` empty on all of them.

### Review wave

- **sol-loop R1 (session default model) — CHANGES**, 5 findings, all fixed:
  S1 should — `.map-photo-thumb` author `display:block` overrode the UA
  `[hidden]` rule so failed thumbnails stayed visible; added
  `.map-photo-thumb[hidden] { display: none; }` and an e2e with
  `photoImageFail` asserting thumbs hidden while card attribution remains.
  S2 should — `tileFailureKey` was never cleared, so returning to a
  previously failed route stayed schematic without retry; added a
  route-selection token so every selection retries once, e2e covers A fail →
  B success → A retry. S3 nit — reconnect did not refetch photos for the same
  route; added online/offline listeners and `isOnline` effect dependency.
  S4 nit — reduced-motion probe could read a non-rendered photo card and pass
  vacuously; it now waits for the card and asserts `>= 0`.
  S5 nit — parsed `licenseUrl` was never rendered; removed the unused field
  and its metadata filter/test entry rather than growing the card markup
  (the card links to the Commons file page and shows the license text).

### CI verification and follow-up fixes

- **CI run 1 (head 5610703):** quality, build, e2e, bench and Vercel all
  passed; CodeQL failed on `js/double-escaping` in `stripHtml` (chained
  `.replace` calls could double-unescape `&amp;#39;`). Fixed in `6cf55e7`:
  single-pass entity decode with a dedicated test (`&amp;#39; &amp;lt;...`
  stays literal); CodeQL green afterwards.
- **CI run 2 (head 6cf55e7):** e2e failed once on the new static-map test:
  the first assertion read the straight-line fallback `d` (1 `L`) before
  the debounced OSRM fetch replaced it (2 `L`). Fixed in `8030150` by
  polling the path's `L` count until OSRM geometry settles; not a product
  bug, the map always drew both states correctly.
- **CI run 3 (head 8030150):** all 9 checks pass (quality, build, e2e, bench,
  CodeQL, Vercel), 0 unresolved threads, merge state CLEAN, 0 behind main.

### Unverified / notes

- OSM standard tile availability/usage is subject to OpenStreetMap's volunteer
  tile usage policy; this app stays within a handful of tiles per route view
  (<=16, usually 9-16) with attribution and browser caching. No SLA.
- High-DPI tile raster sharpness is limited by OSM's 256px standard tiles
  (no @2x); the SVG route/marker overlay is vector-crisp at any DPR and
  tile-doubling was declined to keep tile requests low.
- Live Commons photo content varies by stop/date; e2e uses the deterministic
  fixture and a live spot-check with real PLV/SM North/Monumento photos.

## PR-20 - Real accessibility / screen-reader pass on PR-21's undetermined WCAG 2.2 AA items (2027-01-01)

Branch `feat/pr20-a11y-at-pass` from `origin/main` (`9f7b95e`, PR-19 merged).
PR-21 (internal PR-11, GitHub #21) left five groups undetermined: 1.4.11
scrollbar thumb; 1.4.11 map polyline/pin graphics over tiles; the grouped
2.4.5 / 2.4.11 / 3.2.3-3.2.6 / 3.3.7 / 3.3.8 criteria; screen-reader
announcement quality; and speech ordering of live regions plus 400% zoom.
This PR resolves each with machine evidence (Chromium accessibility tree,
live-region mutation observation, keyboard focus geometry, zoom/reflow
geometry, computed contrast math) and fixes every defect the pass found.

**No human screen-reader pass was performed or is claimed.** No runtime or
dev dependency was added (the axe-core scan quoted below used an existing
local install from another workspace as a one-off check; it is not in
`package.json`). Frozen surfaces untouched: `src/data/routes.json`,
`src/utils/fares.js`, parity goldens/harness - `git diff 9f7b95e` empty.

### What the pass found and fixed

1. **1.4.11 scrollbar thumb.** `--scrollbar-thumb` was `--surface-raised`
   `#1e293b` against the `#020617` track: 1.33-1.38:1. Changed to
   `#64748b` (4.24:1 vs `#020617`; 4.08 on `--bg-deep`, 3.87 on card/list
   composites, 3.75 on `--surface-input`); hover `--text-secondary`
   `#94a3b8` = 7.87:1. Chrome computes `scrollbar-color: rgb(100, 116,
   139) rgb(2, 6, 23)` on `.sidebar-panel`; WebKit pseudo-elements and
   Firefox `scrollbar-color` share the tokens.
2. **1.4.11 map overlay over arbitrary tiles.** A brute-force over the
   full sRGB cube through the tile filter chain
   `invert(1) hue-rotate(180deg) brightness(0.85) contrast(1.05) saturate(0.75)`
   puts the brightest possible post-filter tile at rgb(221,221,221)
   (L 0.7246; pure-black input), which made the white pin outline 1.35:1.
   Added a `rgba(2, 6, 23, 0.45)` `.map-scrim` over the tile mosaic in tiles
   mode (not schematic): worst surface composites to rgb(123,124,132),
   L 0.2035. Also made the route casing opaque `#020617` (was 0.55 alpha)
   and the generic marker fill/stroke opaque, and moved the transfer pin
   `#3b82f6` -> `#2563eb` (5.17:1 on white vs 3.68:1). Measured:
   - white pin outline vs scrimmed worst tile: **4.14:1** (was 1.35:1)
   - casing `#020617` vs scrimmed worst tile: **4.87:1**
   - mode lines vs opaque casing: jeepney 5.48, bus 4.39, train 4.76,
     taxi 4.18, moto 8.31, walk 7.95, tricycle 7.20 (all >= 3:1; line sits
     inside the 9px casing, so the casing is the line's adjacent colour)
   - pins vs white circle/label: start `#334155` 10.35, end `#4f46e5` 6.29,
     transfer `#2563eb` 5.17; white pin outline 4.14 vs scrimmed tile
   - generic overview marker: fill vs stroke 19.28; fill vs scrimmed worst
     3.96; stroke vs scrimmed 4.87
   - attribution chip (`rgba(2,6,23,0.82)` over scrimmed worst):
     link `#f8fafc` 16.29, secondary `#94a3b8` 6.65; focus ring `#3b82f6`
     4.63 with `outline-offset: 0` (ring stays on the dark chip, not tiles)
   - notice chip (`rgba(15,23,42,0.9)` over scrimmed worst): primary 15.32;
     over schematic worst background 17.23
   - schematic mode lines vs worst schematic background (base `#090d16` +
     0.16 blue wash): 3.38-6.71 (all pass without the scrim)
   - photo card over the darkest page background: primary 17.78,
     secondary 7.25
   - `prefers-reduced-transparency: reduce` uses solid `#0f172a` chip/card
     backgrounds (equal or better than the translucent composites).
3. **Reflow/zoom defect at 200% text and 400% zoom (1.4.4 / 1.4.10).** The
   map panel is a flex column with a fixed percentage height; at 390x844
   with 200% text (and 360x225 = 1440x900 at 400% zoom) the map viewport
   collapsed to ~2px and `.map-photos` painted over the sidebar.
   - `.map-viewport` gets `min-height: 80px`; `.map-wrapper` uses
     `height: auto; min-height: 100%`; `.map-panel` is `overflow-y: auto`
     so the map + photo strip scroll inside their own panel rather than
     colliding with the sidebar.
   - `@media (max-height: 480px)` switches the shell to a single document
     scroll (app-container height auto, main-content flex column natural
     height, map panel min-height 0 + `.map-viewport` 160px, sidebar
     natural height). This is the short viewport 400% zoom needs.
   - Measured after: 390x844 @200% text -> scrollWidth 390 (no horizontal
     scroll), map viewport 80px (was 2), map panel 184px with scrollHeight
     292 (photo strip reachable by scrolling), map panel bottom 336 <
     sidebar top 348, footer bottom 844; 360x225 (1440x900 @400%) ->
     document scrollHeight 3710, map viewport 160, map bottom 345 <
     sidebar top 357, scrollWidth 360; 320x256 (1280x1024 @400%) -> map
     viewport 160, map bottom 361 < sidebar top 373, scrollWidth 320; 320x640
     -> scrollWidth 320, map viewport 80, photo strip inside the map panel.
4. **Route cards: long/volatile radio name + nested interactive control.**
   The radio's content-derived name included the whole expanded
   step-by-step guide and the Copy itinerary button (~400 chars, changing
   on selection), and the button sat inside `role=radio` (ARIA makes
   children of radio presentational). Fixed by:
   - moving `role=radio`/`aria-checked`/roving `tabindex`/`aria-posinset`/
     `aria-setsize` to an inner `.route-card-radio` that wraps only the
     summary header + mode strip, named with `aria-labelledby` to those two
     blocks (e.g. "Estimated Fare ₱34.50 11.3 km 1 transfer ~46 min Jeep
     Jeep", ~75 chars; stable across selection);
   - making the expanded guide (h4 + steps) and the Copy itinerary button
     siblings of the radio inside the visual card, so no focusable control
     is nested in a radio and the guide/button stay in the accessibility
     tree; Tab from the radio reaches Copy itinerary immediately.
   `.route-card` remains the visual glass card, active class and click
   target (clicking it focuses the radio). Existing e2e assertions that
   targeted `.route-card` for `role=radio`/`aria-checked`/focus were
   updated to `.route-card-radio`; the wrapper-class assertions remain.
5. **2.5.3 Label in Name.**
   - Footer: `aria-label="View full disclaimer details"` on visible "View
     Details" -> "View Details about fares and disclaimer" (contains the
     visible label); dismissed state "Fare info and disclaimer details"
     already contains "Fare info".
   - Recent/favorite chips: `aria-label` "Re-run search from A to B" /
     "Run saved trip from A to B" did not contain the visible "A → B"
     text; now "Re-run search: A → B" / "Run saved trip: A → B". This was
     also an axe `label-content-name-mismatch` violation (now 0).
   - "Clear all" -> aria-label "Clear all recent searches" (visible text
     contained); field clears changed from two identical "Clear selection"
     buttons to "Clear starting point" / "Clear destination".
6. **Live-region logic.**
   - `#routes-live` now splits results vs selection: the result sentence
     announces once after the list updates ("N route options available from
     A to B. Top option ₱xx." - the top-option fare makes profile/discount
     changes re-announce with new information); a route selection announces
     only "Route N selected." and only when the same route array changed
     index (a preference change that resets the index does not claim a
     selection). Rapid arrow presses are debounced to the settled route.
   - A result-set recompute (`allRoutes` identity change) always re-writes
     the results sentence after 300ms even when count and top fare are
     unchanged, so a preference change that resets the index cannot leave a
     stale "Route N selected." in the region (sol-loop R1 S1).
   - Unrelated renders (preferences open/close, focusing the combobox,
     hover, scrolling) produce zero mutations (observed via MutationObserver
     in e2e).
   - Visible `.search-hint` is `aria-hidden` because `#search-actions-status`
     mirrors it as the single polite announcement (avoids double reading).
   - Copy outcomes remain in RouteList's polite status region (separate
     from `#routes-live`); map failures use the always-mounted polite notice
     region; photos are supplementary and are not announced (decision: the
     strip is a named complementary landmark that appears asynchronously
     after the route result was already announced; announcing it would talk
     over the route result for non-essential content).
   - The map figure caption is sr-only + `aria-hidden` because it is the
     figure's accessible name via `aria-labelledby` (no duplicate reading).
7. **Mobile reading/tab order (1.3.2 / 2.4.3).** On <=768px the map is
   visually above the sidebar (CSS order), so App now renders map before
   sidebar in DOM order on compact layout (desktop unchanged, sidebar
   first); keyed fragments keep both panels mounted when crossing the
   breakpoint. 390px DOM order is [map, sidebar], matching the visual order.

### Per-item status for PR-21's undetermined groups

| PR-21 undetermined group | PR-20 verdict | Machine evidence / measured numbers |
| --- | --- | --- |
| 1.4.11 scrollbar thumb | **Pass** (machine) | `#64748b` thumb vs `#020617` track 4.24:1; hover `#94a3b8` 7.87:1; computed `scrollbar-color` applied; e2e assertion |
| 1.4.11 map polyline/pin graphics over tiles | **Pass** (machine) | worst tile rgb(221,221,221) -> scrim rgb(123,124,132); casing 4.87:1; white pin outline 4.14:1 (was 1.35); mode lines vs casing 4.18-8.31; pin text/fills 5.17-10.35; attribution 16.29/6.65, ring 4.63; e2e assertion |
| 2.4.5 / 2.4.11 / 3.2.3-3.2.6 / 3.3.7 / 3.3.8 | resolved individually below | 30/30 (1440x900) and 28/28 (390x844) Tab stops visible/hit-testable with preferences open, 0 obscured; axe 12 state x viewport scans 0 violations |
| Screen-reader announcement quality (AT) | **Machine-verified pass; human AT remaining** | AX snapshots: concise radio names, no focusable radio children, copy button reachable by Tab; headings/landmarks/status regions named; e2e live-region journey |
| Speech ordering of live regions + 400% zoom | **Machine-verified pass; human AT/device remaining** | results once, selection once (no repeats), unrelated renders 0 mutations, copy outcome separate; reflow numbers above for 320px, 200% text, 360x225 and 320x256 (400% zoom) |

Group 3 detail:

| Criterion | Verdict | Evidence / rationale |
| --- | --- | --- |
| 2.4.5 Multiple Ways | **N/A** | Single-page app with one URL and no set of distinct pages; the single page is direct-linkable and route state can be restored via share link, recent searches and saved trips. |
| 2.4.11 Focus Not Obscured (Minimum) | **Pass** (machine) | 1440x900 and 390x844 with preferences open: every Tab stop through the footer (30 and 28 stops) is visible, hit-testable and not under the header/footer; sidebar/map scroll focused content into view; e2e test. |
| 3.2.3 Consistent Navigation | **N/A** | Single page; header and footer present in the same relative order in every state. |
| 3.2.4 Consistent Identification | **Pass** (machine) | Repeated controls use consistent names: field clears "Clear starting point"/"Clear destination", remove buttons "Remove <source> from A to B", chips "<action>: A -> B" containing visible text, footer name contains visible label; axe 0 violations across 12 state/viewport scans. |
| 3.2.5 Change on Request | **N/A** (Level AAA, outside AA target) | No automatic redirects, pop-ups or context changes on focus/input; the only first-load context change is the consent dialog (modal, Esc/backdrop dismissible); all other changes are user-initiated. |
| 3.2.6 Consistent Help | **N/A** | No repeated help mechanism across a page set; the single disclosure control (View Details / Fare info) sits in the same footer position in every state. |
| 3.3.7 Redundant Entry | **N/A** | Single-step search form, no multi-step process; recents, saved trips, persisted preferences and share URLs retain/carry prior input instead of asking again. |
| 3.3.8 Accessible Authentication (Minimum) | **N/A** | No authentication, login, CAPTCHA or cognitive-function test exists in the app. |

### Human / AT checks still remaining (not claimed as passed)

- NVDA+Chrome (Windows) and JAWS+Chrome: actual speech of the radio names,
  the peso sign and repeated mode labels ("Jeep Jeep"), reading order of
  the expanded guide and Copy itinerary button (siblings outside the radio
  now), and queueing when the results and selection announcements fire
  close together (e.g. deep link with `route=`).
- VoiceOver+Safari (macOS/iOS): the same name/guide/button traversal and
  live-region announcement ordering, plus swipe order on mobile.
- Real-device 400% browser zoom / 200% text (Windows Magnifier, iOS Dynamic
  Type/zoom, Android font size) and touch/switch access; the reflow numbers
  above are Chromium desktop/mobile-emulation geometry only.
- Windows High Contrast / forced-colors mode and reduced-transparency
  appearance (CSS rules exist; not visually verified on a real device).
- Automated axe results (0 violations in 12 state x viewport scans, one-off
  local run) are not a substitute for an AT pass.

### Tests and test changes

- **Added `e2e/a11y-screen-reader.spec.js` (6 tests, network-locked):**
  1. accessibility snapshot/AX names: concise stable radio names, no
     focusable descendants in a radio, guide + Copy itinerary outside the
     radio and keyboard reachable, figure name once, photo strip landmark,
     combobox/listbox labels, distinct clear names, footer/chip label-in-
     name, labelled preference groups, save-action single live announcement,
     modal dialog name/description, status regions mounted, decorative SVGs
     hidden;
  2. live-region journey: initial results sentence exact, unrelated renders
     0 mutations, selection only "Route 2 selected.", rapid arrows coalesce,
     copy outcome in its own status region, profile change re-announces
     results and never a false selection, and a preference recompute with
     unchanged summary overwrites a stale selection sentence (R1 S1
     regression);
  3. same-location, zero-result caps + clear, all-modes-excluded, tile-
     failure notice (role=status/aria-live=polite, re-mounted region after
     recovery) and photos not announced;
  4. 2.4.11 focus probes at 1440x900 and 390x844 with preferences open,
     asserting visibility, clipping-aware hit-test and no header/footer
     obscuring for every Tab stop;
  5. reflow at 320x640, 390x844 with 200% text (CDP font size 32), 360x225
     and 320x256 (400% zoom): no horizontal scroll, map viewport floor,
     no map/photo/sidebar/footer overlap, map panel scroll reaches the
     photo strip, short viewport uses document scroll and reaches the last
     route card;
  6. 1.4.11 computed contrast: scrollbar tokens + applied `scrollbar-color`;
     scrim + casing + all seven mode colours; pin fills/outlines and
     transfer `#2563eb`; attribution chip text and focus ring reached by
     real Tab presses (offset 0); generic overview markers; notice chip
     over schematic worst background.
- **Updated existing e2e for the new markup/names only (no assertions
  removed or weakened):**
  - `keyboard-journey.spec.js`: radio-role/tabindex/posinset/setsize/
    aria-checked/focus targets now `.route-card-radio` (inner radio); clear
    matcher "Clear starting point"; focus call targets the radio.
  - `caps.spec.js`: restored focus target `.route-card-radio`.
  - `pr18-fare-list-footer.spec.js`: "View Details" aria-label assertion
    updated for 2.5.3; card click/class stays on `.route-card`, checked/
    focus assertions target `.route-card-radio`; adds radio locator alias.
  - `route-selection.spec.js`, `full-share.spec.js`, `swap.spec.js`:
    `.route-card-radio` for aria-checked/visibility/count assertions.
  - e2e 79 -> 85 tests (new file +6); unit 49 files/658 unchanged; parity
    4 files/41 pairs unchanged.
- **One-off axe scan (not added to the repo):** 0 violations in 12
  state x viewport combinations (home with modal at 1440/390; results with
  preferences open; results with dropdown open; zero-result caps; all modes
  excluded; same location). Earlier it found the chip label-in-name
  mismatch fixed above.

### Screenshots (`.github/pr-assets/`)

- `pr20-before-1440x900.png`, `pr20-before-390x844.png`,
  `pr20-before-schematic-1440x900.png` - main `9f7b95e` production build
  with live OSM tiles + live Commons photos / schematic fallback.
- `pr20-after-1440x900.png`, `pr20-after-390x844.png`,
  `pr20-after-schematic-1440x900.png` - same capture steps on the PR build:
  the 0.45 tile scrim darkens the basemap, opaque casing + white pin
  outlines and the darker `#2563eb` transfer pin improve overlay contrast,
  and the lighter `#64748b` scrollbar thumb is visible on the scrolling
  sidebar (desktop). Layout/content is otherwise identical; the 390px shot
  shows the same visual order (map, then search).

### Bundle delta (main `9f7b95e` -> this PR)

| Chunk | Before | After | Delta |
| --- | ---: | ---: | ---: |
| JS total (gzip) | 99,072 B | 99,415 B | +343 B |
| initial `index` chunk | 92,091 B | 92,448 B | +357 B |
| lazy `RouteMap` chunk | 6,981 B | 6,967 B | -14 B |
| CSS total | 6,773 B | 6,865 B | +92 B |
| `dataset.json` | 8,492 B | 8,492 B | 0 B |

Gates: JS total 99,415 < 102,400 (PASS, 2,985 B headroom); initial 92,448
< 102,400 (PASS); CSS 6,865 < 15,360 (PASS, 8,495 B headroom).

### Verification

- `npm run check:full` (8/8 PASS, final head after review fixes): validate
  1.1s, lint 0.8s (zero), typecheck 1.0s, unit 49 files/658 tests 21.8s,
  parity 4 files/41 tests 38.8s (diff-empty), build 1.5s, bundle 0.8s, e2e
  85/85 231.3s.
- `PR_CHECK_REPORT.md`: Mode --full, Result PASS.
- Live-capture check: after screenshots captured against live OSM tiles and
  MediaWiki Commons (16 tiles, 6 photos at desktop/mobile).
- Frozen surfaces: `src/data/routes.json`, `src/utils/fares.js`, parity
  harness/goldens show no diff vs `9f7b95e`.

### Review wave

- **sol-loop R1 (session default model) - CHANGES**, 2 findings, both fixed:
  - S1 should - `src/App.jsx`: the results effect was keyed only on the
    `resultsAnnouncement` string; a preference recompute that reset the
    selection to route 1 while leaving count + top option identical left a
    stale "Route N selected." in `#routes-live` and did not announce the
    recomputed route list. Fixed by also keying the effect on `allRoutes`
    identity, and added a regression block in `a11y-screen-reader.spec.js`
    (select route 2, toggle tricycle mode with unchanged summary, assert
    the results sentence replaces the selection sentence and route 1 is
    checked).
  - S2 nit - contrast e2e reached the attribution link by programmatic
    focus; now Tab-driven focus reaches it and the ring is read from that
    keyboard-focused state.
- **sol-loop R2 (session default model) - APPROVE**; S1 and S2 both marked
  resolved, no new findings. No findings declined. Reviewer edited nothing.
  (Reviewer session default model: the running model name was not exposed
  in the subagent tool; per sol-loop instructions it was started without a
  model override.)
- Final gate after the review fixes: `check:full` PASS 8/8 (numbers above).

### CI verification

- PR #30 head `fcc9a22`: all 9 checks pass (quality 59s, build 19s, e2e
  3m57s, bench 37s, CodeQL, Vercel preview success, Vercel Preview Comments);
  required checks 3/3 green; 0 unresolved threads; merge state CLEAN, 0
  commits behind main. Bench job: "No benchmark median regressed >20% vs
  PR-01 baseline (11 compared)."
- Vercel preview: `https://saan-punta-ce5tm5hxh-gmawong10-5302s-projects.vercel.app`
  (state success; behind Vercel authentication as in PR-21).
- Documentation head `e502774`: CI e2e failed once on
  `caps.spec.js` "cap controls meet the 44px target": a 44px clear button
  measured 43.99993896484375 on the runner (subpixel noise; the same fix
  and note already exists in `keyboard-journey.spec.js`). Updated that test
  to round target boxes to 2 dp before comparing >= 44 (no CSS change, no
  weakened assertion).

