import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

/** Each file starts a Postgres of its own and a network in memory. `testTimeout` only ends a test that hangs. */
export default defineConfig({
  test: { ...TEST_BUDGET, include: ['test/**/*.test.ts'], fileParallelism: false, testTimeout: 120_000, hookTimeout: 120_000 },
});
