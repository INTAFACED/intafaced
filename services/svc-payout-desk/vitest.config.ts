import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

/**
 * The short run: the rules alone, random sequences against a chain in memory, and the real server with a real Postgres on a pretend network.
 * Needs no Foundry and no browser. What only a real chain can show is said in README.md.
 */
// The set-up of the whole run has to know it too, and `env` below reaches only the tests.
process.env.PAYOUT_DESK_TEST_CHAIN ??= 'pretend';

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    globalSetup: ['test/support/global-setup.ts'],
    include: ['src/**/*.test.ts', 'test/sim/**/*.test.ts', 'test/e2e/{desk,flow,kill,kill-all-at-once,page,room,shut-out}.test.ts'],
    // Each file starts a network and servers of its own, one after the other.
    fileParallelism: false,
    // These only end a test that hangs. No test looks at how long something takes.
    testTimeout: 1_200_000,
    hookTimeout: 600_000,
    // Stopping Postgres can take a while on a busy machine.
    teardownTimeout: 60_000,
    env: { APP_ENV: 'test', PAYOUT_DESK_TEST_CHAIN: process.env.PAYOUT_DESK_TEST_CHAIN, SEQUENCES: process.env.SEQUENCES ?? '60' },
  },
});
