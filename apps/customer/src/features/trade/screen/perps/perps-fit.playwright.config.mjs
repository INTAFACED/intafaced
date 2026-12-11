import { defineConfig } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PERPS_FIT_PORT ?? 4383);
const out = process.env.PERPS_FIT_DIST ?? join(tmpdir(), 'intafaced-perps-fit-dist');
/** PERPS_FIT_SHARD `<n>/<of>` runs that part of the desk checks (customer-money-browser.yml's desk job); unset, all of them. */
const part = /^(\d+)\/(\d+)$/.exec(process.env.PERPS_FIT_SHARD ?? '');

/**
 * The perp desk's docked frame on the demo world (apps/customer/tests/demo-world: every /api call answered or refused, no
 * service, the clock frozen), in a production build. The packages the app reads must be built first:
 *   pnpm exec turbo run build --filter=@intafaced/customer^...
 *   pnpm exec playwright test --config apps/customer/src/features/trade/screen/perps/perps-fit.playwright.config.mjs
 * PERPS_FIT_CHROMIUM names a Chromium binary when the one Playwright expects is not installed.
 */
const config = defineConfig({
  testDir: here,
  testMatch: 'desk-fit/*.pw.mjs',
  // Three at once: each test has its own page, its own routes and its own demo node on an ephemeral port, so none shares
  // state. In CI each part of the desk job runs one shard of the files (held by tooling/ci/money-browser-time.test.mjs).
  workers: 3,
  shard: part ? { current: Number(part[1]), total: Number(part[2]) } : null,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 10000 },
  reporter: [['list']],
  outputDir: join(tmpdir(), 'intafaced-perps-fit-results'),
  webServer: {
    command: `pnpm exec vite build --outDir ${out} --emptyOutDir && pnpm exec vite preview --outDir ${out} --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: join(here, '../../../../..'),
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
    launchOptions: process.env.PERPS_FIT_CHROMIUM ? { executablePath: process.env.PERPS_FIT_CHROMIUM } : {},
  },
});

export default config;
