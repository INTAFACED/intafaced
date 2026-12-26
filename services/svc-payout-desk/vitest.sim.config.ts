import { defineConfig } from 'vitest/config';

/** Thousands of random sequences against a chain in memory. Needs a Postgres and nothing else: no Anvil and no server process. */
export default defineConfig({
  test: {
    include: ['test/sim/**/*.test.ts'],
    testTimeout: 3_600_000,
    hookTimeout: 600_000,
    fileParallelism: false,
    env: { APP_ENV: 'test' },
  },
});
