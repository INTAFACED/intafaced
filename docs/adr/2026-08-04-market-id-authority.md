# ADR: which service decides what a market is

- `svc-trade`'s `trade.markets` is the only authority on what is listed; any service answering "does this market exist" reads it, directly or through a union including it, never its own journal (owner decision, settled). Changing that needs the owner.
- A market id is an opaque UUID, not the symbol: the svc-ws id pattern excludes `/` on purpose so a symbol cannot be passed as an id. Do not widen it; clients pass `market.id`.
