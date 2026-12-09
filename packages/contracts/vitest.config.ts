import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';
import { shareModules } from '../../tooling/vitest/shared-modules.mjs';

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    ...shareModules(import.meta.url),
    env: {
      APP_ENV: 'test',
      INTAFACED_SCREENING_FAIL_CLOSED: 'off',
    },
  },
});
