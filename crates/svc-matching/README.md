# svc-matching

The engine: each market's order book in memory, every input journalled before the book moves, and the doors svc-trade, svc-execution and the founder's desk call. It holds no balance and has no database. Compose builds its image (`Dockerfile`).

The recorders (`scripts/record-door.mjs`, `record-journal.mjs`, `env-probe.mjs`) exit with a message: the files they wrote are the reference.

## What the calls share

- **The journal comes first.** Every input is fsynced to the append-only journal (`MATCHING_JOURNAL_PATH`) before the book moves, and a cold start replays it before the port opens. Replayed resting orders are then checked against the ledger's holds (`LEDGER_URL`). With no hold check the book stays closed: `/ready` answers 503 and submit refuses.
- **The kill switch.** `MATCHING_ENGINE_ENABLED` follows the custody switch. Disabled, the engine refuses submits before it journals them.
- **A refusal inside the engine is a 200 with `accepted: false`;** only a malformed input is a 400.
- **Amounts** are decimal strings on the wire and scaled integers inside (`service_kit::money`), never a float.
- **The lifecycle proof.** Every place, amend, quote and spread order carries svc-trade's proof; the door checks its schema, snapshot hash, market and action, and the engine trusts nothing else about the market's state.
- **Identity approvals** (`IDENTITY_URL`) are spent by every venue mode door, every founder brake, a spread listing and a rulebook publish. Without `IDENTITY_URL` the consumer refuses. Both people are checked against `MATCHING_OPERATOR_IDS`.
- **Callers:** order and venue doors are svc-trade's (and svc-execution's for submit, cancel, mark and session); svc-edge's console proxy reaches the venue doors, and svc-execution only reads `GET /markets`. The founder doors (`/operator/*`) take the edge-signed principal.
- **Owner values stay blank.** `MATCHING_SNAPSHOT_EVERY` has no default, every list's window is published per request (1 to 500), and MMP magnitudes and maker identity refuse while unpublished. Every delisting refuses `delist_policy_missing` until an owner policy is published.
- **SBE:** `/depth/sbe` and `?format=sbe` answer 409 `matching.sbe_unavailable`; no encoder is linked.

## The durable snapshot

At the owner's cadence (`MATCHING_SNAPSHOT_EVERY` records; 0 never) the engine writes its whole state to `<journal>.snapshot` and cuts the journal (#11465), so a cold start replays only the records after it.

- The snapshot is published (temporary file fsynced, renamed, directory fsynced), then the journal is cut in place. A crash between the two leaves records the snapshot holds; the next open drops them. A snapshot that does not read, a journal that does not run on from it, or a snapshot of another format refuses the start.
- A failed cut leaves the journal whole and the next cadence tries again; `/health` then carries `snapshotCut` (failed cuts since the start and the last error, #11505).
- No cut while an input is owed its announcement (a failed publish, or a broken spread invariant): every record is kept until a cold start has replayed and announced them.

## Slices

Each door's slice is named in `src/door/mod.rs`.
