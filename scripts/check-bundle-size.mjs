#!/usr/bin/env node
/**
 * Bundle-size gate for dist/assets.
 *
 * Budget definition (assignment §4, kept literal so later PRs measure
 * against the same constant): sum of ALL dist/assets/*.js gzip < 100KB
 * (lazy chunks included), CSS total < 15KB gzip.
 *
 * Lead budget decision (PR-01, recorded verbatim in DECISIONS.md): Wave-0
 * measured JS gzip-9 total 145,808B (index 93,120B + RouteMap 52,688B), CSS
 * 11,020B (pass). The ladder estimate (~20-28KB saving) cannot reach 100KB
 * parity-locked (floor ~128KB before app growth), so JS ships in REPORT
 * mode (prints overage vs 100KB, exits 0) until the PR-08 budget checkpoint
 * re-evaluates the ladder; PR-15 flips JS_HARD_FAIL to true or records a
 * waiver with per-chunk numbers. CSS is a hard fail from day one.
 *
 * PR-08 budget checkpoint (DECISIONS.md, PR-08 section): ladder rungs
 * re-evaluated and exhausted. react-leaflet deleted (-1,354B), lucide-react
 * replaced by inline SVGs from its own icon data (-1,945B in-bundle),
 * lazy DisclaimerModal/SearchableDropdown DECLINED (auto-open compliance
 * modal; primary input control). Final: JS 128,706B (index 82,783B +
 * RouteMap 45,923B), still OVER the 100KB budget by 26,306B. Per the §6
 * waiver recorded in DECISIONS.md, JS stays in explicit REPORT mode
 * (JS_HARD_FAIL=false) until PR-15 makes the final hard-fail-or-waiver
 * call. The index chunk alone (82,783B) is under 100KB; the lazy
 * Leaflet chunk carries the total over. CSS hard-fail unchanged.
 *
 * Gzip method is pinned: Node zlib gzipSync at its DEFAULT level, so
 * BASELINE.md numbers are reproducible with this exact tool on any OS.
 * (Wave-0 used gzip-9; default-level numbers differ slightly, expected.)
 *
 * PR-04: the transit dataset ships as a separately fetched .json asset
 * (dist/assets/dataset.json, emitted by the compact-dataset Vite plugin
 * from src/data/routes.json). The script reports .json assets alongside
 * JS/CSS with the same gzip method and hard-fails when none exists (a
 * missing asset means the plugin emit broke), but JS/CSS gates are
 * unchanged: dataset bytes are reported, never gated. The source file
 * measurement stays as a cross-check line.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

// Assignment §4 budget constants. JS is in REPORT mode under the PR-08
// §6 waiver (DECISIONS.md) until PR-15 flips it to hard-fail or records
// the final waiver; see header comment. CSS is always a hard fail.
const JS_BUDGET_BYTES = 100 * 1024;
const CSS_BUDGET_BYTES = 15 * 1024;
const JS_HARD_FAIL = false;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const assetsDir = join(root, 'dist', 'assets');

function gzipBytes(filePath) {
  return gzipSync(readFileSync(filePath)).length;
}

/**
 * Lists build assets of one extension sorted by gzip size descending.
 *
 * @param {string} ext ".js" or ".css"
 * @returns {Array<{name: string, raw: number, gzip: number}>}
 */
function listAssets(ext) {
  return readdirSync(assetsDir)
    .filter((name) => name.endsWith(ext))
    .map((name) => {
      const fullPath = join(assetsDir, name);
      return { name, raw: statSync(fullPath).size, gzip: gzipBytes(fullPath) };
    })
    .sort((a, b) => b.gzip - a.gzip);
}

