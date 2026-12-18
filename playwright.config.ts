import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  // Cold Chromium startup on Docker Desktop can outlast the default timeout.
  // Scanner timing is measured separately in the page with its own hard limit.
  timeout: process.env.CI ? 120_000 : 30_000,
  fullyParallel: false,
  workers: 1,
  outputDir: 'e2e/results/artifacts',
  reporter: [['list'], ['junit', { outputFile: 'e2e/results/playwright.xml' }]],
  use: {
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        channel: 'chromium',
      },
    },
  ],
})
