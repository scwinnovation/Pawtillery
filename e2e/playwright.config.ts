import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const PORT = 4100;

/**
 * The webServer's data directory: a fresh temp dir per run, so e2e accounts never land in
 * `./data`. Playwright loads this config in the runner and again in each worker; the workers
 * inherit the runner's env, so only the runner makes the dir, and it removes it when it exits.
 */
if (!process.env.GAME_E2E_DATA_DIR) {
  const dir = mkdtempSync(join(tmpdir(), 'game-e2e-'));
  process.env.GAME_E2E_DATA_DIR = dir;
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
}

/**
 * End-to-end: the built client served by the real server in e2e mode (GAME_E2E=1: fixed seed,
 * the flat `e2e-flat` map allowed) with the dev sign-in provider (GAME_DEV_AUTH=1, which the server
 * refuses under NODE_ENV=production). Run with `npm run e2e`, which builds the client first.
 * ranked.spec.ts runs its own server as well, since it restarts it.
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
    env: {
      GAME_E2E: '1',
      GAME_DEV_AUTH: '1',
      NODE_ENV: 'development',
      DATA_DIR: process.env.GAME_E2E_DATA_DIR,
      PORT: String(PORT),
    },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
