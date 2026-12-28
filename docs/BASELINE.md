# PR-01 baseline (archived, historical)

> **Archived.** This is the PR-01 measurement set, kept as evidence, not as
> current guidance. The numbers below describe the repository at commit
> `7b530c5` on 2026-12-13, before PR-02 through PR-14 changed any code.
> For the final state of every figure - bundle per-chunk gzip, routing
> benchmark medians against this baseline, parity configs/pairs, test counts,
> lint warnings - read the closeout section of
> [DECISIONS.md](../DECISIONS.md) ("PR-15 - Closeout") and the final PR
> body. Nothing here was deleted or edited; the file moved from the repo root
> to `docs/` in PR-15 slice 9 so the baseline keeps its evidence without
> reading as current.
>
> Where the baseline and the final numbers disagree, the final numbers win:
> this file is a snapshot, and its purpose is exactly the comparison that
> closeout performs against it.

Measured 2026-12-13 on the PR-01 branch from base commit `7b530c5`, before
any engine/fare/dataset change (PR-01 changes no production code). Local
machine: Windows, Node v24.19.0, npm 11.17.0. Dataset verified by
`npm run validate:data`: **56 nodes / 354 legs**.

## Bundle size (per-chunk gzip)

Method pinned by `scripts/check-bundle-size.mjs`: Node zlib `gzipSync` at
its **default level** over `dist/assets/*` (numbers differ slightly from
Wave-0's gzip-9 measurement, expected; re-measure with the script, never
mix methods).

| Asset | Raw bytes | Gzip bytes |
| --- | ---: | ---: |
| `index-*.js` | 334,920 | 93,436 |
| `RouteMap-*.js` (lazy) | 167,547 | 52,890 |
| **JS total** | **502,467** | **146,326** |
| `index-*.css` | 20,040 | 4,671 |
| `RouteMap-*.css` (leaflet) | 15,095 | 6,371 |
| **CSS total** | **35,135** | **11,042** |
| `src/data/routes.json` (report only, not gated) | 106,468 | 10,270 |

Budget (assignment §4 constant, see DECISIONS.md lead budget decision):
JS gzip total < 100KB (102,400B), CSS gzip total < 15KB (15,360B).

- CSS: 11,042B — **PASS** (hard fail in `check:bundle-size`).
- JS: 146,326B — 43,926B over budget, known-unreachable parity-locked
  (Wave-0 floor ≈128KB before app growth). Ships in **REPORT mode**
  (prints overage, exit 0) until PR-08 re-evaluates the ladder; PR-15
  flips to hard-fail or records a §6 waiver with per-chunk numbers.

## Routing benchmarks (medians)

`npm run bench:routing -- --outputJson=bench-results.json` (vitest bench).
Machine-readable copy: `benchmarks/baseline.json`. The CI `bench` job
uploads its JSON and flags any median >20% slower than this baseline
(warning in the job summary, not a hard fail).

| Benchmark | Median ms | Samples |
| --- | ---: | ---: |
| real dataset: legacy bounded DFS enumeration | 232.372 | 10 |
| real dataset: dijkstra single best route | 0.267 | 1307 |
| real dataset: astar single best route (recommended, nonzero h) | 1.578 | 267 |
| real dataset: astar single best route (omitted profile, h=0) | 0.227 | 2056 |
| 15x15 grid near pair: legacy bounded DFS enumeration | 0.214 | 1961 |
| 15x15 grid near pair: dijkstra single best route | 0.041 | 11018 |
| 15x15 grid deep pair: legacy bounded DFS enumeration | 0.136 | 3500 |
| 15x15 grid deep pair: dijkstra single best route | 1.025 | 472 |
| 40x40 grid (1600 nodes): dijkstra single best route | 7.418 | 66 |
| 40x40 grid: astar single best route (no coordinates, h=0) | 10.018 | 44 |
| 40x40 grid: astar (recommended, no coordinates, h=0) | 15.789 | 30 |

## Parity harness runtime (local, Windows)

All-pairs golden harness: 31 configs × 3,080 ordered pairs = 95,480
signatures, zero unreachable pairs in every config at baseline.
Times are vitest `Duration` from sequential per-file compare runs on
2026-12-13 (each incl. its own transform/import); running all files
together parallelizes Vitest workers (88.8s observed in one run, and
the `check:full` parity step measured 103.7s under load). Rows sum to
the sequential total.

| Suite | Configs | Duration |
| --- | ---: | ---: |
| default | 1 | 1.9s |
| profiles × discount | 14 | 87.9s (transfer-aware search dominates) |
| fare preferences × discount | 16 | 23.1s |
| **Total `test:parity` (sequential sum)** | **31** | **112.9s** |

## Gate status at baseline

| Gate | Status |
| --- | --- |
| `validate:data` | PASS (56 nodes / 354 legs) |
| `lint` | PASS with 5 pre-existing `react(set-state-in-effect)` warnings |
| `typecheck` | PASS (strict checkJs) |
| `npm test` | PASS (291 tests: 284 at base + 7 harness unit tests) |
| `test:parity` | PASS, 31 configs × 3,080 pairs diff-empty (timing table above) |
| `build` + `check:bundle-size` | build PASS; CSS PASS, JS REPORT (above) |
| `test:e2e` | PASS, 15/15 Playwright vs `vite preview` |
| CI jobs quality/build/e2e/bench | split `ci.yml` landed in this PR (run results in PR body) |
| Branch protection on `main` | APPLIED: requires quality/build/e2e (DECISIONS.md §11) |
| Vercel preview-per-PR | VERIFIED live via gh deployments API (DECISIONS.md §12) |
