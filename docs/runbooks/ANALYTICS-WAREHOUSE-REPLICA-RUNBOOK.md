# Analytics warehouse read replica

Law: `docs/adr/2026-08-07-ops-analytics-warehouse-read-replica.md`. Code: `@intafaced/contracts` `ops-analytics-warehouse.ts`.

- Replicate only `ledger` (journal facts), `trade` (settled fill counts) and `identity` (non-money cohort dims, no balances).
- Use a read-only Postgres role per source with `GRANT SELECT` on the analytics-visible schemas only. Never reuse `svc_ledger`, `svc_trade`, `intafaced_ops` or migrator credentials for BI.
- A "live" badge needs a probed lag (`lagSource=probed`, measured within 60s) of 30s or less. `ANALYTICS_REPLICA_LAG_SECONDS` alone is configured, never live. Lag over 60s, stale or unknown means the surface is `unavailable`.
- With no replica URL the surface is `unavailable`. A configured, fresh, empty replica is `empty`. Never paint invented volume in admin.
- Check: `pnpm --filter @intafaced/contracts test -- ops-analytics-warehouse`.
