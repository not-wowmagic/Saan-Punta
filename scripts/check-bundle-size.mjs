#!/usr/bin/env node
/**
 * Bundle-size gate for dist/assets.
 *
 * Budget definition (assignment §4, kept literal so later PRs measure
 * against the same constant): sum of ALL dist/assets/*.js gzip < 100KB
 * (lazy chunks included), CSS total < 15KB gzip.
 *
 * History: PR-01..PR-15 ran JS in REPORT mode/waiver while the Leaflet
 * map shipped (lazy RouteMap chunk ~42.7KB gzip of Leaflet alone; every
 * other ladder rung was measured and exhausted in PR-08). PR-19 removed
 * Leaflet and replaced the map with a static raster-tile + SVG overlay
 * (see DECISIONS.md "PR-19"): the lazy RouteMap chunk shrank from
 * 47,711 B to 6,927 B gzip and the JS total fell from 139,962 B to
 * 99,017 B gzip (initial 92,090 B + RouteMap 6,927 B; CSS 6,773 B),
 * closing the PR-15 §6 waiver. JS_HARD_FAIL is now true:
 * total JS, the initial index chunk, CSS and the dataset asset are all
 * hard fails.
 *
 * Gzip method is pinned: Node zlib gzipSync at its DEFAULT level, so the
 * baseline (docs/BASELINE.md) numbers are reproducible with this exact tool
 * on any OS. (Wave-0 used gzip-9; default-level numbers differ slightly,
 * expected.)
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

// Assignment §4 budget constants. All three are hard fails since PR-19
// removed Leaflet and closed the PR-15 §6 waiver (see header + DECISIONS.md).
const JS_BUDGET_BYTES = 100 * 1024;
const CSS_BUDGET_BYTES = 15 * 1024;
const JS_HARD_FAIL = true;
const INITIAL_CHUNK_HARD_FAIL = true;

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
  // The entry chunk is the one Vite names index-*.js; everything else is lazy.
  // The waiver's whole justification is "the initial payload is under budget",
  // so that number is reported next to the total and hard-failed on its own.
  const initialChunk = jsFiles.find((f) => f.name.startsWith('index-')) ?? jsFiles[0];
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
    `  JS  initial chunk ${initialChunk.gzip} B (${kb(initialChunk.gzip)}, ${initialChunk.name}) vs budget ${JS_BUDGET_BYTES} B (${kb(JS_BUDGET_BYTES)})` +
      (initialChunk.gzip < JS_BUDGET_BYTES ? ' — PASS' : ` — OVER by ${initialChunk.gzip - JS_BUDGET_BYTES} B (${kb(initialChunk.gzip - JS_BUDGET_BYTES)})`)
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
  if (INITIAL_CHUNK_HARD_FAIL && initialChunk.gzip >= JS_BUDGET_BYTES) {
    console.error(
      `\n✗ FAIL: initial JS chunk ${initialChunk.name} gzip ${initialChunk.gzip}B meets/exceeds ` +
        `${JS_BUDGET_BYTES}B budget (hard fail). The first load must stay under budget; see the header.`
    );
    failed = true;
  }
  if (jsTotal >= JS_BUDGET_BYTES) {
    if (JS_HARD_FAIL) {
      console.error(`\n✗ FAIL: JS gzip total ${jsTotal}B meets/exceeds ${JS_BUDGET_BYTES}B budget (hard fail).`);
      failed = true;
    } else {
      console.log(
        `\nREPORT (not a failure — JS_HARD_FAIL is false): JS total over the 100KB budget by ` +
          `${jsTotal - JS_BUDGET_BYTES}B across ${jsFiles.length} chunks (${jsFiles.map((f) => `${f.name} ${f.gzip}B`).join(', ')}).`
      );
    }
  } else {
    console.log('\n✓ JS total within 100KB budget.');
  }

  process.exit(failed ? 1 : 0);
}

main();
