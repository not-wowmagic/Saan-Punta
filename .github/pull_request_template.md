## Problem

<!-- What is broken, missing, or at risk? Link the issue if one exists. -->

## Change

<!-- What this PR does, commit by commit where it helps. -->

## Scope

<!-- In scope / deliberately out of scope. Note any frozen surface touched
     (fare math, routes.json content, engine semantics) and why. -->

## Verification

<!-- Paste the gate summary, not just "CI green":
     - `npm run check:full` result + PR_CHECK_REPORT.md step timings
     - sol-loop verdict (rounds + model + verdict line)
     - CI run link and per-job results (quality / build / e2e / bench)
     - parity harness: config/pair counts and runtime, diff-empty or not
-->

## Bundle delta

<!-- Per-chunk gzip before/after (scripts/check-bundle-size.mjs method).
     For PR-01 baseline: quote BASELINE.md and state delta = none + why. -->

## Bench regression flag

<!-- Paste the CI bench job's >20% median-regression flag against
     benchmarks/baseline.json, or "none flagged". Bench is informational. -->

## Screenshots

<!-- Before/after screenshots for visual changes. For non-visual changes
     write one line on why no screenshot applies. -->

N/A: no screenshot because ...

## Preview

<!-- Vercel preview URL for this PR, or the documented link pattern /
     why no preview deployment is visible. Never paste secrets. -->
