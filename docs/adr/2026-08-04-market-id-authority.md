# ADR: which service decides what a market is

- `svc-trade`'s `trade.markets` is the only authority on what is listed; any service answering "does this market exist" reads it, directly or through a union including it, never its own journal (owner decision, settled). Changing that needs the owner.
- Clients pass `market.id`; svc-ws routes a UUID to the engine and any other id as a venue symbol.
