# svc-indexer

**Chain → Postgres read models for `apps/web` — books, fills, positions (§17.5).**

Non-custodial and read-only: it holds no key, posts no ledger transaction and originates no chain transaction (`pnpm scan:custody`, Doctrine §16.10, `src/sovereignty.test.ts`).

## API

- Every data procedure is permissionless (§22); `src/index.ts` refuses to start otherwise.
- `GET /ready` returns 503 when the book cannot be trusted as live (deep-reorg halt, serving-refuse `lastError`, down database); compose probes `/health`, which does not make `/ready` optional.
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
- `INDEXER_INGEST_ENABLED=false` at boot is the kill-switch; `setIngestEnabled` is exported and nothing calls it, so there is no live console toggle.
- `evm-reorg` (8546) is separate from `evm` (8545) because `reorg.live.test.ts` rewinds the whole node.
