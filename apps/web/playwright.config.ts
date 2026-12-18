import { defineConfig, devices } from '@playwright/test';

// End-to-end tests against the built app (`pnpm --filter @fstg/web build` first).
// CHROMIUM_PATH can point at an already-installed Chromium.
const executablePath = process.env.CHROMIUM_PATH || undefined;
// E2E_PORT lets two suites run side by side (default 4318)
const PORT = process.env.E2E_PORT ?? '4318';

export default defineConfig({
  testDir: './e2e',
  outputDir: '../../test-results',
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    launchOptions: { executablePath },
    trace: 'off',
    // skip the first-run welcome in every test except the one that checks it
    storageState: {
      cookies: [],
      origins: [
        {
          origin: `http://127.0.0.1:${PORT}`,
          localStorage: [{ name: 'fstg.welcomed', value: '1' }],
        },
      ],
    },
  },
  webServer: {
    command: `pnpm exec vite preview --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    {
      name: 'phone',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        launchOptions: { executablePath },
      },
    },
    {
      name: 'desktop',
      use: { viewport: { width: 1440, height: 900 }, launchOptions: { executablePath } },
    },
  ],
});
