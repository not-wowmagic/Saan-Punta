#!/usr/bin/env node
/**
 * Compares a vitest bench --outputJson result against the committed
 * PR-01 baseline (benchmarks/baseline.json, see BASELINE.md).
 *
 * Informational only (assignment §4): a median more than 20% slower than
 * baseline prints a ::warning:: annotation and a job-summary line for the
 * PR body guidance field, but this script still exits 0. It exits 1 only
 * when its inputs cannot be read/parsed at all.
 *
 * Usage: node scripts/check-bench-regression.mjs [current.json] [baseline.json]
 */
import { readFileSync } from 'node:fs';

const THRESHOLD = 1.2;

function main() {
  const currentPath = process.argv[2] ?? 'bench-results.json';
  const baselinePath = process.argv[3] ?? 'benchmarks/baseline.json';

  const current = readJson(currentPath);
  const baseline = readJson(baselinePath);

  /** @type {Map<string, number>} "group > name" -> median ms */
  const currentMedians = new Map();
  for (const file of current.files ?? []) {
    for (const group of file.groups ?? []) {
      for (const bench of group.benchmarks ?? []) {
        currentMedians.set(`${group.fullName} > ${bench.name}`, bench.median);
      }
    }
  }

  console.log('## Bench vs PR-01 baseline (benchmarks/baseline.json)');
  let compared = 0;
  let flagged = 0;
  let missing = 0;
  for (const entry of baseline.benchmarks ?? []) {
    const key = `${entry.group} > ${entry.name}`;
    const medianMs = currentMedians.get(key);
    if (medianMs === undefined) {
      missing += 1;
      console.log(`- MISSING in current run: ${entry.name} (${entry.group})`);
      console.log(`::warning::Bench baseline entry missing from current run: ${entry.name}`);
      continue;
    }
    compared += 1;
    const ratio = medianMs / entry.medianMs;
    if (ratio > THRESHOLD) {
      flagged += 1;
      const pct = ((ratio - 1) * 100).toFixed(1);
      console.log(
        `- REGRESSION >20%: ${entry.name} median ${medianMs.toFixed(3)}ms vs baseline ${entry.medianMs}ms (+${pct}%)`
      );
      console.log(
        `::warning::title=Bench regression >20%::${entry.name} median ${medianMs.toFixed(3)}ms vs PR-01 baseline ${entry.medianMs}ms (+${pct}%)`
      );
    }
  }
  const missingNote =
    missing === 0 ? '' : ` ${missing} baseline entr${missing === 1 ? 'y' : 'ies'} missing from current run.`;
  console.log(
    flagged === 0
      ? `No benchmark median regressed >20% vs PR-01 baseline (${compared} compared).${missingNote}`
      : `${flagged} benchmark(s) regressed >20% vs PR-01 baseline (${compared} compared). Informational only, not a failure.${missingNote}`
  );
}

/**
 * @param {string} path
 * @returns {any}
 */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    console.error(`::warning::bench compare: cannot read ${path}: ${err.message}`);
    process.exit(1);
  }
}

main();
