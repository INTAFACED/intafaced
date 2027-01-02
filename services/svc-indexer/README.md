# svc-indexer

**Chain → Postgres read models: books, fills, positions.**

Non-custodial and read-only: it holds no key, posts no ledger transaction and originates no chain transaction (`pnpm scan:custody`).

## API

- Every data procedure is permissionless; `src/index.ts` refuses to start otherwise.
- Live tRPC doors are `explorer.address.summary` and `explorer.address.txs`, alongside HTTP `GET /health` and `GET /ready`. Retired explorer and projection read doors (`explorer.blocks.*`, `explorer.txs.list`, `explorer.address.{holdings,internal,balanceAt}`, `explorer.tokens.bySymbol`, `explorer.pools.*`, `explorer.tx.{get,networks}`, `status`, `book`, `positions`) left the code and wait in git at the tag `before-purge-2026-12-25` (project-state decision PR #5314).
- `GET /ready` returns 503 when the projection cannot be trusted as live (deep-reorg halt, serving-refuse `lastError`, down database); compose probes `/health`, which does not make `/ready` optional. Explorer reads refuse `SERVICE_UNAVAILABLE` on a halt, a serving-refuse `lastError` or a null chain source (not on a down database), while `/health` keeps answering.
- Money is a decimal string on the wire and a scaled bigint in memory; never a `number`.

## Events

Publishes nothing, consumes nothing; it is pull-only.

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
- One network is followed block by block. `INDEXER_WALLET_NETWORKS` names others, too busy for that, where `explorer.address.txs` asks the node for one wallet's transfers when somebody looks: JSON `[{"chainId", "rpcUrl", "startHeight", "logRange", "readsPerSecond", "tokens": [{"address", "symbol"}]}]`. `logRange` is how many blocks the node answers in one `eth_getLogs` of one contract, and its logs must carry `blockTimestamp`. The answer's `coverage` says which coins it looked for and since when; a network that isn't named answers `asOfHeight: null`.
- While the followed network is behind its chain, `explorer.address.txs` also gives `behindSince`: the unix second of the last block it has, or null while it has none. What moved later isn't in the rows yet, so nobody may call them complete.
- A network's own coin leaves no log, so it is listed only where `INDEXER_WALLET_NETWORKS` also names `"coin": {"symbol", "rpcUrl", "readsPerSecond"}`: a node that knows old balances. `src/explorer/wallet-coin.ts` searches them for the blocks where one wallet's balance changed. `coverage.tokens` names the coin only once everything since the first block was searched, and `traced: false` beside it says that a contract moved some that has no row.
- `fee` on a row of `explorer.address.txs` is all that the asked wallet paid the network for it, in wei: `'0'` where somebody else sent it, and left out where it isn't known. Every sum of it comes from `src/explorer/fee-paid.ts`.
- `INDEXER_INGEST_ENABLED=false` at boot is the kill-switch; there is no live console toggle. Off pauses only our ingestion; reads keep serving what is projected.
- `evm-reorg` (8546) is separate from `evm` (8545) because `reorg.live.test.ts` rewinds the whole node.
