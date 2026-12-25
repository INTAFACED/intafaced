import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { TEST_BUDGET, workerPool } from '../../tooling/vitest/budget.mjs';

const SETTLE_IMPORTS = fileURLToPath(new URL('./scripts/settle-imports-setup.mjs', import.meta.url));
const NO_OUTSIDE_SOCKETS = fileURLToPath(new URL('./scripts/no-outside-sockets-setup.mjs', import.meta.url));

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    setupFiles: [SETTLE_IMPORTS, NO_OUTSIDE_SOCKETS],
    pool: workerPool(),
  },
});
