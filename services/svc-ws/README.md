# svc-ws

The public market-data websocket gateway (§5.2 `ws.gateway`): depth, trade tape, ticker and candles, single-market doors and a multiplexed door. It is its own public origin, not behind svc-edge.

## Why it is its own service

- Do not move it into svc-matching: that process holds `INTERNAL_SERVICE_SECRET`, and a browser-facing socket there would put the public internet beside it.
- Do not move it into svc-trade: `intafaced.matching.order.accepted` carries no side, price or quantity, so a book cannot be built from bus events, and svc-trade holds the ledger and engine credentials.
- Do not put it behind svc-edge: the edge proxy buffers with `response.text()` and cannot carry a socket.
- This process must never hold `INTERNAL_SERVICE_SECRET`, `EDGE_PRINCIPAL_SECRET`, `DATABASE_URL` or a ledger client (pinned by `src/env.isolation.test.ts`). Public matching/listing reads carry no credential.
- `IDENTITY_OWNERSHIP_SECRET` is the dedicated identity read credential for private reads. It must match identity's `IDENTITY_WS_AUTHORITY_SECRET` and be distinct from generic and admission keys.

## API

Amounts are decimal strings, never JSON numbers; the only JSON numbers are integer sequences. Routes are in `src/`.

- Frames are exactly `DepthSnapshot | DepthDelta` / `TradePrint` from `@intafaced/market-data`, unextended. Trade prints strip order ids; aggressor side is not on `orderFilled`, so not on the print (adding it is a `packages/events` change).
- `applyDelta` refuses a delta whose `fromSequence` does not match, and that refusal is the service's safety property: no drop policy may renumber anything.
- `quantity: "0"` removes a level; an absent price means unchanged.
- A delta is emitted whenever the sequence advances, even when no level changed; skipping it would gap every client.
- Absence is never a live zero: no book is `404 NoBook`, no prints `404 NoTape`, `NoBlotter`, `NoPositions`; never `200` with an empty list, never a fabricated `sequence: 0` snapshot. Upstream down is `502`, not `500`.
- The single-market door (`?market=`) never parses inbound frames; a test pins it. The multiplexed door is `GET /stream` with no `market` parameter.
- The depth snapshot is a plain `GET` so `DepthController` can resnapshot without reconnecting. CORS is `*` without credentials.
- There is deliberately no Origin check: nothing here is authorised and no ambient credentials exist.
- Multiplexed door: unknown `op` strings are ignored (and still cost one operation); `trades` `resync` answers `unsupported`; ticker and candle frames are latest-state with no sequence.
- Candles come from svc-trade's `/api/v1/ohlcv` (real taker fills), not from a second aggregator on `orderFilled`, which includes seeded-order fills and would give wrong opens. A bucket with no fills is absent, never zero-filled.
- The ticker comes from svc-trade's `/api/v1/tickers`, read only while watched.

### Markets and absence

