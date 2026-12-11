# svc-indexer

**Chain → Postgres read models for `apps/web` — books, fills, positions (§17.5).**

Non-custodial and read-only: it holds no key, posts no ledger transaction and originates no chain transaction (`pnpm scan:custody`, Doctrine §16.10, `src/sovereignty.test.ts`).

## API

- Every data procedure is permissionless (§22); `src/index.ts` refuses to start otherwise.
- `GET /ready` returns 503 when the book cannot be trusted as live (deep-reorg halt, serving-refuse `lastError`, down database); compose probes `/health`, which does not make `/ready` optional. `book`, `positions` and explorer reads refuse `SERVICE_UNAVAILABLE` on a halt, a serving-refuse `lastError` or a null chain source (not on a down database), while `status` and `/health` keep answering.
- `behindBy` is `null` when tip or cursor is unknown, never zero. `book` lags the head by `finalityDepth`.
- Money is a decimal string on the wire and a scaled bigint in memory; never a `number`.

## Events

Publishes nothing, consumes nothing; it is pull-only (a stream subject would be `socket.indexer-stream`).

## Ledger

Posts no ledger transactions. `@intafaced/ledger-client` is reachable only through its `/money` subpath; the root export must not be imported.

## Chain adapter

- `INDEXER_VENUE_ADDRESS` defaults to the zero address and `EvmChainSource` refuses it. No audited venue exists (`socket.clob-contracts`); `contracts/dev/DevVenue.sol` is a test fixture.
- Logs are fetched by block hash, never block number (reorg safety).
- A failure never returns `null` (it means no chain configured); failures are a typed `ChainUnavailableError`.
- The venue's code is re-read every pass: `eth_getLogs` on a non-contract returns `[]`.
- Orphaned blocks are kept; fills are keyed on `(block hash, log index)`; `applyBlock` reports `duplicate` but still writes.
- Resume after a kill is for after a re-index, not instead of it.
- Projection rows are versioned by block height and a reorg is repaired by `unwindTo` deleting versions above the fork; levels and positions hold absolute values, never deltas. Blocks project at once: `INDEXER_FINALITY_DEPTH` (blank refuses boot) sets the prune horizon, the reorg search floor and how far `book` lags the head, and a deeper reorg halts with `ReorgTooDeepError` until a re-index.
- `INDEXER_INGEST_ENABLED=false` at boot is the kill-switch; `setIngestEnabled` is exported and nothing calls it, so there is no live console toggle. Off pauses only our ingestion; reads keep serving what is projected.
- `evm-reorg` (8546) is separate from `evm` (8545) because `reorg.live.test.ts` rewinds the whole node.
