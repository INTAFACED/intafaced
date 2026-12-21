import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  testDir: '.',
  testMatch: 'app.pw.mjs',
  workers: 1,
  fullyParallel: false,
  reporter: 'list',
  outputDir: '/tmp/intafaced-integrated-browser-results',
  use: { baseURL: 'http://127.0.0.1:3205', headless: true },
  webServer: {
    command: 'pnpm --filter @intafaced/customer exec vite --host 127.0.0.1 --port 3205',
    url: 'http://127.0.0.1:3205',
    cwd: fileURLToPath(new URL('../../..', import.meta.url)),
    reuseExistingServer: true,
    timeout: 30000,
  },
});
