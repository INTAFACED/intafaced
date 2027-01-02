import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // These only end a test that hangs. No test looks at how long something takes.
    testTimeout: 600_000,
    hookTimeout: 600_000,
    env: { APP_ENV: 'test' },
  },
});
