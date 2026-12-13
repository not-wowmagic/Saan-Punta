import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

// Merge (do not replace) the Vite config so the React plugin stays active
// under Vitest. Unit/regression suite only (src/**/__tests__); Playwright
// specs live in e2e/ and run via `npm run test:e2e`.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      // All-pairs parity harness (95k golden comparisons) runs separately
      // via `npm run test:parity` (vitest.parity.config.js), not in `npm test`.
      exclude: [
        '**/node_modules/**',
        'e2e/**',
        'dist/**',
        'src/utils/__tests__/parity-default.test.js',
        'src/utils/__tests__/parity-profiles.test.js',
        'src/utils/__tests__/parity-fareprefs.test.js',
        'src/utils/__tests__/parity-caps.test.js'
      ]
    }
  })
);
