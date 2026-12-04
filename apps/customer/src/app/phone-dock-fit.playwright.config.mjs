import { defineConfig } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PHONE_DOCK_FIT_PORT ?? 4385);
const out = process.env.PHONE_DOCK_FIT_DIST ?? join(tmpdir(), 'intafaced-phone-dock-fit-dist');

/**
 * The shell's top-bar menus at phone size on the demo world (apps/customer/tests/demo-world: every /api call answered or
 * refused, no service, the clock frozen), in a production build: no control in them lies under the phone's bottom dock.
 * The packages the app reads must be built first:
 *   pnpm exec turbo run build --filter=@intafaced/customer^...
 *   pnpm exec playwright test --config apps/customer/src/app/phone-dock-fit.playwright.config.mjs
 * PHONE_DOCK_FIT_CHROMIUM names a Chromium binary when the one Playwright expects is not installed.
 */
const config = defineConfig({
  testDir: here,
  testMatch: 'phone-dock-fit.pw.mjs',
  workers: 1,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 10000 },
  reporter: [['list']],
  outputDir: join(tmpdir(), 'intafaced-phone-dock-fit-results'),
  webServer: {
    command: `pnpm exec vite build --outDir ${out} --emptyOutDir && pnpm exec vite preview --outDir ${out} --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: join(here, '../..'),
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 300000,
  },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    timezoneId: 'UTC',
    locale: 'en-US',
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
    launchOptions: process.env.PHONE_DOCK_FIT_CHROMIUM ? { executablePath: process.env.PHONE_DOCK_FIT_CHROMIUM } : {},
  },
});

export default config;
