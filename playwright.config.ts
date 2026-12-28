import { defineConfig } from '@playwright/test';

const chromePath = process.env.PLAYWRIGHT_CHROME_PATH
  ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: `test-results/run-${Date.now()}`,
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    trace: 'off',
    launchOptions: chromePath ? { executablePath: chromePath } : {},
  },
  webServer: [
    {
      command: 'node ../../node_modules/vite/bin/vite.js --port 4173 --strictPort --host 127.0.0.1',
      cwd: 'apps/standalone',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 120000,
    },
    {
      command: 'node ../../node_modules/vite/bin/vite.js --port 4174 --strictPort --host 127.0.0.1',
      cwd: 'apps/playground',
      url: 'http://127.0.0.1:4174',
      reuseExistingServer: !process.env.CI,
      timeout: 120000,
    },
  ],
});
