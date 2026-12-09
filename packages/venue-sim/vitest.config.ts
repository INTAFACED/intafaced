import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';
import { shareModules } from '../../tooling/vitest/shared-modules.mjs';

// The shared budget (tooling/vitest/budget.mjs): a TEST seed signs every maker ladder level, a few seconds on a busy runner.
export default defineConfig({ test: { ...TEST_BUDGET, ...shareModules(import.meta.url) } });
