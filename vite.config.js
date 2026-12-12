import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { compactDataset, DATASET_ASSET_PATH } from './src/utils/compact-dataset.js';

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

export default defineConfig({
  plugins: [react(), compactDatasetPlugin()],
});
