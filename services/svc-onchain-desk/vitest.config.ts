import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    globalSetup: ['test/support/global-setup.ts'],
    include: ['src/**/*.test.ts', 'test/memory/**/*.test.ts', 'test/e2e/**/*.test.ts', 'test/practice-chain/**/*.test.ts'],
    // Each file starts a chain and servers of its own; on this shared machine they run one after the other.
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 180_000,
    env: { APP_ENV: 'test' },
  },
});
