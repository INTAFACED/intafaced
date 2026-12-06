import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = Number(process.env.WAY_IN_PORT ?? 3223);

// The way in (sign in, create account and the code) walked in a browser at a phone's and a desk's size, against the
// customer app with a mocked API. No real service is contacted (issue 13833).
//   pnpm exec playwright test --config apps/customer/src/features/public/way-in.playwright.config.mjs
export default defineConfig({
  testDir: '.',
  testMatch: 'way-in.browser.pw.mjs',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  reporter: 'list',
  outputDir: join(tmpdir(), 'intafaced-way-in-results'),
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    locale: 'en-US',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    // Set WAY_IN_CHROMIUM to a Chromium binary when the one Playwright expects is not installed.
    launchOptions: process.env.WAY_IN_CHROMIUM ? { executablePath: process.env.WAY_IN_CHROMIUM } : {},
  },
  webServer: {
    command: `pnpm --filter @intafaced/customer exec vite --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    cwd: new URL('../../../../..', import.meta.url).pathname,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
