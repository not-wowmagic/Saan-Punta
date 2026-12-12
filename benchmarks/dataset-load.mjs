#!/usr/bin/env node
/**
 * PR-04 parse-cost sanity bench (informational, not a gate).
 *
 * Compares the pre-PR-04 path — dataset embedded minified in the JS
 * chunk and parsed at bundle load (`JSON.parse` of the minified source)
 * — against the PR-04 path — separately fetched compact asset:
 * `JSON.parse` of the compact JSON + `expandDataset`. Network fetch
 * time is excluded (same-origin static asset); this isolates
 * parse+expand cost. Routing medians are unaffected by design:
 * benchmarks/routing.bench.js still imports the source dataset.
 *
 * Run: node benchmarks/dataset-load.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { compactDataset, expandDataset } from '../src/utils/compact-dataset.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRaw = readFileSync(join(root, 'src', 'data', 'routes.json'));
const source = JSON.parse(sourceRaw.toString('utf8'));
const minified = JSON.stringify(source);
const compactText = JSON.stringify(compactDataset(source));

/**
 * @param {string} label
 * @param {() => unknown} fn
 * @param {number} samples
 * @returns {number} Median milliseconds.
 */
function benchMedian(label, fn, samples = 200) {
  for (let i = 0; i < 20; i += 1) fn(); // warmup
  const times = [];
  for (let i = 0; i < samples; i += 1) {
    const start = process.hrtime.bigint();
    fn();
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  console.log(`  ${label.padEnd(44)} median ${median.toFixed(3)} ms  (n=${samples})`);
  return median;
}

console.log('Dataset load cost (parse+expand, fetch excluded; Node zlib gzipSync default level)');
console.log(`  source pretty      raw ${sourceRaw.length} B  gzip ${gzipSync(sourceRaw).length} B`);
console.log(`  source minified    raw ${Buffer.byteLength(minified)} B  gzip ${gzipSync(minified).length} B  (pre-PR-04 embedded baseline)`);
console.log(`  compact asset      raw ${Buffer.byteLength(compactText)} B  gzip ${gzipSync(compactText).length} B  (PR-04 dist/assets/dataset.json)`);

const baseline = benchMedian('baseline: parse minified source (static import)', () => JSON.parse(minified));
const next = benchMedian('PR-04: parse compact asset + expandDataset', () => expandDataset(JSON.parse(compactText)));
console.log(`  delta median ${next.toFixed(3)} ms vs ${baseline.toFixed(3)} ms (${(((next - baseline) / baseline) * 100).toFixed(1)}%) — informational only, sub-millisecond either way.`);
