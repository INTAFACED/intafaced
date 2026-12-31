import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

const shared = {
  ...TEST_BUDGET,
  // A process for each file: only a process, and no thread, can move to another time zone (test/unit/days.test.ts).
  pool: 'forks' as const,
  // The e2e files start real processes, and the PC is shared: one file at a time.
  fileParallelism: false,
  testTimeout: 300_000,
  hookTimeout: 300_000,
  env: { APP_ENV: 'test', INTAFACED_SCREENING_FAIL_CLOSED: 'off' },
};

export default defineConfig({
  test: {
    projects: [
      { test: { ...shared, name: 'unit', include: ['test/unit/**/*.test.ts'] } },
      { test: { ...shared, name: 'e2e', include: ['test/e2e/**/*.test.ts'], globalSetup: ['test/e2e/setup.ts'] } },
    ],
  },
});
