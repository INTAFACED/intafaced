import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../vitest/budget.mjs';
import { clockTests } from '../vitest/clock-readers.mjs';

export default defineConfig({
  test: clockTests(import.meta.url, {
    ...TEST_BUDGET,
    env: { APP_ENV: 'test', INTAFACED_SCREENING_FAIL_CLOSED: 'off' },
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  }),
});
