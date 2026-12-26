import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

/** All of it against the real server, and many made-up worlds: about an hour. */
export default defineConfig({
  test: {
    ...TEST_BUDGET,
    include: ['test/e2e/**/*.test.ts', 'test/sim/**/*.test.ts'],
    globalSetup: ['test/support/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 1_200_000,
    hookTimeout: 1_200_000,
    env: { APP_ENV: 'test', TRADER_RECORD_WORLDS: process.env.TRADER_RECORD_WORLDS ?? '2000' },
  },
});
