import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config for the Applizor ERP frontend e2e smoke suite.
 *
 * The dev server is expected to already be running on :3000 (it is started
 * outside of Playwright in this workspace); `reuseExistingServer` makes sure
 * Playwright never restarts it. If it is not running, Playwright starts it.
 */
const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list']],
  // Next dev compiles routes on first hit; give assertions room for a cold compile.
  expect: {
    timeout: 15_000,
  },
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
