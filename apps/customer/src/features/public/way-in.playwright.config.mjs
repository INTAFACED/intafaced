import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.WAY_IN_PORT ?? 3223);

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
    launchOptions: process.env.WAY_IN_CHROMIUM ? { executablePath: process.env.WAY_IN_CHROMIUM } : {},
  },
  webServer: {
    command: `pnpm --filter @intafaced/customer exec vite --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    cwd: fileURLToPath(new URL('../../../../..', import.meta.url)),
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
