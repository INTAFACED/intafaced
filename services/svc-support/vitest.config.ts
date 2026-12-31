import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    isolate: false,
    maxWorkers: Math.min(2, TEST_BUDGET.maxWorkers ?? 2),
    globalSetup: [...TEST_BUDGET.globalSetup, './src/support-template.testkit.ts'],
  },
});