function main() {
  if (!existsSync(assetsDir)) {
    console.error(`✗ No dist/assets at ${assetsDir}. Run "npm run build" first.`);
    process.exit(1);
  }

  const jsFiles = listAssets('.js');
  const cssFiles = listAssets('.css');
  const jsonFiles = listAssets('.json');
  if (jsFiles.length === 0) {
    console.error('✗ No .js assets in dist/assets. Run "npm run build" first.');
    process.exit(1);
  }

  const datasetPath = join(root, 'src', 'data', 'routes.json');
  const datasetRaw = statSync(datasetPath).size;
  const datasetGzip = gzipBytes(datasetPath);

  console.log('Bundle size report (gzip = Node zlib gzipSync, default level)');
  console.log('='.repeat(64));
  const printTable = (/** @type {string} */ title, /** @type {ReturnType<typeof listAssets>} */ files) => {
    console.log(`\n${title}`);
    for (const file of files) {
      console.log(
        `  ${file.name.padEnd(40)} raw ${String(file.raw).padStart(8)} B  gzip ${String(file.gzip).padStart(8)} B`
      );
    }
  };
  printTable('JavaScript (dist/assets/*.js, lazy chunks included):', jsFiles);
  printTable('CSS (dist/assets/*.css):', cssFiles);
  printTable('Dataset asset (dist/assets/*.json, separately fetched, reported not gated):', jsonFiles);

  const jsTotal = jsFiles.reduce((sum, f) => sum + f.gzip, 0);
  const cssTotal = cssFiles.reduce((sum, f) => sum + f.gzip, 0);
  const jsonTotal = jsonFiles.reduce((sum, f) => sum + f.gzip, 0);
  const kb = (/** @type {number} */ bytes) => `${(bytes / 1024).toFixed(2)}KB`;

  console.log('\nDataset (reported alongside, not gated, measured with same method):');
  console.log(`  ${'dist/assets/*.json total'.padEnd(40)} raw ${String(jsonFiles.reduce((s, f) => s + f.raw, 0)).padStart(8)} B  gzip ${String(jsonTotal).padStart(8)} B`);
  console.log(`  ${'src/data/routes.json (source)'.padEnd(40)} raw ${String(datasetRaw).padStart(8)} B  gzip ${String(datasetGzip).padStart(8)} B`);
  console.log('\nTotals vs budget (assignment §4):');
  console.log(
    `  JS  total ${jsTotal} B (${kb(jsTotal)}) vs budget ${JS_BUDGET_BYTES} B (${kb(JS_BUDGET_BYTES)})` +
      (jsTotal < JS_BUDGET_BYTES ? ' — PASS' : ` — OVER by ${jsTotal - JS_BUDGET_BYTES} B (${kb(jsTotal - JS_BUDGET_BYTES)})`)
  );
  console.log(
    `  CSS total ${cssTotal} B (${kb(cssTotal)}) vs budget ${CSS_BUDGET_BYTES} B (${kb(CSS_BUDGET_BYTES)})` +
      (cssTotal < CSS_BUDGET_BYTES ? ' — PASS' : ` — OVER by ${cssTotal - CSS_BUDGET_BYTES} B (${kb(cssTotal - CSS_BUDGET_BYTES)})`)
  );

  let failed = false;
  if (!jsonFiles.some((f) => f.name === 'dataset.json' && f.raw > 0)) {
    console.error('\n✗ FAIL: No non-empty dataset.json asset in dist/assets. The compact-dataset Vite plugin must emit assets/dataset.json — run "npm run build".');
    failed = true;
  }
  if (cssTotal >= CSS_BUDGET_BYTES) {
    console.error(`\n✗ FAIL: CSS gzip total ${cssTotal}B meets/exceeds ${CSS_BUDGET_BYTES}B budget (hard fail).`);
    failed = true;
  }
  if (jsTotal >= JS_BUDGET_BYTES) {
    if (JS_HARD_FAIL) {
      console.error(`\n✗ FAIL: JS gzip total ${jsTotal}B meets/exceeds ${JS_BUDGET_BYTES}B budget (hard fail).`);
      failed = true;
    } else {
      console.log(
        `\nREPORT (not a failure, PR-08 §6 waiver in DECISIONS.md): JS over 100KB budget by ` +
          `${jsTotal - JS_BUDGET_BYTES}B. Ladder exhausted at PR-08; PR-15 makes the final hard-fail-or-waiver call.`
      );
    }
  } else {
    console.log('\n✓ JS within 100KB budget.');
  }

  process.exit(failed ? 1 : 0);
}

main();
