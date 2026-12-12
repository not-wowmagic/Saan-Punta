import { defineConfig } from '@playwright/test';
import fs from 'node:fs';

// Minimal harness promised in TESTING.md: Playwright against the production
// build (vite preview over dist/) with all external network mocked in-spec.
// Uses the bundled Chromium when present; falls back to a system Chrome
// install (this dev machine) via PLAYWRIGHT_CHROMIUM_PATH or the default
// Windows location.
const winChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const chromePath =
  process.env.PLAYWRIGHT_CHROMIUM_PATH ?? (fs.existsSync(winChrome) ? winChrome : undefined);

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    // CI uploads test-results/ on failure; keep the artifacts it uploads.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: chromePath ? { executablePath: chromePath } : {}
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 120_000
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }]
});
