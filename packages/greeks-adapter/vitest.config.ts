import { defineConfig } from 'vitest/config';
import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';
import { clockTests } from '../../tooling/vitest/clock-readers.mjs';

// The shared budget (tooling/vitest/budget.mjs); no other setting.
export default defineConfig({ test: clockTests(import.meta.url, { ...TEST_BUDGET }) });
