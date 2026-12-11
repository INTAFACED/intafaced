# ADR: drop-copy completeness contract

> **Later: custody (OWNER 226).** This decision is for the custodial layer: INTAFACED holds no customer money at launch, so it applies when that layer is switched on, not to the launch build. It stays as written.

Decision owner: Nitro. Status: proposed spec. Completeness is false until every item below is true.

- Drop-copy is a second FIX session, independent of order-entry. A later ingest path must not bind to the order-entry session. The drop-copy port and CompID pair must not equal the order-entry port and CompID pair; if either matches, it refuses with `dropcopy_not_independent`. Blank `FIX_DROPCOPY_*` config refuses with `dropcopy_unconfigured`.
- CompID, port and heartbeat values are owner env; agents do not git-default them.
- Completeness is a census of sources that actually published. `DropCopyCatalog.claimComplete` must never derive completeness from the streamable list. Shrinking `REQUIRED` is an owner ADR, not a silent edit.
- No agent synthesizes executions for `ui`, `rest`, `ws`, `algo`, `liquidation`, `rfq` or `broker`. `ui` is published by the frontend (Codex). Publishers are added one service per PR.
- Drop-copy only reports fills. No ledger post on the FIX path.
- Replay and ResendRequest must run on the drop-copy session from a durable fill log keyed by drop-copy sequence, never from adapter memory. Replay never invents a fill: no log entry means a gap or refusal. The order-entry resend test does not cover this.
- A blank `FIX_DROPCOPY_STORE_PATH` uses an in-memory session; an existing owner directory enables FileStore on the drop-copy session only. svc-fix does not mkdir or default `/tmp`.
- A heartbeat with no executions is not interval completeness. Interval completeness is true only if the catalog is complete, the log covers the interval and the sequence is contiguous. Log retention is an owner hole; blank means advertise no retention.
- Do not edit `feat/svc-fix-dropcopy-hitch` (ingest in flight) from a docs session.
