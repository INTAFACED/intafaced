import { defineConfig, mergeConfig } from 'vitest/config';
import app from './vite.config';
import { aheadFiles, clockAhead } from './scripts/clock-readers.mjs';

process.env.TZ = 'UTC';
process.env.LC_ALL = 'en_US.UTF-8';

export default defineConfig((env) => {
  const config = mergeConfig(app(env), {
    test: {
      include: ['src/app/render-record/**/*.compare.tsx'],
      passWithNoTests: process.argv.some((arg) => arg.startsWith('--shard')) || Boolean(process.env.INTAFACED_VITEST_SHARD?.trim()),
      environment: 'happy-dom',
      testTimeout: 120_000,
      pool: 'forks',
      execArgv: ['--expose-gc'],
      onUnhandledError: (error) => !String((error as Error)?.stack ?? '').includes('vendor/lightweight-charts.standalone'),
    },
  });
  if (clockAhead()) config.test = { ...config.test, include: aheadFiles('render') };
  return config;
});
