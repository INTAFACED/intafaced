import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { TEST_BUDGET, workerPool } from '../../tooling/vitest/budget.mjs';

// Set the parent clock before Vitest starts workers. An explicit local zone still wins.
process.env.TZ ??= 'UTC';

const SETTLE_IMPORTS = fileURLToPath(new URL('./scripts/settle-imports-setup.mjs', import.meta.url));
const NO_OUTSIDE_SOCKETS = fileURLToPath(new URL('./scripts/no-outside-sockets-setup.mjs', import.meta.url));
const OWN_LOCKS = fileURLToPath(new URL('./scripts/own-locks-setup.mjs', import.meta.url));

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    setupFiles: [SETTLE_IMPORTS, NO_OUTSIDE_SOCKETS, OWN_LOCKS],
    pool: workerPool(),
  },
});
