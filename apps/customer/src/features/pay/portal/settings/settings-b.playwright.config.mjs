import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const port = process.env.PORTAL_PW_PORT ?? '3226';
export default defineConfig({
  testDir: '.',
  testMatch: 'settings-b.pw.mjs',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: 'list',
  outputDir: '/tmp/intafaced-settings-b-browser-results',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    viewport: { width: 1440, height: 1000 },
    ...(process.env.PORTAL_CHROMIUM ? { launchOptions: { executablePath: process.env.PORTAL_CHROMIUM } } : {}),
  },
  webServer: {
    command: `pnpm --filter @intafaced/customer exec vite --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    cwd: fileURLToPath(new URL('../../../../../../..', import.meta.url)),
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
