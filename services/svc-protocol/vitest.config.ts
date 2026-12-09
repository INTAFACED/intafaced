import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';
import { shareModules } from '../../tooling/vitest/shared-modules.mjs';

/**
 * ONE ANVIL, ONE FILE AT A TIME.
 *
 * On-chain suites share a single anvil. `evm_increaseTime` is process-global, so
 * a parallel LegacyVault / vesting / escrow file can elapse another suite's
 * inactivity window and surface as InSuccession / Unhealthy / empty debt in a
 * file the author did not touch.
 */
export default defineConfig({
  test: {
    ...TEST_BUDGET,
    ...shareModules(import.meta.url),
    fileParallelism: false,
    // Business fixtures isolate the blank screening socket. The strict-screening test in
    // src/router.mount.test.ts unsets this switch (the production default) and proves a
    // signed request refuses denied.screening_unconfigured; production defaults are unchanged.
    env: {
      APP_ENV: 'test',
      INTAFACED_SCREENING_FAIL_CLOSED: 'off',
    },
  },
});
