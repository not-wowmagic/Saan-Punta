/**
 * Build-time service-worker assembly (PR-14 slice 2).
 *
 * `src/sw.js` is hand-written worker code with four placeholders; this
 * module fills them from the final bundle so:
 *   - the precache list is the real file list of this build (every file the
 *     build emitted, at any depth, so a future icon set or font directory is
 *     cached instead of silently missing offline);
 *   - the cache name carries a version derived from the bytes of every
 *     shipped file, the file names, and the worker source itself, so any
 *     shipped change produces a new cache and activate deletes the old one
 *     (honest updates, no manual bump to forget).
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Every file below `dir`, as POSIX-style paths relative to it (assets can
 * nest once the build emits an icon set or a font directory).
 *
 * @param {string} dir
 * @param {string} [prefix]
 * @returns {string[]}
 */
function listFiles(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      return entry.isDirectory() ? listFiles(join(dir, entry.name), relative) : [relative];
    })
    // Codepoint order, not localeCompare: the sort must not depend on the
    // host's locale or ICU build, or two machines would derive two versions
    // from identical bytes and every deploy would evict every user's cache.
    .sort();
}

/**
 * Reads what a built dist actually shipped into the values the worker
 * needs. Split out of the Vite plugin so the seed wiring is testable.
 *
 * The emitted directory is the list: every file under `dist`, at any depth
 * (Vite copies `public/` subdirectories to the dist root), except the worker
 * being written. Nothing is named by hand, so a new `public/` file or asset
 * type ships cached.
 *
 * @param {string} distDir Built output directory (e.g. `dist`).
 * @param {string} base Vite base path (`/`).
 * @param {string} datasetAsset Dataset path relative to dist (e.g. `assets/dataset.json`).
 * @returns {{precache: string[], versionSeed: Buffer[], datasetUrl: string}}
 */
export function readServiceWorkerInputs(distDir, base, datasetAsset) {
  const files = listFiles(distDir).filter((name) => name !== 'sw.js');
  return {
    precache: files.map((name) => `${base}${name}`),
    // Every shipped byte plus its path: a public file the build copies
    // verbatim keeps its filename, so hashing names alone would let a
    // content-only change reuse the previous cache and serve the stale copy
    // forever.
    versionSeed: files.map((name) => ({ path: name, bytes: readFileSync(join(distDir, name)) })),
    datasetUrl: `${base}${datasetAsset}`
  };
}

/**
 * @param {Object} input
 * @param {string} input.source `src/sw.js` text.
 * @param {string} input.base Vite base path (`/`).
 * @param {string[]} input.precache Same-origin paths to cache at install.
 * @param {Array<{path: string, bytes: Buffer}>} input.versionSeed Shipped files to hash.
 * @param {string} input.datasetUrl Same-origin dataset URL the worker refreshes.
 * @returns {{version: string, source: string}}
 */
export function buildServiceWorker({ source, base, precache, versionSeed, datasetUrl }) {
  // The filled tokens are part of what ships, so they are part of the
  // version: a base or dataset path change alone produces different worker
  // bytes and must not reuse the previous cache name.
  const hash = createHash('sha256').update(source).update(`\u0000${base}\u0000${datasetUrl}\u0000`);
  for (const file of versionSeed) {
    // Frame each file by path and length. Concatenating raw bytes lets a
    // change that moves bytes across a file boundary hash identically
    // ("abc"+"def" vs "abcdef"+""), which would keep a stale cache name.
    hash.update(`\u0000${file.path}\u0000${file.bytes.length}\u0000`).update(file.bytes);
  }
  const version = hash.update(JSON.stringify(precache)).digest('hex').slice(0, 12);
  const filled = source
    .replace("'__SW_VERSION__'", JSON.stringify(version))
    .replace("'__SW_BASE__'", JSON.stringify(base))
    .replace("'__SW_DATASET__'", JSON.stringify(datasetUrl))
    .replace('__SW_PRECACHE__', () => JSON.stringify(precache));
  return { version, source: filled };
}
