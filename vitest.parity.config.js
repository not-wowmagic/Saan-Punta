import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

// Parity harness suite only (all-pairs golden fixtures, see
// src/utils/__tests__/parity-harness.js). Excluded from the default
// `npm test` run in vitest.config.js; run via `npm run test:parity`.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: [
        'src/utils/__tests__/parity-default.test.js',
        'src/utils/__tests__/parity-profiles.test.js',
        'src/utils/__tests__/parity-fareprefs.test.js',
        'src/utils/__tests__/parity-caps.test.js'
      ]
    }
  })
);
