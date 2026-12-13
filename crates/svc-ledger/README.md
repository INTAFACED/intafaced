# svc-ledger

The single wallet graph for the platform: every value movement is a double-entry transaction here. Caller rules: `CALLER-BINDING.md`.

The files the deleted TypeScript's recorders wrote are the reference; `scripts/record-posting.mjs`, `record-post-recipe.mjs`, `record-door-books.mjs` and `record-engine-posts.mjs` still run. Edit who may post what in `packages/ledger-client/src/gate/`, run `record-posting.mjs`, commit both. `tests/conformance/run.mjs` needs Postgres, NATS and `cargo build -p svc-ledger`.

- `DATABASE_SSL=true` refuses to start. The posting freeze (`posting_freeze`) gates every write, `/health` and `/ready`; `LEDGER_POSTING_ENABLED=false` at start-up can freeze and never thaw; a failed reconciliation freezes.
- `LEDGER_CUSTODY_LAYER` (off at launch) refuses every recipe touching a customer account, 412 `ledger.custody_layer_off`.
- A different movement under a taken idempotency key is refused 409 `ledger.idempotency_conflict` (`LEDGER_IDEMPOTENCY_CONFLICT_MODE`; always in production posture).
- Identity approvals (`IDENTITY_URL`) are spent by freeze, thaw, reconcile, asset edits, metadata deletes and control lifecycle moves; without it the consumer refuses.
- `LEDGER_RECONCILE_REPORT_<VENUE|PARTNER>_URL` blank is unset; an unpublished report is "not reported", never a match. `statementPnl` refuses when no lots are sent: posted cash is not lots, marks or NAV. None of the five report doors posts.
- `operatorReverse` (OPS-ledger-desk-02): svc-ops alone, after two founders approved; the ledger builds the reversing post itself.

## Slices

Each door's slice is named in `src/door/mod.rs`.
