/**
 * Build-time service-worker assembly (PR-14 slice 2).
 *
 * `src/sw.js` is hand-written worker code with three placeholders; this
 * module fills them from the final bundle so:
 *   - the precache list is the real, hashed file list of this build;
 *   - the cache name carries a version derived from that list plus the
 *     dataset/manifest/favicon bytes, so any shipped change produces a new
 *     cache and activate deletes the old one (honest updates, no manual
 *     bump to forget).
 */
import { createHash } from 'node:crypto';

/**
 * @param {Object} input
 * @param {string} input.source `src/sw.js` text.
 * @param {string} input.base Vite base path (`/`).
 * @param {string[]} input.precache Same-origin paths to cache at install.
 * @param {string} input.versionSeed Bytes that must also change the version.
 * @returns {{version: string, source: string}}
 */
export function buildServiceWorker({ source, base, precache, versionSeed }) {
  const version = createHash('sha256')
    .update(versionSeed)
    .update(JSON.stringify(precache))
    .digest('hex')
    .slice(0, 12);
  const filled = source
    .replace("'__SW_VERSION__'", JSON.stringify(version))
    .replace("'__SW_BASE__'", JSON.stringify(base))
    .replace('__SW_PRECACHE__', JSON.stringify(precache));
  return { version, source: filled };
}
