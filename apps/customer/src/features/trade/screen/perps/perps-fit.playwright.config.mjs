import { defineConfig } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PERPS_FIT_PORT ?? 4383);
const out = process.env.PERPS_FIT_DIST ?? join(tmpdir(), 'intafaced-perps-fit-dist');
const part = /^(\d+)\/(\d+)$/.exec(process.env.PERPS_FIT_SHARD ?? '');

const config = defineConfig({
  testDir: here,
  testMatch: 'desk-fit/*.pw.mjs',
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
