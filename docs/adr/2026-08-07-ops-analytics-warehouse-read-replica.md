# ADR: ops.analytics warehouse is a read replica, never a second book

Decision owner: Nitro agents under doctrine section 8.8 (class N, read path only).

- Only ledger, trade and identity (non-money cohort dims) may replicate in Stage 1. Another source needs a new ADR.
- Analytics connections use a read-only role; usernames carry a read-only marker (`_ro`, `readonly`, `analytics_ro`, `replica_ro`). Service writer names are refused (`assertAnalyticsReplicaRole`). Never point BI or cube jobs at the primary.
- "Live" only when lag is 30s or less and facts exist (`lagFreshness` / `mayLabelLive`). Unconfigured replica or unknown/stale lag is `unavailable`; acceptable lag with no facts is `empty`. Never fabricate volume, open interest or deposits.
- Cube views hold no SQL and Stage 1 claims no running ClickHouse/dbt job.
- `ops.analytics` is not done until replica wiring, at least one honest cube and access control ship.
- Operator runbook: `docs/runbooks/ANALYTICS-WAREHOUSE-REPLICA-RUNBOOK.md`.
