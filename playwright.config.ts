import { defineConfig } from '@playwright/test'

// End-to-end tests against a running container: CI starts the image it just
// built (ci.yml, "Container checks"); locally, start one and point
// E2E_BASE_URL at it (README, "Local Development"). E2E_CONTAINER names the
// container so the restart test can restart it; without it, it is skipped.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  // One browser at a time: the tests share one container, and a local run
  // must stay light.
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:5858',
    // The installed Chrome, never a downloaded Chromium.
    channel: 'chrome',
    headless: true,
    viewport: { width: 1280, height: 800 },
  },
})
