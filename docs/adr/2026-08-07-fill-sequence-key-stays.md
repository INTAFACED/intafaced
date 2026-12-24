# ADR: the fill business key stays

`trade.fill:<fillId>` belongs to the custodial layer and our own order book, which left the code on 23 December 2026 and wait in git at the tag `before-purge-2026-12-22` (project-state decision PR #5488); the first rule holds for every key at launch. Decision owner: repo owner (money key).

- A key's derivation never changes once posts exist under it: a changed key posts history a second time. `fillIdFor(marketId, sequence)` stays as is; do not add an engine epoch.
- svc-trade's order store decides what a fill posts. `order.filled` carries match identity only; never post money from the event alone.
- `OrderBook.sequence` is an in-memory counter. It can regress only when the engine's journal volume is lost while Postgres keeps `trade.fills`. That loss is detected, not prevented: `insertFillLeg` throws `trade.fill_sequence_conflict` on a non-identical second claim, and `/ready` requires `engineSequence >= MAX(trade.fills.sequence)` per market. That market stops settling until an operator restores the volume.
- Reopen only with a fill id versioned at rest (schema change and migration).
