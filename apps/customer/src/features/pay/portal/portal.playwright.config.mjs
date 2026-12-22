import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const port = process.env.PORTAL_PW_PORT ?? '3226';
export default defineConfig({
  testDir: '.',
  testMatch: 'portal.pw.mjs',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  outputDir: process.env.PORTAL_PW_OUT ?? '/tmp/intafaced-portal-browser-results',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    ...(process.env.PORTAL_CHROMIUM ? { launchOptions: { executablePath: process.env.PORTAL_CHROMIUM } } : {}),
  },
  webServer: {
    command: `pnpm --filter @intafaced/customer exec vite --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    cwd: fileURLToPath(new URL('../../../../../..', import.meta.url)),
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
