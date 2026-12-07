import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';
import { clockTests } from '../../tooling/vitest/clock-readers.mjs';

// The shared budget (tooling/vitest/budget.mjs): a TEST seed signs every maker ladder level, a few seconds on a busy runner.
export default defineConfig({ test: clockTests(import.meta.url, { ...TEST_BUDGET }) });
