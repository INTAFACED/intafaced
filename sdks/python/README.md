# Payments Python SDK

Private merchant client. Not published. A blank base URL or API key refuses. There is no default host.

`get_payments` returns `{ items, nextCursor }`; `nextCursor` is `None` on the last page, and is passed back as `query["cursor"]`. Query values are strings; a JSON array is refused. Amounts stay decimal strings: a JSON number is refused on the way in and on the way out.

## Strategy API (intafaced_quant)

Private client. Not published. A blank base URL or API key refuses. There is no default host. The key goes as `Authorization: Bearer <key>`; give it only the scopes it needs (`quant:read`, `quant:run`, `trade:read`, `trade:write`).

- The `Idempotency-Key` on `start_backtest` is your own business key; the client never makes one up.
- `stop_live_run` cancels open orders and keeps the position; `liquidate_live_run` stops, then does a reduce-only close.
- Decimals stay strings: a float in a request is refused.
- `strategy_template()` returns a minimal strategy for the sandbox, which takes a small Python subset (assignments, a one-line `if ...:` body, `print`, and the `market`, `oms` and `book` objects) with the same events and limits as the JavaScript runtime. No imports, functions or loops.
