# Runbook: owner pre-trade limits (svc-trade)

Code: `services/svc-trade/src/futures/pretrade-limits.ts`, `pretrade-credit.ts`. The three env integers `TRADE_MAX_ORDER`, `TRADE_MAX_POSITION`, `TRADE_MAX_LOSS` are the owner's decision; this runbook sets none (`docs/LOCAL-TEST-STACK.md` lists the local test values only). Do not invent a number to get trading back.

Units: whole integers of the market's QUOTE asset (USDT for `BTC/USDT`), compared exactly. At the limit is allowed. A published `0` refuses everything by design. `TRADE_MAX_OPEN_ORDERS` is optional (unset means no cap); a set but non-integer value refuses new resting orders with `trade.max_open_orders_invalid`.

## What an operator does

1. A user refused with `trade.limit_max_order` or `trade.limit_max_position`: the limit is working. Tell them to resubmit smaller (position: reduce or close part first; a reducing open or a close is never refused). Do not raise a limit to unblock one user: it is firm-wide and the owner decides it.
2. `trade.limit_max_loss`: the user's unrealised loss, summed over losing futures positions, is over the limit. New risk stays blocked until the mark recovers or they close positions. Closing is always allowed.
3. Many users hit `trade.max_*_unset`: one of the three env vars is blank, decimal or mistyped, and every new order or open refuses until all three are published. Check the svc-trade container env, publish the owner's value, restart svc-trade.
4. Everyone refused with a limit code: check units first (whole quote units, not cents or base units), then whether the owner meant a limit that low.

## Traps and owner decisions

- Realised loss is not counted: svc-trade stores no realised PnL, and the owner has named no window for one.
- `TRADE_MAX_POSITION` applies to futures opens only. Orders placed on a futures book through `placeOrder` create no position row; only `TRADE_MAX_ORDER` caps them.
- Positions are not netted in storage: in one-way mode a short against a long is a second row, so gross exposure can reach about 3x the cap while the net stays within it.
- The OTC / RFQ desk is not gated by these limits. Owner decision: OTC exists for size above the exchange caps.
- A spot SELL counts against `TRADE_MAX_ORDER` unless flagged reduce-only; a user over the cap exits by splitting the sale. Whether spot sells should be exempt is the owner's call.
- `TRADE_MAX_LOSS` reads other markets without a lock, so it is a best-effort gate per request.
