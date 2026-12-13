# ADR: the fill business key stays

Late layer (OWNER 226): the `trade.fill:<fillId>` key is for the custodial layer; the rule holds for every key at launch. Decision owner: repo owner (class M, money key).

- A key's derivation never changes once posts exist under it: a changed key posts history a second time. `fillIdFor(marketId, sequence)` stays as is; do not add an engine epoch.
- `OrderBook.sequence` is an in-memory counter. It can regress only when the engine's journal volume is lost while Postgres keeps `trade.fills`. That loss is detected, not prevented: `insertFillLeg` throws `trade.fill_sequence_conflict` on a non-identical second claim, and `/ready` requires `engineSequence >= MAX(trade.fills.sequence)` per market. That market stops settling until an operator restores the volume.
- Reopen only with a fill id versioned at rest (schema change and migration).
