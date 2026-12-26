import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

/**
 * What a change would break first, in less than ten minutes: the rules alone, the whole way, what a leader is told, what is refused, a lost order, a day that is
 * closed, a kill, and two copies side by side. `PARTNER_DESK_SHORT= pnpm test` stops the service at every point where it can stop.
 */
export default defineConfig({
  test: {
    ...TEST_BUDGET,
    include: [
      'src/**/*.test.ts',
      'page/**/*.test.ts',
      'test/e2e/{break,close-today,crash,door,elsewhere,flow,leader,practice,refusals,two-copies}.test.ts',
    ],
    globalSetup: ['test/support/global-setup.ts'],
    // Each file starts servers and a venue of its own, one after the other.
    fileParallelism: false,
    // Only so that nothing hangs for ever. Ten times what the slowest one needs on a quiet computer.
    testTimeout: 300_000,
    hookTimeout: 240_000,
    // Of the kills only two, see `crash.test.ts`, and a quarter of the made-up days.
    env: { PARTNER_DESK_SHORT: process.env.PARTNER_DESK_SHORT ?? '1', JUDGE_STORIES: process.env.JUDGE_STORIES ?? '500' },
  },
});