- A market id is checked against svc-trade's public listing, not the engine's books (`MATCHING_URL`'s `/markets` is unioned in but is not the authority). After a reseed the ids had an empty intersection and every listed market was refused. An unlisted id must never reach a depth call.
- A listed market with no book keeps the socket open with no snapshot until matching has resting depth.
- Private orders and positions follow the same rule: no `{ orders: [] }` or `{ positions: [] }`.

### Backpressure and ordering

- Hubs keep no per-client queue. Over `WS_HIGH_WATER_BYTES` a delta is dropped and the client is marked lagging. It gets a full snapshot once drained, and the lag sweep runs on every tick, quiet ones too. Over `WS_MAX_LAG_TICKS` it is closed `1013` `slow consumer`.
- A connection is registered before its snapshot is produced. Deltas buffer until the first snapshot, which is taken from the hub's current book at flush time.
- `WS_DEPTH_LIMIT` is a top-N window; snapshot and deltas describe the same window.
- Own-engine books are polled; matching has no outbound depth feed. Venue books and trades are pushed over SSE from svc-trade (`depth/venue-push.ts`, `trade/venue-push.ts`).
- Close codes: `1001` shutdown, `1008` policy, `1009` frame too big, `1013` slow consumer or capacity.

## Events

Publishes nothing; `intafaced.ws.*` does not exist in the catalog.

| Subject                           | Direction | Notes                                                               |
| --------------------------------- | --------- | ------------------------------------------------------------------- |
| `intafaced.matching.order.filled` | consume   | stripped to `TradePrint` and fan-out; order ids never leave the hub |

Private channels consume the order, fill and position events through JetStream.

## Ledger

This service posts no ledger transactions and holds no balances.

| Recipe | Reason code | Accounts |
| ------ | ----------- | -------- |
| _none_ | —           | —        |

`@intafaced/ledger-client` is imported only for its `/money` subpath (`formatAmount`). If a change imports a write recipe, delete the import, not the boundary.

## Kill-switch

- `WS_GATEWAY_ENABLED=false` (env and restart) or SIGTERM/SIGINT. Not the svc-edge admin console: edge never routes `ws`.
- Off: upgrades `503`, open sockets closed, `/ready` `503`. `/health` keeps answering.
- Bus down does not 503 `/ready`; `tradesBus` / `privateBus` go false, so an empty tape is unsubscribed, not quiet. Boot attach retries with backoff and a closed connection re-attaches without a restart.

## Configuration

Defaults and env are in `src/env.ts`. Every ceiling is owner-published: blank is refused, never defaulted. The owner may set: `WS_DEPTH_LIMIT` 50, `WS_HIGH_WATER_BYTES` 1048576, `WS_MAX_LAG_TICKS` 20, `WS_MAX_CONNECTIONS` 5000, `WS_PRIVATE_MAX_CONNECTIONS_PER_USER` 16, `WS_TRADE_RECENT_LIMIT` 50, `WS_DROP_COPY_RECENT_LIMIT` 50. Never invent these values.

- `WS_TRADES_DURABLE` must be unique per replica.
- Behind a reverse proxy, `WS_TRUST_PROXY` must list the proxy's exact IPs; unset, every caller shares the proxy's one per-IP budget.
- The customer nginx proxies same-origin `/ws/` to `svc-ws:4014/` (`apps/customer/nginx.conf`).

## Private stream (`/private/stream`) and drop-copy

- Private reads and `/drop-copy/stream` need `JWT_ACCESS_SECRET`, `IDENTITY_URL` and `IDENTITY_OWNERSHIP_SECRET`; public `/stream` never uses them.
- Silence with `bus: false` means unsubscribed, not a quiet market. Matching down is the named `orders.engine_unavailable` status, never a blank blotter.
- Orders frames carry `fact`; presence of a frame is not success, and an unknown catalog status is `unknown`, never `ack`.
- Positions frames are emitted only when `trade.futures` publishes `positionUpdated`; never invent a position frame.
- Read snapshots never authorize trading admission or new money actions.
- Drop-copy: an empty session is `RECOVERY_REQUIRED`, never a complete tape. `replayDurable: false` stays honest; restart loses replay state and `dropCopySeq`. These streams are not exactly-once evidence.
- A prior matching halt stays named until explicit non-halted or OPEN evidence; a venue halt clears only on `venueHalted: false` or `venue_halted: false`.

## Not built

- Aggressor side on the tape (a `packages/events` change).
- Per-address connection rate limiting beyond the per-IP caps.
- Horizontal scale: each replica polls independently, so N replicas are N times the upstream read load.
- Push candles and tickers: both are polls, so a ticker `last` can trail the tape by a poll.
- Compression: `perMessageDeflate` is off deliberately (memory per idle socket).

## Running it

```bash
pnpm --filter @intafaced/svc-ws build
pnpm --filter @intafaced/svc-ws test
pnpm --filter @intafaced/svc-ws dev
pnpm gate svc-ws
```

Hub tests rebuild the book from the frames with `applyDelta` rather than asserting `fromSequence` equality; keep that style, since a consistently renumbering server would pass the latter.
