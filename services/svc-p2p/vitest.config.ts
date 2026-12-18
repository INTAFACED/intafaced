import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    env: { APP_ENV: 'test' },
    include: ['src/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
  },
});
