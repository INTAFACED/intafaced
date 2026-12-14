# Pay simulator

TEST DATA only: it runs the real `PayService` against a local PostgreSQL with `MemoryLedger`, `MemoryChain` and `CryptoNativeAdapter`. PSP, broker and gaming are synthetic labels, not a business classification; amounts and zero fee bps are TEST VALUES, not commercial terms.

```sh
pnpm exec turbo run build --filter=@intafaced/svc-pay --concurrency=1
APP_ENV=test TEST_DATABASE_URL=postgres://LOCAL_TEST_ROLE:LOCAL_TEST_PASSWORD@localhost:5433/intafaced_test pnpm --filter @intafaced/pay-sim simulate --iterations 2 --timeout-ms 60000
```

- `test` needs PostgreSQL; missing PostgreSQL fails, never skips. `test:unit` needs none.
- A cleanup failure refuses a pass report; a forced watchdog termination is an error, never a success. Cleanup drops only the generated `pay_sim_<uuid>_test` database; no database enumeration or stale sweep.
- It does not assert W1, W5, W6 or W9 guards, and never reports them as passing.
