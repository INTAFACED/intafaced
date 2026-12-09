import { defineConfig } from 'vitest/config';
import { TEST_BUDGET, workerPool } from '../../tooling/vitest/budget.mjs';
import { shareModules } from '../../tooling/vitest/shared-modules.mjs';
export default defineConfig({
  test: {
    ...TEST_BUDGET,
    ...shareModules(import.meta.url),
    // Worker threads, not processes, where the workers take no node flags (CI): a thread starts and loads each file's
    // modules sooner than a new process. Each file's test schema is still its own (packages/db testing.ts names it by
    // process and thread).
    pool: workerPool(),
    env: {
      APP_ENV: 'test',
      // Domain fixtures use no counsel-provided list. router.mount.test restores
      // strict defaults and proves refusal through the actual signed HTTP mount.
      INTAFACED_SCREENING_FAIL_CLOSED: 'off',
    },
  },
});
