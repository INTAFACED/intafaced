import { defineConfig } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { findChromiumExecutable } from '../../../tooling/uiproof/playwright-browsers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.APP_SCREENS_PORT ?? 4791);
const chromium = process.env.APP_SCREENS_CHROMIUM ?? findChromiumExecutable();

// The APP system's built Home, Money and Move money screens, used the way a person does (app-screens.pw.mjs). Built
// first, then served as built.
export default defineConfig({
  testDir: here,
  testMatch: 'app-screens.pw.mjs',
  workers: 1,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 7000 },
  reporter: [['list']],
  outputDir: join(process.env.APP_SCREENS_SHOTS ?? join(tmpdir(), 'intafaced-app-screens'), 'browser-results'),
  webServer: {
    command: `pnpm exec vite build --config ${join(here, 'vite.config.mjs')} && pnpm exec vite preview --config ${join(here, 'vite.config.mjs')}`,
    cwd: join(here, '..'),
    url: `http://127.0.0.1:${port}/`,
    env: { APP_SCREENS_PORT: String(port) },
    reuseExistingServer: false,
    timeout: 120000,
  },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    timezoneId: 'UTC',
    locale: 'en-US',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    launchOptions: chromium ? { executablePath: chromium } : {},
  },
});
