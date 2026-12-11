import { defineConfig } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.DESK_HARNESS_PORT ?? 4347);

export default defineConfig({
  testDir: here,
  testMatch: 'desk.pw.mjs',
  workers: 1,
  retries: 0,
  timeout: 90000,
  expect: { timeout: 8000 },
  reporter: [['list']],
  outputDir: join(process.env.DESK_SHOTS ?? join(tmpdir(), 'intafaced-desk-shots'), 'browser-results'),
  webServer: {
    command: `pnpm exec vite --config ${join(here, 'desk.harness.vite.config.mjs')}`,
    cwd: join(here, '../../../../..'),
    url: `http://127.0.0.1:${port}/`,
    env: { DESK_HARNESS_PORT: String(port) },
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
    launchOptions: process.env.DESK_CHROMIUM ? { executablePath: process.env.DESK_CHROMIUM } : {},
  },
});
