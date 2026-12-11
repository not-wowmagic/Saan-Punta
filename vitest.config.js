import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

// Merge (do not replace) the Vite config so the React plugin stays active
// under Vitest. Unit/regression suite only (src/**/__tests__); Playwright
// specs live in e2e/ and run via `npm run test:e2e`.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      exclude: ['**/node_modules/**', 'e2e/**', 'dist/**']
    }
  })
);
