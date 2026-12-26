import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';

/** `REAL=1`: compares with the public test networks instead. It only reads, and it is not part of the ordinary tests. */
export default defineConfig({
  test:
    process.env.REAL === '1'
      ? { include: ['proof/real.test.ts'], testTimeout: 120_000 }
      : { ...TEST_BUDGET, include: ['src/**/*.test.ts'] },
});
