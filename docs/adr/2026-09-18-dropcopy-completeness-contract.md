# ADR: drop-copy completeness contract

> **Later: custody (OWNER 226).** Applies when the custodial layer is switched on, not to the launch build.

Decision owner: Nitro. Status: proposed spec. Completeness is false until every item below is true.

- Drop-copy is a second FIX session independent of order-entry; same port and CompID pair refuses `dropcopy_not_independent`; blank `FIX_DROPCOPY_*` refuses `dropcopy_unconfigured`. CompID, port, heartbeat and store path are owner env, never git-defaulted; blank `FIX_DROPCOPY_STORE_PATH` is in-memory, svc-fix never mkdirs or defaults `/tmp`.
- Completeness is a census of sources that actually published; `DropCopyCatalog.claimComplete` never derives it from the streamable list. Shrinking `REQUIRED` is an owner ADR.
- No agent synthesizes executions for `ui`, `rest`, `ws`, `algo`, `liquidation`, `rfq` or `broker`; `ui` is published by the frontend (Codex). Drop-copy only reports fills, with no ledger post.
- Replay and ResendRequest run on the drop-copy session from a durable fill log keyed by drop-copy sequence; no log entry means gap or refusal, never an invented fill.
- Interval completeness needs a complete catalog, log coverage and a contiguous sequence. Log retention is an owner hole; blank advertises none.
