# svc-ledger

The single wallet graph for the platform: every value movement is a double-entry transaction here. Caller rules: `CALLER-BINDING.md`.

The files the deleted TypeScript's recorders wrote are the reference; `scripts/record-posting.mjs` and `record-post-recipe.mjs` still run. Edit who may post what in `packages/ledger-client/src/gate/`, run `record-posting.mjs`, commit both.

- `DATABASE_SSL=true` refuses to start. The posting freeze (`posting_freeze`) gates every write, `/health` and `/ready`; `LEDGER_POSTING_ENABLED=false` at start-up can freeze and never thaw; a failed reconciliation freezes.
- Every post that touches a customer account is refused, 412 `ledger.custody_layer_off`. No switch turns that off.
- A different movement under a taken idempotency key is refused 409 `ledger.idempotency_conflict` (`LEDGER_IDEMPOTENCY_CONFLICT_MODE`; always in production posture).
- A booking that an operator reversed is not in the books any more: sent again under its key it is refused 409 `ledger.posting_reversed`, which names the reversal. A reversal made by mistake is reversed itself, once: the booking stands again.
- Identity approvals (`IDENTITY_URL`) are spent by freeze, thaw, reconcile, asset edits and control lifecycle moves; without it the consumer refuses.
- `LEDGER_RECONCILE_REPORT_<VENUE|PARTNER>_URL` blank is unset; an unpublished report is "not reported", never a match.
- `operatorReverse` (OPS-ledger-desk-02): svc-ops alone, after two founders approved; the ledger builds the reversing post itself.

## Slices

Each door's slice is named in `src/door/mod.rs`.
