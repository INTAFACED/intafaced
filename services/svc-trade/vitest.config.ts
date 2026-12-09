import { defineConfig } from 'vitest/config';
import { TEST_BUDGET, workerPool } from '../../tooling/vitest/budget.mjs';
import { shareModules } from '../../tooling/vitest/shared-modules.mjs';

/** Plain test files that read what other files leave behind, so they run isolated (tooling/vitest/shared-modules.mjs). */
const ISOLATED = {
  'src/copy/copy-session-key.test.ts': 'fails shared and passes alone: it reads state other files leave in the copy modules (9 Dec 2026)',
};

// Business fixtures exercise trade behaviour with an explicitly unconfigured
// screening socket (the same stance as svc-bank / svc-agents / svc-token). Tests
// that need strict mode stub it back with vi.stubEnv. Production screening
// defaults remain strict (#4499 made unset refuse).
//
// close-position.ts and matching-close.ts read the validated service env at
// import. These are labelled test-only placeholders, not real secrets; they only
// apply when the variable is not already exported by the caller.
export default defineConfig({
  test: {
    ...TEST_BUDGET,
    ...shareModules(import.meta.url, { isolated: ISOLATED }),
    // Worker threads, not processes, where the workers take no node flags (CI): a thread starts and loads each file's
    // modules sooner than a new process. Each file's test schema is still its own (packages/db testing.ts names it by
    // process and thread).
    pool: workerPool(),
    setupFiles: ['./vitest.futures-open-fixture.ts'],
    env: {
      // TRD-0522: production create refuses while TRADE_ALGO_JOBS_ENABLED is off.
      // Suites that store a parent assume the scheduler is on. The acceptance
      // test sets this back to false.
      TRADE_ALGO_JOBS_ENABLED: 'true',
      APP_ENV: 'test',
      INTAFACED_SCREENING_FAIL_CLOSED: 'off',
      DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://svc_trade@127.0.0.1:5432/intafaced_trade_test',
      DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '2',
      EDGE_PRINCIPAL_SECRET: process.env.EDGE_PRINCIPAL_SECRET ?? 'test-only-edge-principal-secret-0123456789',
      INTERNAL_SERVICE_SECRET: process.env.INTERNAL_SERVICE_SECRET ?? 'test-only-internal-service-secret-0123456789',
    },
  },
});
