Proof-branch scripts for project-state#4594. Never merges.

Order, from a checkout of main (W) with an empty work folder (P):
1. catches-with-raw.mjs (tooling/ci/test-catches.mjs plus raw output; run it beside api-count.mjs) --out P/catches.json
2. attr.mjs W P  (writes P/attr.json; needs P/recovered.json: run once without that block, then recover.mjs P, then again)
3. cut.mjs W P ; git add -A ; fix.mjs W P <main sha>
4. git checkout <main sha> -- the files below (they fail when cut), then verify.mjs W P <main sha>

Kept as main because they failed when cut:
- services/svc-quant/src/lifecycle/lifecycle.pg.test.ts
- services/svc-trade/src/venue/agent-account-store.sql.test.ts
- services/svc-trade/src/futures/matched-orders.money.test.ts
- services/svc-trade/src/builder-fee/builder-fee-store.sql.test.ts
- services/svc-trade/src/venue/own-activity.test.ts
- apps/customer/src/features/pay/portal/copy-lint.test.ts
- apps/customer/src/features/pay/portal/settings/account/account.test.ts
- apps/customer/src/features/pay/portal/settings/b-lint.test.ts
- apps/customer/src/data/money-paths.test.ts
- services/svc-edge/src/metrics.boot.e2e.test.ts
- packages/venue-hyperliquid/scripts/live-steps.test.ts
- services/svc-ops/src/venue-economics.test.ts
- services/svc-execution/src/execution-policy-route.test.ts
- packages/execution-house-tenant/src/house-tenant-tracker-status-pin.test.ts
Also kept: test files that apps/customer/tests/real-app names. A package left with no test gets --passWithNoTests.
