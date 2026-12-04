import { defineConfig } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PERPS_FIT_PORT ?? 4383);
const out = process.env.PERPS_FIT_DIST ?? join(tmpdir(), 'intafaced-perps-fit-dist');

/**
 * The perp desk's docked frame on the demo world (apps/customer/tests/demo-world: every /api call answered or refused, no
 * service, the clock frozen), in a production build. Beside it, how the desk's overlays move (desk-motion.pw.mjs): each
 * part's duration, curve and start offset, read from the stylesheets the app ships, with and without reduced motion; and
 * how a panel moved settles and an order sent shows (desk-moves.pw.mjs).
 * The packages the app reads must be built first:
 *   pnpm exec turbo run build --filter=@intafaced/customer^...
 *   pnpm exec playwright test --config apps/customer/src/screens/trade/perps/perps-fit.playwright.config.mjs
 * PERPS_FIT_CHROMIUM names a Chromium binary when the one Playwright expects is not installed.
 */
const config = defineConfig({
  testDir: here,
  testMatch: ['perps-fit.pw.mjs', 'desk-motion.pw.mjs', 'desk-moves.pw.mjs'],
  workers: 1,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 10000 },
  reporter: [['list']],
  outputDir: join(tmpdir(), 'intafaced-perps-fit-results'),
  webServer: {
    command: `pnpm exec vite build --outDir ${out} --emptyOutDir && pnpm exec vite preview --outDir ${out} --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: join(here, '../../../..'),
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
