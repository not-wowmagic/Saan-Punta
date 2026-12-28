import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { compactDataset, DATASET_ASSET_PATH } from './src/utils/compact-dataset.js';
import { buildServiceWorker, readServiceWorkerInputs } from './scripts/sw-build.mjs';

// https://vite.dev/config/

// The compact dataset ships as a real, separately fetched .json asset at
// /assets/dataset.json (dist/assets/dataset.json). Source of truth stays
// src/data/routes.json; see src/utils/compact-dataset.js for the tuple
// layout. ponytail: no preview middleware on purpose — vite preview
// serves dist/, so e2e against preview genuinely proves the emitted
// asset (a preview handler here could mask a broken emit).
const DATASET_ASSET = DATASET_ASSET_PATH;

/**
 * @param {string} root Project root.
 * @returns {string} Compact dataset JSON text.
 */
function compactDatasetJson(root) {
  const source = JSON.parse(readFileSync(join(root, 'src', 'data', 'routes.json'), 'utf8'));
  return JSON.stringify(compactDataset(source));
}

function compactDatasetPlugin() {
  let root = process.cwd();
  let base = '/';
  return {
    name: 'compact-dataset',
    /**
     * @param {{root: string, base: string}} config Resolved Vite config.
     */
    configResolved(config) {
      root = config.root;
      base = config.base;
    },
    /**
     * @param {{middlewares: {use: (handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: (err?: unknown) => void) => void) => void}}} server Vite dev server.
     */
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url ?? '').split('?')[0] !== `${base}${DATASET_ASSET}`) {
          next();
          return;
        }
        try {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(compactDatasetJson(root));
        } catch (err) {
          next(err);
        }
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: DATASET_ASSET, source: compactDatasetJson(root) });
    }
  };
}

/**
 * Writes /sw.js after the build (PR-14 slice 2). The worker source is
 * hand-written (`src/sw.js`); this hook fills its four tokens (version,
 * base, precache list, dataset URL) from the files that were actually
 * written, so install caches exactly this build. closeBundle, not
 * generateBundle: the extracted CSS assets appear after user generateBundle
 * hooks run, so only the emitted directory is a complete list.
 * Dev has no sw.js on purpose: main.jsx only registers in production.
 */
function serviceWorkerPlugin() {
  let root = process.cwd();
  let base = '/';
  let outDir = 'dist';
  return {
    name: 'service-worker',
    // Build only: Vite also runs closeBundle when a dev server shuts down,
    // which would rewrite dist/sw.js from whatever stale dist/ is on disk
    // (or throw ENOENT when there is none).
    apply: 'build',
    /**
     * @param {{root: string, base: string, build: {outDir: string}}} config Resolved Vite config.
     */
    configResolved(config) {
      root = config.root;
      base = config.base;
      outDir = config.build.outDir;
    },
    closeBundle() {
      const dir = join(root, outDir);
      const { precache, versionSeed, datasetUrl } = readServiceWorkerInputs(dir, base, DATASET_ASSET);
      const { source } = buildServiceWorker({
        source: readFileSync(join(root, 'src', 'sw.js'), 'utf8'),
        base,
        precache,
        versionSeed,
        datasetUrl
      });
      writeFileSync(join(dir, 'sw.js'), source);
    }
  };
}

export default defineConfig({
  plugins: [react(), compactDatasetPlugin(), serviceWorkerPlugin()],
});
