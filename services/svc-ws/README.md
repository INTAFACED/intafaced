# svc-ws

The public market-data websocket gateway (§5.2 `ws.gateway`), its own public origin, not behind svc-edge.

## Why it is its own service

- Not in svc-matching (holds `INTERNAL_SERVICE_SECRET`) nor svc-trade (ledger credentials); svc-edge's proxy cannot carry a socket. It must never hold `INTERNAL_SERVICE_SECRET`, `EDGE_PRINCIPAL_SECRET`, `DATABASE_URL` or a ledger client (`src/env.isolation.test.ts`). `IDENTITY_OWNERSHIP_SECRET` must match identity's `IDENTITY_WS_AUTHORITY_SECRET` and be distinct from other keys.

## API

- Amounts are decimal strings. Frames are `DepthSnapshot | DepthDelta`/`TradePrint` from `@intafaced/market-data`, unextended; no order ids or aggressor side.
- `applyDelta` refuses a mismatched `fromSequence`; never renumber. A delta is emitted whenever the sequence advances, even with no level change.
- Absence is never a live zero: `404 NoBook`/`NoTape`/`NoBlotter`/`NoPositions`, never an empty list or fabricated snapshot; upstream down is `502`.
- The single-market door never parses inbound frames; no Origin check, by design. `GET /stream` with no `market` is the multiplexed door (book, trades, ticker, candles; subscribe, unsubscribe, resync; unknown ops ignored); a request naming a market, even empty, never reaches it.
- Candles come from svc-trade's `/api/v1/ohlcv`, not a second aggregator; empty buckets are absent.
- A market id is checked against svc-trade's public listing; an unlisted id never reaches a depth call. svc-matching's `/markets` is unioned in too, so an id only it lists also passes (its ids may not intersect the listed ones); a listed market with no book stays open with no snapshot, never an empty sequence-0 book.
- Over `WS_HIGH_WATER_BYTES` a delta is dropped and the client resnapshots once drained; over `WS_MAX_LAG_TICKS` it closes `1013`. Only a subscriber over high water loses deltas; connecting and `since` resumes replay from a ring capped at `maxPendingDeltas`.

## Events

Publishes nothing. Consumes `intafaced.matching.order.filled`, stripped to `TradePrint`; private channels consume order, fill and position events. Own-engine depth is polled, not built from the bus: `order.accepted` carries no side, price or quantity, so a push needs svc-matching and `packages/events` changes (venue books and trades are pushed from svc-trade).

Ledger: none; `@intafaced/ledger-client` only for its `/money` subpath. A write-recipe import is deleted, not the boundary.

## Kill-switch

`WS_GATEWAY_ENABLED=false` or SIGTERM/SIGINT, not the edge console. Off: upgrades `503`, `/ready` `503`, `/health` answers. Bus down: `tradesBus`/`privateBus` go false, so an empty tape is unsubscribed, not quiet. `WS_COMPRESSION_ENABLED=false` turns off public WS `permessage-deflate` and HTTP gzip/br compression.

## Configuration

Every ceiling is owner-published, blank refused: `WS_DEPTH_LIMIT` 50, `WS_HIGH_WATER_BYTES` 1048576, `WS_MAX_LAG_TICKS` 20, `WS_MAX_CONNECTIONS` 5000, `WS_PRIVATE_MAX_CONNECTIONS_PER_USER` 16, `WS_TRADE_RECENT_LIMIT` 50, `WS_DROP_COPY_RECENT_LIMIT` 50. Never invent these. `WS_TRADES_DURABLE` is unique per replica; `WS_TRUST_PROXY` must list the proxy's exact IPs.

## Private stream and drop-copy

- Need `JWT_ACCESS_SECRET`, `IDENTITY_URL`, `IDENTITY_OWNERSHIP_SECRET`; matching down is `orders.engine_unavailable`, never a blank blotter.
- An unknown catalog status is `unknown`, never `ack`; positions frames only from `positionUpdated`.
- Drop-copy: an empty session is `RECOVERY_REQUIRED`; `replayDurable: false` stays honest; not exactly-once evidence. Replay rings and `dropCopySeq` are process-local; a restart loses them.
- A matching halt stays named until explicit non-halted or OPEN evidence.

## Not built

Aggressor side, per-address rate limits, horizontal scale (N replicas are N times upstream load), push candles/tickers, private-channel compression.

Hub tests rebuild the book with `applyDelta`, not `fromSequence` equality.
