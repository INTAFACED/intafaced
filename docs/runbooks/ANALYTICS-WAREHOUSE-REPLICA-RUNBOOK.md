# Analytics warehouse read replica

The warehouse is a read replica, never a second book. BI and cube jobs never read the primary.

- Replicate only `ledger`, `trade` (settled fill counts) and `identity` (non-money cohort dims). Never reuse `svc_ledger`, `svc_trade`, `intafaced_ops` or migrator credentials for BI. The read-only role gets `SELECT` on the analytics-visible schemas only, never write.
- A "live" badge needs a probed lag (`lagSource=probed`) of 30s or less; `ANALYTICS_REPLICA_LAG_SECONDS` alone is never live. With no replica URL, or lag stale or unknown, the surface is `unavailable`; fresh with no facts it is `empty`. Admin never paints invented volume.
