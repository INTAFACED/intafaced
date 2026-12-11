# svc-indexer

**Chain → Postgres read models for `apps/web` — books, fills, positions (§17.5).**

This service is non-custodial and read-only, structurally: it holds no key, posts no ledger transaction and originates no chain transaction. `pnpm scan:custody` (Doctrine §16.10) and `src/sovereignty.test.ts` assert it. The one key near it, anvil's public mnemonic, lives in `scripts/dev-venue.ts`, which `tsconfig.json` excludes from the build.

## API

Every data procedure is `publicJurisdictionProcedure('indexer', 'protocol')`: no login, no KYC tier, no account gate (§22). `src/index.ts` refuses to start if `checkAccess` returns anything but `allowed.permissionless`. Procedures are records in `packages/contracts/src/indexer-procedures.ts`.

- `GET /health` is liveness only. `GET /ready` returns 503 when the book cannot be trusted as live: a deep-reorg halt, a serving-refuse `lastError` or a down database. Compose healthchecks probe `/health`; that does not make `/ready` optional.
- `book`, `positions` and explorer reads also return `SERVICE_UNAVAILABLE` on those signals; `status` and `/health` keep answering. Transient `indexer.parent_unlink` does not refuse.
- `behindBy` is `null` when the tip or cursor is unknown, never zero. `status.chain` is a live probe, not cached. `book` is as of the finalized height and lags the head by `finalityDepth`.
- Money is a decimal string on the wire and a scaled bigint in memory; never a `number`. Price columns are `numeric(38,18)`.

## Events

Publishes nothing, consumes nothing; it is pull-only and not on the bus. A book-update subject would be a `packages/events` change (`socket.indexer-stream`).

## Ledger

Posts no ledger transactions and holds no user value. `@intafaced/ledger-client` is reachable only through its `/money` subpath (pure arithmetic); the root export re-exports recipes and `LedgerClient` and must not be imported. `src/sovereignty.test.ts` checks this per file.

## Chain adapter

`INDEXER_RPC_URL` selects the EVM adapter; empty selects `NullChainSource`. `INDEXER_VENUE_ADDRESS` has no honest default: it is the zero address and `EvmChainSource` refuses to construct on it. No audited venue exists (`socket.clob-contracts`); `contracts/dev/DevVenue.sol` is a test fixture, and `abi.test.ts` keeps `abi.ts` and any real venue in step.

- Logs are fetched by block hash, never block number: a reorg between a header read and a by-height log read would staple one branch's logs onto another's header.
- A failure never returns `null`: `head()` null means no chain configured and the loop reads it as nothing to do. Failures are a typed `ChainUnavailableError`.
- The venue's code is re-read every pass: `eth_getLogs` on an address with no contract returns `[]`, which would project a confidently empty book.

## Reorgs and the schema

- Orphaned blocks are kept and `prune` leaves them.
- Fills are keyed on `(block hash, log index)`, not height.
- `applyBlock` reports `duplicate` but still performs its writes; it is telemetry, not control flow.
- Postgres holds the invariant: `CREATE UNIQUE INDEX blocks_canonical_height_idx ON indexer.blocks (chain_id, height) WHERE status = 'canonical'`.
- Schema `indexer`, owned by `svc_indexer`, which holds no database-level `CREATE` (§2). Reversal: `drizzle/0000_indexer_init.down.sql`; all rows are rebuilt by re-indexing.
- Resume after a kill is for after a re-index, not instead of it.

## Tests

`pnpm --filter @intafaced/svc-indexer test`. Dependency-backed suites skip when their dependency is unreachable and hard-fail on CI, where `REQUIRE_POSTGRES` and `REQUIRE_EVM_CHAIN` are set. The conformance suite runs unmodified against both the memory store and Postgres.

## Kill-switch

`INDEXER_INGEST_ENABLED=false` at boot. The admin console registry lists `indexer.ingest`, but the flag is env-at-boot only: `setIngestEnabled` is exported and nothing calls it, so do not claim a live console toggle. Reads keep serving what is projected.

## Running it

```bash
docker compose up -d                                      # postgres, plus `evm` and `evm-reorg`
pnpm --filter @intafaced/svc-indexer db:migrate           # runs as svc_indexer, which owns the schema
pnpm --filter @intafaced/svc-indexer db:migrate -- --down
pnpm --filter @intafaced/svc-indexer test
```

Against a real chain:

```bash
docker compose up -d evm
pnpm --filter @intafaced/svc-indexer contracts:build   # only after editing DevVenue.sol
pnpm --filter @intafaced/svc-indexer chain:deploy      # deploys the fixture, prints the three env vars
INDEXER_RPC_URL=http://127.0.0.1:8545 \
INDEXER_VENUE_ADDRESS=0x… INDEXER_START_HEIGHT=… \
  pnpm --filter @intafaced/svc-indexer dev
```

`evm-reorg` (port 8546) is a second dev chain on purpose: `reorg.live.test.ts` rewinds the whole node with `evm_revert`, which would undo svc-protocol's deployed factory on the shared `evm` (8545), and `pnpm verify` runs tasks in parallel.
