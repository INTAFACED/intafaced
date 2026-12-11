# svc-ledger

The single wallet graph for the platform: every value movement is a double-entry transaction here. Compose runs `svc-ledger migrate` once (`svc-ledger-migrate`), then serves `/app/svc-ledger` on 4001. Who may call what, and how a caller proves who it is: `CALLER-BINDING.md`.

## Recorders

`scripts/record-door.mjs`, `env-probe.mjs` and `record-metrics.mjs` exit 2: the files they wrote are the reference. `record-posting.mjs`, `record-post-recipe.mjs`, `record-door-books.mjs` and `record-engine-posts.mjs` read only `packages/ledger-client` and keep running. Who may post what is edited in `packages/ledger-client/src/gate/`, then `record-posting.mjs` is run and both are committed.

`tests/conformance/run.mjs` runs the TypeScript's own database tests against the binary; it needs Postgres, NATS and `cargo build -p svc-ledger`.

## What the calls share

- **The database pool has no TLS:** `DATABASE_SSL=true` refuses to start.
- **The posting freeze** (`posting_freeze`) is read by every write and by `/health` and `/ready`. `LEDGER_POSTING_ENABLED=false` at start-up can freeze and never thaw. A failed reconciliation freezes posting.
- **The custody switch** (`LEDGER_CUSTODY_LAYER`, off at launch) refuses every recipe that touches a customer account, 412 `ledger.custody_layer_off`.
- **Amounts** are decimal strings on the wire and scaled integers inside (`service_kit::money`), never a float.
- **Idempotency keys** are business keys. A repeat of the same movement answers the first booking; a different movement under a taken key is detected, or refused 409 `ledger.idempotency_conflict` (`LEDGER_IDEMPOTENCY_CONFLICT_MODE`; always refused in production posture).
- **Identity approvals** (`IDENTITY_URL`) are spent by the freeze, the thaw, reconcile, asset edits, metadata deletes and control lifecycle moves. Without `IDENTITY_URL` the consumer refuses.
- **Owner values stay blank:** `LEDGER_RECONCILE_REPORT_<VENUE|PARTNER>_URL` blank is unset, and a report not published by its instant is "not reported", never a match.
- `statementPnl` refuses when no lots are sent: posted cash is not lots, marks or NAV.
- `operatorReverse` (OPS-ledger-desk-02) is born in Rust: svc-ops alone may call it, once two founders approved a correction. The ledger reads the original by id and builds the reversing post itself.

## Slices

Each door's slice is named in `src/door/mod.rs`.
