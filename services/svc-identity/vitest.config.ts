import { defineConfig } from 'vitest/config';
import { TEST_BUDGET, workerPool } from '../../tooling/vitest/budget.mjs';

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    pool: workerPool(),
    setupFiles: ['./lab-setup.ts'],
  },
});
