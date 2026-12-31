import { defineConfig, mergeConfig } from 'vitest/config';

// Before the ordinary run's settings are read: they keep what is set.
process.env.PAYOUT_DESK_TEST_CHAIN = 'anvil';
const { default: short } = await import('./vitest.config.js');

/**
 * Everything against the real server on Anvil, with Circle's, Safe's and our own real contracts, and more random sequences. Needs Anvil and
 * solc 0.8.28 (name them in ANVIL and SOLC), and fails without them. About 50 minutes: `SEQUENCES` in memory take two seconds each,
 * `SERVER_SEQUENCES` on Anvil a quarter of a minute.
 */
export default mergeConfig(
  short,
  defineConfig({
    test: {
      include: ['test/e2e/**/*.test.ts', 'test/sim/**/*.test.ts'],
      testTimeout: 3_600_000,
      env: {
        PAYOUT_DESK_TEST_CHAIN: 'anvil',
        SEQUENCES: process.env.SEQUENCES ?? '400',
        SERVER_SEQUENCES: process.env.SERVER_SEQUENCES ?? '60',
      },
    },
  }),
);
