# Analytics warehouse read replica

Law: `docs/adr/2026-08-07-ops-analytics-warehouse-read-replica.md`.

- Replicate only `ledger`, `trade` (settled fill counts) and `identity` (non-money cohort dims). Never reuse `svc_ledger`, `svc_trade`, `intafaced_ops` or migrator credentials for BI.
- A "live" badge needs a probed lag (`lagSource=probed`) of 30s or less; `ANALYTICS_REPLICA_LAG_SECONDS` alone is never live.
