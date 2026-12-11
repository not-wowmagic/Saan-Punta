import { defineConfig } from 'vitest/config';

// Unit/regression suite only (src/**/__tests__). Playwright specs live in
// e2e/ and run via `npm run test:e2e`; without this exclusion Vitest's
// default glob would try to collect them as unit tests.
export default defineConfig({
  test: {
    exclude: ['**/node_modules/**', 'e2e/**', 'dist/**']
  }
});
