import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';
import { shareModules } from '../../tooling/vitest/shared-modules.mjs';

/** Plain test files that read what other files leave behind, so they run isolated (tooling/vitest/shared-modules.mjs). */
const ISOLATED = {
  'src/account-switches.test.ts': 'counts answers the simulator keeps in module state, which other files add to (9 Dec 2026)',
};

// The shared budget (tooling/vitest/budget.mjs): a TEST seed signs every maker ladder level, a few seconds on a busy runner.
export default defineConfig({ test: { ...TEST_BUDGET, ...shareModules(import.meta.url, { isolated: ISOLATED }) } });
