# Payments Python SDK

Private merchant client, not published. A blank base URL or API key refuses; there is no default host. A JSON number amount is refused both ways.

## Strategy API (intafaced_quant)

Private client, not published. Key as `Authorization: Bearer <key>` with only the scopes needed (`quant:read`, `quant:run`, `trade:read`, `trade:write`).

- The `Idempotency-Key` on `start_backtest` is your own business key. `stop_live_run` cancels open orders and keeps the position; `liquidate_live_run` stops, then does a reduce-only close.
- The sandbox takes a small Python subset (assignments, a one-line `if ...:` body, `print`, `market`, `oms`, `book`); no imports, functions or loops.
