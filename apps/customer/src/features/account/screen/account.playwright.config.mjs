import { defineConfig } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.ACCOUNT_HARNESS_PORT ?? 4351);

// Runs the Account screen in a bare harness page with a mocked API, no real service; CI: customer-money-browser.yml.
//   pnpm exec playwright test --config apps/customer/src/features/account/screen/account.playwright.config.mjs
// Screenshots go to ACCOUNT_SHOTS (outside the repo; reference images are never committed).
export default defineConfig({
  testDir: here,
  testMatch: 'account.pw.mjs',
  workers: 1,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 7000 },
  reporter: [['list']],
  outputDir: join(process.env.ACCOUNT_SHOTS ?? join(tmpdir(), 'intafaced-account-shots'), 'browser-results'),
  webServer: {
    command: `pnpm exec vite --config ${join(here, 'account.harness.vite.config.mjs')}`,
    cwd: join(here, '../../../..'),
    url: `http://127.0.0.1:${port}/`,
    env: { ACCOUNT_HARNESS_PORT: String(port) },
    reuseExistingServer: false,
    timeout: 60000,
  },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    timezoneId: 'UTC',
    locale: 'en-US',
    viewport: { width: 1440, height: 900 },
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    // Set ACCOUNT_CHROMIUM to a Chromium binary when the one Playwright expects is not installed.
    launchOptions: process.env.ACCOUNT_CHROMIUM ? { executablePath: process.env.ACCOUNT_CHROMIUM } : {},
  },
});
