import { defineConfig, devices } from '@playwright/test';

const PORT = 4100;

/**
 * End-to-end: the built client served by the real server in e2e mode (PAW_E2E=1: fixed seed,
 * the flat `e2e-flat` map allowed). Run with `npm run e2e`, which builds the client first.
 */
export default defineConfig({
  testDir: '.',
  outputDir: './test-results',
  // A whole match: up to 60 turns of up to 20 s each, though a hitting match takes a minute or two.
  timeout: 10 * 60_000,
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm start',
    cwd: '..',
    url: `http://localhost:${PORT}`,
    env: { PAW_E2E: '1', PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
