# ADR: ops.analytics warehouse is a read replica, never a second book

Decision owner: Nitro agents under doctrine section 8.8 (class N).

- Stage 1 replicates only ledger, trade and identity (non-money cohort dims); another source needs a new ADR. Never point BI or cube jobs at the primary.
- "Live" only when lag is 30s or less and facts exist; an unconfigured replica or unknown/stale lag is `unavailable`; acceptable lag with no facts is `empty`. Never fabricate volume, open interest or deposits.
- `ops.analytics` is not done until replica wiring, one honest cube and access control ship (`docs/runbooks/ANALYTICS-WAREHOUSE-REPLICA-RUNBOOK.md`).
