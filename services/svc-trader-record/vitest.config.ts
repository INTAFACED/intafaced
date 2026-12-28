import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

/** The times are only there so that nothing hangs for ever. How fast this computer is proves nothing. */
export default defineConfig({
  test: {
    ...TEST_BUDGET,
    projects: [
      {
        extends: true,
        // Needs no server, no database and no network.
        test: {
          name: 'judge',
          include: ['test/judge/**/*.test.ts', 'test/sim/**/*.test.ts'],
          testTimeout: 600_000,
          hookTimeout: 600_000,
        },
      },
      {
        extends: true,
        // With a real server and a real Postgres. The longer ones run with `test:long`.
        test: {
          name: 'server',
          include: ['test/e2e/{flow,own-link,settings,service,delete,two-copies,verify-limits}.test.ts'],
          globalSetup: ['test/support/global-setup.ts'],
          // After the others, and each file starts servers of its own, one after the other.
          sequence: { groupOrder: 1 },
          fileParallelism: false,
          testTimeout: 1_200_000,
          hookTimeout: 1_200_000,
          env: { APP_ENV: 'test' },
        },
      },
    ],
  },
});
