# Pay simulator

TEST DATA only: no real money, merchants, keys or vendors. It runs the real `PayService` against a real local PostgreSQL with the reference `MemoryLedger`, `MemoryChain` and `CryptoNativeAdapter`. PSP, broker and gaming are synthetic labels, not an accepted business classification. Amounts and zero fee bps are TEST VALUES, not commercial terms.

```sh
pnpm exec turbo run build --filter=@intafaced/svc-pay --concurrency=1
APP_ENV=test TEST_DATABASE_URL=postgres://LOCAL_TEST_ROLE:LOCAL_TEST_PASSWORD@localhost:5433/intafaced_test pnpm --filter @intafaced/pay-sim simulate --iterations 2 --timeout-ms 60000
pnpm --filter @intafaced/pay-sim test:unit   # no PostgreSQL
pnpm --filter @intafaced/pay-sim test        # needs PostgreSQL; missing PostgreSQL fails, never skips
```

- The credentials shown are placeholders. Use a local test role with `CREATEDB`. Only `localhost`, `127.0.0.1`, `[::1]`, a database ending `_test` and an explicit `APP_ENV=test` are accepted.
- It cleans up only its own generated `pay_sim_<random UUID>_test` database. A cleanup failure refuses a pass report; a forced watchdog termination is an error, never a successful run.
- It does not assert W1, W5, W6 or W9 guards, and never reports them as passing.
