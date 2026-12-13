import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { compactDataset, DATASET_ASSET_PATH } from './src/utils/compact-dataset.js';
import { buildServiceWorker } from './scripts/sw-build.mjs';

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
 * hand-written (`src/sw.js`); this hook fills its version + precache tokens
 * from the files that were actually written, so install caches exactly this
 * build. closeBundle, not generateBundle: the extracted CSS assets appear
 * after user generateBundle hooks run, so only the emitted directory is a
 * complete list.
 * Dev has no sw.js on purpose: main.jsx only registers in production.
 */
function serviceWorkerPlugin() {
  let root = process.cwd();
  let base = '/';
  let outDir = 'dist';
  return {
    name: 'service-worker',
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
      const assetNames = readdirSync(join(dir, 'assets'))
        .filter((name) => name.endsWith('.js') || name.endsWith('.css'))
        .sort();
      const precache = [
        `${base}index.html`,
        `${base}manifest.webmanifest`,
        `${base}favicon.svg`,
        `${base}${DATASET_ASSET}`,
        ...assetNames.map((name) => `${base}assets/${name}`)
      ];
      // Hash the emitted bytes, not just the filenames: a dataset or
      // manifest change keeps its filename and must still bump the version.
      const versionSeed = [
        ...assetNames.map((name) => readFileSync(join(dir, 'assets', name), 'utf8')),
        readFileSync(join(dir, 'index.html'), 'utf8'),
        readFileSync(join(dir, DATASET_ASSET), 'utf8'),
        readFileSync(join(dir, 'manifest.webmanifest'), 'utf8'),
        readFileSync(join(dir, 'favicon.svg'), 'utf8')
      ].join('\n');
      const { source } = buildServiceWorker({
        source: readFileSync(join(root, 'src', 'sw.js'), 'utf8'),
        base,
        precache,
        versionSeed
      });
      writeFileSync(join(dir, 'sw.js'), source);
    }
  };
}

export default defineConfig({
  plugins: [react(), compactDatasetPlugin(), serviceWorkerPlugin()],
});
