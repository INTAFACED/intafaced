import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  testDir: '.',
  testMatch: 'loans.pw.mjs',
  workers: 1,
  fullyParallel: false,
  reporter: 'list',
  outputDir: '/tmp/intafaced-loans-browser-results',
  use: { baseURL: 'http://127.0.0.1:3227', headless: true },
  webServer: {
    command: process.env.REVIEW_CUSTOMER_ARTIFACT
      ? 'pnpm --filter @intafaced/customer exec vite preview --host 127.0.0.1 --port 3227 --strictPort --outDir "$REVIEW_CUSTOMER_ARTIFACT"'
      : 'pnpm --filter @intafaced/customer exec vite --host 127.0.0.1 --port 3227',
    url: 'http://127.0.0.1:3227',
    cwd: fileURLToPath(new URL('../../..', import.meta.url)),
    reuseExistingServer: false,
    timeout: 30000,
  },
});
