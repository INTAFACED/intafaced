import { defineConfig } from 'vitest/config';
import { TEST_BUDGET, workerPool } from '../../tooling/vitest/budget.mjs';

export default defineConfig({
  test: {
    ...TEST_BUDGET,
    pool: workerPool(),
    setupFiles: ['../../tooling/vitest/tick.mjs', './vitest.futures-open-fixture.ts'],
    env: {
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
