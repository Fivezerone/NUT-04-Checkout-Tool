import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  // Cold Chromium startup on Docker Desktop can outlast the default timeout.
  // Scanner timing is measured separately in the page with its own hard limit.
  timeout: process.env.CI ? 120_000 : 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    headless: true,
    viewport: { width: 1440, height: 900 },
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
