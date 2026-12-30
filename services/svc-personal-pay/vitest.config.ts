import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

/** Each file starts a Postgres and an Anvil of its own. `testTimeout` only ends a test that hangs: no test looks at how long something takes. */
export default defineConfig({
  test: {
    ...TEST_BUDGET,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 240_000,
    hookTimeout: 240_000,
  },
});
