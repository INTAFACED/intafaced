# svc-matching

The engine: each market's order book in memory, every input journalled before the book moves, and the doors svc-trade, svc-execution and the founder's desk call. It holds no balance and has no database.

The files its deleted recorders wrote are the reference.

- Every input is fsynced to the journal (`MATCHING_JOURNAL_PATH`) before the book moves; a cold start replays it, then checks resting orders against the ledger's holds (`LEDGER_URL`). With no hold check the book stays closed: `/ready` 503 and submit refuses.
- `MATCHING_ENGINE_ENABLED` follows the custody switch; disabled, submits refuse before journalling. An engine refusal is a 200 with `accepted: false`; only malformed input is 400.
- Every place, amend, quote and spread order carries svc-trade's lifecycle proof; the door checks its schema, snapshot hash, market and action.
- Identity approvals (`IDENTITY_URL`) are spent by every venue mode door, founder brake, spread listing and rulebook publish; without it the consumer refuses. Both people are checked against `MATCHING_OPERATOR_IDS`. Founder brakes spend in the founder principal's name (a typed `operatorId` is ignored); their idempotency keys are in process memory, so a restart forgets them.
- Venue doors are svc-trade's (svc-execution for submit, cancel, mark, session); svc-edge's console proxy reaches them; `/operator/*` takes the edge-signed principal.
- Owner values stay blank: `MATCHING_SNAPSHOT_EVERY` has no default, MMP magnitudes and maker identity refuse while unpublished, and every delisting refuses `delist_policy_missing` until an owner policy is published.
- `/depth/sbe` and `?format=sbe` answer 409 `matching.sbe_unavailable`.
- Snapshot (`MATCHING_SNAPSHOT_EVERY` records; 0 never; #11465): the state goes to `<journal>.snapshot`, then the journal is cut in place; a crash between leaves records the next open drops. An unreadable snapshot, a journal not running on from it or another format refuses the start. A failed cut leaves the journal whole and shows in `/health` `snapshotCut` (#11505). No cut while an input is owed its announcement.

## Slices

Each door's slice is named in `src/door/mod.rs`.
