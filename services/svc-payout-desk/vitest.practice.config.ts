import { defineConfig } from 'vitest/config';

/** Practice as the beta's guests have it, on Anvil: a program of this computer, or the one that ANVIL names. */
process.env.PAYOUT_DESK_TEST_CHAIN = 'anvil';

export default defineConfig({
  test: {
    globalSetup: ['test/support/global-setup.ts'],
    include: ['test/practice/**/*.test.ts'],
    hookTimeout: 600_000,
    teardownTimeout: 60_000,
    fileParallelism: false,
    env: { APP_ENV: 'test' },
  },
});
