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
 * modal; primary input control). Final: JS 128,911B (index 82,841B +
 * RouteMap 46,070B), still OVER the 100KB budget by 26,511B. Per the §6
 * waiver recorded in DECISIONS.md, JS stays in explicit REPORT mode
 * (JS_HARD_FAIL=false) until PR-15 makes the final hard-fail-or-waiver
 * call. The index chunk alone (82,841B) is under 100KB; the lazy
 * Leaflet chunk carries the total over. CSS hard-fail unchanged.
 *
 * ── FINAL DECISION (PR-15 slice 5): CSS hard-fails, JS ships under a
 *    documented §6 waiver. See DECISIONS.md "PR-15 ... slice 5".
 *
 * The waiver is arithmetic, re-measured by this script on every gate run
 * (Node zlib gzipSync, default level):
 *
 *   JS total        137,594 B   (index 89,883 B + lazy RouteMap 47,711 B)
 *   Budget          102,400 B   -> over by 35,194 B
 *   Initial chunk   89,883 B    -> under by 12,517 B (hard-failed below)
 *   Leaflet alone   42,706 B    -> 89.5% of the lazy chunk
 *
 * Ladder rungs, in the order attempted:
 *   rung 1  react-leaflet -> direct Leaflet wrapper  -1,354 B  DONE (PR-08)
 *   rung 2  lucide-react -> inline SVG icon data     -1,945 B  DONE (PR-08)
 *   rung 3  lazy DisclaimerModal        <= -4,828 B  DECLINED (auto-opens)
 *   rung 4  lazy SearchableDropdown     <= -4,332 B  DECLINED (primary input)
 *   rung 5  remove Leaflet entirely    -42,706 B     OUT OF SCOPE (is the map)
 *
 * Rungs 3-4 are UPPER bounds (probed with React external; shared deps stay in
 * the index chunk), so even applying both leaves 128,434 B - 26,034 B over.
 * Rung 5 is the only rung whose arithmetic closes the budget, and it does so
 * by deleting a shipped feature. No unexplored rung remains: the floor is
 * structural, not laziness.
 *
 * What the waiver never covers: CSS (hard fail, unchanged), the dataset
 * asset (must exist and be non-empty), and the initial chunk. The claim that
 * carries the waiver - "the index chunk alone is under budget" - is itself
 * enforced as a hard fail.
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

// Assignment §4 budget constants.
//
// JS_HARD_FAIL is the PR-15 slice 5 decision, not an oversight: total JS
// cannot reach 100KB while the Leaflet map ships (see the header arithmetic
// and DECISIONS.md). The waiver covers the TOTAL only. CSS and the initial
// entry chunk are hard fails, so the waiver can never quietly become "no
// budget at all".
const JS_BUDGET_BYTES = 100 * 1024;
const CSS_BUDGET_BYTES = 15 * 1024;
const JS_HARD_FAIL = false;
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
        `${JS_BUDGET_BYTES}B budget (hard fail). The JS-total waiver is conditional on the first ` +
        'load staying under budget; see the header.'
    );
    failed = true;
  }
  if (jsTotal >= JS_BUDGET_BYTES) {
    if (JS_HARD_FAIL) {
      console.error(`\n✗ FAIL: JS gzip total ${jsTotal}B meets/exceeds ${JS_BUDGET_BYTES}B budget (hard fail).`);
      failed = true;
    } else {
      console.log(
        `\nREPORT (not a failure — PR-15 §6 waiver, DECISIONS.md): JS total over the 100KB budget by ` +
          `${jsTotal - JS_BUDGET_BYTES}B across ${jsFiles.length} chunks (${jsFiles.map((f) => `${f.name} ${f.gzip}B`).join(', ')}).`
      );
      console.log(
        `  The initial chunk alone is ${initialChunk.gzip}B (` +
          (initialChunk.gzip < JS_BUDGET_BYTES
            ? `under the budget by ${JS_BUDGET_BYTES - initialChunk.gzip}B`
            : `OVER the budget by ${initialChunk.gzip - JS_BUDGET_BYTES}B`) +
          '), and that check is a hard fail. CSS remains a hard fail.'
      );
    }
  } else {
    console.log('\n✓ JS total within 100KB budget.');
  }

  process.exit(failed ? 1 : 0);
}

main();
