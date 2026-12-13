import { defineConfig } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.IDLE_ROOMS_PORT ?? 4394);
const out = process.env.IDLE_ROOMS_DIST ?? join(tmpdir(), 'intafaced-idle-rooms-dist');

export default defineConfig({
  testDir: here,
  testMatch: 'idle-rooms.pw.mjs',
  workers: 3,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 10000 },
  reporter: [['list']],
  outputDir: join(tmpdir(), 'intafaced-idle-rooms-results'),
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
  },
});
